import assert from 'node:assert/strict';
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
  const read = ws.readDocument.bind(ws);
  let reads = 0;
  t.mock.method(ws, 'readDocument', async (...args: Parameters<typeof read>) => {
    if (++reads === 2) await put(id, 1, '新稿');
    return read(...args);
  });
  const query = { queries: ['金钥匙'], scope: { to: 1 }, offset: 12 };
  const stale = await search(query);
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
  assert.deepEqual(
    await recallBookMemory(ws, id, { query: '金钥匙', chapterId: ref(4).id, documents }),
    expected,
  );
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
