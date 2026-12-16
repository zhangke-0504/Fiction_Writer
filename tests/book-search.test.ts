import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { bookReadTools, bookSearchTool } from '../electron/agent/book-read-tools.js';
import type { RunContext } from '../electron/agent/runs.js';
import {
  bookSearchSources,
  projectReadResult,
  type BookSearchPage,
  type DocumentPage,
} from '../electron/agent/tool-context.js';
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
  const ws = new WorkspaceService({ libraryRoot: root, beforeReplace: () => beforeReplace?.() });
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
  return { ws, id, tool, search, holdWrite };
}

test('expanded search uses inclusive catalog order, intersecting filters, and literal union', async (t) => {
  const lead = chapter('other-before', 65, '手套和宝石都在这里。');
  const first = chapter('z-first', 66, '🌊手套里面仍嵌着宝石。\n\n水流停了。');
  const quiet = chapter('m-middle', 67, '此章没有命中。');
  const last = chapter('a-last', 68, '沿着裂缝捡到了一颗宝石。');
  const beyond = chapter('other-after', 69, '手套和宝石也在这里。');
  const { ws, search } = await fixture(t, last, beyond, first, quiet, lead);
  const read = t.mock.method(ws, 'readDocument');
  const page = await search({ query: '宝石', queries: ['手套', '宝石'], scope: { from: 66, to: 68 } });
  assert.deepEqual(
    read.mock.calls.map(({ arguments: args }) => args[1].id),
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
  const read = ws.readDocument.bind(ws);
  t.mock.method(ws, 'readDocument', async (...args: Parameters<typeof read>) => {
    if (args[1].id === second.id) throw new Error('fixture unreadable');
    return read(...args);
  });
  const page = await search({ queries: ['暗号'], scope: { from: 66, to: 68 } });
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
    const read = t.mock.method(ws, 'readDocument');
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
