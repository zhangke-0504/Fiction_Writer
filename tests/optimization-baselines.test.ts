import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempDisposable, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkIdentity, reference } from '../scripts/optimization/environment.js';
import {
  aggregate,
  compareConditions,
  project,
  quantiles,
  type Sample,
} from '../scripts/optimization/report.js';
import { differences, identities, trace } from './optimization/observations.js';
import { WorkspaceService } from '../electron/workspace.js';
import { bookSearchTool, readBookContext } from '../electron/agent/book-read-tools.js';
import { recallBookMemory } from '../electron/agent/book-memory.js';
import { book, chapter, chapterFile, seedBook } from './optimization/fixtures.js';
import { search } from './optimization/manuscript.js';
import { replay } from './optimization/harness.js';
import { boundary } from './optimization/assembly.js';
import { insertOnce } from '../scripts/optimization/probes.js';

test('reject another build or mismatched inputs and window modes, even with the right file count', () => {
  checkIdentity(reference, reference, true, '1.0.9', '1.0.9');
  assert.throws(() => checkIdentity(reference, reference, true, '1.0.5', '1.0.5'));
  assert.throws(() => checkIdentity(reference, 'a'.repeat(40), true, '1.0.9', '1.0.9'));
  assert.throws(() => checkIdentity(reference, reference, false, '1.0.9', '1.0.9'));
  const control = { window: 'hidden', seed: 1, input: 'first', files: 112 };
  assert.equal(compareConditions(control, { ...control }), 'ok');
  for (const change of [{ window: 'visible' }, { input: 'different' }, { seed: 2 }])
    assert.equal(compareConditions(control, { ...control, ...change }), 'incomparable');
});

test('compare each route to itself, not another legal route; preserve aliases, pairs and literal evidence', () => {
  function capture(salt: string) {
    const id = identities(),
      t = trace();
    t.capability.push({ tools: ['read', 'patch'], budget: 2048 });
    t.request.push({
      run: id('run', salt),
      span: id('span', salt),
      source: { range: [0, 2], text: '原文', revision: 'r1' },
    });
    t.request.push({ run: id('run', salt), span: id('span', salt + '2'), original: id('span', salt) });
    t.execution.push({ call: 'a', value: 1 }, { call: 'b', value: 2 });
    t.replacement.push({ chapter: 36, revision: 'r1' });
    t.receipt.push({ call: 'b', revision: 'r1' });
    t.result.push('r1');
    return t;
  }
  const a = capture('a'),
    b = capture('b');
  assert.deepEqual(differences(a, b), []);
  b.capability[0] = { tools: ['read', 'patch'], budget: 1024 };
  b.request[0] = { run: 'run:1', span: 'span:1' };
  b.execution.reverse();
  b.replacement.push(b.replacement[0]);
  assert.deepEqual(
    differences(a, b).map((row) => row.layer),
    ['capability', 'request', 'execution', 'replacement'],
  );
  assert.ok(!JSON.stringify(differences(a, b)).includes('原文'));
});

test('publish only paired observations; do not promote three measurements to tail latency', () => {
  assert.deepEqual(quantiles([2, 1]), { n: 2, values: [2, 1] });
  assert.deepEqual(quantiles([3, 1, 2]), { n: 3, min: 1, p50: 2, max: 3 });
  assert.equal(quantiles(Array.from({ length: 29 }, (_, i) => i + 1)).p95, undefined);
  assert.equal(quantiles(Array.from({ length: 30 }, (_, i) => i + 1)).p95, 29);
  const marker = 'NEVER_EXPORT_敏感';
  const metrics = { ms: 1, [marker]: 2, ['first.' + marker]: 42, garbage: 3, peakRss: NaN };
  const samples: Sample[] = (['ok', 'failed', 'cancelled', 'timeout', 'incomparable'] as const).map(
    (outcome, pair) => ({ arm: 'A', pair, outcome, metrics }),
  );
  samples.push({ arm: 'B', pair: 1, outcome: 'ok', metrics });
  const summary = aggregate(samples, true);
  assert.deepEqual(summary.counts, { ok: 2, failed: 1, cancelled: 1, timeout: 1, incomparable: 1 });
  assert.equal(summary.statistics.ms.A.n, 0);
  assert.deepEqual(project(metrics), { ms: 1 });
  assert.ok(!JSON.stringify(summary).includes(marker));
});

test('summary and search track the current bytes, links and unreadable rows across eviction', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-baseline-'));
  const libraryRoot = temp.path,
    ws = new WorkspaceService({ libraryRoot }),
    direct = new WorkspaceService({ libraryRoot, directReads: true });
  await ws.init();
  await direct.init();
  const dense = Array.from(
    { length: 300 },
    (_, i) => `银簪${i}潮汐${String.fromCodePoint(0x4e00 + i)}[舟](subjects/gone-${i}.md)`,
  ).join('\n\n');
  await seedBook(libraryRoot, 4, (i) => ['银簪。', ' \t ', dense, '潮汐。'][i - 1]);
  await seedBook(libraryRoot, 4, () => '不同作品', 'peer');
  await writeFile(join(ws.bookRoot(book), 'outline.md'), '<!-- beat:port -->\n'.repeat(1200));
  const file = join(ws.bookRoot(book), 'chapters', 'ch-1.md');
  const time = new Date('2026-01-01T00:00:00Z');
  await utimes(file, time, time);
  const before = await stat(file);
  const summary = (service: WorkspaceService) =>
    readBookContext(service, book, { index: 'summary' }, new AbortController().signal);
  const first = await summary(ws);
  assert.deepEqual(first, await summary(direct));
  assert.ok(
    'chapters' in first.value &&
      first.value.chapters.withoutProse === 1 &&
      first.value.diagnosticCount >= 2,
  );
  const signal = new AbortController().signal;
  const legacy = (service: WorkspaceService) =>
    bookSearchTool(service, book).execute(
      { query: '银簪', type: 'chapter', offset: 12 },
      { signal, session: { bookId: book, cwd: libraryRoot } },
    );
  assert.deepEqual(await legacy(ws), await legacy(direct));
  assert.equal((await search(ws, 4, 0, ['风雪'])).page.search?.matched, 0);
  const complete = await direct.readAll(book);
  assert.equal(first.value.diagnosticCount, complete.diagnostics.length);
  for (const args of [{ documentId: 'ch-1' }, { index: 'chapters' as const }, { includeBodies: true }])
    assert.deepEqual(
      await readBookContext(ws, book, args, signal),
      await readBookContext(direct, book, args, signal),
    );
  for (const offset of [0, 20])
    assert.deepEqual(await search(ws, 4, offset), await search(direct, 4, offset));
  assert.equal((await search(ws, 4, 0, undefined, 'peer')).page.matches.length, 0);
  await writeFile(file, chapterFile(1, ' '.repeat(9)));
  await utimes(file, time, time);
  const after = await stat(file);
  assert.deepEqual([after.mtimeMs, after.size], [before.mtimeMs, before.size]);
  for (const mode of [undefined, true, false]) {
    if (mode !== undefined) ws.discardIndex(mode);
    const next = await summary(ws);
    assert.deepEqual(next, await summary(direct));
    assert.ok('chapters' in next.value && next.value.chapters.withoutProse === 2);
    assert.deepEqual(await ws.readNavigation(book), await direct.readNavigation(book));
    assert.deepEqual(await search(ws, 4), await search(direct, 4));
  }
  await writeFile(file, 'invalid');
  assert.equal((await search(ws, 4, 0, ['无匹配'])).page.search?.complete, false);
  assert.deepEqual(await summary(ws), await summary(direct));
});

test('memory re-ranks saved and supplied chapters after a change in the timeline', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-baseline-'));
  const libraryRoot = temp.path,
    ws = new WorkspaceService({ libraryRoot }),
    direct = new WorkspaceService({ libraryRoot, directReads: true });
  await ws.init();
  await direct.init();
  await seedBook(libraryRoot, 4, (i) => `银簪${i}。`);
  const query = '银簪';
  for (const n of [4, 2, 0]) {
    const args = { query, chapterId: n ? chapter(n).id : undefined };
    const expected = await recallBookMemory(direct, book, args);
    const { documents } = await ws.readAll(book);
    assert.deepEqual(await recallBookMemory(ws, book, args), expected);
    assert.deepEqual(await recallBookMemory(ws, book, { ...args, documents }), expected);
    if (n === 4)
      await writeFile(join(ws.bookRoot(book), 'chapters', 'ch-1.md'), chapterFile(1, '银簪改稿。', 5));
    else assert.equal(expected.earlierStory.length, 0);
  }
});

for (const route of ['direct', 'investigate', 'payoff', 'material', 'chapters'] as const) {
  test('real Harness: ' + route, { timeout: 20000 }, async () => {
    await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-harness-'));
    const { trace, metrics } = await replay(tmp.path, route);
    assert.equal(metrics.writes, route === 'chapters' ? 3 : 1);
    assert.equal(metrics.handoffs, trace.request.length);
    assert.equal(trace.receipt.length, metrics.main - 1);
    if (route === 'investigate') assert.ok(metrics.compactions > 0);
  });
}

test('boundary budgets and drifted instrumentation never silently change the comparison', () => {
  assert.equal(boundary().length, 2);
  assert.throws(() => insertOnce('no target', 'other', '+'));
  assert.throws(() => insertOnce('twice twice', 'twice', '+'));
});
