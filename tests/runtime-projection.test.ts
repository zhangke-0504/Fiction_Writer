import { randomUUID } from 'node:crypto';
import { callRef } from '../electron/agent/tool-receipts.js';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Journal, type Event } from '../electron/journal.js';
import { Gate } from '../electron/agent/scripted.js';
import { SessionRepository } from '../electron/agent/session-repository.js';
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
  const injected = t.mock.method(SessionRepository.prototype, 'append', async () => {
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

const malformedWindowsPaths =
  process.platform === 'win32'
    ? ['C:/work/bo?k', '//server/share/bo*k', 'C:/work/D:/book', 'C:/bad?/../book']
    : [];
const brokenDirectories = [
  undefined,
  '',
  '   ',
  'relative',
  ...(process.platform === 'win32' ? ['C:relative', '/relative', '\\relative', '//host'] : []),
  ...malformedWindowsPaths,
].map((cwd) => ({ cwd }));
for (const fault of [
  'valid',
  'interleaved',
  'tail',
  'mixed',
  '',
  '   ',
  'bad book id',
  'NuL',
  ...brokenDirectories,
] as const)
  test(
    'history keeps pending reviews and claims across recovery: ' + JSON.stringify(fault),
    async (t) => {
      const { root, create, runs } = await fixture(t);
      const initial = new EditReviewStore(root);
      await initial.init();
      const workspace = new WorkspaceService({ libraryRoot: join(root, 'library'), review: initial });
      await workspace.init();
      const { id } = await workspace.createBook({ title: '测试作品', summary: '恢复' });
      const target = { bookId: id, cwd: workspace.bookRoot(id) };
      const session = await runs.create(target, '已保存会话');
      const { id: other } = await workspace.createBook({ title: '另一本', summary: '独立' });
      runs.start(session.id, '只属于原书', async () => {});
      await runs.wait(session.id);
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
      const ordinary = await runs.create({ cwd: join(root, 'ordinary') }, 'directory');
      const invalid = (bookId: string | undefined, cwd: string | undefined = session.cwd) =>
        JSON.stringify({
          session: { ...session, bookId, cwd, missing: true },
          line: { role: 'user', text: 'invalid' },
        }) + '\n';
      const known = fault === 'valid' || fault === 'interleaved';
      let history: string;
      switch (fault) {
        case 'valid':
          history = original;
          break;
        case 'interleaved':
          history =
            invalid('NuL') +
            original.replace(
              '\n',
              '\n' +
                invalid('bad book id') +
                ['relative', ...malformedWindowsPaths].map((cwd) => invalid(undefined, cwd)).join(''),
            ) +
            invalid(' ');
          break;
        case 'tail':
          history = '{"session":{}}\n{"session":';
          break;
        case 'mixed':
          history =
            original +
            JSON.stringify({ session: { ...session, bookId: other, cwd: workspace.bookRoot(other) } }) +
            '\n';
          break;
        default:
          history =
            typeof fault === 'string'
              ? invalid(fault)
              : JSON.stringify({ session: { ...session, bookId: undefined, cwd: fault.cwd } }) + '\n';
      }
      assert.equal(initial.snapshot(run).runs[0].pending, 1);
      await writeFile(file, history);
      await writeFile(join(runs.directory, empty.id + '.jsonl'), '');
      const occupancy = new DocumentOccupancy();
      const reviews = new EditReviewStore(root, undefined, occupancy);
      const journal = new Journal(() => {});
      const restored = new RunManager(root, journal, undefined, {
        cancelDecisions: async () => {},
        clearReviews: (sessionId) => reviews.removeSession(sessionId),
      });
      await restored.init((book) => workspace.bookRoot(book));
      assert.equal(restored.mayOwnReview(bookId, empty.id), false);
      await reviews.init();
      await reviews.pruneSessions(({ bookId, sessionId }) => restored.mayOwnReview(bookId, sessionId));
      await reviews.recover(workspace);
      let busy = false;
      try {
        occupancy.reserve(id, 'other', [outline])();
      } catch (e) {
        assert.ok(e instanceof DocumentBusyError);
        busy = true;
      }
      const persisted = new EditReviewStore(root);
      await persisted.init();
      assert.deepEqual(
        {
          published: restored.snapshot().sessions.some((row) => row.session.id === session.id),
          mayOwn: restored.mayOwnReview(id, session.id),
          pending: reviews.snapshot(run).runs[0]?.pending ?? 0,
          persisted: persisted.snapshot(run).runs[0]?.pending ?? 0,
          busy,
        },
        { published: known, mayOwn: true, pending: 1, persisted: 1, busy: true },
      );
      assert.deepEqual(
        restored
          .snapshot()
          .sessions.map((row) => row.session.id)
          .sort(),
        [keep.id, ordinary.id, ...(known ? [session.id] : [])].sort(),
      );
      assert.equal(restored.get(ordinary.id).session.bookId, undefined);
      assert.equal(await readFile(file, 'utf8'), history);
      if (known) {
        assert.deepEqual(
          restored.get(session.id).messages.map((row) => row.text),
          ['只属于原书'],
        );
        assert.equal(restored.get(session.id).session.missing, undefined);
        return;
      }
      let removed = 0;
      const purge = () =>
        restored.removeTarget(target, async () => {
          removed++;
        });
      await assert.rejects(purge(), { feedback: { id: 'bookDeleteHistoryUnreadable' } });
      assert.equal(removed, 0);
      assert.equal(await readFile(file, 'utf8'), history);
      assert.equal(reviews.snapshot(run).runs[0]?.pending, 1);
      const query = { ...list, bookId: id, sessionId: session.id };
      const beforeRetry = restored.project(query);
      assert.deepEqual(beforeRetry.sessions, []);
      const repaired = original + '{"session":';
      await writeFile(file, repaired);
      await restored.removeTarget({ bookId: other, cwd: workspace.bookRoot(other) }, async () => {});
      const fresh = restored.project({ ...query, base: beforeRetry.version });
      assert.equal(fresh.base, undefined);
      assert.deepEqual(
        fresh.sessions?.map((row) => row.session.id),
        [session.id],
      );
      assert.equal(
        journal
          .after(0)
          ?.filter((event) => event.type === 'runtime-change' && event.sessionId === session.id).length,
        1,
      );
      assert.equal(await readFile(file, 'utf8'), repaired);
      assert.throws(() => occupancy.reserve(id, 'other', [outline]), DocumentBusyError);
      assert.equal(restored.snapshot(other).sessions.length, 0);
      assert.deepEqual(
        restored.snapshot(id).sessions.map((row) => row.messages[0].text),
        ['只属于原书'],
      );
      assert.equal(reviews.snapshot(run).runs[0]?.pending, 1);
      await purge();
      assert.equal(removed, 1);
      await assert.rejects(readFile(file), { code: 'ENOENT' });
      assert.deepEqual(reviews.snapshot(run).runs, []);
      occupancy.reserve(id, 'other', [outline])();
      assert.equal(restored.get(keep.id).session.id, keep.id);
    },
  );

test('confirmed records fold identically after restart without replay or transcript rewrite', async (t) => {
  const { root, runs, create } = await fixture(t);
  const session = await create();
  const { id } = session;
  const attachment = { id: randomUUID(), name: 'reference', path: join(root, 'not-opened') };
  const revision = 'a'.repeat(64);
  runs.start(
    id,
    'initial',
    async (ctx) => {
      await ctx.saveBookWorkNote!({ summary: 'note', authorLine: 0 });
      await ctx.saveNovelTask({
        originalLine: 0,
        chapterIds: ['one'],
        knownCatalog: ['one'],
        pendingReferences: [],
      });
      ctx.stageEditProposal!(
        {
          summary: 'plan',
          assets: [],
          passages: [{ id: 'one', chapterId: 'chapter', stage: 'addition', note: 'add' }],
        },
        { placement: revision, existingAssets: {} },
      );
    },
    undefined,
    undefined,
    undefined,
    [attachment],
  );
  await runs.wait(id);
  assert.equal(runs.get(id).run?.status, 'completed');
  runs.start(id, 'approved', async (ctx) => {
    await ctx.history!.save({ through: 2, summary: 'earlier', source: 'excerpt' });
    await ctx.recordEditCommit!(ctx.bookEdit!.proposal.id, {
      target: 'passage/one',
      revisions: { 'chapter/chapter': revision },
      anchor: revision,
    });
    for (let i = 0; i < 35; i++)
      await ctx.recordTool!({
        runId: ctx.id,
        round: i + 1,
        callRef: callRef('call' + i),
        outcome: 'ok',
        commits: [],
        commitCount: 0,
        tool: i ? 'read_file' : 'book_humanize_chapter',
        ...(!i && { unchangedHumanization: { id: 'one', revision } }),
      });
  });
  await runs.wait(id);
  assert.equal(runs.get(id).run?.status, 'completed', runs.get(id).run?.error ?? 'Run did not complete');
  const before = runs.get(id);
  const file = join(runs.directory, id + '.jsonl');
  const raw = await readFile(file, 'utf8');
  const bad = JSON.stringify({
    session: before.session,
    toolReceipt: {
      runId: randomUUID(),
      round: 99,
      callRef: callRef('wrong'),
      outcome: 'ok',
      commits: [],
      commitCount: 0,
      tool: 'read_file',
    },
    editCommit: {
      proposalId: randomUUID(),
      commit: { target: 'passage/one', revisions: { 'chapter/chapter': revision }, anchor: revision },
    },
  });
  const readState = (ctx: RunContext) => ({
    checkpoint: ctx.history?.checkpoint,
    receipts: ctx.history?.receipts,
    stamp: ctx.humanization?.('one'),
    note: ctx.bookWorkNote,
    task: ctx.continuation,
    edit: ctx.bookEdit,
    lines: ctx.history?.lines,
  });
  let live: ReturnType<typeof readState> | undefined;
  runs.start(id, 'inspect', async (ctx) => {
    live = readState(ctx);
  });
  await runs.wait(id);
  assert.equal(live?.receipts?.length, 32);
  assert.equal(live?.stamp?.revision, revision);
  assert.equal(live?.edit?.commits.length, 1);
  // Reopen a separate copy at the same message boundary, without the inspection Run.
  const copy = join(root, 'copy');
  const restored = new RunManager(copy, new Journal(() => {}));
  await mkdir(restored.directory, { recursive: true });
  const other = join(restored.directory, id + '.jsonl');
  const damaged =
    raw +
    bad +
    '\n' +
    JSON.stringify({
      session: { ...session, id: randomUUID() },
      line: { role: 'user', text: 'other' },
    }) +
    '\n{"session":';
  await writeFile(other, damaged);
  await restored.init();
  assert.deepEqual(restored.get(id), JSON.parse(JSON.stringify(before)));
  assert.deepEqual(restored.attachment(id, attachment.id), attachment);
  assert.equal(await readFile(other, 'utf8'), damaged);
  restored.start(id, 'inspect', async (ctx) => {
    assert.deepEqual(readState(ctx), live);
    await ctx.saveNovelTask(null);
  });
  await restored.wait(id);
  assert.equal(
    restored.get(id).run?.status,
    'completed',
    restored.get(id).run?.error ?? 'Run did not complete',
  );
  const again = new RunManager(copy, new Journal(() => {}));
  await again.init();
  again.start(id, 'discuss', async (ctx) => {
    assert.equal(ctx.continuation, undefined);
  });
  await again.wait(id);
  assert.equal(again.get(id).run?.status, 'completed');
});

test('a delayed JSONL reader cannot reinstall a removed Session', async (t) => {
  const { runs, create } = await fixture(t);
  const session = await create();
  const path = join(runs.directory, session.id + '.jsonl');
  const row = JSON.stringify({ session, line: { role: 'user', text: 'repeat' } });
  await writeFile(path, (row + '\n').repeat(400));
  let installed = 0,
    removal: Promise<void> | undefined;
  const repository = new SessionRepository(
    runs.directory,
    () => {},
    () => installed++,
  );
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (...args: Parameters<typeof parse>) => {
    if (args[0] === row) removal ??= repository.remove(session.id);
    return parse(...args);
  });
  await repository.init();
  assert.ok(removal);
  await removal;
  assert.equal(installed, 0);
  await assert.rejects(repository.append({ session }), { code: 'ENOENT' });
  await assert.rejects(readFile(path), { code: 'ENOENT' });
});

test('late callbacks cannot append, reopen a deleted history or stop the next Run', async (t) => {
  const { runs, create, pushes } = await fixture(t);
  const { id } = await create();
  const old = await stream(runs, id, 'first');
  await old.finish();
  const path = join(runs.directory, id + '.jsonl');
  async function late() {
    const { ctx } = old;
    ctx.text('late');
    ctx.resetText?.();
    ctx.preview({ bookId, chapterId: 'one', content: 'late', base: 'a' });
    ctx.taskOutcome?.('fulfilled');
    ctx.progress({ step: 'late', done: 1, total: 1 });
    await ctx.line({ role: 'assistant', text: 'late' });
    await ctx.saveBookWorkNote!({ authorLine: 0, summary: 'late' });
    await ctx.recordTool!({
      runId: ctx.id,
      round: 1,
      callRef: callRef('late'),
      tool: 'read_file',
      outcome: 'ok',
      commitCount: 0,
      commits: [],
    });
    await ctx.saveNovelTask(null);
    ctx.uncertainStop?.('late');
  }
  const next = await stream(runs, id, 'second');
  next.ctx.text('active');
  const snapshot = runs.snapshot();
  const raw = await readFile(path, 'utf8');
  const count = pushes.length;
  await late();
  assert.equal(pushes.length, count);
  assert.deepEqual(runs.snapshot(), snapshot);
  assert.equal(await readFile(path, 'utf8'), raw);
  await next.finish();
  assert.equal(runs.get(id).run?.status, 'completed');
  await runs.remove(id);
  await late();
  assert.deepEqual(runs.snapshot().sessions, []);
  await assert.rejects(readFile(path), { code: 'ENOENT' });
});

test('recovery keeps book moves and equivalent paths, but never rebinds a directory or changes session kind', async (t) => {
  const { root, create, runs, journal } = await fixture(t);
  const book = await create();
  const cwd = join(root, 'ordinary');
  const moved = await runs.create({ cwd }, 'moved');
  const same = await runs.create({ cwd }, 'same');
  const changed = await create();
  for (const [session, next] of [
    [book, { cwd: join(root, 'older') }],
    [same, { cwd: join(root, 'other') + '/../ordinary' }],
    [moved, { cwd: join(root, 'other') }],
    [changed, { bookId: undefined }],
  ] as const) {
    const file = join(runs.directory, session.id + '.jsonl');
    await writeFile(
      file,
      (await readFile(file, 'utf8')) + JSON.stringify({ session: { ...session, ...next } }),
    );
  }
  const restored = new RunManager(root, journal);
  await restored.init(() => join(root, 'current'));
  assert.deepEqual(
    restored
      .snapshot()
      .sessions.map((row) => row.session.id)
      .sort(),
    [book.id, same.id].sort(),
  );
  assert.equal(restored.get(book.id).session.cwd, join(root, 'current'));
  assert.ok(restored.mayOwnReview(bookId, changed.id));
});

test('invalid JSON values cannot move author references, hide interruptions or break another session', async (t) => {
  const { root, runs, create, journal } = await fixture(t);
  const s = await create(),
    other = await create();
  const file = join(runs.directory, s.id + '.jsonl');
  const attachment = { id: randomUUID(), name: 'note', path: join(root, 'unused') };
  const line = { role: 'user', text: 'author', attachments: [attachment] };
  const runId = randomUUID();
  const raw =
    [
      { run: { id: runId, status: 'running' } },
      { line: { role: 'user' } },
      { line: { role: 'unsupported', text: 'noise' } },
      { line },
      { bookWorkNote: { authorLine: 0, summary: 'saved' } },
      { run: {}, line: { role: 'assistant', text: 'not confirmed' } },
    ]
      .map((entry) => JSON.stringify({ session: s, ...entry }))
      .join('\n') + '\n{"session":';
  await writeFile(file, raw);
  const restored = new RunManager(root, journal);
  await restored.init();
  assert.equal(restored.get(other.id).session.id, other.id);
  const view = restored.get(s.id);
  assert.deepEqual(view.messages, [line]);
  assert.equal(view.session.label, 'author');
  assert.equal(view.run?.id, runId);
  assert.equal(view.run?.status, 'interrupted');
  assert.equal(await readFile(file, 'utf8'), raw);
  restored.start(s.id, 'inspect', async (ctx) => {
    assert.equal(ctx.bookWorkNote?.summary, 'saved');
  });
  await restored.wait(s.id);
  assert.equal(restored.get(s.id).run?.status, 'completed');
});

for (const exiting of [false, true])
  for (const timing of ['before', 'during', 'after', 'failed', 'uncertain'] as const) {
    test('terminal append boundary: ' + (exiting ? 'exit' : 'stop') + ' ' + timing, async (t) => {
      const { root, journal, runs, create } = await fixture(t);
      const { id } = await create();
      const trace = await stream(runs, id);
      trace.ctx.stageEditProposal!(
        {
          summary: '终态方案',
          assets: [],
          passages: [{ id: 'one', chapterId: 'chapter', stage: 'addition', note: '补写' }],
        },
        { placement: '0'.repeat(64), existingAssets: {} },
      );
      const entered = Promise.withResolvers<void>(),
        release = Promise.withResolvers<void>();
      const append = SessionRepository.prototype.append;
      let attempts = 0;
      t.mock.method(
        SessionRepository.prototype,
        'append',
        async function (this: SessionRepository, entry: Parameters<typeof append>[0]) {
          attempts++;
          entered.resolve();
          await release.promise;
          if (timing === 'failed') throw Error('fixture terminal failure');
          await append.call(this, entry);
        },
      );
      const stop = () => (exiting ? runs.stopAll() : runs.stop(id));
      const before = timing === 'before' || timing === 'uncertain';
      if (timing === 'uncertain') trace.ctx.uncertainStop!('fixture command still active');
      let stopping: Promise<void> | undefined;
      if (before) {
        stopping = stop();
        if (timing === 'uncertain' && !exiting)
          stopping = assert.rejects(stopping, { diagnosticReason: 'termination_uncertain' });
      }
      const finish = trace.finish();
      try {
        await Promise.race([entered.promise, finish.then(() => assert.fail('no terminal append'))]);
        if (timing === 'during' || timing === 'failed') stopping = stop();
        assert.equal(runs.get(id).run?.status, 'running');
        assert.equal(runs.get(id).messages.length, 1);
        assert.throws(() => runs.start(id, 'not yet', async () => {}));
      } finally {
        release.resolve();
        await Promise.all([finish, stopping]);
      }
      if (timing === 'after') await stop();
      const expected =
        timing === 'uncertain' || timing === 'failed'
          ? 'failed'
          : before
            ? exiting
              ? 'interrupted'
              : 'cancelled'
            : 'completed';
      assert.equal(attempts, 1);
      const live = runs.get(id);
      assert.equal(live.run?.status, expected);
      assert.equal(live.messages.length, expected === 'completed' ? 2 : 1);
      if (timing === 'uncertain') assert.equal(live.run?.error, 'fixture command still active');
      if (timing === 'failed') assert.equal(live.run?.errorFeedback?.id, 'runStateSaveFailed');
      const file = join(runs.directory, id + '.jsonl');
      const terminals = (await readFile(file, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((row) => JSON.parse(row))
        .filter((entry) => entry.run && entry.run.status !== 'running');
      assert.equal(terminals.length, timing === 'failed' ? 0 : 1);
      assert.equal(!!terminals[0]?.editProposal, expected === 'completed');
      const reopened = new RunManager(root, journal);
      await reopened.init();
      assert.equal(reopened.get(id).run?.status, timing === 'failed' ? 'interrupted' : expected);
      assert.deepEqual(reopened.get(id).messages, live.messages);
    });
  }

test('an invalid explicit book binding never becomes a directory session or a history file', async (t) => {
  const { root, runs, journal } = await fixture(t);
  for (const bookId of ['', '  ', 'bad book id', 'CON']) {
    await assert.rejects(runs.create({ bookId, cwd: root }, 'invalid'), {
      diagnosticReason: 'input_validation',
    });
  }
  const ordinary = await runs.create({ cwd: root }, 'directory');
  const reopened = new RunManager(root, journal);
  await reopened.init();
  assert.deepEqual(
    reopened.snapshot().sessions.map((r) => r.session),
    [ordinary],
  );
});

test('ordinary session identity needs a fully qualified path, not an accessible directory', async (t) => {
  const { root, runs, journal } = await fixture(t);
  const directories = [
    join(root, 'never-created'),
    ...(process.platform === 'win32'
      ? [
          'Z:/offline/book',
          String.raw`\\writer.invalid\share\book`,
          String.raw`\\?\C:\offline\book`,
          String.raw`\\?\UNC\host\share\book`,
        ]
      : [join(root, 'book?draft:one')]),
  ];
  const valid = await Promise.all(directories.map((cwd) => runs.create({ cwd }, 'ordinary')));
  const reopened = new RunManager(root, journal);
  await reopened.init();
  for (const session of valid) assert.deepEqual(reopened.get(session.id).session, session);
});

test('invalid directory bindings cannot create or append to a session history', async (t) => {
  const { root, runs } = await fixture(t);
  const session = await runs.create({ cwd: root }, 'ordinary');
  const repository = new SessionRepository(
    runs.directory,
    () => {},
    () => {},
  );
  const file = join(runs.directory, session.id + '.jsonl');
  const original = await readFile(file);
  const invalid = { diagnosticReason: 'input_validation' };
  const paths = brokenDirectories.map(({ cwd }) => cwd);
  if (process.platform === 'win32') {
    paths.push(
      ...['<', '>', '"', '|', '\0', '\x01', '\x1f'].map((char) => `Z:/work/a${char}b/sub`),
      String.raw`\\?\C:\offline\book*`,
      String.raw`\\?\UNC\host\share\book?`,
    );
  }
  for (const cwd of paths) {
    if (cwd === undefined) continue;
    await assert.rejects(runs.create({ cwd }, 'invalid'), invalid);
    await assert.rejects(repository.append({ session: { ...session, cwd } }), invalid);
  }
  assert.deepEqual(
    (await readdir(runs.directory)).filter((name) => name.endsWith('.jsonl')),
    [session.id + '.jsonl'],
  );
  assert.deepEqual(await readFile(file), original);
});
