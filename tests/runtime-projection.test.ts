import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Journal, type Event } from '../electron/journal.js';
import { Gate } from '../electron/agent/scripted.js';
import { RunManager, type RunContext } from '../electron/agent/runs.js';
import { DocumentBusyError, DocumentOccupancy } from '../electron/document-occupancy.js';
import { EditReviewStore } from '../electron/edit-review.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { RuntimeQuery, RuntimeScope } from '../shared/contracts.js';
import {
  mergeRuntime,
  projectSnapshot,
  runtimeProtocol,
  type ProjectedRuntime,
} from '../shared/runtime-projection.js';

const bookId = 'fixture-A';
const list: RuntimeQuery = { scope: 'panel', bookId, protocol: runtimeProtocol };
const chapter: RuntimeQuery = { scope: 'book', bookId, chapterId: 'one', protocol: runtimeProtocol };

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'runtime-views-'));
  const pushes: Event[] = [];
  const journal = new Journal((event) => pushes.push(event));
  const runs = new RunManager(root, journal);
  await runs.init();
  t.after(async () => {
    await runs.stopAll();
    await rm(root, { recursive: true, force: true });
  });
  const create = (id = bookId) => runs.create({ bookId: id, cwd: join(root, id) }, '新会话');
  return { root, runs, create, journal, pushes };
}

async function stream(runs: RunManager, id: string, prompt = '新会话') {
  const started = Promise.withResolvers<RunContext>();
  const gate = new Gate();
  runs.start(id, prompt, (ctx) => {
    started.resolve(ctx);
    return gate.wait(ctx.signal);
  });
  return {
    ctx: await started.promise,
    finish: async () => {
      gate.release();
      await runs.wait(id);
    },
  };
}

function compare(runs: RunManager, scope: RuntimeScope, current: ProjectedRuntime) {
  const reference = projectSnapshot(runs.snapshot(scope.bookId), scope);
  assert.equal(current.cursor, reference.cursor);
  assert.deepEqual(
    current.sessions.map(({ generation: _, ...row }) => row),
    reference.sessions,
  );
}

function subscription(runs: RunManager, query: RuntimeQuery) {
  const initial = mergeRuntime(undefined, runs.project(query));
  assert.ok(initial);
  let view = initial;
  return () => {
    const response = runs.project({ ...query, base: view.version });
    assert.equal(response.base, view.version, 'unexpected baseline');
    const next = mergeRuntime(view, response);
    assert.ok(next);
    assert.equal(mergeRuntime(next, response)?.sessions, next.sessions, 'duplicate delta');
    compare(runs, query, next);
    view = next;
    return next;
  };
}

test('summary, selected conversation and two previews follow one execution at every boundary', async (t) => {
  const { runs, create, pushes } = await fixture(t);
  const summaries = subscription(runs, list);
  const first = await create(),
    second = await create(),
    other = await create('fixture-B');
  assert.equal(summaries().sessions[0].hasAuthorMessage, false);
  const selected = subscription(runs, { ...list, sessionId: first.id });
  const one = subscription(runs, chapter);
  const two = subscription(runs, { ...chapter, chapterId: 'two' });
  const check = () => [summaries(), selected(), one(), two()];
  const secondRun = await stream(runs, second.id, '第二条');
  const a = await stream(runs, first.id);
  const b = await stream(runs, other.id, '另一书');
  const before = check();
  assert.deepEqual(
    before[0].sessions.map((row) => row.hasAuthorMessage),
    [true, true],
  );
  assert.deepEqual(
    before[0].sessions.map((row) => row.session.label),
    ['新会话', '第二条'],
  );
  assert.equal(before[0].sessions[0].messages.length, 0);
  assert.equal(before[1].sessions[1].messages.length, 0);
  assert.equal(runs.project({ ...list, bookId: null }).sessions?.length, 0);
  b.ctx.text('不属于当前作品');
  secondRun.ctx.text('不属于所选会话');
  const unchanged = check();
  for (const [index, view] of unchanged.entries()) assert.equal(view.sessions, before[index].sessions);
  const preview = (content: string, base = 'base') => ({ bookId, chapterId: 'one', content, base });
  secondRun.ctx.preview({ ...preview('第二章'), chapterId: 'two' });
  a.ctx.preview(preview('开头\n结尾'));
  a.ctx.text('旧流');
  check();
  const messages = selected().sessions[0].messages;
  a.ctx.resetText!();
  a.ctx.text('新');
  a.ctx.text('流');
  a.ctx.progress({ step: 'fixture', done: 1, total: 2 });
  a.ctx.taskOutcome!('partial');
  a.ctx.preview(preview('开头\n😄新增\n结尾'));
  const live = check();
  assert.equal(live[1].sessions[0].messages, messages);
  assert.equal(live[2].sessions[0].run?.preview?.content, '开头\n😄新增\n结尾');
  a.ctx.preview(preview('开头\n😁新增\n结尾'));
  check();
  a.ctx.preview(undefined);
  a.ctx.preview(preview('另一基线', 'second-base'));
  check();
  a.ctx.preview({ ...preview('转到第三章'), chapterId: 'three' });
  check();
  for (let i = 0; i < 2; i++) {
    await a.ctx.line({ role: 'tool', text: '内容相同的两个工具记录' });
    check();
  }
  await a.ctx.line({ role: 'assistant', text: '新流' });
  check();
  await a.finish();
  await runs.stop(second.id);
  await b.finish();
  const terminal = check();
  assert.equal(terminal[1].sessions[0].messages.length, 4);
  assert.equal(terminal[1].sessions[0].streaming, '');
  assert.equal(terminal[2].sessions.length, 0);
  assert.equal(terminal[0].sessions[1].run?.status, 'cancelled');
  assert.equal(terminal[0].sessions[0].run?.taskOutcome, 'partial');
  const next = await stream(runs, first.id, '下一轮');
  next.ctx.text('当前轮');
  a.ctx.text('旧回调');
  a.ctx.resetText!();
  a.ctx.preview(preview('旧预览'));
  assert.equal(check()[1].sessions[0].streaming, '当前轮');
  await runs.remove(first.id);
  await runs.remove(second.id);
  const deleted = check();
  assert.equal(deleted[0].sessions.length, 0);
  assert.equal(deleted[2].sessions.length, 0);
  assert.equal(pushes.at(-1)?.kind, 'remove');
  assert.equal(pushes.at(-1)?.bookId, bookId);
  assert.equal(JSON.stringify(pushes).includes('新流'), false);
  assert.equal(
    JSON.stringify(runs.project({ ...list, sessionId: first.id, base: 0 })).includes('新流'),
    false,
  );
});

test('a delayed history can be followed through completion without duplicating a line', async (t) => {
  const { runs, create } = await fixture(t);
  const { id } = await create();
  const selected = { ...list, sessionId: id };
  const run = await stream(runs, id);
  const old = mergeRuntime(undefined, runs.project(selected))!;
  await run.ctx.line({ role: 'tool', text: '相同' });
  run.ctx.text('正在输出');
  const held = runs.project(selected);
  await run.ctx.line({ role: 'tool', text: '相同' });
  await run.ctx.line({ role: 'assistant', text: '正在输出' });
  await run.finish();
  const history = mergeRuntime(undefined, held)!;
  assert.equal(history.sessions[0].messages.length, 2);
  assert.equal(history.sessions[0].streaming, '正在输出');
  const overlap = runs.project({ ...selected, base: old.version });
  assert.equal(mergeRuntime(history, overlap), undefined);
  const update = runs.project({ ...selected, base: history.version });
  const current = mergeRuntime(history, update)!;
  compare(runs, selected, current);
  assert.deepEqual(
    current.sessions[0].messages.map((line) => line.text),
    ['新会话', '相同', '相同', '正在输出'],
  );
  assert.equal(mergeRuntime(current, held), current);
  assert.equal(mergeRuntime(current, overlap)?.sessions, current.sessions);
  assert.equal(mergeRuntime(history, { ...update, workerId: 'other' }), undefined);
  assert.equal(mergeRuntime(history, { ...update, sessionId: 'other' }), undefined);
  assert.equal(mergeRuntime(history, { ...update, protocol: 0 }), undefined);
  assert.throws(() => runs.project({ ...selected, protocol: 0 }));
  assert.equal(mergeRuntime(history, { ...update, changes: update.changes!.slice(1) }), undefined);
  assert.equal(mergeRuntime(history, { ...update, changes: [...update.changes!].reverse() }), undefined);
  const corrupt = structuredClone(update);
  corrupt.changes![1].generation++;
  assert.equal(mergeRuntime(history, corrupt), undefined);
  assert.equal(history.sessions[0].messages.length, 2);
  const terminal = runs.project(selected);
  await runs.remove(id);
  const removed = mergeRuntime(current, runs.project({ ...selected, base: current.version }))!;
  assert.equal(removed.sessions.length, 0);
  assert.equal(mergeRuntime(removed, terminal), removed);
});

test('eviction forces a fresh affected view, leaving unrelated histories and the Journal independent', async (t) => {
  const { runs, create, journal } = await fixture(t);
  const a = await create(),
    b = await create();
  const selected = { ...list, sessionId: a.id };
  const idle = subscription(runs, { ...list, sessionId: b.id });
  const run = await stream(runs, a.id);
  const before = idle();
  const old = runs.project(selected);
  for (let i = 0; i < 513; i++) run.ctx.text('段');
  assert.equal(journal.after(old.cursor), null);
  const fresh = runs.project({ ...selected, base: old.version });
  assert.equal(fresh.base, undefined);
  assert.equal(fresh.sessions?.[0].streaming.length, 513);
  assert.equal(idle().sessions, before.sessions);
  run.ctx.text('x'.repeat(2 * 1024 * 1024));
  const oversize = runs.project({ ...selected, base: fresh.version });
  assert.equal(oversize.base, undefined);
  assert.equal(oversize.sessions?.[0].streaming.length, 513 + 2 * 1024 * 1024);
  assert.equal(idle().sessions, before.sessions);
  run.ctx.resetText!();
  const accessible = runs.project({ ...selected, base: oversize.version });
  assert.equal(accessible.base, oversize.version);
  await run.finish();
  const stable = idle();
  const other = await create('fixture-other');
  const noisy = await stream(runs, other.id);
  for (let i = 0; i < 520; i++) noisy.ctx.text('另一书');
  await noisy.finish();
  assert.equal(idle().sessions, stable.sessions);
});

test('stopping clears the matching preview before managed work has finished draining', async (t) => {
  const { runs, create } = await fixture(t);
  const session = await create();
  const started = Promise.withResolvers<RunContext>();
  const drain = Promise.withResolvers<void>();
  runs.start(session.id, '输入', async (ctx) => {
    started.resolve(ctx);
    await drain.promise;
  });
  const ctx = await started.promise;
  const active = subscription(runs, chapter);
  const preview = { bookId, chapterId: 'one', base: 'version', content: '预览' };
  ctx.preview(preview);
  const visible = active();
  const stopping = runs.stop(session.id);
  ctx.preview({ ...preview, content: '迟到' });
  const paused = active();
  drain.resolve();
  await stopping;
  assert.equal(visible.sessions[0].run?.preview?.content, '预览');
  assert.equal(paused.sessions[0].run?.preview, undefined);
  assert.equal(active().sessions.length, 0);
});

test('a paused terminal append cannot expose success or a speculative proposal in either protocol', async (t) => {
  const { runs, create } = await fixture(t);
  const { id } = await create();
  const selected = { ...list, sessionId: id };
  const observe = subscription(runs, selected);
  const run = await stream(runs, id);
  run.ctx.text('未落盘的方案');
  run.ctx.stageEditProposal!(
    {
      summary: '测试提案',
      assets: [],
      passages: [{ id: 'one', chapterId: 'chapter', stage: 'addition', note: '补写' }],
    },
    { placement: '0'.repeat(64), existingAssets: {} },
  );
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const io = runs as unknown as { append: () => Promise<void> };
  const injected = t.mock.method(io, 'append', async () => {
    entered.resolve();
    await release.promise;
    throw new Error('synthetic append failure');
  });
  const finishing = run.finish();
  await entered.promise;
  const during = observe();
  const raw = runs.snapshot(bookId);
  const fresh = runs.project(selected);
  release.resolve();
  await finishing;
  injected.mock.restore();
  for (const row of [during.sessions[0], raw.sessions[0], fresh.sessions![0]]) {
    assert.equal(row.run?.status, 'running');
    assert.equal(row.messages.length, 1);
    assert.equal(row.streaming, '未落盘的方案');
  }
  const failed = observe();
  assert.equal(failed.sessions[0].run?.status, 'failed');
  assert.equal(failed.sessions[0].messages.length, 1);
  assert.equal(failed.sessions[0].streaming, '');
  const next = await stream(runs, id, '明确重试');
  next.ctx.stageEditProposal!(
    {
      summary: '正式方案',
      assets: [],
      passages: [{ id: 'one', chapterId: 'chapter', stage: 'addition', note: '补写' }],
    },
    { placement: '1'.repeat(64), existingAssets: {} },
  );
  const before = observe();
  await next.finish();
  const published = runs.project({ ...selected, base: before.version });
  assert.equal(published.changes?.length, 1);
  const settled = observe();
  assert.equal(settled.sessions[0].run?.status, 'completed');
  assert.match(settled.sessions[0].messages.at(-1)!.text, /正式方案/);
});

test('batch recovery yields and aborts before publishing a half-read history', async (t) => {
  const { root, create } = await fixture(t);
  const session = await create();
  const file = join(root, 'sessions', session.id + '.jsonl');
  const row = JSON.stringify({
    session,
    line: { role: 'user', text: '已保存' },
    run: { id: 'last', status: 'running' },
  });
  await writeFile(file, (row + '\n').repeat(4096) + '{"session":');
  const interrupted = new RunManager(root, new Journal(() => {}));
  const signal = new AbortController();
  const parse = JSON.parse;
  let parsed = 0;
  const reading = t.mock.method(JSON, 'parse', (...args: Parameters<typeof parse>) => {
    if (args[0] === row && ++parsed === 1) setImmediate(() => signal.abort());
    return parse(...args);
  });
  await assert.rejects(interrupted.init(undefined, signal.signal), { name: 'AbortError' });
  assert.ok(parsed > 0 && parsed <= 128);
  assert.deepEqual(interrupted.snapshot().sessions, []);
  reading.mock.restore();
  const restored = new RunManager(root, new Journal(() => {}));
  await restored.init();
  const view = restored.project({ ...list, sessionId: session.id });
  assert.equal(view.sessions?.[0].messages.length, 4096);
  assert.equal(view.sessions?.[0].session.label, '已保存');
  assert.equal(view.sessions?.[0].hasAuthorMessage, true);
  assert.equal(view.sessions?.[0].run?.status, 'interrupted');
});

test('a damaged history keeps pending reviews and claims until ownership can be retried', async (t) => {
  const { root, create, runs } = await fixture(t);
  const initial = new EditReviewStore(root);
  await initial.init();
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library'), review: initial });
  await workspace.init();
  const { id } = await workspace.createBook({ title: '测试作品', summary: '恢复' });
  const target = { bookId: id, cwd: workspace.bookRoot(id) };
  const session = await runs.create(target, '已保存会话');
  const empty = await create();
  const keep = await create();
  const run = { bookId: id, sessionId: session.id, runId: 'recorded' };
  const outline = { type: 'outline', id: 'outline' } as const;
  const before = await workspace.readDocument(id, outline);
  const change = await workspace.writeChanges(
    id,
    [{ ...before, expect: before.revision, body: '正式改动' }],
    undefined,
    [],
    undefined,
    false,
    undefined,
    { origin: { ...run, callId: 'authored' } },
  );
  assert.equal(change.error, undefined);
  const file = join(runs.directory, session.id + '.jsonl');
  const original = await readFile(file, 'utf8');
  const broken = '{"session":{}}\n{"session":';
  await writeFile(file, broken);
  await writeFile(join(runs.directory, empty.id + '.jsonl'), '');
  const occupancy = new DocumentOccupancy();
  const reviews = new EditReviewStore(root, undefined, occupancy);
  const restored = new RunManager(root, new Journal(() => {}), undefined, {
    cancelDecisions: async () => {},
    clearReviews: (sessionId) => reviews.removeSession(sessionId),
  });
  await restored.init();
  assert.deepEqual(
    restored.snapshot().sessions.map((row) => row.session.id),
    [keep.id],
  );
  assert.equal(restored.mayOwnReview(bookId, empty.id), false);
  await reviews.init();
  await reviews.pruneSessions(({ bookId, sessionId }) => restored.mayOwnReview(bookId, sessionId));
  await reviews.recover(workspace);
  assert.equal(reviews.snapshot(run).runs[0]?.pending, 1);
  assert.throws(() => occupancy.reserve(id, 'other', [outline]), DocumentBusyError);
  let removed = 0;
  const purge = () =>
    restored.removeTarget(target, async () => {
      removed++;
    });
  await assert.rejects(purge(), { feedback: { id: 'bookDeleteHistoryUnreadable' } });
  assert.equal(removed, 0);
  assert.equal(await readFile(file, 'utf8'), broken);
  assert.equal(reviews.snapshot(run).runs[0]?.pending, 1);
  await writeFile(file, original + '{"session":');
  await purge();
  assert.equal(removed, 1);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  assert.deepEqual(reviews.snapshot(run).runs, []);
  occupancy.reserve(id, 'other', [outline])();
  assert.equal(restored.get(keep.id).session.id, keep.id);
});
