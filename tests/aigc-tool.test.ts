import { WorkspaceService } from '../electron/workspace.js';
import { ReadProbe } from '../electron/read-probe.js';
import { book, chapterFile, seedBook } from './optimization/fixtures.js';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { mkdtemp, mkdtempDisposable, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AigcDetectionError } from '../electron/agent/aigc-scoring.js';
import {
  aigcScoreFingerprint,
  aigcTool,
  aigcToolName,
  type AigcResult,
} from '../electron/agent/aigc-tool.js';
import { ToolFailure } from '../electron/agent/local-tool.js';
import { runAgent } from '../electron/agent/loop.js';
import type { AssistantTurn } from '../electron/agent/model.js';
import { RunManager } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { Journal } from '../electron/journal.js';
import type { Manuscript } from '../shared/contracts.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const chapter = (order: number, body = `Synthetic prose ${order}`): Manuscript => ({
  type: 'chapter',
  id: `chapter-${order}`,
  fields: { title: `Chapter ${order}`, order },
  body,
  revision: 'deadbeef',
});
const documents = Array.from({ length: 105 }, (_, i) => chapter(i + 1, i === 5 ? '   ' : undefined));
const workspace: Pick<WorkspaceService, 'readIndexed' | 'readSelectedChapters'> = {
  readSelectedChapters: async (_book, _signal, select) => documents.filter(select),
  readIndexed: async () => ({ documents, diagnostics: [] }),
};
const actualScore = (n: number) => n % 101;
const scriptedScorer = async (body: string) => actualScore(Number(body.split(' ').at(-1)));

const reply = (text: string, name?: string, args?: object): AssistantTurn => ({
  role: 'assistant',
  text,
  calls: name ? [{ id: `call_${name}`, name, args: JSON.stringify(args) }] : [],
});

test('aigc detector discovers as read-only and sends selected and whole-book scores to the Agent final', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-aigc-tool-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const trace = collectDiagnostics();
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}), trace.report);
  await runs.init();
  const tool = aigcTool(workspace, 'aigc-book', async () => ({ mode: 'local', score: scriptedScorer }));
  const all = documents.map(({ fields }) => fields.order!).filter((order) => order !== 6);

  for (const { prompt, args, wanted, empty } of [
    {
      prompt: '帮我看看第3章的AI率',
      args: { scope: 'range', first: 3, last: 3 },
      wanted: [3],
      empty: 0,
    },
    {
      prompt: '帮我查第5章和第2章的AI率',
      args: { scope: 'chapters', chapterIds: ['chapter-5', 'chapter-2'] },
      wanted: [2, 5],
      empty: 0,
    },
    { prompt: '查第5-7章的AI率', args: { scope: 'range', first: 5, last: 7 }, wanted: [5, 7], empty: 1 },
    { prompt: '整本书的AI率，每章列出', args: { scope: 'wholeBook' }, wanted: all, empty: 1 },
  ]) {
    const session = await runs.create({ cwd: root, bookId: 'aigc-book' }, 'Detection fixture');
    const scores = wanted.map((order): [number, number] => [order, actualScore(order)]);
    const final =
      scores.map(([order, score]) => `第${order}章 ${score}%`).join('\n') + `\n空章 ${empty}`;
    const provider = new ScriptedProvider([
      ({ tools }) => {
        assert.equal(
          tools.some(({ name }) => name === aigcToolName),
          false,
        );
        return reply('', 'tool_search', { query: '小说章节AI率' });
      },
      ({ history, tools }) => {
        const result = history.at(-1);
        assert.ok(result?.role === 'tool' && result.result.ok);
        assert.match(JSON.stringify(result.result.value), /"id":"aigc_text_detector".*"access":"read"/);
        assert.ok(tools.some(({ name }) => name === aigcToolName));
        return reply('', aigcToolName, args);
      },
      ({ history, onText }) => {
        const result = history.at(-1);
        assert.ok(result?.role === 'tool' && result.result.ok);
        const value = result.result.value as AigcResult;
        assert.deepEqual(value.scores, scores);
        assert.equal(value.emptyChapters, empty);
        assert.equal(value.remaining, 0);
        assert.doesNotMatch(JSON.stringify(value), /Synthetic prose/);
        onText(final);
        return reply(final);
      },
    ]);

    runs.start(session.id, prompt, async (ctx) => {
      await runAgent(ctx, provider, '', [], prompt, [tool], undefined, { bootstrap: [] });
    });
    await runs.wait(session.id);
    const view = runs.get(session.id);
    assert.equal(view.run?.status, 'completed', view.run?.error ?? prompt);
    assert.equal(view.messages.at(-1)?.text, final);
    const sent = trace.rows.findLast(({ event }) => event === 'aigc.result_dispatched');
    assert.equal(sent?.fields.fingerprint, aigcScoreFingerprint(scores));
  }
  assert.deepEqual(trace.rejected, []);
});

test('network exhaustion preserves completed chapters and counts chapters left unscored', async () => {
  let attempts = 0;
  const tool = aigcTool(workspace, 'aigc-book', async () => ({
    mode: 'api',
    score: async (body) => {
      if (++attempts === 2) throw new AigcDetectionError('network', 'API 因网络原因不可用');
      return scriptedScorer(body);
    },
  }));
  await assert.rejects(
    tool.execute(
      { scope: 'range', first: 1, last: 6 },
      {
        session: { cwd: '.', bookId: 'aigc-book' },
        signal: new AbortController().signal,
      },
    ),
    (error: unknown) => {
      assert.ok(error instanceof ToolFailure);
      assert.equal(error.diagnosticReason, 'network');
      assert.deepEqual(error.value, {
        mode: 'api',
        scores: [[1, 1]],
        emptyChapters: 1,
        emptyChapterNumbers: [6],
        failedChapter: 2,
        remaining: 3,
      });
      return true;
    },
  );
  assert.equal(attempts, 2);
});

test('targeted scoring reads just the selected saved chapters and resolves order changes before scoring', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-detector-scope-'));
  const probe = new ReadProbe();
  const ws = new WorkspaceService({ libraryRoot: temp.path, probe });
  await ws.init();
  const long = '段落🔑'.repeat(4000);
  await seedBook(temp.path, 12, (i) => (i === 5 ? '  ' : i === 7 ? long : 'chapter ' + i));
  await ws.readFacts(book);
  ws.discardIndex(true);
  const calls: string[] = [];
  const tool = aigcTool(ws, book, async () => ({
    mode: 'local',
    score: async (body) => {
      calls.push(body);
      return 42;
    },
  }));
  const signal = new AbortController().signal;
  const run = (args: object) =>
    tool.execute(args, { session: { bookId: book, cwd: temp.path }, signal });
  await probe.run('single', () => run({ scope: 'range', first: 7, last: 7 }));
  assert.deepEqual(calls, [long]);
  assert.equal(probe.inspect()['io:single:full'], 1);
  const multi = await probe.run('set', () =>
    run({ scope: 'chapters', chapterIds: ['ch-7', 'ch-1', 'ch-5', 'ch-1', 'gone'] }),
  );
  assert.deepEqual(multi, {
    mode: 'local',
    scores: [
      [1, 42],
      [7, 42],
    ],
    emptyChapters: 1,
    emptyChapterNumbers: [5],
    missingChapterIds: ['gone'],
    remaining: 0,
  });
  assert.equal(probe.inspect()['io:set:full'], 3);
  assert.deepEqual(calls, [long, 'chapter 1', long]);
  const old = probe.pause.bind(probe);
  let moved = false;
  probe.pause = async (point, signal) => {
    if (!moved && point === 'indexed') {
      moved = true;
      await writeFile(join(ws.bookRoot(book), 'chapters', 'ch-7.md'), chapterFile(7, 'new', 20));
    }
    return old(point, signal);
  };
  await assert.rejects(run({ scope: 'range', first: 7, last: 7 }), { diagnosticReason: 'missing' });
  assert.equal(moved, true);
  assert.equal(calls.length, 3);
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    tool.execute(
      { scope: 'range', first: 1, last: 3 },
      { session: { bookId: book, cwd: temp.path }, signal: cancelled.signal },
    ),
    { name: 'AbortError' },
  );
  assert.equal(calls.length, 3);
});

for (const scope of ['range', 'chapters'])
  for (const scenario of [
    'replace',
    'early',
    'reorder',
    'enter',
    'unreadable',
    'delete',
    'cancel',
    'direct',
  ])
    test(
      'targeted scoring rechecks the first batch before dispatch: ' + scope + ' ' + scenario,
      async () => {
        await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-score-transfer-'));
        const probe = new ReadProbe();
        const ws = new WorkspaceService({
          libraryRoot: temp.path,
          probe,
          directReads: scenario === 'direct',
        });
        await ws.init();
        await seedBook(temp.path, 6, (i) => 'v1-' + i);
        await ws.readFacts(book);
        ws.discardIndex(true);
        const controller = new AbortController();
        const observed: string[] = [];
        const tool = aigcTool(ws, book, async () => ({
          mode: 'local',
          score: async (body) => {
            observed.push(body);
            return 35;
          },
        }));
        const file = (i: number) => join(ws.bookRoot(book), 'chapters', 'ch-' + i + '.md');
        const change = (n: number, order = n) => writeFile(file(n), chapterFile(n, 'v2-' + n, order));
        let altered = false;
        const checkpoint = ws.batches.checkpoint.bind(ws.batches);
        ws.batches.checkpoint = async (...args) => {
          if (!altered && args[0] === 'diagnostics' && probe.inspect()['io:score:full'] === 4) {
            altered = true;
            assert.deepEqual(observed, []);
            if (scenario === 'cancel') controller.abort();
            else if (scenario === 'unreadable') await writeFile(file(1), 'broken');
            else if (scenario === 'delete') await rm(file(1));
            else if (scenario === 'enter') await change(6, 3);
            else if (scenario === 'reorder') {
              await change(1, 7);
              assert.equal(
                (await ws.readSavedDocument(book, { type: 'chapter', id: 'ch-1' })).fields.order,
                7,
              );
            } else {
              await change(1);
              if (scenario !== 'early') await change(5);
            }
          }
          return checkpoint(...args);
        };
        const chapterIds = [5, 1, 2, 4, 3].map((i) => 'ch-' + i);
        const pending = probe.run('score', () =>
          tool.execute(scope === 'range' ? { scope, first: 1, last: 5 } : { scope, chapterIds }, {
            session: { cwd: temp.path, bookId: book },
            signal: controller.signal,
          }),
        );
        if (scenario === 'cancel') {
          await assert.rejects(pending, { name: 'AbortError' });
          assert.ok(altered);
          assert.deepEqual(observed, []);
          return;
        }
        const result = (await pending) as AigcResult;
        assert.ok(altered);
        const ids = [2, 3, 4, 5];
        const missing = scenario === 'unreadable' || scenario === 'delete';
        if (scenario === 'reorder') {
          if (scope === 'chapters') ids.push(1);
        } else if (!missing) ids.unshift(1);
        if (scenario === 'enter' && scope === 'range') ids.splice(3, 0, 6);
        const changed = missing
          ? []
          : scenario === 'enter'
            ? [6]
            : scenario === 'early' || scenario === 'reorder'
              ? [1]
              : [1, 5];
        assert.deepEqual(
          observed,
          ids.map((n) => (changed.includes(n) ? 'v2-' : 'v1-') + n),
        );
        assert.deepEqual(
          result.scores,
          ids.map((n) => [n === 6 ? 3 : scenario === 'reorder' && n === 1 ? 7 : n, 35]),
        );
        assert.deepEqual(
          result.missingChapterIds,
          scope === 'chapters' && missing ? ['ch-1'] : undefined,
        );
      },
    );

test('unrelated broken assets do not turn a targeted score into a thousand full reads', async () => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-score-isolation-'));
  const probe = new ReadProbe();
  const ws = new WorkspaceService({ libraryRoot: root.path, probe });
  await ws.init();
  await seedBook(root.path, 1000, (i) => 'chapter ' + i);
  const signal = new AbortController().signal;
  const cwd = ws.bookRoot(book);
  await ws.readFacts(book, signal);
  await writeFile(join(cwd, 'subjects', 'broken.md'), 'not a subject');
  await writeFile(join(cwd, 'foreshadowing', 'broken.md'), Buffer.from([255]));
  const calls: string[] = [];
  const tool = aigcTool(ws, book, async () => ({
    mode: 'local',
    score: async (body) => {
      calls.push(body);
      return 10;
    },
  }));
  for (const args of [
    { scope: 'chapters', chapterIds: ['ch-537'] },
    { scope: 'range', first: 537, last: 537 },
  ]) {
    ws.discardIndex(true);
    const value = await probe.run(args.scope, () =>
      tool.execute(args, { signal, session: { cwd, bookId: book } }),
    );
    assert.deepEqual(value, { mode: 'local', scores: [[537, 10]], emptyChapters: 0, remaining: 0 });
    assert.equal(probe.inspect()['io:' + args.scope + ':full'], 1);
  }
  assert.deepEqual(calls, ['chapter 537', 'chapter 537']);
  assert.equal((await ws.readDiagnostics(book, signal)).diagnostics.length, 2);
  // A relevant unreadable header must be checked, not interpreted as a reliable order.
  await writeFile(join(cwd, 'chapters', 'ch-537.md'), 'bad chapter');
  await assert.rejects(
    probe.run('badOrder', () =>
      tool.execute(
        { scope: 'range', first: 537, last: 537 },
        { signal, session: { cwd, bookId: book } },
      ),
    ),
    { diagnosticReason: 'missing' },
  );
  assert.ok(probe.inspect()['io:badOrder:full'] >= 1);
  assert.equal(calls.length, 2);
});

test('continuous changes never dispatch even the first score', async () => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-score-unstable-'));
  const ws = new WorkspaceService({ libraryRoot: root.path });
  await ws.init();
  await seedBook(root.path, 5, (n) => 'body ' + n);
  let changes = 0,
    calls = 0;
  const old = ws.batches.checkpoint.bind(ws.batches);
  ws.batches.checkpoint = async (...args) => {
    if (args[0] === 'diagnostics')
      await writeFile(
        join(ws.bookRoot(book), 'chapters', 'ch-1.md'),
        chapterFile(1, 'revision ' + ++changes),
      );
    return old(...args);
  };
  const tool = aigcTool(ws, book, async () => ({ mode: 'local', score: async () => ++calls }));
  await assert.rejects(
    tool.execute(
      { scope: 'range', first: 1, last: 5 },
      { session: { cwd: root.path, bookId: book }, signal: new AbortController().signal },
    ),
    { code: 'conflict' },
  );
  assert.ok(changes > 1);
  assert.equal(calls, 0);
});

for (const filename of ['external note.md', '手稿.md'])
  test('an invalid filename remains a local diagnostic during scoring: ' + filename, async () => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fw-score-name-'));
    const ws = new WorkspaceService({ libraryRoot: root.path });
    await ws.init();
    await seedBook(root.path, 6, (n) => 'saved ' + n);
    const cwd = ws.bookRoot(book),
      dir = join(cwd, 'chapters');
    await writeFile(join(dir, filename), chapterFile(8, 'unrelated', 2));
    const calls: string[] = [];
    const tool = aigcTool(ws, book, async () => ({
      mode: 'local',
      score: async (body) => {
        calls.push(body);
        return 28;
      },
    }));
    const signal = new AbortController().signal;
    const run = (args: object) => tool.execute(args, { session: { cwd, bookId: book }, signal });
    const range = { scope: 'range', first: 2, last: 2 };
    await run(range);
    await run({ scope: 'chapters', chapterIds: ['ch-2'] });
    await run({ scope: 'wholeBook' });
    assert.deepEqual(calls, [
      'saved 2',
      'saved 2',
      ...Array.from({ length: 6 }, (_, n) => 'saved ' + (n + 1)),
    ]);
    assert.equal((await ws.readDiagnostics(book, signal)).diagnostics.length, 1);
    await rename(dir, join(cwd, 'aside'));
    await writeFile(dir, 'not a directory');
    await assert.rejects(run(range), { code: 'unavailable' });
    assert.equal(calls.length, 8);
  });

for (const scenario of [
  'unrelated',
  'requested',
  'range',
  'outside',
  'touch',
  'id navigation',
  'range navigation',
] as const)
  test('scoring checks the requested membership: ' + scenario, async () => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fw-score-members-'));
    const probe = new ReadProbe();
    const ws = new WorkspaceService({ libraryRoot: root.path, probe });
    await ws.init();
    await seedBook(root.path, 6, (n) => 'stored ' + n);
    const prior = (await ws.readFacts(book)).documents.find((d) => d.id === 'ch-2')!;
    ws.discardIndex(true);
    const cwd = ws.bookRoot(book),
      signal = new AbortController().signal;
    const calls: string[] = [];
    const tool = aigcTool(ws, book, async () => ({
      mode: 'local',
      score: async (text) => {
        calls.push(text);
        return 33;
      },
    }));
    const file = (n: number) => join(cwd, 'chapters', 'ch-' + n + '.md');
    const checkpoint = ws.batches.checkpoint.bind(ws.batches);
    let changes = 0;
    ws.batches.checkpoint = async (...args) => {
      if (args[0] === 'diagnostics' && changes < 2 && probe.inspect()['io:target:full']) {
        changes++;
        assert.equal(calls.length, 0);
        if (scenario === 'touch' || scenario.endsWith('navigation')) {
          const time = new Date(2026, 0, 1, 0, changes);
          await utimes(file(2), time, time);
          if (scenario.endsWith('navigation')) {
            const nav = await ws.readNavigation(book, signal);
            assert.ok(nav.documents.some((d) => d.id === prior.id));
          }
          const verified = await ws.readSavedDocument(book, prior);
          assert.equal(verified.revision, prior.revision);
          assert.equal(verified.body, 'stored 2');
        } else if (scenario === 'outside') {
          await writeFile(file(1), chapterFile(1, 'unrelated ' + changes));
          await ws.readSavedDocument(book, { type: 'chapter', id: 'ch-1' });
        } else {
          const n = changes + 6;
          await writeFile(file(n), chapterFile(n, 'new ' + n, scenario === 'range' && n === 7 ? 2 : n));
        }
      }
      return checkpoint(...args);
    };
    const args =
      scenario === 'range' || scenario === 'outside' || scenario === 'range navigation'
        ? { scope: 'range', first: 2, last: 2 }
        : { scope: 'chapters', chapterIds: scenario === 'requested' ? ['ch-7', 'ch-2'] : ['ch-2'] };
    const result = (await probe.run('target', () =>
      tool.execute(args, { session: { cwd, bookId: book }, signal }),
    )) as AigcResult;
    assert.equal(changes, 2);
    const added = scenario === 'requested' || scenario === 'range';
    assert.deepEqual(calls, added ? ['stored 2', 'new 7'] : ['stored 2']);
    assert.equal(result.missingChapterIds, undefined);
    if (scenario === 'unrelated') assert.equal(probe.inspect()['io:target:full'], 1);
    if (!added) assert.equal(probe.inspect()['index.recheck'] ?? 0, 0);
  });

for (const mode of ['inventory', 'watch', 'rename'] as const)
  test('range scoring isolates invalid additions during preparation: ' + mode, async () => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fw-score-entries-'));
    const probe = new ReadProbe();
    const ws = new WorkspaceService({ libraryRoot: root.path, probe });
    await ws.init();
    await seedBook(root.path, 6, (n) => 'saved ' + n);
    const cwd = ws.bookRoot(book),
      dir = join(cwd, 'chapters');
    const signal = new AbortController().signal;
    // Avoid unrelated library-history setup notifications in the watch variant.
    if (mode === 'watch') await ws.reconcileBookTime(book);
    const raw = await ws.readFacts(book, signal);
    ws.discardIndex(true);
    const names = ['external note.md', '手稿.md'];
    const calls: string[] = [];
    let seen = 0;
    const tool = aigcTool(ws, book, async () => ({
      mode: 'local',
      score: async (text) => {
        assert.equal(seen, 2);
        calls.push(text);
        return 31;
      },
    }));
    const run = (args: object) => tool.execute(args, { signal, session: { bookId: book, cwd } });
    const checkpoint = ws.batches.checkpoint.bind(ws.batches);
    ws.batches.checkpoint = async (...args) => {
      if (args[0] === 'diagnostics' && seen < 2 && probe.inspect()['io:target:full']) {
        assert.deepEqual(calls, []);
        const event = Promise.withResolvers<void>();
        const stop =
          mode === 'watch'
            ? ws.watchExternal((id) => {
                if (id === book) event.resolve();
              })
            : undefined;
        const timeout =
          stop && setTimeout(() => event.reject(Error('missing file notification')), 10000);
        try {
          await writeFile(join(dir, names[seen]), chapterFile(7 + seen, 'new ' + seen, 2));
          if (stop) await event.promise;
        } finally {
          clearTimeout(timeout);
          stop?.();
        }
        const nav = await ws.readNavigation(book, signal);
        assert.equal(nav.unreadable.length, seen + 1);
        assert.ok(nav.unreadable.some((d) => d.id + '.md' === names[seen]));
        seen++;
        if (seen === 2 && mode === 'rename') await rename(join(dir, names[0]), join(dir, 'ch-7.md'));
      }
      return checkpoint(...args);
    };
    await probe.run('target', () => run({ scope: 'range', first: 2, last: 2 }));
    assert.equal(seen, 2);
    assert.equal(ws.sourceCurrent(book, raw.source), false);
    if (mode === 'rename') {
      assert.deepEqual(calls, ['saved 2', 'new 0']);
      return;
    }
    assert.equal(probe.inspect()['index.recheck'] ?? 0, 0);
    assert.equal(probe.inspect()['io:target:full'], 1);
    assert.deepEqual(calls, ['saved 2']);
    await run({ scope: 'chapters', chapterIds: ['ch-2'] });
    await run({ scope: 'wholeBook' });
    assert.deepEqual(calls, [
      'saved 2',
      'saved 2',
      ...Array.from({ length: 6 }, (_, i) => 'saved ' + (i + 1)),
    ]);
    assert.equal((await ws.readDiagnostics(book, signal)).diagnostics.length, 2);
  });

for (const scope of ['range', 'chapters'])
  test(
    'confirmation at the final location check cannot publish a partial score: ' + scope,
    async (t) => {
      await using root = await mkdtempDisposable(join(tmpdir(), 'fw-late-proof-'));
      const ws = new WorkspaceService({ libraryRoot: root.path });
      await ws.init();
      await seedBook(root.path, 6, (n) => 'saved ' + n);
      const cwd = ws.bookRoot(book),
        path = join(cwd, 'chapters', 'ch-1.md');
      const signal = new AbortController().signal;
      const first = await ws.readSavedDocument(book, { type: 'chapter', id: 'ch-1' });
      let touched = false,
        waiting = false,
        confirmed = false;
      const checkpoint = ws.batches.checkpoint.bind(ws.batches);
      ws.batches.checkpoint = async (...args) => {
        if (!touched && args[0] === 'diagnostics') {
          touched = true;
          const st = await fs.stat(path);
          await utimes(path, st.atime, new Date(st.mtimeMs + 3000));
          await ws.readNavigation(book, signal);
          waiting = true;
        }
        return checkpoint(...args);
      };
      const lstat = fs.lstat;
      t.mock.method(fs, 'lstat', async (...args: Parameters<typeof lstat>) => {
        if (waiting && args[0] === cwd) {
          waiting = false;
          confirmed = (await ws.readSavedDocument(book, first)).revision === first.revision;
        }
        return lstat(...args);
      });
      const sent: string[] = [];
      const tool = aigcTool(ws, book, async () => ({
        mode: 'local',
        score: async (body) => {
          sent.push(body);
          return 30;
        },
      }));
      const ids = [1, 2, 3, 4, 5];
      await tool.execute(
        scope === 'range'
          ? { scope, first: 1, last: 5 }
          : { scope, chapterIds: ids.map((n) => 'ch-' + n) },
        { signal, session: { bookId: book, cwd } },
      );
      assert.ok(confirmed);
      assert.deepEqual(
        sent,
        ids.map((n) => 'saved ' + n),
      );
    },
  );

for (const scope of ['range', 'chapters'])
  test('a directory becoming a chapter before dispatch joins the selection: ' + scope, async () => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fw-score-restore-'));
    const ws = new WorkspaceService({ libraryRoot: root.path });
    await ws.init();
    await seedBook(root.path, 6, (n) => 'saved ' + n);
    const cwd = ws.bookRoot(book),
      path = join(cwd, 'chapters', 'ch-7.md');
    await fs.mkdir(path);
    const signal = new AbortController().signal;
    const sent: string[] = [];
    const tool = aigcTool(ws, book, async () => ({
      mode: 'local',
      score: async (text) => {
        sent.push(text);
        return 35;
      },
    }));
    const checkpoint = ws.batches.checkpoint.bind(ws.batches);
    let restored = false;
    ws.batches.checkpoint = async (...args) => {
      if (!restored && args[0] === 'diagnostics') {
        restored = true;
        assert.deepEqual(sent, []);
        await fs.rmdir(path);
        await writeFile(path, chapterFile(7, 'new 7', 2));
        // Also cover the last inventory check without a separate strong read.
        if (scope === 'range')
          assert.equal(
            (await ws.readSavedDocument(book, { type: 'chapter', id: 'ch-7' })).fields.order,
            2,
          );
      }
      return checkpoint(...args);
    };
    const args =
      scope === 'range' ? { scope, first: 2, last: 2 } : { scope, chapterIds: ['ch-2', 'ch-7'] };
    const result = (await tool.execute(args, { signal, session: { bookId: book, cwd } })) as AigcResult;
    assert.ok(restored);
    assert.deepEqual(sent, ['saved 2', 'new 7']);
    assert.equal(result.missingChapterIds, undefined);
  });
