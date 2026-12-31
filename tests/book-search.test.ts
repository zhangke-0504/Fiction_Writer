import assert from 'node:assert/strict';
import { renderDocument } from '../electron/documents.js';
import { observers, transfer } from './manuscript-race-fixture.js';
import { promises as fs } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { recallBookMemory } from '../electron/agent/book-memory.js';
import { bookReadTools, bookSearchTool } from '../electron/agent/book-read-tools.js';
import type { RunContext } from '../electron/agent/runs.js';
import {
  bookSearchSources,
  projectReadResult,
  type BookSearchPage,
  type DocumentPage,
} from '../electron/agent/tool-context.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const chapter = (id: string, order: number, body: string) => ({
  type: 'chapter' as const,
  id,
  expect: null,
  fields: { title: '试验章节', order },
  body,
});

async function fixture(t: TestContext, ...chapters: ReturnType<typeof chapter>[]) {
  const root = await mkdtemp(join(tmpdir(), 'writer-chapter-search-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let beforeReplace: (() => Promise<void>) | undefined;
  const probe = new ReadProbe();
  const ws = new WorkspaceService({ libraryRoot: root, probe, beforeReplace: () => beforeReplace?.() });
  await ws.init();
  const { id } = await ws.createBook({ title: '范围搜索夹具', summary: '独立搜索回归。' });
  const signal = new AbortController().signal;
  assert.equal((await ws.writeChanges(id, chapters, signal)).error, undefined);
  const tool = bookSearchTool(ws, id);
  const search = (args: object, cancel = signal, observe?: RunContext['onToolResultDispatch']) =>
    tool.execute(args, {
      signal: cancel,
      session: { bookId: id, cwd: ws.bookRoot(id) },
      onToolResultDispatch: observe,
    }) as Promise<BookSearchPage>;
  const holdWrite = (hold: () => Promise<void>) => {
    beforeReplace = hold;
  };
  return { ws, id, tool, search, holdWrite, probe };
}

test('expanded search uses inclusive catalog order, intersecting filters, and literal union', async (t) => {
  const lead = chapter('other-before', 65, '手套和宝石都在这里。');
  const first = chapter('z-first', 66, '🌊手套里面仍嵌着宝石。\n\n水流停了。');
  const quiet = chapter('m-middle', 67, '此章没有命中。');
  const last = chapter('a-last', 68, '沿着裂缝捡到了一颗宝石。');
  const beyond = chapter('other-after', 69, '手套和宝石也在这里。');
  const { ws, search } = await fixture(t, last, beyond, first, quiet, lead);
  const read = t.mock.method(ws, 'searchBatch');
  const page = await search({ query: '宝石', queries: ['手套', '宝石'], scope: { from: 66, to: 68 } });
  assert.deepEqual(
    read.mock.calls.flatMap(({ arguments: args }) => args[2].map((ref) => ref.id)),
    [first.id, quiet.id, last.id],
  );
  assert.deepEqual(page.search, {
    queries: ['宝石', '手套'],
    scope: { from: 66, to: 68 },
    scanned: 3,
    selected: 3,
    complete: true,
    matched: 2,
  });
  assert.deepEqual(
    page.matches.map(({ id, order }) => [id, order]),
    [
      [first.id, 66],
      [last.id, 68],
    ],
  );
  assert.deepEqual(
    page.matches[0].hits?.map(({ query, range }) => [query, first.body.slice(...range)]),
    [
      ['手套', '手套'],
      ['宝石', '宝石'],
    ],
  );
  assert.deepEqual(
    page[bookSearchSources]?.map(({ id, order }) => [id, order]),
    [
      [first.id, 66],
      [quiet.id, 67],
      [last.id, 68],
    ],
  );
  assert.doesNotMatch(JSON.stringify(page), /m-middle/);
  assert.deepEqual(
    (await search({ query: '宝石', scope: { to: 65 } })).matches.map(({ id }) => id),
    [lead.id],
  );
  assert.deepEqual(
    (
      await search({
        queries: ['宝石'],
        type: 'chapter',
        documentId: last.id,
        scope: { from: 68, to: 68 },
      })
    ).matches.map(({ id }) => id),
    [last.id],
  );
  assert.equal(
    (await search({ queries: ['宝石'], type: 'subject', scope: { from: 66 } })).search?.selected,
    0,
  );
  assert.equal(
    (await search({ queries: ['宝石'], documentId: first.id, scope: { from: 68 } })).search?.selected,
    0,
  );
  const queries = Array.from({ length: 10 }, (_, i) => '未匹配词' + i).concat('宝石');
  assert.equal((await search({ queries, scope: { from: 66, to: 68 } })).search?.matched, 2);
});

test('scoped pages interleave matching chapters and resume after the last exposed group', async (t) => {
  const paragraphs = (prefix: string, total: number) =>
    Array.from({ length: total }, (_, i) => prefix + '信标' + i + '\n\n' + '隔'.repeat(400)).join(
      '\n\n',
    );
  const first = chapter('early', 66, paragraphs('甲', 13));
  const second = chapter('later', 68, paragraphs('乙', 11));
  const { search } = await fixture(t, first, second);
  const base = { queries: ['信标'], scope: { from: 66, to: 68 } };
  const seen: string[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const page = await search({ ...base, offset });
    assert.equal(page.search?.complete, true);
    assert.equal(page.search?.matched, 24);
    assert.ok(page.matches.length > 0);
    if (offset === 0) {
      assert.deepEqual(
        page.matches.slice(0, 2).map(({ id }) => id),
        ['early', 'later'],
      );
      assert.deepEqual(page.chapterHits, [
        { id: 'early', order: 66, count: 13 },
        { id: 'later', order: 68, count: 11 },
      ]);
    }
    seen.push(...page.matches.map(({ id, range }) => `${id}:${range.join('-')}`));
    assert.equal(page.nextOffset ?? offset + page.matches.length, offset + page.matches.length);
    offset = page.nextOffset;
  }
  assert.equal(seen.length, 24);
  assert.equal(new Set(seen).size, 24);
});

test('an unreadable selected document leaves scan incomplete even when no hits are known', async (t) => {
  const first = chapter('readable', 66, '这一章没有目标。');
  const second = chapter('unreadable', 68, '本章含暗号。');
  const { ws, search } = await fixture(t, first, second);
  const read = fs.readFile;
  let intercepted = false;
  t.mock.method(fs, 'readFile', async (...args: Parameters<typeof read>) => {
    if (String(args[0]).endsWith(second.id + '.md')) {
      intercepted = true;
      throw new Error('fixture unreadable');
    }
    return read(...args);
  });
  const page = await search({ queries: ['暗号'], scope: { from: 66, to: 68 } });
  assert.ok(intercepted);
  assert.deepEqual(page.matches, []);
  assert.equal(page.nextOffset, null);
  assert.equal(page.search?.complete, false);
  assert.equal(page.incomplete, true);
  assert.equal(page.search?.selected, 2);
  assert.equal(page.search?.scanned, 1);
  assert.equal(page[bookSearchSources]?.[0].id, first.id);
  const complete = await search({ queries: ['暗号'], scope: { from: 66, to: 66 } });
  assert.equal(complete.search?.complete, true);
  assert.equal(complete.search?.matched, 0);
  assert.equal(complete.incomplete, undefined);
});

test('a scoped search waiting for an in-flight write cancels before reading a chapter', async (t) => {
  const first = chapter('held', 66, '本章含旧暗号。');
  const { ws, id, search, holdWrite } = await fixture(t, first);
  const original = await ws.readDocument(id, first);
  const entered = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  holdWrite(() => {
    entered.resolve();
    return held.promise;
  });
  const pending = ws.writeChanges(id, [
    { ...original, expect: original.revision, body: '本章含新暗号。' },
  ]);
  try {
    await entered.promise;
    const read = t.mock.method(ws, 'searchBatch');
    const cancel = new AbortController();
    const checked = assert.rejects(
      search({ queries: ['暗号'], scope: { from: 66, to: 66 } }, cancel.signal),
      { name: 'AbortError' },
    );
    cancel.abort();
    await Promise.race([
      checked,
      wait(1_000, undefined, { ref: false }).then(() => assert.fail('chapter search did not cancel')),
    ]);
    assert.equal(read.mock.callCount(), 0);
  } finally {
    held.resolve();
    assert.equal((await pending).error, undefined);
  }
});

test('exact search excerpts use UTF-16 boundaries and only actual text counts as read evidence', async (t) => {
  const first = chapter('unicode', 66, '🌊' + 'a'.repeat(71) + '钥匙' + 'b'.repeat(71) + '🌙');
  const { ws, id, tool, search } = await fixture(t, first);
  const document = await ws.readDocument(id, first);
  const page = await search({ query: '钥匙', scope: { from: 66, to: 66 } });
  const hit = page.matches[0];
  assert.equal(hit.revision, document.revision);
  assert.deepEqual(hit.range, [73, 75]);
  assert.deepEqual(hit.excerpt?.range, [0, 146]);
  assert.equal(hit.excerpt?.text, document.body.slice(0, 146));
  assert.equal(hit.excerpt?.text?.startsWith('🌊'), true);
  assert.equal(/[\uD800-\uDBFF]$/u.test(hit.excerpt!.text!), false);
  const legacy = await search({ query: '钥匙', type: 'chapter', documentId: first.id });
  assert.equal(legacy.search, undefined);
  assert.equal(legacy.matches[0].excerpt, undefined);
  const trace = collectDiagnostics();
  tool.onResultDispatched?.({ ok: true, value: legacy }, trace.report);
  const locator = { ...hit, excerpt: { range: hit.excerpt!.range } };
  tool.onResultDispatched?.({ ok: true, value: { ...page, matches: [locator] } }, trace.report);
  assert.equal(trace.rows.length, 0);
  tool.onResultDispatched?.({ ok: true, value: page }, trace.report);
  assert.deepEqual(trace.rejected, []);
  const expected = collectDiagnostics();
  expected.report('book.context.source_dispatched', {
    documentRef: 'chapter/unicode',
    revision: document.revision,
    rangeStart: 0,
    rangeEnd: 146,
    chapterOrder: 66,
  });
  assert.deepEqual(trace.rows, expected.rows);
});

test('full-book search exposes complete chapterHits distribution even when matches exceed page size', async (t) => {
  const ch1 = chapter('c-1', 1, '开头提到一次手套。');
  const sep = '\n\n' + '隔'.repeat(400) + '\n\n';
  const ch66 = chapter('c-66', 66, Array.from({ length: 15 }, (_, i) => `手套第${i}次出现`).join(sep));
  const ch68 = chapter(
    'c-68',
    68,
    Array.from({ length: 12 }, (_, i) => `无限手套第${i}次出现`).join(sep),
  );
  const { search } = await fixture(t, ch68, ch1, ch66);
  const page = await search({ queries: ['手套'] });
  assert.equal(page.matches.length, 8);
  assert.equal(page.search?.matched, 28);
  assert.deepEqual(page.chapterHits, [
    { id: 'c-1', order: 1, count: 1 },
    { id: 'c-66', order: 66, count: 15 },
    { id: 'c-68', order: 68, count: 12 },
  ]);
});

test('search diagnostics distinguish the executed scan from the projected wire page', async (t) => {
  const first = chapter('one', 66, '蜜语短句用来演示。');
  const second = chapter('two', 67, '本章没有匹配。');
  const { search } = await fixture(t, first, second);
  const trace = collectDiagnostics();
  let dispatch: Parameters<NonNullable<RunContext['onToolResultDispatch']>>[0] | undefined;
  const register: NonNullable<RunContext['onToolResultDispatch']> = (callback, options) => {
    assert.equal(options?.diagnosticOnly, true);
    dispatch = callback;
  };
  const page = await search(
    { query: '蜜语', queries: ['不会匹配的词'], scope: { from: 66, to: 99 } },
    undefined,
    register,
  );
  assert.ok(dispatch);
  assert.equal(trace.rows.length, 0);
  dispatch(trace.report, { ok: true, value: page });
  const projected = projectReadResult('book_search_text', { ok: true, value: page }, 0)?.value;
  dispatch(trace.report, { ok: true, value: projected });
  assert.deepEqual(trace.rejected, []);
  const common = {
    mode: 'expanded',
    chapterFrom: 66,
    chapterTo: 67,
    queryCount: 2,
    scannedCount: 2,
    selectedCount: 2,
    matchedCount: 1,
    scanComplete: true,
    docType: 'chapter',
    documentScoped: false,
    offset: 0,
  };
  assert.deepEqual(
    trace.rows.map(({ event }) => event),
    ['book.search.dispatched', 'book.search.dispatched'],
  );
  assert.deepEqual(
    trace.rows.map(({ fields }) => fields),
    [
      { ...common, scanSent: true, pageState: 'complete', matchCount: 1, excerptCount: 1 },
      {
        ...common,
        scanSent: false,
        pageState: 'deferred',
        matchCount: 0,
        excerptCount: 0,
        nextOffset: 0,
      },
    ],
  );
  assert.doesNotMatch(JSON.stringify(trace.rows), /蜜语|不会匹配的词|短句|one|two/);
  const legacy = await search(
    { query: '蜜语', type: 'chapter', documentId: first.id },
    undefined,
    register,
  );
  dispatch(trace.report, { ok: true, value: legacy });
  assert.deepEqual(trace.rows.at(-1)?.fields, {
    mode: 'legacy',
    chapterFrom: 66,
    chapterTo: 66,
    queryCount: 1,
    scannedCount: 1,
    selectedCount: 1,
    matchedCount: 1,
    scanComplete: true,
    scanSent: false,
    offset: 0,
    pageState: 'complete',
    matchCount: 1,
    excerptCount: 0,
    docType: 'chapter',
    documentScoped: true,
  });
});

test('a document excerpt reports its chapter order after other metadata is projected out', async (t) => {
  const first = chapter('one', 66, '岸'.repeat(500));
  const { ws, id } = await fixture(t, first);
  const doc = await ws.readDocument(id, first);
  const page: DocumentPage = {
    document: {
      ...doc,
      fields: { ...doc.fields, title: '保密标题'.repeat(100) },
      bodyLength: doc.body.length,
    },
    range: [0, doc.body.length],
    nextOffset: null,
    pageState: 'complete',
  };
  const partial = projectReadResult('book_get_context', { ok: true, value: page }, 60)
    ?.value as DocumentPage;
  assert.equal(partial.document.fields, undefined);
  assert.doesNotMatch(JSON.stringify(partial), /"order"|保密标题/);
  assert.ok(partial.document.body?.length);
  const tool = bookReadTools(ws, id).find(({ name }) => name === 'book_get_context')!;
  const trace = collectDiagnostics();
  tool.onResultDispatched?.({ ok: true, value: partial }, trace.report);
  assert.deepEqual(trace.rejected, []);
  assert.equal(trace.rows[0].fields.chapterOrder, 66);
  assert.equal(trace.rows[0].fields.rangeEnd, partial.range[1]);
  assert.doesNotMatch(JSON.stringify(trace.rows), /保密标题|岸/);
});

test('expanded search shares root checks per batch but verifies every selected file', async (t) => {
  const { ws, probe, search } = await fixture(
    t,
    ...Array.from({ length: 12 }, (_, i) => chapter('c' + i, i + 1, '无关正文')),
  );
  const root = t.mock.method(ws, 'checkedRoot');
  const run = () => search({ queries: ['没有命中'], type: 'chapter' });
  await run();
  ws.discardIndex(true);
  const before = probe.inspect();
  root.mock.resetCalls();
  assert.equal((await probe.run('warm', run)).search?.scanned, 12);
  const after = probe.inspect();
  assert.equal(root.mock.callCount(), 3 + 12 / ws.batches.width);
  assert.equal(after['index.identity'] - before['index.identity'], 4 + (2 * 12) / ws.batches.width);
  assert.equal(after['io:warm:full'], 12);
  assert.equal(after['index.digest'] - before['index.digest'], 12);
  assert.equal(after['io:warm:parse'] ?? 0, 0);
  assert.equal(after['io:warm:decode'] ?? 0, 0);
});

for (const via of observers)
  for (const reverse of [false, true])
    for (const onlyFirst of [false, true])
      test(
        'coverage includes early zero hits: ' + via + ' reverse=' + reverse + ' onlyFirst=' + onlyFirst,
        async (t) => {
          const { ws, book, signal, during, expected } = await transfer(t, 'search', reverse);
          const read = () =>
            bookSearchTool(ws, book).execute(
              { queries: ['金钥匙'], scope: { from: 1, to: onlyFirst ? 5 : 6 } },
              {
                signal,
                session: { bookId: book, cwd: ws.bookRoot(book) },
              } as RunContext,
            ) as Promise<BookSearchPage>;
          assert.equal((await read()).search?.matched, onlyFirst && reverse ? 0 : 1);
          ws.discardIndex(true);
          const result = await during(read, via, onlyFirst ? 'onlyFirst' : 'both');
          const after = await read();
          const gone = onlyFirst && !reverse;
          assert.equal(after.search?.matched, gone ? 0 : 1);
          assert.equal(after.search?.complete, true);
          assert.equal(after.chapterHits?.[0].id, gone ? undefined : expected);
          assert.equal(after[bookSearchSources]?.length, onlyFirst ? 5 : 6);
          if (result.search?.complete) assert.deepEqual(result, after);
          else {
            assert.ok(result.incomplete);
            assert.deepEqual(result.matches, []);
            assert.deepEqual(result[bookSearchSources], []);
            assert.equal(result.chapterHits, undefined);
            assert.equal(result.nextOffset, null);
          }
        },
      );

for (const via of ['strong', 'desktop'] as const)
  test('a reordered off-page hit cannot leave a complete deep page: ' + via, async (t) => {
    const chapters = Array.from({ length: 12 }, (_, i) =>
      chapter('entry-' + i, i + 1, '信标在海面上。'),
    );
    const { ws, id, search } = await fixture(t, ...chapters);
    const args = { queries: ['信标'], scope: { from: 1, to: 12 }, offset: 8 };
    const prior = await ws.readSavedDocument(id, chapters[0]);
    assert.equal((await search(args)).matches[0]?.order, 9);
    ws.discardIndex(true);
    let verified = false;
    const read = ws.searchDocument.bind(ws);
    t.mock.method(ws, 'searchDocument', async (...args: Parameters<typeof read>) => {
      if (!verified) {
        const first = chapters[0];
        const path = join(ws.bookRoot(id), 'chapters', first.id + '.md');
        await fs.writeFile(path, renderDocument(first, { ...first.fields, order: 18 }, first.body));
        verified =
          via === 'strong'
            ? (await ws.readSavedDocument(id, first)).fields.order === 18
            : (await ws.writeDesktopDocument(id, { ...prior, body: '旧版请求' })).reason === 'conflict';
      }
      return read(...args);
    });
    const stale = await search(args);
    assert.ok(verified);
    assert.equal(stale.search?.complete, false);
    assert.deepEqual(stale[bookSearchSources], []);
    assert.deepEqual(stale.matches, []);
    assert.equal(stale.chapterHits, undefined);
    assert.equal(stale.nextOffset, null);
    const current = await search(args);
    assert.equal(current.search?.complete, true);
    assert.equal(current.search?.matched, 11);
    assert.deepEqual(
      current.matches.map((row) => row.order),
      [10, 11, 12],
    );
    assert.ok(current.matches.every((row) => row.excerpt?.text === '信标在海面上。'));
  });

for (const via of ['direct', 'navigation', 'other search'])
  test('a timestamp-only change keeps coverage and draft evidence: ' + via, async (t) => {
    const { ws, id, search, probe } = await fixture(
      t,
      ...Array.from({ length: 6 }, (_, i) => chapter('entry-' + i, i + 1, i ? '其他' : '金钥匙。')),
    );
    const { documents } = await ws.readAll(id);
    const first = documents.find((d) => d.id === 'entry-0')!;
    const path = join(ws.bookRoot(id), 'chapters', first.id + '.md');
    const args = { queries: ['金钥匙'], scope: { from: 1, to: 5 } };
    const expected = await search(args);
    const checkpoint = ws.batches.checkpoint.bind(ws.batches);
    let verified = false,
      entered = false;
    t.mock.method(ws.batches, 'checkpoint', async (...args: Parameters<typeof checkpoint>) => {
      if (!entered && args[0] === 'search' && probe.inspect()['io:touch:full'] === 4) {
        entered = true;
        const stat = await fs.stat(path);
        await fs.utimes(path, stat.atime, new Date(stat.mtimeMs + 3000));
        if (via === 'navigation') {
          const nav = await ws.readNavigation(id);
          assert.ok(nav.documents.some((d) => d.id === first.id));
        } else if (via === 'other search') {
          const other = await search({ queries: ['金钥匙'], type: 'chapter', documentId: first.id });
          assert.equal(other.search?.complete, true);
          assert.equal(other[bookSearchSources]?.[0].revision, first.revision);
        }
        const actual = await ws.readSavedDocument(id, first);
        assert.equal(actual.revision, first.revision);
        verified = true;
      }
      return checkpoint(...args);
    });
    const current = await probe.run('touch', () => search(args));
    assert.ok(verified);
    assert.equal(current.search?.scanned, 5);
    assert.equal(current[bookSearchSources]?.length, 5);
    assert.deepEqual(current, expected);
    for (const input of [documents, documents.filter((row) => row.type === 'chapter')]) {
      const result = await probe.run('supplied', () =>
        recallBookMemory(ws, id, { query: '金钥匙', chapterId: 'entry-5', documents: input }),
      );
      assert.deepEqual(
        result.earlierStory.map((row) => row.id),
        [first.id],
      );
    }
    assert.equal(probe.inspect()['io:supplied:full'] ?? 0, 0);
  });

for (const change of ['subject', 'managed subject', 'outside', 'id filter', 'enter'] as const)
  test('search dependencies: ' + change, async (t) => {
    const { ws, id, probe, search } = await fixture(
      t,
      ...Array.from({ length: 6 }, (_, i) => chapter('entry-' + i, i + 1, i ? '其他' : '金钥匙')),
    );
    const subject = { type: 'subject' as const, id: 'note' };
    const fields = { name: '说明', kind: 'item' as const };
    const path = join(ws.bookRoot(id), 'subjects', 'note.md');
    await fs.writeFile(path, renderDocument(subject, fields, '甲'));
    const byId = change === 'id filter';
    const args = {
      type: 'chapter',
      queries: ['金钥匙'],
      scope: { from: 1, to: 5 },
      ...(byId && { documentId: 'entry-0' }),
    };
    const before = await search(args);
    const checkpoint = ws.batches.checkpoint.bind(ws.batches);
    let observed = false;
    t.mock.method(ws.batches, 'checkpoint', async (...args: Parameters<typeof checkpoint>) => {
      if (!observed && args[0] === 'search' && probe.inspect()['io:scoped:full'] === (byId ? 1 : 4)) {
        observed = true;
        if (change === 'subject') {
          await fs.writeFile(path, renderDocument(subject, fields, '乙'));
          assert.equal((await ws.readSavedDocument(id, subject)).body, '乙');
        } else {
          const ref =
            change === 'managed subject'
              ? subject
              : { type: 'chapter' as const, id: byId ? 'entry-1' : 'entry-5' };
          const doc = await ws.readSavedDocument(id, ref);
          if (change === 'enter') doc.fields.order = 4;
          assert.ok((await ws.writeDesktopDocument(id, { ...doc, body: '金钥匙' })).committedRevision);
        }
      }
      return checkpoint(...args);
    });
    const result = await probe.run('scoped', () => search(args));
    assert.ok(observed);
    const stable = await search(args);
    if (change === 'enter') {
      assert.equal(stable.search?.matched, 2);
      if (result.search?.complete) assert.deepEqual(result, stable);
      else assert.equal(result.incomplete, true);
    } else {
      assert.equal(result.search?.scanned, byId ? 1 : 5);
      assert.deepEqual(result, before);
      assert.deepEqual(stable, before);
    }
  });

for (const byId of [true, false])
  for (const via of ['id', 'inventory', 'planning'] as const)
    for (const zero of [false, true])
      test(`deleted search member: byId=${byId} via=${via} zero=${zero}`, async (t) => {
        const { ws, book, signal, removeDuring } = await transfer(t, 'search', zero);
        const args = {
          queries: ['金钥匙'],
          ...(byId ? { type: 'chapter', documentId: 'ch-1' } : { scope: { from: 1, to: 6 } }),
        };
        const read = () =>
          bookSearchTool(ws, book).execute(args, {
            signal,
            session: { bookId: book, cwd: ws.bookRoot(book) },
          }) as Promise<BookSearchPage>;
        const warm = await read();
        assert.equal(warm.search?.matched, byId && zero ? 0 : 1);
        assert.ok(warm[bookSearchSources]?.some((d) => d.id === 'ch-1'));
        ws.discardIndex(true);
        const result = await removeDuring(read, via, { byId });
        const stable = await read();
        assert.equal(stable.search?.complete, true);
        assert.equal(stable.search?.scanned, byId ? 0 : 5);
        assert.equal(stable.search?.matched, !byId && zero ? 1 : 0);
        assert.equal(stable.chapterHits?.[0].id, !byId && zero ? 'ch-6' : undefined);
        assert.ok(!stable[bookSearchSources]?.some((d) => d.id === 'ch-1'));
        if (result.search?.complete) assert.deepEqual(result, stable);
        else {
          assert.ok(result.incomplete);
          assert.deepEqual(result[bookSearchSources], []);
          assert.deepEqual(result.matches, []);
          assert.equal(result.search?.matched, 0);
          assert.equal(result.chapterHits, undefined);
          assert.equal(result.nextOffset, null);
        }
      });

for (const via of ['id', 'planning'] as const)
  test('a directory replacing a chapter invalidates search and draft evidence: ' + via, async (t) => {
    const { ws, book, signal, removeDuring } = await transfer(t, 'search', false);
    const { documents } = await ws.readAll(book, signal);
    const byId = via === 'planning';
    const args = {
      queries: ['金钥匙'],
      type: 'chapter',
      ...(byId ? { documentId: 'ch-1' } : { scope: { from: 1, to: 6 } }),
    };
    const read = () =>
      bookSearchTool(ws, book).execute(args, {
        signal,
        session: { bookId: book, cwd: ws.bookRoot(book) },
      }) as Promise<BookSearchPage>;
    const result = await removeDuring(read, via, { byId, directory: true });
    assert.ok(result.incomplete);
    assert.equal(result.search?.complete, false);
    assert.deepEqual(result.matches, []);
    assert.ok(!result[bookSearchSources]?.some((d) => d.id === 'ch-1'));
    // Check both snapshots before another read can independently observe the replacement.
    for (const input of [documents, documents.filter((d) => d.id === 'ch-1' || d.id === 'ch-6')])
      await assert.rejects(
        recallBookMemory(ws, book, { query: '金钥匙', chapterId: 'ch-6', signal, documents: input }),
        { diagnosticReason: 'conflict' },
      );
    await assert.rejects(fs.stat(join(ws.bookRoot(book), '.fiction-writer', 'memory.json')), {
      code: 'ENOENT',
    });
    const stable = await read();
    assert.equal(stable.search?.complete, false);
    assert.equal(stable.search?.matched, 0);
    const nav = await ws.readNavigation(book, signal);
    assert.ok(nav.unreadable.some((d) => d.id === 'ch-1'));
  });
