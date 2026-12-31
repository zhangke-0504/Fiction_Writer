import assert from 'node:assert/strict';
import { independentMemory } from './independent-memory.js';
import { book, chapterFile, seedBook } from './optimization/fixtures.js';
import { transfer } from './manuscript-race-fixture.js';
import { promises as fs } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { bookMemoryTools, recallBookMemory, saveBookDreams } from '../electron/agent/book-memory.js';
import { bookSearchTool } from '../electron/agent/book-read-tools.js';
import { literalHits } from '../electron/agent/literal-search.js';
import type { RunContext } from '../electron/agent/runs.js';
import { bookSearchSources, type BookSearchPage } from '../electron/agent/tool-context.js';
import { BatchWork, type BatchOptions } from '../electron/batch-work.js';
import { renderDocument } from '../electron/documents.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';

const signal = new AbortController().signal;
const ref = (n: number) => ({ type: 'chapter' as const, id: 'chapter-' + n });
const fields = (order: number) => ({ title: '同名章', order });
async function fixture(t: TestContext, bodies: string[], batch: BatchOptions = { concurrency: 2 }) {
  const root = await mkdtemp(join(tmpdir(), 'writer-batch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const probe = new ReadProbe();
  const ws = new WorkspaceService({ libraryRoot: root, probe, batch });
  const direct = new WorkspaceService({ libraryRoot: root, directReads: true });
  await ws.init();
  await direct.init();
  const put = (id: string, n: number, body: string, order = n) =>
    writeFile(
      join(ws.bookRoot(id), 'chapters', ref(n).id + '.md'),
      renderDocument(ref(n), fields(order), body),
    );
  const create = async () => {
    const { id } = await ws.createBook({ title: '同名书', summary: '概述' });
    await Promise.all(bodies.map((body, i) => put(id, i + 1, body)));
    return id;
  };
  const id = await create();
  const search = (args: object, budget?: number, service = ws, cancel = signal) =>
    bookSearchTool(service, id, budget).execute(args, {
      signal: cancel,
      session: { bookId: id, cwd: root },
    }) as Promise<BookSearchPage>;
  const recall = (chapter?: number, service = ws, bookId = id) =>
    recallBookMemory(service, bookId, {
      query: '金钥匙',
      chapterId: chapter ? ref(chapter).id : undefined,
      signal,
    });
  const memory = () => readFile(join(ws.bookRoot(id), '.fiction-writer', 'memory.json'), 'utf8');
  return { ws, direct, id, put, probe, search, recall, create, memory };
}

async function paused(probe: ReadProbe, key: string, count = 1) {
  for (let i = 0; i < 500; i++) {
    if (probe.inspect()['paused:' + key] === count) return;
    await wait(5);
  }
  assert.fail('no pause at ' + key);
}

test('windowed literal scanning preserves tie order, cross-window starts and non-overlap', () => {
  const body = 'a'.repeat(32766) + '金钥匙🔑金钥匙' + 'abc'.repeat(22000);
  const terms = ['金钥', '金钥匙', '钥匙', '🔑金', 'abca', 'aaaaa'];
  const expected = terms
    .flatMap((query) => {
      const hits = [];
      for (let i = body.indexOf(query); i !== -1; i = body.indexOf(query, i + query.length))
        hits.push({ query, range: [i, i + query.length] });
      return hits;
    })
    .sort((a, b) => a.range[0] - b.range[0]);
  assert.deepEqual([...literalHits(body, terms)].filter(Boolean), expected);
});

test('bounded searches match direct pages and retain even zero-hit source revisions', async (t) => {
  const phrase = '⛵金钥匙🔑\r\n\r\n' + '山'.repeat(430);
  const { ws, direct, id, put, search, probe } = await fixture(t, [
    phrase.repeat(18),
    '云'.repeat(50000),
    phrase.repeat(11),
    phrase.repeat(9),
    '[断链](../chapters/gone.md)',
  ]);
  const legacy = await search({ query: '金钥匙', type: 'chapter', offset: 17 });
  assert.deepEqual(
    legacy,
    await search({ query: '金钥匙', type: 'chapter', offset: 17 }, undefined, direct),
  );
  assert.deepEqual(
    legacy.matches.map((hit) => hit.id),
    [ref(1).id, ...Array(7).fill(ref(3).id)],
  );
  assert.equal(legacy.incomplete, true);
  assert.ok(legacy.matches.every((row) => !row.excerpt && row.preview.includes('金钥匙')));
  const args = { queries: ['金钥匙', '钥匙'], scope: { from: 1, to: 4 } };
  const first = await search(args);
  assert.equal(first[bookSearchSources]?.length, 4);
  assert.deepEqual(
    first.chapterHits?.map((row) => row.count),
    [36, 22, 18],
  );
  first.matches[0].hits![0].range[0] = 999;
  let offset: number | null = 0;
  const visited = new Set<string>();
  while (offset !== null) {
    const page: BookSearchPage = await search({ ...args, offset }, 800);
    assert.deepEqual(page, await search({ ...args, offset }, 800, direct));
    for (const hit of page.matches) {
      const key = hit.id + '@' + hit.range[0];
      assert.ok(!visited.has(key));
      visited.add(key);
      if (hit.excerpt?.text) {
        const doc = await ws.readDocument(id, hit);
        assert.equal(hit.excerpt.text, doc.body.slice(...hit.excerpt.range));
      }
    }
    assert.ok(page.nextOffset === null || page.nextOffset > offset);
    offset = page.nextOffset;
  }
  assert.equal(visited.size, 38);
  assert.ok(probe.inspect()['batch.search.hits'] > 0);
  assert.ok(probe.inspect()['batch.search.bodies.peak'] <= 2);
  assert.ok(probe.inspect()['batch.search.bodyBytes.peak'] <= 200000);
  await put(id, 2, '金钥匙', 6);
  const changed = await search({ ...args, scope: { to: 6 } });
  assert.deepEqual(
    changed[bookSearchSources]?.map((doc) => doc.order),
    [1, 3, 4, 5, 6],
  );
  assert.notEqual(changed[bookSearchSources]?.at(-1)?.revision, first[bookSearchSources]?.[1].revision);
  assert.equal(changed.search?.matched, 39);
  await writeFile(join(ws.bookRoot(id), 'chapters', ref(3).id + '.md'), 'unreadable');
  assert.equal((await search(args)).search?.complete, false);
});

test('a cold legacy miss reads each manuscript once and only reuses misses at the same revision', async (t) => {
  const { ws, id, put, search, probe } = await fixture(t, Array(18).fill('晴天。'.repeat(1400)));
  const rawProbe = new ReadProbe();
  const raw = new WorkspaceService({ libraryRoot: ws.libraryRoot, probe: rawProbe, directReads: true });
  await raw.init();
  const args = { query: '雨夜', type: 'chapter' };
  const baseline = await search(args, undefined, raw);
  assert.deepEqual(baseline.matches, []);
  assert.equal(rawProbe.inspect()['io:other:full'], 20);
  assert.deepEqual(await search(args), baseline);
  assert.equal(probe.inspect()['io:other:full'], 20);
  assert.deepEqual(await search(args), baseline);
  assert.equal(probe.inspect()['io:other:full'], 20);
  await put(id, 17, '雨夜。');
  assert.deepEqual(
    (await search(args)).matches.map((row) => row.id),
    [ref(17).id],
  );
  assert.equal((await search({ query: '晴天', type: 'chapter' })).matches.length, 8);
});

test('a deep-page reread cannot combine an older hit with a replacement body', async (t) => {
  const { ws, search, id, put } = await fixture(t, [('金钥匙\n\n' + '雪'.repeat(420)).repeat(18)]);
  const read = fs.readFile;
  let reads = 0;
  t.mock.method(fs, 'readFile', async (...args: Parameters<typeof read>) => {
    if (String(args[0]).endsWith('chapter-1.md') && ++reads === 2) await put(id, 1, '新稿');
    return read(...args);
  });
  const query = { queries: ['金钥匙'], scope: { to: 1 }, offset: 12 };
  const stale = await search(query);
  assert.equal(reads, 2);
  assert.equal(stale.incomplete, true);
  assert.equal(stale.search?.complete, false);
  assert.deepEqual(stale.matches, []);
  assert.notEqual(stale.nextOffset, query.offset);
  const next = await search(query);
  assert.equal(next.search?.matched, 0);
  assert.equal(next.search?.complete, true);
});

test('dense and empty long scans can stop inside one body without late cache insertion', async (t) => {
  for (const token of ['金', '海']) {
    const { search, probe, ws } = await fixture(t, ['金'.repeat(200_000)]);
    const controller = new AbortController();
    const original = ws.batches.checkpoint.bind(ws.batches);
    t.mock.method(ws.batches, 'checkpoint', async (...args: Parameters<typeof original>) => {
      if (probe.inspect()['batch.search.scanBytes']) controller.abort();
      return original(...args);
    });
    await assert.rejects(
      search({ queries: [token], type: 'chapter' }, undefined, ws, controller.signal),
      { name: 'AbortError' },
    );
    assert.equal(probe.inspect()['batch.search.cacheBytes'], undefined);
  }
});

test('memory term reuse reranks supplied documents and timelines, with eviction and location isolation', async (t) => {
  const { ws, id, create, probe, put, direct, recall } = await fixture(t, [
    '金钥匙。',
    '金钥匙。',
    '金钥匙。',
    '暂无',
  ]);
  const expected = await recall(4, direct);
  assert.deepEqual(
    expected.earlierStory.map((doc) => doc.id),
    [1, 2, 3].map((n) => ref(n).id),
  );
  assert.deepEqual(await recall(4), expected);
  const first = probe.inspect()['batch.memory.extracts'];
  const { documents } = await ws.readAll(id, signal);
  ws.discardIndex(true);
  assert.deepEqual(
    await probe.run('supplied', () =>
      recallBookMemory(ws, id, { query: '金钥匙', chapterId: ref(4).id, documents }),
    ),
    expected,
  );
  assert.equal(probe.inspect()['io:supplied:full'] ?? 0, 0);
  assert.deepEqual(await recall(2), await recall(2, direct));
  assert.equal((await recall()).earlierStory.length, 0);
  assert.equal(probe.inspect()['batch.memory.extracts'], first);
  const b = await create();
  await recall(4, ws, b);
  assert.ok(probe.inspect()['batch.memory.extracts'] > first);
  await put(id, 1, '银锁。');
  assert.deepEqual(await recall(4), await recall(4, direct));
  assert.ok(!(await recall(4)).earlierStory.some((row) => row.id === ref(1).id));
  const small = await fixture(t, ['金钥匙。'.repeat(600), '金钥匙。', '暂无'], {
    memoryBytes: 1600,
    searchBytes: 1500,
  });
  assert.deepEqual(await small.recall(3), await small.recall(3, small.direct));
  await small.search({ queries: ['银锁'] });
  assert.ok(small.probe.inspect()['batch.memory.evictions'] > 0);
  assert.ok(small.probe.inspect()['batch.memory.cacheBytes'] <= 1600);
  assert.ok(small.probe.inspect()['batch.search.cacheBytes'] <= 1500);
});

test('a partial memory selection preserves other sources and a cancelled batch publishes nothing', async (t) => {
  const { ws, id, recall, memory, probe } = await fixture(t, ['金钥匙。', '银簪。', '目标']);
  await recall(3);
  const original = JSON.parse(await memory());
  const { documents } = await ws.readAll(id, signal);
  const selected = documents.filter((doc) => doc.id !== ref(2).id);
  await recallBookMemory(ws, id, { signal, query: '银簪', chapterId: ref(3).id, documents: selected });
  assert.deepEqual(JSON.parse(await memory()).sources, original.sources);
  assert.equal(await memory(), JSON.stringify(original));
  const before = await memory();
  const controller = new AbortController();
  probe.inspect({ hold: 'batch.memory' });
  const pending = recallBookMemory(ws, id, {
    signal: controller.signal,
    query: '银簪',
    chapterId: ref(3).id,
  });
  await paused(probe, 'batch.memory');
  const count = probe.inspect()['batch.memory.turns'];
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(probe.inspect()['batch.memory.turns'], count);
  assert.equal(await memory(), before);
});

test('a late recall cannot replace a new source, corrected rules, dream notes or restored book', async (t) => {
  const { ws, id, recall, probe, memory, put } = await fixture(t, ['金钥匙', '目标']);
  const tools = bookMemoryTools(ws, id);
  const rule = (tool: string, args: object) =>
    tools
      .find((item) => item.name === 'book_memory_' + tool)!
      .execute(args, { signal } as RunContext) as Promise<{ id: string }>;
  const old = await rule('remember', { text: '曾经' });
  const forgotten = await rule('remember', { text: '删除' });
  probe.inspect({ hold: 'batch.memory.index' });
  const previous = recall(2);
  await paused(probe, 'batch.memory.index');
  await rule('remember', { id: old.id, text: '最新' });
  await rule('forget', { id: forgotten.id });
  await saveBookDreams(ws, id, { notes: ['笔记'], through: { one: 4 } }, signal);
  await put(id, 1, '银簪');
  assert.equal((await recall(2)).earlierStory.length, 0);
  const latest = await memory();
  probe.inspect({ release: 'batch.memory.index' });
  const refreshed = await previous;
  assert.deepEqual(refreshed.earlierStory, []);
  assert.deepEqual(refreshed.conventions, [{ id: old.id, text: '最新' }]);
  assert.equal(await memory(), latest);
  assert.deepEqual(JSON.parse(latest).conventions, [{ id: old.id, text: '最新' }]);
  assert.deepEqual(JSON.parse(latest).dreams, { notes: ['笔记'], through: { one: 4 } });

  probe.inspect({ hold: 'batch.memory.index' });
  const moved = recall(2);
  await paused(probe, 'batch.memory.index', 2);
  await ws.moveBookToTrash(id);
  await ws.restoreTrashedBook(id);
  probe.inspect({ release: 'batch.memory.index' });
  await assert.rejects(moved);
  assert.equal(await memory(), latest);
});

test('changing a supplied source reports a conflict and repeated changes stop after one full retry', async (t) => {
  const { ws, id, recall, direct } = await fixture(t, ['金钥匙。', '目标']);
  const { documents } = await ws.readAll(id, signal);
  const original = await direct.readAll(id, signal);
  let changes = 0;
  const edit = async (service = ws) => {
    const doc = await service.readDocument(id, ref(1), signal);
    const result = await service.writeChanges(id, [
      { ...doc, expect: doc.revision, body: '金钥匙。' + ++changes },
    ]);
    assert.equal(result.error, undefined);
  };
  await edit(direct);
  await assert.rejects(
    recallBookMemory(direct, id, {
      signal,
      query: '金钥匙',
      chapterId: ref(2).id,
      documents: original.documents,
    }),
    { diagnosticReason: 'conflict' },
  );
  await edit();
  await assert.rejects(
    recallBookMemory(ws, id, { signal, query: '金钥匙', chapterId: ref(2).id, documents }),
    { diagnosticReason: 'conflict' },
  );
  const read = ws.memoryDocuments.bind(ws);
  const reads = t.mock.method(ws, 'memoryDocuments', async (...args: Parameters<typeof read>) => {
    const current = await read(...args);
    await edit();
    return current;
  });
  await assert.rejects(recall(2), { diagnosticReason: 'conflict' });
  assert.equal(reads.mock.callCount(), 2);
});

test('bulk reads share a FIFO and cancellation releases waiting slots without consuming the next turn', async () => {
  const probe = new ReadProbe();
  const scheduler = new BatchWork(probe, { concurrency: 1 });
  const block = Promise.withResolvers<void>();
  const first = scheduler.read('memory', signal, () => block.promise);
  const cancel = new AbortController();
  const calls: string[] = [];
  const second = scheduler.read('search', cancel.signal, async () => calls.push('cancelled'));
  const later = (['diagnostics', 'search', 'memory'] as const).map((kind) =>
    scheduler.read(kind, signal, async () => calls.push(kind)),
  );
  cancel.abort();
  await assert.rejects(second, { name: 'AbortError' });
  block.resolve();
  await first;
  await Promise.all(later);
  assert.deepEqual(calls, ['diagnostics', 'search', 'memory']);
  assert.equal(probe.inspect()['batch.readers.peak'], 1);
});

test('foreground edits progress between batches and concurrent background work eventually settles', async (t) => {
  const { ws, id, probe, search, create, recall } = await fixture(
    t,
    Array(40).fill('金钥匙。'.repeat(250)),
  );
  const other = await create();
  probe.inspect({ hold: 'batch.search' });
  const pending = search({ queries: ['未命中'] });
  await paused(probe, 'batch.search');
  const progress = Promise.all([recall(40, ws, other), ws.readDiagnostics(other, signal)]);
  const first = await ws.readDocument(id, ref(1), signal, true);
  assert.equal(
    (await ws.writeChanges(id, [{ ...first, expect: first.revision, body: '作者保存' }])).error,
    undefined,
  );
  assert.equal((await ws.readDocument(id, ref(1), signal, true)).body, '作者保存');
  probe.inspect({ release: 'batch.search' });
  let running = true;
  let reads = 0;
  const load = (async () => {
    while (running) {
      await ws.readDocument(id, ref(2), signal, true);
      reads++;
    }
  })();
  try {
    const [page, [result, diagnostics]] = await Promise.all([pending, progress]);
    assert.equal(page.incomplete, true);
    assert.equal(result.earlierStory.length, 8);
    assert.deepEqual(diagnostics.diagnostics, []);
  } finally {
    running = false;
    await load;
  }
  assert.ok(reads > 0);
  assert.equal(probe.inspect()['batch.readers.peak'], 2);
});

test('a stopped search does not cancel another search or a fact scan sharing the FIFO', async (t) => {
  const { ws, id, probe, search } = await fixture(t, Array(16).fill('金钥匙。'), { concurrency: 1 });
  const controller = new AbortController();
  probe.inspect({ hold: 'batch.search' });
  const args = { queries: ['金钥匙'], type: 'chapter' };
  const stopped = assert.rejects(search(args, undefined, ws, controller.signal), { name: 'AbortError' });
  await paused(probe, 'batch.search');
  const live = search(args);
  const inventory = ws.readFacts(id, signal);
  controller.abort();
  await stopped;
  assert.equal((await live).search?.matched, 16);
  assert.equal((await inventory).documents.length, 18);
  assert.equal(probe.inspect()['batch.readers.peak'], 1);
});

test('hot expanded searches verify every revision and only materialize the page', async (t) => {
  const body = ('金钥匙🔑\n\n' + '雾'.repeat(420) + '\n\n').repeat(12);
  const { ws, probe, direct, search } = await fixture(t, [...Array(18).fill(body), '零命中']);
  const args = { queries: ['金钥匙', '钥匙'], type: 'chapter' };
  const first = await search(args);
  ws.discardIndex(true);
  const before = probe.inspect();
  assert.deepEqual(await probe.run('hot', () => search(args)), first);
  const hot = probe.inspect();
  assert.equal(hot['io:hot:full'], 19);
  assert.equal(hot['io:hot:parse'], 8);
  assert.equal(hot['batch.search.scanBytes'], before['batch.search.scanBytes']);
  assert.equal(hot['batch.search.hits'] - (before['batch.search.hits'] ?? 0), 19);
  for (const offset of [20, 175]) {
    ws.discardIndex(true);
    const page = await probe.run('page' + offset, () => search({ ...args, offset }));
    assert.deepEqual(page, await search({ ...args, offset }, undefined, direct));
    assert.equal(probe.inspect()['io:page' + offset + ':parse'], 8);
    assert.equal(!!probe.inspect()['batch.search.rescanBytes'], offset === 175);
  }
});

test('deferred chapters retain all ranking inputs, ties, title hits and exact excerpts', async (t) => {
  const text = ('林海🌳金钥匙。' + '云'.repeat(340)).repeat(4);
  const { ws, id, put, probe, recall } = await fixture(t, [
    ...Array(14).fill(text),
    ' 无关 ',
    '无关',
    '<!-- reveal:secret -->金钥匙。',
    '目标',
  ]);
  const actual: string[] = [];
  probe.observeRanking = (value) => actual.push(value);
  const compare = async (n: number | undefined, query: string) => {
    actual.length = 0;
    const options = { query, chapterId: n ? ref(n).id : undefined, signal };
    const expected = await independentMemory(ws, id, options);
    const result = await probe.run('deferred', () => recallBookMemory(ws, id, options));
    assert.deepEqual(actual, expected.ranking);
    assert.deepEqual(result, expected.result);
    assert.ok(actual.length > 0);
    return result;
  };
  await recall(18);
  ws.discardIndex(true);
  const first = await compare(18, '金钥匙');
  assert.equal(first.earlierStory.length, 8);
  assert.ok(probe.inspect()['batch.memory.deferred'] >= 14);
  assert.ok(probe.inspect()['io:deferred:full'] < 18);
  assert.equal(probe.inspect()['batch.memory.fullFallback'], undefined);
  await compare(18, '同名章');
  await put(id, 1, '无关', 19);
  await compare(9, '林海');
  assert.deepEqual((await compare(undefined, '金钥匙')).earlierStory, []);
  // A nonempty outline may require looking in real prior prose, never title terms.
  await writeFile(join(ws.bookRoot(id), 'outline.md'), '金钥匙。');
  ws.discardIndex(true);
  await compare(9, '金钥匙');
  assert.ok(probe.inspect()['batch.memory.fullFallback'] > 0);
});

test('a changed deferred winner reranks; missing words and offsets fall back to full sources', async (t) => {
  const { ws, direct, id, probe, put, recall } = await fixture(t, Array(10).fill('金钥匙。'));
  await recall(10);
  ws.discardIndex(true);
  const read = ws.readSavedDocument.bind(ws);
  let replaced = false;
  t.mock.method(ws, 'readSavedDocument', async (...args: Parameters<typeof read>) => {
    if (!replaced) {
      replaced = true;
      await put(id, 1, '银锁。');
    }
    return read(...args);
  });
  const next = await recall(10);
  assert.ok(replaced);
  assert.deepEqual(next, await recall(10, direct));
  assert.equal(next.earlierStory[0].id, ref(2).id);
  ws.discardIndex(true);
  await writeFile(
    join(ws.bookRoot(id), '.fiction-writer', 'memory.json'),
    JSON.stringify({ version: 1, bookId: id, conventions: [], sources: {} }),
  );
  assert.deepEqual(await recall(10), next);
  assert.ok(probe.inspect()['batch.memory.fullFallback'] > 0);
  const cold = await fixture(t, Array(12).fill('金钥匙。'), { memoryBytes: 512 });
  const original = await cold.recall(12);
  cold.ws.discardIndex(true);
  assert.deepEqual(await cold.recall(12), original);
  assert.ok(cold.probe.inspect()['batch.memory.fullFallback'] > 0);
});

test('aborting a memory read in flight counts its bytes but starts no later file or parse', async (t) => {
  const { ws, id, probe } = await fixture(t, Array(8).fill('金钥匙。'), { concurrency: 1 });
  const cancel = new AbortController();
  const read = fs.readFile;
  const calls = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof read>) => {
    assert.equal(cancel.signal.aborted, false);
    const bytes = await read(...args);
    // The OS completed this read, but the caller has not resumed to decode the bytes yet.
    cancel.abort();
    return bytes;
  });
  await assert.rejects(
    probe.run('stop', () =>
      recallBookMemory(ws, id, {
        signal: cancel.signal,
        chapterId: ref(8).id,
        query: '金钥匙',
      }),
    ),
    { name: 'AbortError' },
  );
  assert.ok(cancel.signal.aborted);
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(probe.inspect()['io:stop:full'], 1);
  assert.equal(probe.inspect()['io:stop:parse'] ?? 0, 0);
  assert.equal(probe.inspect()['batch.memory.extracts'] ?? 0, 0);
  assert.equal(ws.batches.busy, false);
  calls.mock.restore();
  await assert.rejects(fs.stat(join(ws.bookRoot(id), '.fiction-writer', 'memory.json')), {
    code: 'ENOENT',
  });
});

for (const reverse of [false, true])
  for (const [mode, via] of [
    ['resident', 'strong'],
    ['evicted', 'strong'],
    ['resident', 'desktop'],
    ['evicted', 'guard'],
    ['fallback', 'raw'],
  ] as const)
    test('recall reranks all sources: ' + mode + ' ' + via + ' reverse=' + reverse, async (t) => {
      const { ws, book, signal, during, expected, probe } = await transfer(t, 'memory', reverse);
      const options = { query: '金钥匙', chapterId: 'ch-7', signal };
      const read = () => recallBookMemory(ws, book, options);
      const path = join(ws.bookRoot(book), '.fiction-writer', 'memory.json');
      await read();
      if (mode !== 'resident') ws.discardIndex(true);
      if (mode === 'fallback')
        await writeFile(
          path,
          JSON.stringify({ version: 1, bookId: book, conventions: [], sources: {} }),
        );
      const ranking: string[] = [];
      probe.observeRanking = (value) => ranking.push(value);
      const result = await during(read, via, mode === 'fallback' ? 'fallback' : 'both');
      assert.equal(probe.inspect()['batch.memory.rerank'], 1);
      assert.deepEqual(
        result.earlierStory.map((doc) => doc.id),
        [expected],
      );
      const sidecar = await readFile(path, 'utf8');
      const oracle = await independentMemory(ws, book, options);
      assert.deepEqual(ranking, oracle.ranking);
      assert.ok(ranking.length > 0);
      assert.deepEqual(result, oracle.result);
      assert.deepEqual(JSON.parse(sidecar), oracle.sidecar);
      assert.deepEqual(await read(), result);
      assert.equal(await readFile(path, 'utf8'), sidecar);
    });

for (const point of ['before', 'batch.memory.index', 'beforeReplace'])
  test('a rejected write protects a draft snapshot: ' + point, async (t) => {
    const { ws, book, signal, file, observe, probe } = await transfer(t, 'memory', false);
    const { documents } = await ws.readAll(book, signal);
    const subset = documents.filter((d) => d.id === 'ch-1' || d.id === 'ch-7');
    const reject = (input: typeof documents) =>
      assert.rejects(
        recallBookMemory(ws, book, { documents: input, signal, query: '金钥匙', chapterId: 'ch-7' }),
        { diagnosticReason: 'conflict' },
      );
    const alter = async () => {
      await writeFile(file(1), chapterFile(1, '无关信息'));
      // The raw preflight can run while the memory queue is staging a file.
      await observe(point === 'beforeReplace' ? 'raw' : 'desktop');
    };
    if (point === 'before') await alter();
    else {
      probe.inspect({ hold: point });
      const old = reject(subset);
      try {
        await paused(probe, point);
        await alter();
      } finally {
        probe.inspect({ release: point });
      }
      await old;
    }
    await reject(documents);
    await reject(subset);
    assert.equal(probe.inspect()['batch.memory.extracts'] ?? 0, 0);
    await assert.rejects(fs.stat(join(ws.bookRoot(book), '.fiction-writer', 'memory.json')), {
      code: 'ENOENT',
    });
  });

test('a missing term fallback cannot reset the one whole-corpus retry', async (t) => {
  const { ws, probe, id, recall, put } = await fixture(t, Array(7).fill('金钥匙。'), {
    memoryBytes: 64,
  });
  await recall(7);
  ws.discardIndex(true);
  const read = ws.memoryDocuments.bind(ws);
  let full = 0;
  const preparations = t.mock.method(ws, 'memoryDocuments', async (...args: Parameters<typeof read>) => {
    const result = await read(...args);
    if (!args[2]) {
      await put(id, 1, '改动' + ++full);
      await ws.readSavedDocument(id, ref(1), signal);
    }
    return result;
  });
  await assert.rejects(recall(7), { diagnosticReason: 'conflict' });
  assert.equal(probe.inspect()['batch.memory.fullFallback'], 1);
  assert.equal(probe.inspect()['batch.memory.rerank'], 1);
  assert.equal(preparations.mock.callCount(), 3);
});

test('filtered snapshots cannot restore a removed clue or delete omitted sources', async (t) => {
  const { ws, id, probe, recall, memory } = await fixture(t, ['金钥匙。', '金钥匙。', '目标']);
  const { documents } = await ws.readAll(id, signal);
  const subset = documents.filter((doc) => [ref(1).id, ref(3).id].includes(doc.id));
  const lookup = (docs: typeof documents) =>
    recallBookMemory(ws, id, { signal, query: '金钥匙', chapterId: ref(3).id, documents: docs });
  const first = subset[0];
  assert.equal(
    (await ws.writeChanges(id, [{ ...first, expect: first.revision, body: '银锁。' }])).committed.length,
    1,
  );
  assert.deepEqual(
    (await recall(3)).earlierStory.map((d) => d.id),
    [ref(2).id],
  );
  const current = await memory();
  for (const stale of [documents, subset]) {
    await assert.rejects(lookup(stale), { diagnosticReason: 'conflict' });
    assert.equal(await memory(), current);
  }
  const fresh = await ws.readAll(id, signal);
  const selected = fresh.documents.filter((doc) => doc.type === 'chapter' && doc.id !== ref(2).id);
  ws.discardIndex(true);
  await probe.run('filtered', async () => {
    assert.deepEqual((await lookup(selected)).earlierStory, []);
    assert.equal((await lookup(fresh.documents)).earlierStory.length, 1);
  });
  assert.equal(probe.inspect()['io:filtered:full'] ?? 0, 0);
  assert.deepEqual(JSON.parse(await memory()).sources, JSON.parse(current).sources);
});

test('foreign, mixed, cloned and moved snapshots cannot publish terms or offsets', async (t) => {
  const { ws, id, probe, recall, create, put } = await fixture(t, ['金钥匙。', '目标']);
  const peer = await create();
  await put(peer, 1, '银锁。');
  await saveBookDreams(ws, peer, { notes: ['保留'], through: { one: 7 } }, signal);
  await bookMemoryTools(ws, peer)
    .find((tool) => tool.name === 'book_memory_remember')!
    .execute({ text: '约定' }, { signal } as RunContext);
  const own = await recall(2, ws, peer);
  assert.deepEqual(own.earlierStory, []);
  const path = join(ws.bookRoot(peer), '.fiction-writer', 'memory.json');
  const before = await readFile(path, 'utf8');
  const chapters = async (bookId: string) =>
    (await ws.readAll(bookId)).documents.filter((doc) => doc.type === 'chapter');
  const a = await chapters(id),
    b = await chapters(peer);
  const reject = async (docs: typeof a) => {
    const extracts = probe.inspect()['batch.memory.extracts'];
    await assert.rejects(
      recallBookMemory(ws, peer, { documents: docs, chapterId: ref(2).id, query: '金钥匙', signal }),
      { diagnosticReason: 'conflict' },
    );
    assert.equal(await readFile(path, 'utf8'), before);
    assert.equal(probe.inspect()['batch.memory.extracts'], extracts);
  };
  for (const docs of [a, [a[0], b[1]], structuredClone(b), [b[0], b[0], b[1]], []]) await reject(docs);
  const altered = await chapters(peer);
  altered[0].body = '金钥匙。';
  await reject(altered);
  await ws.moveBookToTrash(peer);
  await ws.restoreTrashedBook(peer);
  await reject(b);
  assert.deepEqual(await recall(2, ws, peer), own);
});

test('a once-valid subset cannot publish after a later observation before the memory merge', async (t) => {
  const { ws, probe, id, recall, memory, put } = await fixture(t, ['金钥匙。', '银簪。', '目标']);
  const documents = (await ws.readAll(id, signal)).documents.filter((d) => d.id !== ref(2).id);
  probe.inspect({ hold: 'batch.memory.index' });
  const pending = assert.rejects(
    recallBookMemory(ws, id, { signal, query: '金钥匙', chapterId: ref(3).id, documents }),
    { diagnosticReason: 'conflict' },
  );
  await paused(probe, 'batch.memory.index');
  await put(id, 1, '银锁。');
  await ws.readSavedDocument(id, ref(1), signal);
  await saveBookDreams(ws, id, { notes: ['最新笔记'], through: { one: 6 } }, signal);
  const durable = await memory();
  probe.inspect({ release: 'batch.memory.index' });
  await pending;
  assert.equal(await memory(), durable);
  assert.equal(probe.inspect()['batch.memory.extracts'] ?? 0, 0);
  assert.deepEqual((await recall(3)).earlierStory, []);
  assert.deepEqual(JSON.parse(await memory()).dreams, { notes: ['最新笔记'], through: { one: 6 } });
});

test('the independent oracle starts without candidate offsets or terms at every comparison', async (t) => {
  const { ws, id, recall, memory } = await fixture(t, ['金钥匙🔑后续。', '其他', '目标']);
  await saveBookDreams(ws, id, { notes: ['仍需保存'], through: { a: 5 } }, signal);
  await recall(3);
  const file = JSON.parse(await memory());
  const key = 'chapter/' + ref(1).id;
  file.sources[key].passages = [];
  await writeFile(join(ws.bookRoot(id), '.fiction-writer', 'memory.json'), JSON.stringify(file));
  const expected = await independentMemory(ws, id, {
    signal,
    query: '金钥匙',
    chapterId: ref(3).id,
    includeDreamNotes: true,
  });
  assert.notDeepEqual(expected.sidecar.sources[key], file.sources[key]);
  assert.deepEqual(
    expected.result.earlierStory.map((row) => row.excerpt),
    ['金钥匙🔑后续。'],
  );
  assert.deepEqual(expected.sidecar.dreams, file.dreams);
  assert.deepEqual(JSON.parse(await memory()), file);
});

for (const evicted of [false, true])
  test('same-revision offsets require all canonical windows: evicted=' + evicted, async (t) => {
    const text = '金钥匙🔑' + '雾'.repeat(870) + ' '.repeat(1400) + '后续金钥匙。';
    const { ws, id, probe, recall, memory } = await fixture(t, [text, '  ', '金钥匙。', '目标']);
    const path = join(ws.bookRoot(id), '.fiction-writer', 'memory.json');
    const key = 'chapter/' + ref(1).id;
    await saveBookDreams(ws, id, { notes: ['笔记'], through: { a: 6 } }, signal);
    await recall(4);
    const file = JSON.parse(await memory());
    const valid: number[][] = file.sources[key].passages;
    assert.ok(valid[1][0] < valid[0][1]);
    assert.ok(valid.some(([start], i) => i > 0 && valid[i - 1][1] < start));
    assert.equal(file.sources['chapter/' + ref(2).id], undefined);
    const bad = [
      [],
      valid.slice(1),
      valid.toReversed(),
      [valid[0], valid[0], ...valid.slice(2)],
      [[0, 4]],
      [[4, 100]],
    ];
    const ranking: string[] = [];
    probe.observeRanking = (hash) => ranking.push(hash);
    for (const passages of bad) {
      const candidate = structuredClone(file);
      candidate.sources[key].passages = passages;
      await writeFile(path, JSON.stringify(candidate));
      if (evicted) ws.discardIndex(true);
      const options = { signal, chapterId: ref(4).id, query: '金钥匙 同名章', includeDreamNotes: true };
      const expected = await independentMemory(ws, id, options);
      ranking.length = 0;
      const actual = await recallBookMemory(ws, id, options);
      assert.deepEqual(ranking, expected.ranking);
      assert.deepEqual(actual, expected.result);
      assert.ok(actual.earlierStory.some((d) => d.id === ref(1).id));
      for (const item of actual.earlierStory) {
        assert.ok(item.excerpt.isWellFormed());
        if (item.id === ref(1).id) assert.equal(item.excerpt, text.slice(...item.range));
      }
      assert.deepEqual(JSON.parse(await memory()), file);
    }
    const stamp = (await fs.stat(path, { bigint: true })).mtimeNs;
    await recall(4);
    assert.equal((await fs.stat(path, { bigint: true })).mtimeNs, stamp);
    if (evicted) assert.ok(probe.inspect()['batch.memory.deferred'] > 0);
  });

test('a cold rebuild ignores split surrogate offsets even if the cache write fails', async (t) => {
  const { ws, id, memory, recall } = await fixture(t, ['金钥匙🔑后续。', '目标']);
  await recall(2);
  const path = join(ws.bookRoot(id), '.fiction-writer', 'memory.json');
  const file = JSON.parse(await memory());
  file.sources['chapter/' + ref(1).id].passages = [[0, 4]];
  await writeFile(path, JSON.stringify(file));
  ws.discardIndex();
  const expected = await independentMemory(ws, id, { signal, chapterId: ref(2).id, query: '金钥匙' });
  const rename = fs.rename;
  let blocked = 0;
  const lock = t.mock.method(fs, 'rename', async (...args: Parameters<typeof rename>) => {
    if (args[1] === path) {
      blocked++;
      throw Error('write denied');
    }
    return rename(...args);
  });
  const result = await recall(2);
  assert.deepEqual(result, expected.result);
  assert.equal(result.earlierStory[0].excerpt, '金钥匙🔑后续。');
  assert.equal(blocked, 1);
  assert.deepEqual(JSON.parse(await memory()), file);
  lock.mock.restore();
  assert.deepEqual(await recall(2), result);
  assert.deepEqual(JSON.parse(await memory()).sources, expected.sidecar.sources);
});

test('editing the returned evidence does not change a canonical passage proof', async (t) => {
  const { ws, recall, memory } = await fixture(t, ['金钥匙🔑后续。', '目标']);
  const result = await recall(2);
  const before = await memory();
  result.earlierStory[0].range[1] = 4;
  ws.discardIndex(true);
  assert.equal((await recall(2)).earlierStory[0].excerpt, '金钥匙🔑后续。');
  assert.equal(await memory(), before);
});

test('a strong observation after staging still prevents the old snapshot sidecar rename', async (t) => {
  const { ws, id, probe, put, memory } = await fixture(t, ['金钥匙。', '目标']);
  const { documents } = await ws.readAll(id, signal);
  await put(id, 1, '银锁。');
  probe.inspect({ hold: 'indexed' });
  const strong = ws.readSavedDocument(id, ref(1), signal);
  await paused(probe, 'indexed');
  probe.inspect({ hold: 'beforeReplace' });
  const stale = assert.rejects(
    recallBookMemory(ws, id, { signal, documents, chapterId: ref(2).id, query: '金钥匙' }),
    { diagnosticReason: 'conflict' },
  );
  try {
    await paused(probe, 'beforeReplace');
    probe.inspect({ release: 'indexed' });
    assert.equal((await strong).body, '银锁。');
  } finally {
    probe.inspect({ release: 'indexed' });
    probe.inspect({ release: 'beforeReplace' });
  }
  await stale;
  await assert.rejects(memory(), { code: 'ENOENT' });
  assert.equal(probe.inspect()['batch.memory.extracts'] ?? 0, 0);
});

for (const subset of [false, true])
  test('a covered blank loses its old entry on the first merge: partial=' + subset, async (t) => {
    const { ws, id, probe, recall, memory } = await fixture(t, ['金钥匙。', '旧稿', '金钥匙。', '目标']);
    await saveBookDreams(ws, id, { notes: ['保留笔记'], through: { session: 4 } }, signal);
    const remember = bookMemoryTools(ws, id).find((tool) => tool.name === 'book_memory_remember')!;
    await remember.execute({ text: '保留约定' }, { signal } as RunContext);
    await recall(4);
    const before = JSON.parse(await memory());
    const key = (n: number) => 'chapter/' + ref(n).id;
    assert.ok(before.sources[key(1)]);
    const originals = (await ws.readAll(id)).documents.filter((d) => d.type === 'chapter');
    const edit = await ws.writeChanges(
      id,
      originals
        .slice(0, 2)
        .map((doc, i) => ({ ...doc, expect: doc.revision, body: i ? '新版金钥匙。' : ' \r\n  ' })),
    );
    assert.equal(edit.committed.length, 2);
    const fresh = (await ws.readAll(id)).documents;
    const documents = subset ? fresh.filter((d) => d.id !== ref(3).id) : fresh;
    const current = () =>
      recallBookMemory(ws, id, { query: '金钥匙', chapterId: ref(4).id, documents, signal });
    const result = await probe.run('fresh', current);
    const source = await memory();
    const after = JSON.parse(source);
    assert.equal(after.sources[key(1)], undefined);
    assert.equal(after.sources[key(2)].revision, fresh.find((d) => d.id === ref(2).id)!.revision);
    assert.deepEqual(after.sources[key(3)], before.sources[key(3)]);
    assert.deepEqual(after.conventions, before.conventions);
    assert.deepEqual(after.dreams, before.dreams);
    assert.deepEqual(
      result.earlierStory.map((d) => d.id),
      subset ? [ref(2).id] : [ref(2).id, ref(3).id],
    );
    assert.equal(probe.inspect()['io:fresh:full'] ?? 0, 0);
    const rename = t.mock.method(fs, 'rename');
    assert.deepEqual(await current(), result);
    assert.equal(rename.mock.callCount(), 0);
    assert.equal(await memory(), source);
  });

test('a failed chapter read does not authorize pruning its unobserved offsets', async (t) => {
  const { ws, id, recall, memory } = await fixture(t, ['金钥匙。', '无关', '目标']);
  await recall(3);
  const before = JSON.parse(await memory());
  ws.discardIndex();
  const read = fs.readFile;
  let denied = 0;
  const hook = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof read>) => {
    if (String(args[0]).endsWith('chapter-1.md')) {
      denied++;
      throw Error('unreadable');
    }
    return read(...args);
  });
  const partial = await recall(3);
  hook.mock.restore();
  assert.ok(denied > 0);
  assert.deepEqual(partial.earlierStory, []);
  assert.deepEqual(JSON.parse(await memory()), before);
  assert.equal((await recall(3)).earlierStory[0]?.id, ref(1).id);
});

for (const cap of ['sources', 'passages'])
  test('partial refill keeps omitted records at the ' + cap + ' limit', async (t) => {
    const libraryRoot = await mkdtemp(join(tmpdir(), 'writer-partial-cap-'));
    t.after(() => rm(libraryRoot, { recursive: true, force: true }));
    const probe = new ReadProbe();
    const ws = new WorkspaceService({ libraryRoot, probe });
    await ws.init();
    const n = cap === 'sources' ? 1201 : 8;
    // A 480-unit window with 70 overlap advances by 410. Six ordinary ASCII
    // chapters yield exactly 24,000 canonical passages without synthetic offsets.
    const dense = 'a'.repeat(410 * 4000 + 70);
    await seedBook(libraryRoot, n, (i) =>
      i === 1 ? '金钥匙。' : i === n ? '目标' : cap === 'sources' ? '无关' : dense,
    );
    const chapters = (await ws.readAll(book)).documents.filter((doc) => doc.type === 'chapter');
    assert.equal(chapters.length, n);
    const original = chapters.slice(cap === 'sources' ? 0 : 1, -1);
    await recallBookMemory(ws, book, { documents: original, query: '', signal });
    const path = join(ws.bookRoot(book), '.fiction-writer', 'memory.json');
    const before = await readFile(path, 'utf8');
    const entries = JSON.parse(before).sources;
    assert.equal(entries['chapter/ch-' + n], undefined);
    if (cap === 'sources') {
      assert.equal(Object.keys(entries).length, 1200);
      assert.ok(entries['chapter/ch-1']);
    } else {
      assert.equal(Object.keys(entries).length, 6);
      for (const doc of original) assert.equal(entries['chapter/' + doc.id].passages.length, 4000);
    }
    const options = {
      signal,
      chapterId: 'ch-' + n,
      documents: [chapters[0], chapters.at(-1)!],
      query: '金钥匙',
    };
    const expected = await independentMemory(ws, book, options);
    ws.discardIndex(true);
    const ranking: string[] = [];
    probe.observeRanking = (value) => ranking.push(value);
    const rename = t.mock.method(fs, 'rename');
    const result = await probe.run('partial', () => recallBookMemory(ws, book, options));
    assert.equal(probe.inspect()['io:partial:full'] ?? 0, 0);
    assert.deepEqual(result, expected.result);
    assert.deepEqual(
      result.earlierStory.map((d) => d.id),
      ['ch-1'],
    );
    assert.deepEqual(ranking, expected.ranking);
    assert.ok(ranking.length > 0);
    assert.equal(rename.mock.callCount(), 0);
    const after = JSON.parse(await readFile(path, 'utf8')).sources;
    assert.deepEqual(Object.keys(after), Object.keys(entries));
    for (const key of Object.keys(entries)) assert.deepEqual(after[key], entries[key]);
  });

for (const evicted of [false, true])
  test('an ID-only deletion reranks the whole corpus: evicted=' + evicted, async (t) => {
    const { ws, book, signal, probe, removeDuring } = await transfer(t, 'memory', false);
    const options = { signal, query: '金钥匙', chapterId: 'ch-7' };
    const recall = () => recallBookMemory(ws, book, options);
    assert.equal((await recall()).earlierStory[0].id, 'ch-1');
    if (evicted) ws.discardIndex(true);
    const ranking: string[] = [];
    probe.observeRanking = (hash) => ranking.push(hash);
    const actual = await removeDuring(recall);
    assert.equal(probe.inspect()['batch.memory.rerank'], 1);
    const reference = await independentMemory(ws, book, options);
    assert.ok(ranking.length);
    assert.deepEqual(ranking, reference.ranking);
    assert.deepEqual(actual, reference.result);
    assert.deepEqual(actual.earlierStory, []);
    const stored = JSON.parse(
      await readFile(join(ws.bookRoot(book), '.fiction-writer', 'memory.json'), 'utf8'),
    );
    assert.deepEqual(stored, reference.sidecar);
    assert.equal(stored.sources['chapter/ch-1'], undefined);
  });

for (const point of ['before', 'batch.memory.index', 'beforeReplace'])
  test('an ID-only deletion prevents a stale snapshot merge: ' + point, async (t) => {
    const { ws, book, signal, file, probe, confirmMissing } = await transfer(t, 'memory', false);
    const path = join(ws.bookRoot(book), '.fiction-writer', 'memory.json');
    if (point !== 'before')
      await saveBookDreams(ws, book, { notes: ['仍需保留'], through: { session: 5 } }, signal);
    const prior = point === 'before' ? undefined : await readFile(path, 'utf8');
    const { documents } = await ws.readAll(book, signal);
    const subset = documents.filter((d) => d.id === 'ch-1' || d.id === 'ch-6');
    const reject = (input: typeof documents) =>
      assert.rejects(
        recallBookMemory(ws, book, { query: '金钥匙', chapterId: 'ch-6', documents: input, signal }),
        { diagnosticReason: 'conflict' },
      );
    await fs.unlink(file(1));
    if (point === 'before') await confirmMissing();
    else {
      // Start the inventory outside the sidecar queue, but delay delivery of its
      // missing-member observation until the writer reaches the selected boundary.
      const arrived = Promise.withResolvers<void>(),
        release = Promise.withResolvers<void>();
      const list = fs.readdir;
      const hook = t.mock.method(fs, 'readdir', async (...args: Parameters<typeof list>) => {
        const rows = await list(...args);
        if (args[0] === join(ws.bookRoot(book), 'chapters')) {
          arrived.resolve();
          await release.promise;
        }
        return rows;
      });
      const check = confirmMissing();
      await Promise.race([arrived.promise, check.then(() => assert.fail('inventory bypassed'))]);
      hook.mock.restore();
      probe.inspect({ hold: point });
      const stale = reject(subset);
      try {
        await paused(probe, point);
        release.resolve();
        await check;
      } finally {
        release.resolve();
        probe.inspect({ release: point });
      }
      await stale;
    }
    await reject(documents);
    await reject(subset);
    assert.equal(probe.inspect()['batch.memory.extracts'] ?? 0, 0);
    if (prior === undefined) await assert.rejects(fs.stat(path), { code: 'ENOENT' });
    else assert.equal(await readFile(path, 'utf8'), prior);
  });

for (const via of ['direct', 'navigation', 'other search'])
  test('stable subsets survive a touched file: ' + via, async (t) => {
    const { ws, id, probe, search } = await fixture(t, ['金钥匙。', '金钥匙线索。', '目标']);
    const { documents } = await ws.readAll(id, signal);
    const inputs = [documents, documents.filter((d) => d.id === ref(1).id || d.id === ref(3).id)];
    const recall = (docs: typeof documents) =>
      recallBookMemory(ws, id, { signal, chapterId: ref(3).id, query: '金钥匙', documents: docs });
    const expected = [await recall(inputs[0]), await recall(inputs[1])];
    assert.ok(expected[0].earlierStory.some((x) => x.id === ref(2).id));
    assert.ok(!expected[1].earlierStory.some((x) => x.id === ref(2).id));
    const first = documents.find((d) => d.id === ref(1).id)!;
    const path = join(ws.bookRoot(id), 'chapters', first.id + '.md');
    const st = await fs.stat(path);
    await fs.utimes(path, st.atime, new Date(st.mtimeMs + 3000));
    if (via === 'navigation') {
      const navigation = await ws.readNavigation(id, signal);
      assert.ok(navigation.documents.some((d) => d.id === first.id));
    } else if (via === 'other search')
      assert.equal(
        (await search({ type: 'chapter', documentId: first.id, queries: ['金钥匙'] })).search?.complete,
        true,
      );
    assert.equal((await ws.readSavedDocument(id, first, signal)).revision, first.revision);
    for (const [i, input] of inputs.entries())
      assert.deepEqual(await probe.run('stable', () => recall(input)), expected[i]);
    assert.equal(probe.inspect()['io:stable:full'] ?? 0, 0);
  });

for (const supplied of [false, true])
  test('a raw check before cold registration prevents stale memory: supplied=' + supplied, async (t) => {
    const { ws, book, signal, beforeRegistration } = await transfer(t, 'memory', false);
    const options = { query: '金钥匙', chapterId: 'ch-7', signal };
    const read = async () =>
      recallBookMemory(ws, book, {
        ...options,
        documents: supplied ? (await ws.readAll(book, signal)).documents : undefined,
      });
    const result = await beforeRegistration(read, 'clear');
    const expected = await independentMemory(ws, book, options);
    assert.deepEqual(result, expected.result);
    assert.deepEqual(result.earlierStory, []);
    const memory = await readFile(join(ws.bookRoot(book), '.fiction-writer', 'memory.json'), 'utf8');
    assert.deepEqual(JSON.parse(memory), expected.sidecar);
  });
