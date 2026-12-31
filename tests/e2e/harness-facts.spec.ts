import { createHash } from 'node:crypto';
import type { EditReviewSnapshot } from '../../shared/edit-review.js';
import { _electron as electron, expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Manuscript, RuntimeView, Session, WriteReport } from '../../shared/contracts.js';
import type { ToolReceipt } from '../../electron/agent/tool-receipts.js';
import { catalogRpc, modelRef, saveModelFixture } from './model-fixtures.js';

type Wire = {
  tools?: { function: { name: string } }[];
  messages: { role: string; content: string; tool_call_id?: string }[];
};
function call(name: string, args: object, id = name) {
  return { tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] };
}
async function runFixture(root: string, answer: (request: Wire) => object | undefined) {
  const failures: unknown[] = [];
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk.toString();
      const delta = await answer(JSON.parse(raw));
      if (!delta) return; // Pause only the local HTTP response, never production code.
      const reason = 'tool_calls' in delta ? 'tool_calls' : 'stop';
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`,
      );
    } catch (e) {
      failures.push(e);
      res.writeHead(500);
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing fixture port');
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_TEST_ROOT: root,
      FW_E2E: '1',
      FW_E2E_SHOW_WINDOW: '0',
      FW_E2E_READ_PROBE: '1',
    },
  });
  const close = async () => {
    server.closeAllConnections();
    server.close();
    await app.close();
    expect(failures).toEqual([]);
  };
  try {
    const page = await app.firstWindow();
    const rpc = <T>(method: string, args?: unknown) => catalogRpc<T>(page, method, args);
    const model = modelRef(
      await saveModelFixture(page, {
        name: 'local',
        protocol: 'chat',
        model: 'fixture',
        apiKey: 'long-synthetic-key-for-local-writer-tests',
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
      }),
    );
    const { id: bookId } = await rpc<{ id: string }>('book.create', {
      title: '灯塔',
      summary: '灯塔故事',
    });
    const { id } = await rpc<Session>('session.create', { bookId });
    const start = (prompt: string) => rpc<{ runId: string }>('session.start', { id, prompt, model });
    const state = async () =>
      (await rpc<RuntimeView>('runtime.snapshot')).sessions.find((s) => s.session.id === id)?.run;
    const receipts = async () =>
      (await readFile(join(root, 'state', 'sessions', id + '.jsonl'), 'utf8'))
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => {
          const { toolReceipt } = JSON.parse(line) as { toolReceipt?: ToolReceipt };
          return toolReceipt ? [toolReceipt] : [];
        });
    return { rpc, bookId, id, start, state, receipts, close };
  } catch (error) {
    await close();
    throw error;
  }
}

for (const repair of [false, true])
  test('one tool updates the same card twice: author repair ' + repair, async ({}, info) => {
    let authorEdit: () => Promise<void>;
    const card = { type: 'subject', id: 'keeper' };
    let revision = '',
      turn = 0;
    const f = await runFixture(info.outputPath('app'), ({ tools, messages }) => {
      if (!tools?.length) return { content: 'null' };
      switch (++turn) {
        case 1:
          return call('tool_search', { query: 'book_work_note' });
        case 2:
          return call('book_work_note', {
            summary: '准备目录并更新材料',
            chapters: 1,
            delivery: 'catalog',
          });
        case 3:
          return call('book_apply_changes', {
            operations: [
              { ...card, action: 'update', revision, fields: { name: '新名字' } },
              { ...card, action: 'update', revision, body: '未保存的说明' },
              { type: 'chapter', id: 'one', action: 'create', fields: { title: '船', order: 1 } },
            ],
          });
        case 4: {
          expect(messages.findLast((m) => m.role === 'tool')?.content).toContain('conflict');
          if (repair)
            return authorEdit().then(() =>
              call('book_get_context', { type: 'subject', documentId: card.id }),
            );
          return { content: '已保存名字和目录，说明冲突。' };
        }
        default:
          expect(messages.findLast((m) => m.role === 'tool')?.content).toContain('未保存的说明');
          return { content: '作者已补好说明。' };
      }
    });
    try {
      const bookId = f.bookId;
      const initial = await f.rpc<WriteReport>('book.changes.write', {
        bookId,
        changes: [
          { ...card, expect: null, fields: { name: '原名', kind: 'character' }, body: '原说明' },
        ],
      });
      expect(initial.committed).toEqual([card]);
      const read = () => f.rpc<Manuscript>('book.doc.read', { bookId, doc: card });
      authorEdit = async () => {
        const doc = await read();
        expect(doc.body).toBe('原说明');
        const reply = await f.rpc<WriteReport>('book.doc.write', {
          bookId,
          doc: { ...doc, body: '未保存的说明' },
        });
        expect(reply.committed).toHaveLength(1);
      };
      revision = (await read()).revision;
      const { runId } = await f.start('改主体名字和说明，并准备一章目录。');
      await expect.poll(async () => (await f.state())?.status, { timeout: 20000 }).toBe('completed');
      expect(turn).toBe(repair ? 5 : 4);
      expect(await read()).toMatchObject({
        body: repair ? '未保存的说明' : '原说明',
        fields: { name: '新名字' },
      });
      const receipts = await f.receipts();
      if (repair) expect(receipts.at(-1)).toMatchObject({ tool: 'book_get_context', commitCount: 0 });
      expect(JSON.stringify(receipts)).not.toContain('未保存的说明');
      const write = receipts.at(repair ? -2 : -1);
      expect(write).toMatchObject({
        runId,
        tool: 'book_apply_changes',
        commitCount: 2,
        outcome: 'partial',
      });
      expect(write?.commits.map((row) => row.id)).toEqual(['keeper', 'one']);
      const outcome = (await f.state())?.taskOutcome;
      await expect(f.rpc('test.crash')).rejects.toThrow();
      await expect
        .poll(async () => (await f.state().catch(() => undefined))?.id, { timeout: 15000 })
        .toBe(runId);
      expect(await f.receipts()).toEqual(receipts);
      const expected = repair ? 'fulfilled' : 'partial';
      expect([outcome, (await f.state())?.taskOutcome]).toEqual([expected, expected]);
    } finally {
      await f.close();
    }
  });

test('chapter 36: exit with a durable receipt before cleaning its private checkpoint', async ({}, info) => {
  const root = info.outputPath('app');
  let main = 0,
    drafts = 0;
  const f = await runFixture(root, ({ tools }) => {
    if (!tools?.length) {
      drafts++;
      return { content: '渡口的船起航了。' };
    }
    main++;
    if (main === 1) return call('book_generate_chapter', { chapterId: 'ch-36', mode: 'draft' });
    if (main === 2) return undefined;
    if (main === 3)
      return call(
        'book_generate_chapter',
        { chapterId: 'ch-36', mode: 'draft', resume: true },
        'follow',
      );
    return { content: '已核对。' };
  });
  try {
    const { bookId, id } = f;
    const seed = await f.rpc<WriteReport>('book.changes.write', {
      bookId,
      changes: Array.from({ length: 36 }, (_, i) => ({
        type: 'chapter',
        id: `ch-${i + 1}`,
        fields: { order: i + 1, title: `第${i + 1}章` },
        body: i === 35 ? '' : `第${i + 1}道闸。`,
        expect: null,
      })),
    });
    expect(seed.committed.length).toBe(36);
    const { runId } = await f.start('写完第三十六章。');
    await expect.poll(() => main, { timeout: 20000 }).toBe(2);
    expect((await f.state())?.status).toBe('running');
    const file = join(root, 'library', bookId, 'chapters', 'ch-36.md');
    const bytes = await readFile(file);
    const identity = await stat(file, { bigint: true });
    const revision = createHash('sha256').update(bytes).digest('hex');
    expect(bytes.toString()).toContain('渡口的船起航了。');
    const original = await f.receipts();
    expect(original).toHaveLength(1);
    expect(original[0]).toMatchObject({ runId, commitCount: 1, commits: [{ id: 'ch-36', revision }] });
    const directory = join(root, 'state', 'sessions', id + '.drafts');
    const draftsOnDisk = (await readdir(directory)).filter((name) => name.endsWith('.json'));
    expect(draftsOnDisk).toHaveLength(1);
    const saved = JSON.parse(await readFile(join(directory, draftsOnDisk[0]), 'utf8'));
    expect(saved).toMatchObject({ runId, chapterId: 'ch-36', publish: { revision } });
    const review = async () =>
      (await f.rpc<EditReviewSnapshot>('review.snapshot', { bookId, sessionId: id })).runs.map(
        ({ runId, pending }) => ({ runId, pending }),
      );
    const prior = await review();
    expect(prior).toHaveLength(1);
    expect(prior[0].pending).toBeGreaterThan(0);
    await expect(f.rpc('test.crash')).rejects.toThrow();
    await expect
      .poll(async () => (await f.state().catch(() => undefined))?.status, { timeout: 15000 })
      .toBe('interrupted');
    expect(await f.receipts()).toEqual(original);
    expect(await review()).toEqual(prior);
    expect([main, drafts]).toEqual([2, 1]);
    const next = await f.start('继续核对第三十六章。');
    await expect.poll(async () => (await f.state())?.status, { timeout: 20000 }).toBe('completed');
    expect(await f.receipts()).toMatchObject([
      original[0],
      { runId: next.runId, commitCount: 0, outcome: 'ok' },
    ]);
    expect([main, drafts]).toEqual([4, 1]);
    expect(await review()).toEqual(prior);
    const after = await stat(file, { bigint: true });
    expect([after.ino, after.mtimeNs]).toEqual([identity.ino, identity.mtimeNs]);
    expect(await readFile(file)).toEqual(bytes);
    expect((await f.rpc<Record<string, number>>('test.readProbe'))['ms:replace']).toBeUndefined();
  } finally {
    await f.close();
  }
});

test('a full reread after an author reversal changes delivery, not the original receipt', async ({}, info) => {
  const ref = { type: 'subject', id: 'watcher' };
  let revision = '',
    committed = '',
    current = '',
    turn = 0;
  let revert: () => Promise<void>;
  const f = await runFixture(info.outputPath('app'), ({ tools, messages }) => {
    if (!tools?.length) return { content: 'null' };
    switch (++turn) {
      case 1:
        return call('tool_search', { query: 'book_work_note' });
      case 2:
        return call('book_work_note', {
          summary: '改名、更新说明和准备一章目录',
          chapters: 1,
          delivery: 'catalog',
        });
      case 3:
        return call('book_apply_changes', {
          operations: [
            { ...ref, action: 'update', revision, fields: { name: '新名字' }, body: '新说明' },
            { type: 'chapter', id: 'start', action: 'create', fields: { order: 1, title: '灯塔' } },
          ],
        });
      case 4:
        return revert().then(() => call('book_get_context', { type: ref.type, documentId: ref.id }));
      default: {
        const result = messages.findLast((m) => m.role === 'tool')?.content;
        expect(result).toContain('原说明');
        expect(result).toContain('新名字');
        expect(result).toContain(current);
        return { content: '现稿仅保留了名字和目录。' };
      }
    }
  });
  try {
    const { bookId } = f;
    const read = () => f.rpc<Manuscript>('book.doc.read', { bookId, doc: ref });
    const seed = await f.rpc<WriteReport>('book.changes.write', {
      bookId,
      changes: [{ ...ref, expect: null, fields: { name: '原名', kind: 'character' }, body: '原说明' }],
    });
    expect(seed.committed).toEqual([ref]);
    revision = (await read()).revision;
    revert = async () => {
      const doc = await read();
      expect(doc.body).toBe('新说明');
      committed = doc.revision;
      const reply = await f.rpc<WriteReport>('book.doc.write', {
        bookId,
        doc: { ...doc, body: '原说明' },
      });
      expect(reply.committed).toHaveLength(1);
      current = (await read()).revision;
      expect(current).not.toBe(committed);
    };
    const { runId } = await f.start('修改主体名称和说明，准备一章目录。');
    await expect.poll(async () => (await f.state())?.status, { timeout: 20000 }).toBe('completed');
    expect((await f.state())?.taskOutcome).toBe('partial');
    const receipts = await f.receipts();
    expect(receipts.map((r) => r.tool)).toEqual([
      'tool_search',
      'book_work_note',
      'book_apply_changes',
      'book_get_context',
    ]);
    expect(receipts.map((r) => r.commitCount)).toEqual([0, 0, 2, 0]);
    expect(receipts[2].commits[0]).toMatchObject({ ...ref, revision: committed });
    await expect(f.rpc('test.crash')).rejects.toThrow();
    await expect
      .poll(async () => (await f.state().catch(() => undefined))?.id, { timeout: 15000 })
      .toBe(runId);
    expect(await f.state()).toMatchObject({ status: 'completed', taskOutcome: 'partial' });
    expect(await f.receipts()).toEqual(receipts);
    expect(turn).toBe(5);
    expect(await read()).toMatchObject({
      revision: current,
      body: '原说明',
      fields: { name: '新名字' },
    });
  } finally {
    await f.close();
  }
});

for (const scenario of ['narrow reread', 'local patch'] as const)
  test('current delivery survives a worker restart: ' + scenario, async ({}, info) => {
    const chapter = scenario === 'local patch';
    const ref = { type: chapter ? 'chapter' : 'subject', id: 'one' };
    const before = '初始文字。\n\n后段保留。';
    const after = '修订文字。\n\n后段保留。';
    let base = '',
      submitted = '',
      reverted = '',
      latest = '',
      turn = 0;
    let reverse: () => Promise<void>, renameKind: () => Promise<void>;
    const f = await runFixture(info.outputPath('app'), async ({ tools, messages }) => {
      if (!tools?.length) return { content: 'null' };
      const previous = messages.findLast((m) => m.role === 'tool')?.content;
      switch (++turn) {
        case 1:
          return call('tool_search', { query: 'book_work_note' });
        case 2:
          return call('book_work_note', {
            summary: '按要求修订并准备新章目录',
            chapters: chapter ? 2 : 1,
            delivery: 'catalog',
          });
        case 3:
          return call('book_apply_changes', {
            operations: [
              ...(!chapter ? [{ ...ref, action: 'update', revision: base, body: after }] : []),
              {
                type: 'chapter',
                id: 'two',
                action: 'create',
                fields: { order: chapter ? 2 : 1, title: '新章' },
              },
            ],
          });
        case 4:
          if (chapter)
            return call('book_patch_chapter', {
              chapterId: ref.id,
              revision: base,
              blocks: [{ from: 1, to: 1, replacement: '修订文字。' }],
            });
          break;
        case 5:
          if (chapter) break;
          expect(previous).toContain('初始文字');
          expect(previous).toContain(reverted);
          await renameKind();
          return call('book_get_context', {}, 'metadata');
        case 6:
          expect(previous).toContain(latest);
          if (chapter) expect(previous).toContain('初始文字');
          else expect(previous).not.toContain('初始文字');
          return { content: '新目录已写，修订已被撤回。' };
        default:
          throw Error('unexpected dispatch');
      }
      await reverse();
      return call('book_get_context', { type: ref.type, documentId: ref.id }, 'full');
    });
    try {
      const { bookId } = f;
      const read = () => f.rpc<Manuscript>('book.doc.read', { bookId, doc: ref });
      const fields = chapter ? { order: 1, title: '首章' } : { name: '原名', kind: 'character' };
      const seed = await f.rpc<WriteReport>('book.changes.write', {
        bookId,
        changes: [{ ...ref, expect: null, fields, body: before }],
      });
      expect(seed.committed).toEqual([ref]);
      base = (await read()).revision;
      reverse = async () => {
        const doc = await read();
        expect(doc.body).toBe(after);
        submitted = doc.revision;
        const saved = await f.rpc<WriteReport>('book.doc.write', {
          bookId,
          doc: { ...doc, body: before },
        });
        expect(saved.committed).toEqual([ref]);
        reverted = latest = (await read()).revision;
        expect(reverted).not.toBe(submitted);
      };
      renameKind = async () => {
        const doc = await read();
        const saved = await f.rpc<WriteReport>('book.changes.write', {
          bookId,
          changes: [
            { ...ref, expect: doc.revision, fields: { ...doc.fields, kind: 'item' }, body: doc.body },
          ],
        });
        expect(saved.committed).toEqual([ref]);
        latest = (await read()).revision;
        expect(latest).not.toBe(reverted);
      };
      const { runId } = await f.start(
        chapter ? '修改首章第一段并创建第二章目录。' : '修改说明并准备目录。',
      );
      await expect.poll(async () => (await f.state())?.status, { timeout: 20000 }).toBe('completed');
      const receipts = await f.receipts();
      expect(receipts.map((r) => r.tool)).toEqual([
        'tool_search',
        'book_work_note',
        'book_apply_changes',
        chapter ? 'book_patch_chapter' : 'book_get_context',
        'book_get_context',
      ]);
      expect(receipts.map((r) => r.commitCount)).toEqual(chapter ? [0, 0, 1, 1, 0] : [0, 0, 2, 0, 0]);
      expect(receipts[chapter ? 3 : 2].commits[0]).toMatchObject({ ...ref, revision: submitted });
      const outcome = (await f.state())?.taskOutcome;
      await expect(f.rpc('test.crash')).rejects.toThrow();
      await expect
        .poll(async () => (await f.state().catch(() => undefined))?.id, { timeout: 15000 })
        .toBe(runId);
      expect(await f.receipts()).toEqual(receipts);
      expect(await read()).toMatchObject({ revision: latest, body: before });
      expect(turn).toBe(6);
      expect([outcome, (await f.state())?.taskOutcome]).toEqual(['partial', 'partial']);
    } finally {
      await f.close();
    }
  });
