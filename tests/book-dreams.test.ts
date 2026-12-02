import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { consolidateBookDreams } from '../electron/agent/book-dreams.js';
import {
  bookMemoryTools,
  readBookDreams,
  recallBookMemory,
  type BookRecall,
} from '../electron/agent/book-memory.js';
import { inputEstimate } from '../electron/agent/context-budget.js';
import { RunManager } from '../electron/agent/runs.js';
import { ScriptedProvider, type Script } from '../electron/agent/scripted.js';
import { projectReadResult } from '../electron/agent/tool-context.js';
import { Journal } from '../electron/journal.js';
import { WorkspaceService } from '../electron/workspace.js';

const answer = (text: string) => ({ role: 'assistant' as const, text, calls: [] });
const user = (request: Parameters<Script>[0]) => {
  const line = request.history[0];
  assert.equal(line?.role, 'user');
  return line.text;
};
const habit = '这段用动作来写吧，我不喜欢旁白直接解释人物在想什么。';
const note = '用动作或反应表现人物内心，少用旁白代为解释。';
const explicit = '全书使用第三人称限知视角。';
const correction = '情绪也可以用内心独白，但对峙场面仍尽量留白。';
const revised = '对峙场面少用旁白解释情绪，其他场景可以用内心独白。';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-dreams-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let failWrite = false;
  const workspace = new WorkspaceService({
    libraryRoot: join(root, 'library'),
    async beforeReplace(path) {
      if (failWrite && path.endsWith('memory.json')) throw new Error('fixture memory write failed');
    },
  });
  await workspace.init();
  const book = { title: '同名小说', summary: '雾松下挂着一盏灯。' };
  const { id: a } = await workspace.createBook(book);
  const { id: b } = await workspace.createBook(book);
  const restart = async () => {
    const runs = new RunManager(join(root, 'state'), new Journal(() => {}));
    await runs.init((id) => workspace.bookRoot(id));
    return runs;
  };
  const signal = new AbortController().signal;
  const memoryPath = join(workspace.bookRoot(a), '.fiction-writer', 'memory.json');
  return {
    workspace,
    a,
    b,
    restart,
    signal,
    memoryPath,
    failWrites: (value: boolean) => (failWrite = value),
    create(runs: RunManager, bookId: string) {
      return runs.create({ bookId, cwd: workspace.bookRoot(bookId) }, '测试对话');
    },
    dreams: () => readBookDreams(workspace, a, signal).then(({ dreams }) => dreams),
    run(runs: RunManager, provider: ScriptedProvider) {
      return consolidateBookDreams(workspace, runs, a, provider, signal);
    },
  };
}

async function chat(runs: RunManager, id: string, prompt: string, reply = '这次会按你的意思改。') {
  runs.start(id, prompt, async (ctx) => {
    await ctx.line({ role: 'tool', text: 'TOOL_OUTPUT_NOT_FOR_DREAMS' });
    await ctx.line({ role: 'status', text: 'STATUS_NOT_FOR_DREAMS' });
    await ctx.line({ role: 'assistant', text: reply });
  });
  await runs.wait(id);
  assert.equal(runs.get(id).run?.status, 'completed');
}

async function recall(runs: RunManager, workspace: WorkspaceService, bookId: string, sessionId: string) {
  const tool = bookMemoryTools(workspace, bookId).find(({ name }) => name === 'book_memory_recall')!;
  let result: BookRecall | undefined;
  runs.start(sessionId, '', async (ctx) => {
    result = (await tool.execute({ query: '' }, ctx)) as BookRecall;
  });
  await runs.wait(sessionId);
  assert.ok(result, runs.get(sessionId).run?.error);
  return result;
}

test('Dreams consolidates restored dialogue once, then merges new lines in the same book', async (t) => {
  const f = await fixture(t);
  let runs = await f.restart();
  const source = await f.create(runs, f.a);
  const other = await f.create(runs, f.b);
  await chat(runs, source.id, habit);
  await chat(runs, other.id, 'OTHER_BOOK_NOT_FOR_DREAMS');
  await recallBookMemory(f.workspace, f.a, { query: '雾松' });
  const indexed = JSON.parse(await readFile(f.memoryPath, 'utf8')).sources;
  runs = await f.restart();
  await f.run(
    runs,
    new ScriptedProvider([
      async (request) => {
        assert.equal(request.budgetPurpose, 'dreams');
        assert.deepEqual(request.tools, []);
        assert.match(request.system, /不必等作者说「记住」/);
        const text = user(request);
        assert.ok(text.includes(habit));
        assert.ok(text.includes('助手：这次会按你的意思改。'));
        assert.doesNotMatch(text, /OTHER_BOOK|TOOL_OUTPUT|STATUS_NOT/);
        // A concurrent explicit memory write is not overwritten by the dream update.
        await f.workspace.updateBookMemory(f.a, (source) => ({
          value: undefined,
          replacement: JSON.stringify({
            ...JSON.parse(source!),
            conventions: [{ id: 'explicit-rule', text: explicit }],
          }),
        }));
        return answer(JSON.stringify([note]));
      },
    ]),
  );
  const initial = await f.dreams();
  assert.deepEqual(initial, {
    notes: [note],
    through: { [source.id]: runs.get(source.id).messages.length },
  });
  assert.deepEqual(JSON.parse(await readFile(f.memoryPath, 'utf8')).sources, indexed);

  const reader = await f.create(runs, f.a);
  const recalled = await recall(runs, f.workspace, f.a, reader.id);
  assert.deepEqual(recalled.conventions, [{ id: 'explicit-rule', text: explicit }]);
  assert.deepEqual(recalled.dreamNotes, [note]);
  assert.equal((await recall(runs, f.workspace, f.b, other.id)).dreamNotes, undefined);
  assert.equal((await recallBookMemory(f.workspace, f.a, { query: '' })).dreamNotes, undefined);
  const projected = projectReadResult(
    'book_memory_recall',
    { ok: true, value: { ...recalled, dreamNotes: [note, '长'.repeat(1000)] } },
    180,
  );
  assert.ok(projected && projected.cost <= 180);
  assert.deepEqual((projected.value as BookRecall).dreamNotes, [note]);

  const modified = (await stat(f.memoryPath, { bigint: true })).mtimeNs;
  await f.run(runs, new ScriptedProvider([]));
  assert.equal((await stat(f.memoryPath, { bigint: true })).mtimeNs, modified);
  await chat(runs, source.id, correction);
  await f.run(
    runs,
    new ScriptedProvider([
      (request) => {
        const text = user(request);
        for (const expected of [note, explicit, correction]) assert.ok(text.includes(expected));
        assert.ok(!text.includes(habit));
        return answer(JSON.stringify([revised]));
      },
    ]),
  );
  assert.deepEqual((await f.dreams()).notes, [revised]);

  await chat(runs, source.id, '只把这一句改短。', '也许可以改成双线结局。');
  await f.run(runs, new ScriptedProvider([() => answer('null')]));
  assert.deepEqual(await f.dreams(), {
    notes: [revised],
    through: { [source.id]: runs.get(source.id).messages.length },
  });
  await f.run(runs, new ScriptedProvider([]));
});

test('failed consolidation or storage does not advance the dialogue cursor', async (t) => {
  const f = await fixture(t);
  const runs = await f.restart();
  const source = await f.create(runs, f.a);
  await chat(runs, source.id, habit);
  await f.run(runs, new ScriptedProvider([() => answer(JSON.stringify([note]))]));
  const before = await readFile(f.memoryPath, 'utf8');
  await chat(runs, source.id, correction);
  await assert.rejects(
    f.run(runs, new ScriptedProvider([() => answer('incomplete result')])),
    SyntaxError,
  );
  assert.equal(await readFile(f.memoryPath, 'utf8'), before);
  const merge = (request: Parameters<Script>[0]) => {
    assert.ok(user(request).includes(correction));
    return answer(JSON.stringify([revised]));
  };
  f.failWrites(true);
  await assert.rejects(f.run(runs, new ScriptedProvider([merge])), /fixture memory write failed/);
  assert.equal(await readFile(f.memoryPath, 'utf8'), before);
  f.failWrites(false);
  await f.run(runs, new ScriptedProvider([merge]));
  assert.deepEqual(await f.dreams(), {
    notes: [revised],
    through: { [source.id]: runs.get(source.id).messages.length },
  });
});

test('oversized dialogue is excerpted and the next unsent message remains unread', async (t) => {
  const f = await fixture(t);
  const runs = await f.restart();
  const source = await f.create(runs, f.a);
  const filler = '稿件内的「长段」包含引号和换行。\n'.repeat(2000);
  await chat(runs, source.id, `AUTHOR_START ${filler} AUTHOR_END`, `ASSISTANT_START ${filler}`);
  const inputTokenBudget = 1300;
  const batch = (expected: string, deferred: string) =>
    Object.assign(
      new ScriptedProvider([
        (request) => {
          assert.ok(inputEstimate(request.system, request.history, request.tools) <= inputTokenBudget);
          assert.ok(user(request).includes(expected));
          assert.ok(!user(request).includes(deferred));
          assert.ok(user(request).includes('[…]'));
          return answer('null');
        },
      ]),
      { inputTokenBudget },
    );
  await f.run(runs, batch('AUTHOR_START', 'ASSISTANT_START'));
  assert.deepEqual((await f.dreams()).through, { [source.id]: 1 });
  await f.run(runs, batch('ASSISTANT_START', 'AUTHOR_START'));
  assert.deepEqual((await f.dreams()).through, { [source.id]: runs.get(source.id).messages.length });
});
