import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  Manuscript,
  ModelProfile,
  RuntimeView,
  Session,
  WriteReport,
} from '../../shared/contracts.js';
import type { EditReviewDetail } from '../../shared/edit-review.js';
import { SkillCatalog } from '../../electron/agent/skills.js';
import { readDiagnostics } from './diagnostic-files.js';

const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([method, args]) => window.fw.request<T>(method, args), [method, args] as const);
const humanizer = 'book_humanize_chapter';
const ids = ['part-1', 'part-2', 'part-3', 'part-4', 'part-5'];
const ref = (id: string) => ({ type: 'chapter', id }) as const;
const selected = 'Make this selected chapter sound less like a template.';
const synonym = '让目前选中的这一章更有人味，直接保存。';
const multiple = '只润色第一章和第五章，不改其它稿件。';
const whole = '润色整本书所有已有正文，不填空章。';
const continuation = '继续 Humanizer 润色剩下的章节，别重做。';
const readOnly = 'List awkward passages, but do not edit.';
const uncertain = '润色一下。';
const ordinary = 'Look for the novel humanization capability.';
const fixtureBody = (n: number) => (n === 4 ? '' : `Scene ${n}. The draft sentence was stiff.`);

type Wire = {
  model: string;
  tools?: { function: { name: string } }[];
  messages: { role: string; content: string; tool_call_id?: string }[];
};

test('natural-language Humanizer respects the novel scope and resumes using matching chapter receipts', async ({}, info) => {
  test.setTimeout(90_000);
  const guide = await new SkillCatalog('skills').load('humanizer');
  const originalAuthor = /Scene (\d+)\./u;
  const issues: unknown[] = [];
  const calls: number[] = [];
  let sequence = 0;
  let conflict: (() => Promise<void>) | undefined;
  const server = createServer(async (req, res) => {
    try {
      const buffers: Buffer[] = [];
      for await (const chunk of req) buffers.push(chunk);
      const wire = JSON.parse(Buffer.concat(buffers).toString()) as Wire;
      expect(wire.model).toBe('selected-fixture');
      const names = wire.tools?.map(({ function: tool }) => tool.name) ?? [];
      const user = wire.messages.findLast(({ role }) => role === 'user')?.content ?? '';
      const results = wire.messages.filter(({ role }) => role === 'tool');
      const send = (delta: object, reason: string) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`,
        );
      };
      const use = (...tools: [string, object][]) => {
        for (const [name] of tools) expect(names).toContain(name);
        return send(
          {
            tool_calls: tools.map(([name, args], index) => ({
              index,
              id: `fixture-${++sequence}`,
              function: { name, arguments: JSON.stringify(args) },
            })),
          },
          'tool_calls',
        );
      };
      if (!names.length) {
        expect(wire.messages[0].content).toContain(guide);
        const data = JSON.parse(user) as { source: string };
        const n = Number(originalAuthor.exec(data.source)?.[1]);
        expect(data.source).toBe(fixtureBody(n));
        calls.push(n);
        if (n === 3) {
          const saveAuthorEdit = conflict;
          conflict = undefined;
          await saveAuthorEdit?.();
        }
        return send(
          {
            content:
              n === 2
                ? data.source
                : data.source.replace('draft sentence was stiff', 'new line was easier to read'),
          },
          'stop',
        );
      }
      const prompt = user.trimEnd();
      const reply = (content = '已核对本轮处理结果。') => send({ content }, 'stop');
      if (!results.length) {
        expect(names).not.toContain(humanizer);
        if (prompt.endsWith(readOnly)) return reply('第三段有重复解释。');
        if (prompt.endsWith(uncertain)) return reply('请问要润色哪一章？');
        return use(['tool_search', { query: humanizer }]);
      }
      if (prompt.endsWith(ordinary)) {
        expect(names).not.toContain(humanizer);
        expect(JSON.parse(results.at(-1)!.content)).toMatchObject({ value: { candidates: [] } });
        return reply();
      }
      expect(names).toContain(humanizer);
      if (results.length === 1 && (prompt.endsWith(selected) || prompt.endsWith(synonym))) {
        expect(wire.messages[0].content).toContain('part-1');
        return use([humanizer, { chapterId: ids[0] }]);
      }
      if (results.length === 1 && prompt.endsWith(multiple))
        return use([humanizer, { chapterId: ids[0] }], [humanizer, { chapterId: ids[4] }]);
      if (results.length === 1 && (prompt.endsWith(whole) || prompt.endsWith(continuation)))
        return use(['book_get_context', { index: 'chapters' }]);
      if (results.length === 2 && prompt.endsWith(whole)) {
        const rows = JSON.parse(results[1].content).value.rows as { id: string; hasBody: boolean }[];
        expect(rows.filter(({ hasBody }) => hasBody).map(({ id }) => id)).toEqual(
          ids.filter((_, i) => i !== 3),
        );
        return use(
          ...rows
            .filter(({ hasBody }) => hasBody)
            .map(({ id }): [string, object] => [humanizer, { chapterId: id }]),
        );
      }
      if (results.length === 2 && prompt.endsWith(continuation)) {
        const rows = JSON.parse(results[1].content).value.rows as {
          id: string;
          humanization?: string;
        }[];
        expect(rows.map((row) => row.humanization)).toEqual([
          'committed',
          'unchanged',
          undefined,
          undefined,
          'committed',
        ]);
        return use([humanizer, { chapterId: ids[2] }]);
      }
      return reply();
    } catch (error) {
      issues.push(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = info.outputPath('app');
  const launch = () =>
    electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });
  let app = await launch();
  let page = await app.firstWindow();
  try {
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    const save = (model: string) =>
      rpc<ModelProfile>(page, 'profiles.save', {
        name: model,
        model,
        apiKey: 'synthetic-unused-token-do-not-echo',
        protocol: 'chat',
        baseUrl,
      });
    await save('unselected-fixture');
    const profile = await save('selected-fixture');
    const create = async (title: string) => {
      const { id: bookId } = await rpc<{ id: string }>(page, 'book.create', {
        title,
        summary: 'A route.',
      });
      const result = await rpc<WriteReport>(page, 'book.changes.write', {
        bookId,
        changes: ids.map((id, i) => ({
          ...ref(id),
          fields: { order: i + 1, title: `Scene ${i + 1}` },
          body: fixtureBody(i + 1),
          expect: null,
        })),
      });
      expect(result.error).toBeUndefined();
      const { id: sessionId } = await rpc<Session>(page, 'session.create', { bookId });
      const read = (id: string) => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: ref(id) });
      return { bookId, sessionId, read, baseline: await Promise.all(ids.map(read)) };
    };
    const run = async (id: string, prompt: string, chapterId?: string) => {
      const start = await rpc<{ runId: string }>(page, 'session.start', {
        id,
        profileId: profile.id,
        prompt,
        chapterId,
      });
      const view = () =>
        rpc<RuntimeView>(page, 'runtime.snapshot').then(
          ({ sessions }) => sessions.find(({ session }) => session.id === id)?.run,
        );
      await expect.poll(async () => (await view())?.status, { timeout: 15_000 }).not.toBe('running');
      expect(await view()).toMatchObject({ id: start.runId, status: 'completed' });
      return start.runId;
    };
    const single = await create('Single');
    await run(single.sessionId, readOnly, ids[0]);
    await run(single.sessionId, uncertain);
    expect(calls).toEqual([]);
    const change = await run(single.sessionId, selected, ids[0]);
    const other = await create('Synonym');
    await run(other.sessionId, synonym, ids[0]);
    expect(calls.splice(0)).toEqual([1, 1]);
    expect(await Promise.all(ids.slice(1).map(single.read))).toEqual(single.baseline.slice(1));
    const detail = await rpc<EditReviewDetail>(page, 'review.detail', {
      bookId: single.bookId,
      sessionId: single.sessionId,
      runId: change,
    });
    expect(detail.documents.map(({ doc }) => doc.id)).toEqual([ids[0]]);
    const multi = await create('Multiple');
    await run(multi.sessionId, multiple);
    expect(calls.splice(0)).toEqual([1, 5]);
    expect(await Promise.all(ids.slice(1, 4).map(multi.read))).toEqual(multi.baseline.slice(1, 4));
    const all = await create('Whole');
    conflict = async () => {
      const doc = await all.read(ids[2]);
      const edit = await rpc<WriteReport>(page, 'book.doc.write', {
        bookId: all.bookId,
        doc: { ...doc, fields: { ...doc.fields, title: 'Author title' } },
      });
      expect(edit.error).toBeUndefined();
    };
    await run(all.sessionId, whole);
    expect(calls.splice(0)).toEqual([1, 2, 3, 5]);
    expect((await all.read(ids[2])).body).toBe(fixtureBody(3));
    expect((await all.read(ids[2])).fields.title).toBe('Author title');
    const stable = await Promise.all([ids[0], ids[1], ids[4]].map(all.read));
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    expect(calls).toEqual([]);
    await run(all.sessionId, continuation);
    expect(calls.splice(0)).toEqual([3]);
    expect(await Promise.all([ids[0], ids[1], ids[4]].map(all.read))).toEqual(stable);
    expect(await all.read(ids[3])).toEqual(all.baseline[3]);
    const { id } = await rpc<Session>(page, 'session.create', { cwd: root });
    await run(id, ordinary);
    expect(calls).toEqual([]);
    expect(issues).toEqual([]);
    const log = await readDiagnostics(root, 'backend');
    expect(
      log.some(
        ({ event, fields }) => event === 'chapter.humanize.source_dispatched' && fields.runId === change,
      ),
    ).toBe(true);
    expect(
      log.filter(
        ({ event, fields }) => event === 'workspace.document.committed' && fields.runId === change,
      ),
    ).toHaveLength(1);
    const history = (
      await readFile(info.outputPath('app', 'state', 'sessions', `${all.sessionId}.jsonl`), 'utf8')
    )
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line).toolReceipt)
      .filter(Boolean);
    expect(
      history.some((row) => row.tool === humanizer && row.unchangedHumanization?.id === ids[1]),
    ).toBe(true);
    expect(history.filter((row) => row.tool === humanizer && row.reason === 'conflict')).toHaveLength(1);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
