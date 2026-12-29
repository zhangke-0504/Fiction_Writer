import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { ActiveContext } from '../electron/agent/active-context.js';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import { bookReadTools, readBookContext } from '../electron/agent/book-read-tools.js';
import {
  recallBookMemory,
  type BookRecall,
  type ReportMemoryDispatch,
} from '../electron/agent/book-memory.js';
import { FileTools } from '../electron/agent/files.js';
import { runAgent } from '../electron/agent/loop.js';
import type { RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { taskReadTools } from '../electron/agent/task-read-tools.js';
import {
  projectReadResult,
  wireToolResult,
  type BookSearchPage,
  type DocumentPage,
} from '../electron/agent/tool-context.js';
import { discoverTools } from '../electron/agent/tool-discovery.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { ToolResult } from '../shared/contracts.js';
import { diagnosticScope } from '../shared/diagnostics.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const first = { type: 'chapter', id: 'first' } as const;
const second = { type: 'chapter', id: 'second' } as const;
const asset = { type: 'subject', id: 'actor' } as const;
const quote = '一枚铜印静静躺在旧门外。';
const replacement = '一枚旧钥匙静静躺在门外。';
const author = `请把第一章的「${quote}」改成「${replacement}」。`;
const body = '🌊' + '潮'.repeat(1_650) + '\n' + quote + '\n' + '门'.repeat(2_500);
const diagnostic = () => {};
const stringCall = (name: string, args: object) => ({
  id: name,
  name,
  args: JSON.stringify(args),
});

async function fixture(t: TestContext, beforeReplace?: () => void | Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'fw-tool-context-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ws = new WorkspaceService({ libraryRoot: root, beforeReplace });
  await ws.init();
  const book = await ws.createBook({ title: '旧港', summary: '只读夹具。' });
  const other = await ws.createBook({ title: '他书', summary: '只读夹具。' });
  const seed = await ws.writeChanges(book.id, [
    { ...first, expect: null, fields: { title: '第一章', order: 1 }, body },
    { ...second, expect: null, fields: { title: '第二章', order: 2 }, body: '灯塔仍在。' },
    {
      ...asset,
      expect: null,
      fields: { name: '港口船夫', kind: 'character' },
      body: '旧港角色。'.repeat(800),
    },
  ]);
  assert.equal(seed.error, undefined);
  assert.equal(
    (
      await ws.writeChanges(other.id, [
        {
          type: 'chapter',
          id: 'off-book',
          expect: null,
          fields: { title: '另一本书', order: 1 },
          body: quote,
        },
      ])
    ).error,
    undefined,
  );
  const tools = bookReadTools(ws, book.id);
  const ctx: RunContext = {
    id: randomUUID(),
    session: {
      id: randomUUID(),
      bookId: book.id,
      label: 'fixture',
      cwd: ws.bookRoot(book.id),
      updated: '',
    },
    signal: new AbortController().signal,
    text() {},
    async line() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
  };
  const execute = async <T>(name: string, args: object) => {
    let sent: Parameters<NonNullable<RunContext['onToolResultDispatch']>>[0] | undefined;
    const value = await tools
      .find((tool) => tool.name === name)!
      .execute(args, {
        ...ctx,
        onToolResultDispatch: (f) => {
          sent = f;
        },
      });
    return {
      value: value as T,
      dispatch: (included: unknown = value) => sent?.(diagnostic, { ok: true, value: included }),
    };
  };
  return { ws, bookId: book.id, ctx, tools, execute };
}

test('typed document pages use only the target read', async (t) => {
  const { ws, execute } = await fixture(t);
  const all = t.mock.method(ws, 'readAll');
  const single = t.mock.method(ws, 'readDocument');
  const page = await execute<DocumentPage>('book_get_context', {
    type: first.type,
    documentId: first.id,
  });
  assert.equal(page.value.document.id, first.id);
  assert.equal(single.mock.callCount(), 1);
  assert.equal(all.mock.callCount(), 0);
});

test('scoped search projection keeps a reread location when exact text does not fit', () => {
  const range: [number, number] = [30, 530];
  const page: BookSearchPage = {
    offset: 4,
    nextOffset: null,
    pageState: 'complete',
    search: {
      queries: ['铜印'],
      scope: { from: 1, to: 2 },
      scanned: 2,
      selected: 2,
      complete: true,
      matched: 5,
    },
    matches: [
      {
        ...first,
        revision: 'a'.repeat(64),
        range: [56, 58],
        preview: '铜印',
        excerpt: { range, text: '潮'.repeat(500) },
      },
    ],
  };
  const project = (limit: number) =>
    projectReadResult('book_search_text', { ok: true, value: page }, limit)!;
  assert.equal((project(2048).value as BookSearchPage).matches[0].excerpt?.text?.length, 500);
  const small = project(200);
  const reduced = small.value as BookSearchPage;
  assert.ok(small.cost <= 200);
  assert.equal(reduced.search?.complete, true);
  assert.deepEqual(reduced.matches[0].excerpt, { range });
  assert.equal(reduced.nextOffset, null);
  const empty = project(0);
  const deferred = empty.value as BookSearchPage;
  assert.equal(empty.cost, 0);
  assert.deepEqual(deferred.matches, []);
  assert.equal(deferred.pageState, 'deferred');
  assert.equal(deferred.nextOffset, page.offset);
});

test('scoped search uses available space for exact excerpts across documents before previews', () => {
  const text = '涟'.repeat(180);
  const range: [number, number] = [0, text.length];
  const page: BookSearchPage = {
    offset: 0,
    nextOffset: null,
    pageState: 'complete',
    search: {
      queries: ['涟'],
      scope: { from: 1, to: 3 },
      scanned: 3,
      selected: 3,
      complete: true,
      matched: 3,
    },
    matches: [first, second, { ...second, id: 'third' }].map((doc) => ({
      ...doc,
      revision: 'a'.repeat(64),
      range: [0, 1],
      preview: text,
      excerpt: { range, text },
    })),
  };
  const noPreview = { ...page, matches: page.matches.map((hit) => ({ ...hit, preview: '' })) };
  const needed = projectReadResult('book_search_text', { ok: true, value: noPreview }, 2_048)!.cost;
  const result = projectReadResult('book_search_text', { ok: true, value: page }, needed)!;
  assert.ok(result.cost <= needed);
  const projected = result.value as BookSearchPage;
  assert.deepEqual(
    projected.matches.map((hit) => hit.excerpt?.text),
    [text, text, text],
  );
  assert.equal(projected.nextOffset, null);
});

test('one scoped search supplies a same-revision quote to the existing chapter patch', async (t) => {
  const { ws, bookId, ctx, tools } = await fixture(t);
  const trace = collectDiagnostics();
  const provider = new ScriptedProvider([
    () => ({
      role: 'assistant',
      text: '',
      calls: [stringCall('book_search_text', { queries: ['铜印', '灯塔'], scope: { from: 1, to: 2 } })],
    }),
    ({ history }) => {
      const result = history.at(-1);
      assert.ok(result?.role === 'tool' && result.result.ok);
      const page = result.result.value as BookSearchPage;
      assert.equal(page.search?.complete, true);
      assert.ok(page.matches.some(({ id }) => id === second.id));
      const hit = page.matches.find(({ id }) => id === first.id)!;
      const excerpt = hit.excerpt;
      assert.ok(excerpt?.text?.includes(quote));
      assert.equal(excerpt.text, body.slice(...excerpt.range));
      return {
        role: 'assistant',
        text: '',
        calls: [
          stringCall('book_patch_chapter', {
            chapterId: hit.id,
            revision: hit.revision,
            edits: [{ quote: excerpt.text, replacement: excerpt.text.replace(quote, replacement) }],
          }),
        ],
      };
    },
    () => ({ role: 'assistant', text: '已修改。', calls: [] }),
  ]);
  const skills = new SkillCatalog('skills');
  await runAgent(
    { ...ctx, diagnostic: trace.report },
    provider,
    '按作者要求精确修改现稿。',
    [],
    author,
    [...tools, ...bookChapterTools(ws, bookId, provider, skills, author)],
    undefined,
    { bootstrap: ['book_search_text', 'book_patch_chapter'], continueWindows: true },
  );
  assert.equal((await ws.readDocument(bookId, first)).body, body.replace(quote, replacement));
  assert.equal((await ws.readDocument(bookId, second)).body, '灯塔仍在。');
  assert.deepEqual(
    trace.rows.filter(({ event }) => event === 'tool.requested').map(({ fields }) => fields.tool),
    ['book_search_text', 'book_patch_chapter'],
  );
  assert.ok(trace.rows.some(({ event }) => event === 'book.context.source_dispatched'));
  assert.ok(trace.rows.some(({ event }) => event === 'workspace.document.committed'));
});

test('delegated tool catalogs are scoped to pure queries from the bound session', async (t) => {
  const { ws, ctx, bookId } = await fixture(t);
  const files = new FileTools(ws, join(ws.libraryRoot, 'state'));
  const webFixture: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://example.test/start');
    assert.ok(init?.signal);
    const response = new Response('A fetched official source for the fixture.', {
      headers: { 'content-type': 'text/plain' },
    });
    Object.defineProperty(response, 'url', { value: 'https://example.test/final' });
    return response;
  };
  const book = taskReadTools(ws, files, ctx.session, undefined, webFixture);
  assert.deepEqual(
    book.map(({ name }) => name),
    ['book_get_context', 'book_search_text', 'web_search', 'web_fetch'],
  );
  assert.ok(!Object.hasOwn(book[0].schema.properties as object, 'novelGoal'));
  const before = await ws.readDocument(bookId, first);
  const at = body.indexOf(quote);
  const original = (await book[0].execute(
    {
      type: 'chapter',
      documentId: first.id,
      revision: before.revision,
      offset: at,
      length: quote.length,
    },
    ctx,
  )) as DocumentPage;
  assert.deepEqual(original.range, [at, at + quote.length]);
  assert.equal(original.document.body, quote);
  const fetched = (await book[3].execute({ url: 'https://example.test/start' }, ctx)) as {
    url: string;
    citation: string;
  };
  assert.equal(fetched.url, 'https://example.test/final');
  assert.ok(fetched.citation.includes(fetched.url));
  const page = (await book[1].execute({ queries: [quote], scope: { from: 1, to: 1 } }, ctx)) as
    BookSearchPage | undefined;
  assert.equal(page?.matches[0]?.id, first.id);
  assert.equal((await ws.readDocument(bookId, first)).revision, before.revision);
  const session = { cwd: ctx.session.cwd };
  const ordinary = taskReadTools(ws, files, session);
  assert.deepEqual(
    ordinary.map(({ name }) => name),
    ['list_files', 'search_text', 'read_file'],
  );
  await assert.rejects(ordinary[2].execute({ path: '../outside.txt' }, { ...ctx, session }));
  for (const tool of ordinary)
    await assert.rejects(
      tool.execute({ path: 'book.md', query: '测试' }, { session, signal: AbortSignal.abort() }),
      {
        name: 'AbortError',
      },
    );
});

test('cancelling a page or scan waiting for a write does not start a later read', async (t) => {
  const held = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  let hold = false;
  const { ws, bookId, execute } = await fixture(t, () => {
    if (!hold) return;
    entered.resolve();
    return held.promise;
  });
  const original = await ws.readDocument(bookId, first);
  hold = true;
  const write = ws.writeChanges(bookId, [
    { ...original, expect: original.revision, body: '仍在保存。' },
  ]);
  try {
    await entered.promise;
    const controller = new AbortController();
    const attempts = [
      readBookContext(ws, bookId, { type: first.type, documentId: first.id }, controller.signal),
      ws.readAll(bookId, controller.signal),
    ];
    const rejected = attempts.map((pending) => assert.rejects(pending, { name: 'AbortError' }));
    controller.abort();
    await Promise.all(rejected);
  } finally {
    held.resolve();
    await write;
  }
  const current = await execute<DocumentPage>('book_get_context', {
    type: first.type,
    documentId: first.id,
  });
  assert.equal(current.value.document.body, '仍在保存。');
});

test('bound search uses current-book references, bounded previews and distinct incomplete coverage', async (t) => {
  const { ws, bookId, tools, ctx, execute } = await fixture(t);
  const catalog = discoverTools(tools);
  assert.ok(!catalog.visible().some(({ name }) => name === 'book_search_text'));
  assert.deepEqual(
    (
      (await catalog.registry
        .find(({ name }) => name === 'tool_search')!
        .execute({ query: 'book_search_text' }, ctx)) as { candidates: { id: string; access: string }[] }
    ).candidates
      .slice(0, 1)
      .map(({ id, access }) => ({ id, access })),
    [{ id: 'book_search_text', access: 'read' }],
  );
  const page = await execute<{ matches: { id: string; revision: string; range: [number, number] }[] }>(
    'book_search_text',
    { query: quote },
  );
  assert.deepEqual(
    page.value.matches.map(({ id }) => id),
    [first.id],
  );
  const source = await ws.readDocument(bookId, first);
  assert.equal(page.value.matches[0].revision, source.revision);
  assert.equal(source.body.slice(...page.value.matches[0].range), quote);
  const common = await execute<{ matches: unknown[]; nextOffset: number; pageState: string }>(
    'book_search_text',
    { query: '潮' },
  );
  assert.ok(common.value.matches.length > 0 && common.value.matches.length <= 20);
  assert.equal(common.value.nextOffset, common.value.matches.length);
  assert.equal(common.value.pageState, 'partial');
  const none = await execute('book_search_text', { query: '从未出现' });
  assert.deepEqual(none.value, {
    offset: 0,
    matches: [],
    nextOffset: null,
    pageState: 'complete',
    hint: '命中仅用于定位；需精确依据时在同一修订按范围回读。',
  });
});

test('catalogue defaults to metadata; long originals page without skips or broken characters', async (t) => {
  const { ws, bookId, execute } = await fixture(t);
  const get = <T>(args: object) => execute<T>('book_get_context', args);
  const index = (await get<{ documents: { id: string; body?: string }[] }>({})).value;
  assert.ok(index.documents.every(({ body }) => body === undefined));
  const allowed = (await get<typeof index>({ includeBodies: true })).value;
  assert.equal(allowed.documents.find(({ id }) => id === asset.id)!.body, undefined);
  assert.ok(allowed.documents.some(({ body }) => body?.includes('只读夹具')));
  const emoji = (await get<DocumentPage>({ type: first.type, documentId: first.id, length: 1 })).value;
  assert.equal(emoji.document.body, '🌊');
  assert.deepEqual(emoji.range, [0, 2]);
  for (const ref of [first, asset]) {
    const source = await ws.readDocument(bookId, ref);
    let offset: number | null = 0,
      read = '';
    for (let i = 0; offset !== null; i++) {
      assert.ok(i < 12);
      const page = (
        await get<DocumentPage>({
          type: ref.type,
          documentId: ref.id,
          revision: source.revision,
          offset,
        })
      ).value;
      assert.equal(page.range[0], offset);
      assert.equal(page.document.body, source.body.slice(...page.range));
      assert.doesNotMatch(page.document.body!, /[\uD800-\uDFFF]/u);
      read += page.document.body;
      offset = page.nextOffset;
    }
    assert.equal(read, source.body);
    assert.equal(
      (
        await get<DocumentPage>({
          type: ref.type,
          documentId: ref.id,
          revision: 'a'.repeat(64),
          offset: 1,
        })
      ).value.pageState,
      'changed',
    );
  }
});

test('projected memory counts and sources report only included evidence', async (t) => {
  const { ws, bookId } = await fixture(t);
  const trace = collectDiagnostics();
  const report = diagnosticScope(trace.report, { runId: randomUUID(), spanId: randomUUID() });
  let observe: ReportMemoryDispatch | undefined;
  const recall = await recallBookMemory(ws, bookId, {
    query: '铜印',
    chapterId: second.id,
    diagnostic: {
      trigger: 'tool',
      report,
      captureDispatch: (call) => {
        observe = call;
      },
    },
  });
  assert.ok(recall.earlierStory.length > 0);
  const projected = projectReadResult('book_memory_recall', { ok: true, value: recall }, 0)!
    .value as BookRecall;
  assert.equal(projected.earlierStory.length, 0);
  observe!(report, projected);
  assert.ok(!trace.rows.some(({ event }) => event === 'memory.context.dispatched'));
  observe!(report, { ...recall, earlierStory: recall.earlierStory.slice(0, 1) });
  assert.equal(
    trace.rows.find(({ event }) => event === 'memory.context.dispatched')?.fields.storyCount,
    1,
  );
  assert.doesNotMatch(JSON.stringify(trace.rows), /铜印|潮潮潮/);
  assert.deepEqual(trace.rejected, []);
});

test('wireToolResult preserves chapter-wide paragraph indices across trimmed paginated slices without duplicating body', async (t) => {
  const { ws, bookId, execute } = await fixture(t);
  const paragraphs = Array.from({ length: 12 }, (_, i) => `第${i + 1}段内容：` + '文'.repeat(120));
  const chapterBody = paragraphs.join('\n\n');
  const seed = await ws.writeChanges(bookId, [
    {
      type: 'chapter',
      id: 'paged',
      expect: null,
      fields: { title: '分页章', order: 3 },
      body: chapterBody,
    },
  ]);
  assert.equal(seed.error, undefined);
  const fifthStart = chapterBody.indexOf('第5段内容：');
  const page = (
    await execute<DocumentPage>('book_get_context', {
      type: 'chapter',
      documentId: 'paged',
      offset: fifthStart + 3,
    })
  ).value;
  const trimmed = projectReadResult('book_get_context', { ok: true, value: page }, 420)!
    .value as DocumentPage;
  assert.equal(trimmed.pageState, 'partial');
  assert.equal(trimmed.document.body, chapterBody.slice(...trimmed.range));
  assert.equal(trimmed.document.totalParagraphs, 12);
  const wired = wireToolResult({ ok: true, value: trimmed });
  assert.ok(wired.ok);
  const wiredDoc = (
    wired.value as { document: { body?: string; numberedBody?: string; totalParagraphs?: number } }
  ).document;
  assert.equal(wiredDoc.body, undefined);
  assert.equal(wiredDoc.totalParagraphs, 12);
  assert.match(wiredDoc.numberedBody ?? '', /^\[P5续\] /);
  assert.match(wiredDoc.numberedBody ?? '', /\[P6\] 第6段内容：/);
  assert.doesNotMatch(wiredDoc.numberedBody ?? '', /\[P1\]/);
});
