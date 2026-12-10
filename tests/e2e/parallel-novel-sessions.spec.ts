import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  BookSummary,
  DocRef,
  Manuscript,
  ModelProfile,
  RuntimeView,
  Session,
  WriteReport,
} from '../../shared/contracts.js';
import type { EditReviewDetail, EditReviewSnapshot } from '../../shared/edit-review.js';
import { firstWindowInChinese } from './interface-language.js';
import { readDiagnostics } from './diagnostic-files.js';
import { modelFixtureRpc } from './model-fixtures.js';

const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
const chapterA = { type: 'chapter', id: 'east' } as const;
const chapterB = { type: 'chapter', id: 'west' } as const;
const subject = { type: 'subject', id: 'keeper' } as const;
const title = '并行会话验收新书';
const east = '东港门前的铜铃响了一声。';
const west = '西渡口的船夫把缆绳系紧了。';
const original = '东港的石阶被雨打湿了。';
const release = () => Promise.withResolvers<void>();
const markers = {
  first: '甲会话：续写东港。',
  parallel: '乙会话：读取东港，尝试续写东港，再起草西渡。',
  pending: '检测待审占用。',
  restart: '重启后检测待审占用。',
  final: '作者明确要求重新改东港目录。',
};

test('same-book sessions overlap, reject only contended writes, and restore pending ownership', async ({}, info) => {
  test.setTimeout(100_000);
  const allowEast = release(),
    allowWest = release();
  const failures: unknown[] = [];
  const generation: string[] = [];
  const sent = new Set<string>();
  const results = new Map<string, string>();
  let titleUpdateRevision = '';
  let callId = 0;
  const server = createServer(async (req, res) => {
    const send = (data: object | '[DONE]') =>
      res.write('data: ' + (typeof data === 'string' ? data : JSON.stringify(data)) + '\n\n');
    const open = () => res.writeHead(200, { 'content-type': 'text/event-stream' });
    const delta = (data: object, reason: string | null) =>
      send({ choices: [{ index: 0, delta: data, finish_reason: reason }] });
    const close = () => {
      send('[DONE]');
      res.end();
    };
    const reply = (content: string) => {
      open();
      delta({ content }, 'stop');
      close();
    };
    const tools = (...calls: { name: string; args: object }[]) => {
      open();
      delta(
        {
          tool_calls: calls.map(({ name, args }, index) => ({
            index,
            id: 'fixture-' + ++callId,
            function: { name, arguments: JSON.stringify(args) },
          })),
        },
        'tool_calls',
      );
      close();
    };
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const wire = JSON.parse(raw) as {
        tools?: unknown[];
        messages: { role: string; content: string }[];
      };
      const user = wire.messages.findLast(({ role }) => role === 'user')?.content ?? '';
      const latest = wire.messages.findLastIndex(({ role }) => role === 'user');
      const replies = wire.messages.slice(latest + 1).filter(({ role }) => role === 'tool');
      const marker = Object.values(markers).findLast((value) => user.includes(value));
      if (!wire.tools?.length) {
        if (user.startsWith('已有梦记：')) return reply('[]');
        const isEast = user.includes('EAST-FIXTURE');
        if (!isEast && !user.includes('WEST-FIXTURE'))
          throw new Error('Unexpected model request: ' + user.slice(0, 300));
        generation.push(isEast ? 'east' : 'west');
        open();
        delta({ content: isEast ? east : west }, null);
        await (isEast ? allowEast.promise : allowWest.promise);
        if (!res.destroyed) {
          delta({}, 'stop');
          close();
        }
        return;
      }
      if (!marker) throw new Error('Unexpected main request: ' + user.slice(0, 300));
      const generate = (id: string, direction: string, mode: string) => ({
        name: 'book_generate_chapter',
        args: { chapterId: id, direction, mode },
      });
      if (!sent.has(marker)) {
        sent.add(marker);
        if (marker === markers.first) return tools(generate(chapterA.id, 'EAST-FIXTURE', 'append'));
        if (marker === markers.parallel)
          return tools(
            { name: 'book_get_context', args: { type: 'chapter', documentId: chapterA.id } },
            generate(chapterA.id, 'MUST-NOT-DISPATCH', 'append'),
            generate(chapterB.id, 'WEST-FIXTURE', 'draft'),
          );
        return tools({
          name: 'book_apply_changes',
          args: {
            operations: [
              {
                ...chapterA,
                action: 'update',
                revision: titleUpdateRevision,
                fields: { title: '东港新标题' },
              },
            ],
          },
        });
      }
      const text = replies.map(({ content }) => content).join('\n');
      results.set(marker, text);
      if (marker === markers.parallel) return reply('东港正在被甲会话修改，本次未修改；西渡已保存。');
      if (marker === markers.pending || marker === markers.restart)
        return reply('东港还有甲会话的待审改动，本次未修改。');
      return reply('已保存。');
    } catch (error) {
      failures.push(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const launch = () =>
    electron.launch({
      args: ['.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_TEST_ROOT: info.outputPath('app'),
        FW_E2E_SHOW_WINDOW: '0',
      },
    });
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    app = await launch();
    let page = await firstWindowInChinese(app);
    expect(await (await app.browserWindow(page)).evaluate((win) => win.isVisible())).toBe(false);
    const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
      title,
      summary: '合成的港口故事。',
    });
    const profile = await rpc<ModelProfile>(page, 'profiles.save', {
      name: 'Fixture',
      model: 'fixture',
      apiKey: 'synthetic-acceptance-token-never-emitted',
      protocol: 'chat',
      baseUrl: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1',
    });
    expect(
      (
        await rpc<WriteReport>(page, 'book.changes.write', {
          bookId,
          changes: [
            {
              ...subject,
              expect: null,
              fields: { name: '守灯人', kind: 'character' },
              body: '负责沿岸的灯。',
            },
            {
              ...chapterA,
              expect: null,
              fields: { title: '东港', order: 1, subjectIds: [subject.id] },
              body: original,
            },
            { ...chapterB, expect: null, fields: { title: '西渡', order: 2 }, body: '' },
          ],
        })
      ).error,
    ).toBeUndefined();
    const a = await rpc<Session>(page, 'session.create', { bookId });
    const b = await rpc<Session>(page, 'session.create', { bookId });
    const state = (id: string) =>
      rpc<RuntimeView>(page, 'runtime.snapshot', { bookId }).then(({ sessions }) =>
        sessions.find(({ session }) => session.id === id),
      );
    const read = (doc: DocRef) => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc });
    const start = (id: string, prompt: string) =>
      rpc<{ runId: string }>(page, 'session.start', { id, prompt, profileId: profile.id });
    const finished = async (id: string, runId: string) => {
      await expect
        .poll(async () => (await state(id))?.run, { timeout: 15_000 })
        .toMatchObject({ id: runId, status: 'completed' });
    };
    const bookReviews = () => rpc<EditReviewSnapshot>(page, 'review.bookSnapshot', { bookId });
    const initial = await read(chapterA);
    const { runId: runA } = await start(a.id, markers.first);
    await expect
      .poll(async () => (await state(a.id))?.run?.preview?.content ?? '', { timeout: 12_000 })
      .toContain(east);
    const { runId: runB } = await start(b.id, markers.parallel);
    await expect
      .poll(async () => (await state(b.id))?.run?.preview?.content ?? '', { timeout: 12_000 })
      .toContain(west);
    expect((await state(a.id))?.run?.status).toBe('running');
    expect((await state(b.id))?.run?.status).toBe('running');
    expect(generation).toEqual(['east', 'west']);
    expect((await read(chapterA)).revision).toBe(initial.revision);
    expect((await read(chapterB)).body).toBe('');

    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const chapter = (name: string) => page.getByRole('button', { name: new RegExp(name + '$') });
    const editor = () => page.getByLabel('Markdown 编辑器', { exact: true });
    const keep = () =>
      page.locator('.edit-review-current-actions').getByRole('button', { name: '保留', exact: true });
    await button(title).click();
    await chapter('东港').click();
    await expect(editor()).toContainText(east);
    await expect(editor()).not.toContainText(west);
    await chapter('西渡').click();
    await expect(editor()).toContainText(west);
    await expect(editor()).not.toContainText(east);
    allowWest.resolve();
    await finished(b.id, runB);
    const mixed = results.get(markers.parallel) ?? '';
    expect(mixed).toContain(original);
    expect(mixed).toContain('document_busy');
    expect(mixed).toContain(a.id);
    expect(mixed).toContain('writing');
    expect(mixed).toContain('saved');
    expect((await state(b.id))?.messages.at(-1)?.text).toBe(
      '东港正在被甲会话修改，本次未修改；西渡已保存。',
    );
    await expect(keep()).toBeEnabled();
    await chapter('东港').click();
    await expect(editor()).toContainText(east);
    allowEast.resolve();
    await finished(a.id, runA);
    await expect
      .poll(async () => (await bookReviews()).runs.map(({ runId }) => runId).sort())
      .toEqual([runA, runB].sort());
    await expect(keep()).toBeEnabled();
    await button('AI').click();
    const history = button('Session 历史');
    if ((await history.getAttribute('aria-pressed')) !== 'true') await history.click();
    await page.locator('.session-link').filter({ hasText: markers.parallel }).click();
    const panel = page.getByRole('region', { name: '已写入 · 待审' });
    await expect(panel.locator('[data-review-document="chapter/west"]')).toBeVisible();
    await expect(panel.locator('[data-review-document="chapter/east"]')).toHaveCount(0);
    await expect(keep()).toBeEnabled();
    expect((await read(chapterA)).body).toContain(east);
    expect((await read(chapterB)).body).toContain(west);
    titleUpdateRevision = (await read(chapterA)).revision;

    const rejectPending = async (marker: string) => {
      const { runId } = await start(b.id, marker);
      await finished(b.id, runId);
      expect(results.get(marker)).toContain('document_busy');
      expect(results.get(marker)).toContain('pending');
      expect((await read(chapterA)).revision).toBe(titleUpdateRevision);
    };
    await rejectPending(markers.pending);
    await app.close();
    app = await launch();
    page = await firstWindowInChinese(app);
    await rejectPending(markers.restart);
    const detail = await rpc<EditReviewDetail>(page, 'review.detail', {
      bookId,
      sessionId: a.id,
      runId: runA,
    });
    expect(detail.documents.map(({ doc }) => doc)).toEqual([chapterA]);
    await button(title).click();
    await chapter('东港').click();
    await expect(keep()).toBeEnabled();
    await keep().click();
    await expect.poll(async () => (await bookReviews()).runs.map(({ runId }) => runId)).toEqual([runB]);
    const { runId } = await start(b.id, markers.final);
    await finished(b.id, runId);
    expect((await read(chapterA)).fields.title).toBe('东港新标题');
    expect((await read(chapterA)).body).toContain(east);
    expect(generation).toEqual(['east', 'west']);
    expect(failures).toEqual([]);
    const log = await readDiagnostics(info.outputPath('app'), 'backend');
    expect(
      log.filter(
        ({ event, fields }) => event === 'workspace.document.committed' && fields.runId === runA,
      ),
    ).toHaveLength(1);
    expect(
      log.filter(
        ({ event, fields }) => event === 'workspace.document.committed' && fields.runId === runB,
      ),
    ).toHaveLength(1);
  } finally {
    allowEast.resolve();
    allowWest.resolve();
    await app?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
