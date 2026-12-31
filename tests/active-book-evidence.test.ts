import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ToolExecutionFacts } from '../electron/agent/tool-execution.js';
import { ActiveContext, recentCycleLimit } from '../electron/agent/active-context.js';
import { ActiveBookEvidence, type ReadHandoff } from '../electron/agent/active-book-evidence.js';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import { bookReadTools } from '../electron/agent/book-read-tools.js';
import { indexChapterParagraphs } from '../electron/agent/chapter-patch.js';
import { inputEstimate } from '../electron/agent/context-budget.js';
import { genaiBody } from '../electron/agent/genai.js';
import { runAgent } from '../electron/agent/loop.js';
import type { AssistantTurn, ModelRequest, ToolCall } from '../electron/agent/model.js';
import type { RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import {
  bookParagraphSpans,
  bookReadBudget,
  bookSearchSources,
  fitBookPage,
  planBookReadBudget,
  projectReadResult,
  readResultBudget,
  type BookSearchPage,
  type DocumentPage,
} from '../electron/agent/tool-context.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { ToolResult } from '../shared/contracts.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const first = { type: 'chapter', id: 'first' } as const;
const second = { type: 'chapter', id: 'second' } as const;
const third = { type: 'chapter', id: 'third' } as const;
const oldRevision = 'a'.repeat(64);
const newRevision = 'b'.repeat(64);
const source = '甲乙🌊丙丁戊己';

const documentPage = (
  ref = first as { type: 'chapter'; id: string },
  revision = oldRevision,
  offset = 0,
  body = source,
): DocumentPage => ({
  document: { ...ref, revision, body, bodyLength: 100 },
  range: [offset, offset + body.length],
  nextOffset: offset + body.length,
  pageState: 'partial',
});
const result = (value: unknown): ToolResult => ({ ok: true, value });
const read = (value: DocumentPage): ReadHandoff => ({ tool: 'book_get_context', result: result(value) });
type Shown = {
  id: string;
  revision: string;
  range: [number, number];
  text?: string;
  rereadRange?: [number, number];
};
const carried = (text: string): Shown[] => {
  const line = text.split('\n').find((row) => row.startsWith('[{"type":'));
  return line ? (JSON.parse(line) as Shown[]) : [];
};

type ShownSearch = NonNullable<BookSearchPage['search']> & {
  pages: {
    offset: number;
    returned: number;
    nextOffset: number | null;
    pageState: BookSearchPage['pageState'];
  }[];
};
const carriedSearch = (text: string): ShownSearch[] => {
  const line = text.split('\n').find((row) => row.startsWith('[{"queries":'));
  return line ? (JSON.parse(line) as ShownSearch[]) : [];
};
test('retained book evidence merges actual coverage and ignores search or unsent text', () => {
  const store = new ActiveBookEvidence();
  const early = documentPage(first, oldRevision, 0, source.slice(0, 5));
  const later = documentPage(first, oldRevision, 2, source.slice(2));
  const separate = documentPage(first, oldRevision, 12, '另一段');
  const undelivered = documentPage(first, oldRevision, 30, '只通过原文工具读取未派发');
  const long = documentPage(second, oldRevision, 0, '潮'.repeat(1_000) + '末尾没送到');
  const projected = projectReadResult('book_get_context', result(long), 400)!.value as DocumentPage;
  const search = {
    matches: [{ ...first, revision: oldRevision, range: [10, 11], preview: '这里仅有搜索预览' }],
  };
  for (const page of [early, later, separate, undelivered, long])
    store.observeRead('book_get_context', page);
  store.observeRead('book_search_text', search);
  store.recordDispatch([
    read(early),
    read(later),
    read(early),
    read(separate),
    read(projected),
    { tool: 'book_search_text', result: result(search) },
  ]);
  const projection = store.project([], readResultBudget.history);
  const excerpts = carried(projection.text);
  assert.deepEqual(
    excerpts.filter((fragment) => fragment.id === first.id).map(({ range, text }) => ({ range, text })),
    [
      { range: separate.range, text: '另一段' },
      { range: [0, source.length], text: source },
    ],
  );
  assert.equal(excerpts.find((fragment) => fragment.id === second.id)?.text, projected.document.body);
  assert.doesNotMatch(projection.text, /未派发|搜索预览|末尾没送到/);
  const partial = store.project([read(later)], readResultBudget.history);
  assert.deepEqual(
    carried(partial.text).find((fragment) => fragment.range[0] === 0 && fragment.id === first.id)?.range,
    [0, 2],
  );
  const locator = store.project([], 120);
  assert.ok(locator.cost <= 120);
  assert.ok(
    carried(locator.text).some(({ text, range, rereadRange }) => !text || rereadRange?.[0] === range[1]),
  );

  const changed = {
    ...early,
    document: { ...early.document, revision: newRevision, body: undefined },
    range: [0, 0],
    pageState: 'changed',
  };
  store.observeRead('book_get_context', changed);
  store.recordDispatch([read(early)]);
  assert.deepEqual(
    carried(store.project([], readResultBudget.history).text).map(({ id }) => id),
    [second.id],
  );
  const fresh = documentPage(first, newRevision, 0, '新版本');
  store.observeRead('book_get_context', fresh);
  store.recordDispatch([read(fresh), read(early)]);
  assert.equal(carried(store.project([], readResultBudget.history).text)[0].text, '新版本');
  store.observeCommit({ ...first, operation: 'delete' });
  store.recordDispatch([read(fresh)]);
  assert.deepEqual(
    carried(store.project([], readResultBudget.history).text).map(({ id }) => id),
    [second.id],
  );
});

test('search coverage keeps scanned scope and returned pages distinct from exact dispatched text', () => {
  const store = new ActiveBookEvidence();
  const firstSource = { ...first, revision: oldRevision, order: 1 };
  const secondSource = { ...second, revision: oldRevision, order: 2 };
  const thirdSource = { ...third, revision: oldRevision, order: 3 };
  const scoped: BookSearchPage = {
    offset: 0,
    nextOffset: null,
    pageState: 'complete',
    search: {
      queries: ['帆', '航线'],
      scope: { from: 1, to: 2 },
      scanned: 2,
      selected: 2,
      complete: true,
      matched: 2,
    },
    matches: [
      {
        ...firstSource,
        range: [0, 1],
        preview: '定位甲',
        excerpt: { range: [0, source.length], text: source },
      },
      { ...secondSource, range: [8, 9], preview: '定位乙', excerpt: { range: [8, 11], text: '限量稿' } },
    ],
    [bookSearchSources]: [firstSource, secondSource],
  };
  const sent = {
    ...scoped,
    nextOffset: 1,
    pageState: 'partial',
    matches: [{ ...scoped.matches[0], excerpt: { range: [0, 4], text: source.slice(0, 4) } }],
  } satisfies BookSearchPage;
  const searchHandoff = (id: string, value: BookSearchPage): ReadHandoff => ({
    id,
    tool: 'book_search_text',
    result: result(value),
  });
  store.observeRead('book_search_text', scoped, 'unsent');
  store.recordDispatch([]);
  assert.equal(store.project([], readResultBudget.single).text, '');
  store.observeRead('book_search_text', scoped, 'search-1');
  const handoff = searchHandoff('search-1', sent);
  store.recordDispatch([handoff]);
  assert.equal(store.project([handoff], readResultBudget.single).text, '');
  const sources = carried(store.project([], readResultBudget.single).text);
  assert.deepEqual(
    sources.map(({ id, range, text }) => [id, range, text]),
    [[first.id, [0, 4], source.slice(0, 4)]],
  );
  assert.deepEqual(carriedSearch(store.project([], readResultBudget.single).text), [
    { ...scoped.search!, pages: [{ offset: 0, returned: 1, nextOffset: 1, pageState: 'partial' }] },
  ]);

  const next: BookSearchPage = { ...scoped, offset: 1, matches: scoped.matches.slice(1) };
  store.observeRead('book_search_text', next, 'search-2');
  store.recordDispatch([searchHandoff('search-2', next)]);
  assert.deepEqual(carriedSearch(store.project([], readResultBudget.single).text)[0].pages, [
    { offset: 1, returned: 1, nextOffset: null, pageState: 'complete' },
    { offset: 0, returned: 1, nextOffset: 1, pageState: 'partial' },
  ]);

  const noHit: BookSearchPage = {
    offset: 0,
    nextOffset: null,
    pageState: 'complete',
    matches: [],
    search: {
      queries: ['雨伞'],
      scope: { from: 3, to: 3 },
      scanned: 1,
      selected: 1,
      complete: true,
      matched: 0,
    },
    [bookSearchSources]: [thirdSource],
  };
  const partial: BookSearchPage = {
    ...noHit,
    nextOffset: 0,
    pageState: 'deferred',
    search: { ...noHit.search!, queries: ['尚在检查'], complete: false, scanned: 0 },
  };
  store.observeRead('book_search_text', noHit, 'no-hit');
  store.observeRead('book_search_text', partial, 'partial');
  store.recordDispatch([searchHandoff('no-hit', noHit), searchHandoff('partial', partial)]);
  const searchResults = () => carriedSearch(store.project([], readResultBudget.single).text);
  assert.deepEqual(
    searchResults().map(({ queries, complete, matched, pages }) => [
      queries,
      complete,
      matched,
      pages[0].pageState,
    ]),
    [
      [['尚在检查'], false, 0, 'deferred'],
      [['雨伞'], true, 0, 'complete'],
      [['帆', '航线'], true, 2, 'complete'],
    ],
  );

  store.observeRead('book_search_text', scoped, 'old-read');
  store.observeCommit({ ...second, operation: 'write', revision: newRevision });
  store.recordDispatch([searchHandoff('old-read', scoped)]);
  assert.deepEqual(
    searchResults().map(({ queries }) => queries),
    [['尚在检查'], ['雨伞']],
  );
  // The previously sent chapter-one range remains valid independently of the invalidated search.
  assert.ok(carried(store.project([], readResultBudget.single).text).every(({ id }) => id === first.id));

  const current: BookSearchPage = {
    ...scoped,
    matches: [scoped.matches[0]],
    search: { ...scoped.search!, matched: 1 },
    [bookSearchSources]: [firstSource, { ...secondSource, revision: newRevision }],
  };
  store.observeRead('book_search_text', current, 'current');
  store.recordDispatch([searchHandoff('current', current)]);
  assert.ok(searchResults().some(({ queries }) => queries[0] === '帆'));
  store.observeRead('book_get_context', { index: 'chapters', rows: [{ id: third.id, order: 2 }] });
  assert.deepEqual(searchResults(), []);
  assert.ok(store.project([], 100).cost <= 100);
});

const call = (id: string, name: string, args: object = {}): ToolCall => ({
  id,
  name,
  args: JSON.stringify(args),
});
const batch = (...calls: ToolCall[]): AssistantTurn => ({
  role: 'assistant',
  text: '',
  calls,
  native: {
    kind: 'genai',
    parts: calls.map(({ id, name, args }) => ({
      functionCall: { id: `wire-${id}`, name, args: JSON.parse(args) },
      thoughtSignature: `signed-${id}`,
    })),
  },
});

test('main Agent retains dispatch evidence beyond recent cycles with signed pairs, Skill and commits', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-evidence-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: root });
  await workspace.init();
  const book = await workspace.createBook({ title: '留存夹具', summary: '三个互相独立的测试章节。' });
  const firstBody = source + '两处之间没有派发。'.repeat(4) + '后面独立的一段';
  const oldQuote = '门口的铜铃。';
  const newQuote = '门口的旧铃。';
  const middleBody = `她走过码头，抬头看见${oldQuote}\n\n水手收好了缆绳，等着涨潮。`;
  assert.equal(
    (
      await workspace.writeChanges(book.id, [
        { ...first, fields: { title: '第一章', order: 1 }, body: firstBody, expect: null },
        { ...second, fields: { title: '第二章', order: 2 }, body: middleBody, expect: null },
        { ...third, fields: { title: '第三章', order: 3 }, body: '大段'.repeat(7_000), expect: null },
      ])
    ).error,
    undefined,
  );
  const target = await workspace.readDocument(book.id, first);
  const secondDoc = await workspace.readDocument(book.id, second);
  const skills = new SkillCatalog('skills');
  const instructions = await skills.load('generate-novel');
  const trace = collectDiagnostics();
  const receipts: ToolReceipt[] = [];
  const controller = new AbortController();
  const context: RunContext = {
    id: randomUUID(),
    session: { id: randomUUID(), label: 'fixture', bookId: book.id, cwd: root, updated: '' },
    signal: controller.signal,
    diagnostic: trace.report,
    text() {},
    async line() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
    async recordTool(receipt) {
      receipts.push(receipt);
    },
  };
  const prompt = '保留第一章的必要原文，修改第二章的铜铃称呼。';
  const otherEnd = firstBody.indexOf('后面');
  const page = (
    id: string,
    ref: Pick<DocumentPage['document'], 'type' | 'id'>,
    offset: number,
    length: number,
  ) => call(id, 'book_get_context', { type: ref.type, documentId: ref.id, offset, length });
  const latestBatch = () =>
    batch(
      ...Array.from({ length: 4 }, (_, index) => page(`latest-${index}`, third, index * 2_300, 2_000)),
    );
  const search = (id: string) =>
    call(id, 'book_search_text', { queries: ['并不存在的灯塔'], scope: { from: 1, to: 1 } });
  const requests: ModelRequest[] = [];
  const runSteps = [
    batch(
      search('first-search'),
      page('first-a', first, 0, 5),
      page('first-b', first, 2, source.length - 2),
      page('first-c', first, otherEnd, 7),
      call('patch', 'book_patch_chapter', {
        chapterId: second.id,
        revision: secondDoc.revision,
        edits: [{ quote: oldQuote, replacement: newQuote }],
      }),
    ),
    batch(call('skill', 'skill_load', { name: 'generate-novel' }), ...latestBatch().calls),
    ...Array.from({ length: recentCycleLimit - 1 }, (_, index) =>
      batch(page(`spacing-${index}`, third, 0, 10)),
    ),
    latestBatch(),
  ];
  const provider = Object.assign(
    new ScriptedProvider([
      ...runSteps.map((reply) => (request: ModelRequest) => {
        requests.push(request);
        return reply;
      }),
      (request: ModelRequest) => {
        requests.push(request);
        assert.doesNotMatch(JSON.stringify(request.history), /signed-first-search/);
        assert.deepEqual(carriedSearch(request.system), [
          {
            queries: ['并不存在的灯塔'],
            scope: { from: 1, to: 1 },
            scanned: 1,
            selected: 1,
            complete: true,
            matched: 0,
            pages: [{ offset: 0, returned: 0, nextOffset: null, pageState: 'complete' }],
          },
        ]);
        return batch(search('repeat-search'));
      },
      (request: ModelRequest) => {
        requests.push(request);
        controller.abort();
        return { role: 'assistant', text: 'finished', calls: [] };
      },
    ]),
    { inputTokenBudget: 32_000 },
  );
  const tools = [
    ...bookReadTools(workspace, book.id),
    ...bookChapterTools(workspace, book.id, provider, skills, prompt),
    ...skills.tools(),
  ];
  const discovery = {
    continueWindows: true,
    bootstrap: ['book_get_context', 'book_search_text', 'book_patch_chapter'],
  };
  await assert.rejects(runAgent(context, provider, 'fixture', [], prompt, tools, undefined, discovery), {
    name: 'AbortError',
  });
  const after = await workspace.readDocument(book.id, second);
  const commit = receipts.flatMap((receipt) => receipt.commits).find(({ id }) => id === second.id);
  assert.equal(after.body, middleBody.replace(oldQuote, newQuote));
  assert.equal(commit?.revision, after.revision);
  assert.deepEqual(
    receipts.map(({ tool }) => tool),
    [...runSteps.flatMap(({ calls }) => calls.map(({ name }) => name)), 'book_search_text'],
  );
  assert.deepEqual(
    receipts.filter(({ tool }) => tool === 'book_search_text').map(({ outcome }) => outcome),
    ['ok', 'ok'],
  );
  const skillWire = genaiBody(requests[2], 8_192, {});
  assert.ok(
    skillWire.contents.some(({ parts }) =>
      parts.some((part) => {
        const response = part.functionResponse as { id?: string; response?: ToolResult } | undefined;
        return (
          response?.id === 'wire-skill' &&
          response.response?.ok &&
          (response.response.value as { instructions: string }).instructions === instructions
        );
      }),
    ),
  );
  const finalRequest = requests.at(-1)!;
  const final = genaiBody(finalRequest, 8_192, {});
  assert.ok(final.contents.some(({ parts }) => parts.some((part) => part.text === prompt)));
  assert.equal(requests.length, runSteps.length + 2);
  assert.ok(requests.every(({ tools }) => JSON.stringify(tools) === JSON.stringify(requests[0].tools)));
  assert.ok(finalRequest.system.includes(instructions));
  assert.match(finalRequest.system, new RegExp(after.revision));
  assert.doesNotMatch(JSON.stringify(final.contents), /signed-first-a/);
  const finalExcerpt = carried(finalRequest.system);
  assert.ok(
    finalExcerpt.some(
      ({ id, revision, range, text }) =>
        id === first.id &&
        revision === target.revision &&
        range[0] === 0 &&
        range[1] === source.length &&
        text === `[P1] ${source}`,
    ),
  );
  assert.ok(finalExcerpt.some(({ id, range }) => id === first.id && range[0] === otherEnd));
  const allParts = final.contents.flatMap(({ parts }) => parts);
  const latest = latestBatch().calls.map(({ id }) => `wire-${id}`);
  assert.deepEqual(
    allParts
      .filter(({ thoughtSignature }) => String(thoughtSignature).startsWith('signed-latest-'))
      .map(({ functionCall }) => (functionCall as { id: string }).id),
    latest,
  );
  assert.deepEqual(
    allParts
      .map(({ functionResponse }) => (functionResponse as { id: string } | undefined)?.id)
      .filter((id) => id?.startsWith('wire-latest-')),
    latest,
  );
  const projections = trace.rows.filter(({ event }) => event === 'context.projected');
  assert.equal(projections.length, requests.length);
  assert.ok(
    projections.every(
      ({ fields }) =>
        Number(fields.newReadEstimate) <= bookReadBudget.batch &&
        Number(fields.historicalReadEstimate) <= bookReadBudget.history,
    ),
  );
  assert.deepEqual(
    projections.map(({ fields }) => [fields.retainedBookSourceCount, fields.retainedBookSearchCount]),
    requests.map(({ system }) => [
      carried(system).filter(({ text }) => !!text).length || undefined,
      carriedSearch(system).length || undefined,
    ]),
  );
  assert.ok(
    requests.every(({ system, history, tools }) => inputEstimate(system, history, tools) <= 32_000),
  );
  const newRun = new ScriptedProvider([
    (request) => {
      assert.deepEqual(carried(request.system), []);
      assert.deepEqual(carriedSearch(request.system), []);
      return { role: 'assistant', text: 'new run', calls: [] };
    },
  ]);
  await runAgent(
    {
      ...context,
      id: randomUUID(),
      session: { ...context.session, id: randomUUID() },
      signal: AbortSignal.timeout(10_000),
    },
    newRun,
    'fixture',
    [],
    prompt,
    tools,
    undefined,
    discovery,
  );
});

test('sizing a request without dispatch never seeds reusable evidence', () => {
  const context = new ActiveContext('fixture', '', [], '作者原始指令', [], false, true);
  const unreported = documentPage(first);
  context.observeBookRead('book_get_context', unreported);
  const add = (name: string, value: unknown) => {
    context.append(
      batch(call(name, 'book_get_context')),
      [{ role: 'tool', id: name, result: result(value) }],
      [],
    );
    context.keepRecentCycles();
    return context.fit(30_000);
  };
  const prepared = add('not-dispatched', unreported);
  assert.match(JSON.stringify(prepared.history), /甲乙/);
  for (let i = 0; i < recentCycleLimit; i++) {
    const next = add(`summary-${i}`, { index: 'summary' });
    context.recordBookDispatch([{ tool: 'book_get_context', result: next.latest.get(`summary-${i}`)! }]);
    if (i === 4) assert.match(JSON.stringify(next.history), /甲乙/);
  }
  const final = context.fit(30_000);
  assert.doesNotMatch(JSON.stringify(final.history), /甲乙/);
  assert.deepEqual(carried(final.system), []);
});

test('full chapter reads are not evicted by search excerpts or deprioritized by partial native search hits', () => {
  const store = new ActiveBookEvidence();
  const chapterBody = Array.from(
    { length: 40 },
    (_, i) => `第${i + 1}段：无限手套留在了地球的战场边缘。`,
  ).join('\n\n');
  const spans = indexChapterParagraphs(chapterBody).map(({ index, start, end }) => ({
    index,
    start,
    end,
  }));
  const fullChapter: DocumentPage = {
    document: {
      ...first,
      revision: oldRevision,
      body: chapterBody,
      bodyLength: chapterBody.length,
      totalParagraphs: spans.length,
      [bookParagraphSpans]: spans,
    },
    range: [0, chapterBody.length],
    nextOffset: null,
    pageState: 'complete',
  };
  store.observeRead('book_get_context', fullChapter);
  store.recordDispatch([read(fullChapter)]);

  const noisyMatches = Array.from({ length: 45 }, (_, i) => {
    const id = i === 0 ? first.id : `other-${i}`;
    const text = i === 0 ? chapterBody.slice(0, 20) : '无关远端章节的搜索摘录内容。'.repeat(18);
    return {
      type: 'chapter' as const,
      id,
      revision: oldRevision,
      order: i + 66,
      range: [0, 5] as [number, number],
      preview: text.slice(0, 20),
      excerpt: { range: [0, text.length] as [number, number], text },
    };
  });
  const floodSearch: BookSearchPage = {
    offset: 0,
    nextOffset: 8,
    pageState: 'partial',
    matches: noisyMatches,
  };
  store.observeRead('book_search_text', floodSearch, 'flood');
  const searchHandoff: ReadHandoff = {
    id: 'flood',
    tool: 'book_search_text',
    result: result(floodSearch),
  };
  store.recordDispatch([searchHandoff]);

  const projected = store.project([searchHandoff], 4_000);
  const sources = carried(projected.text);
  const retainedFirst = sources.find((item) => item.id === first.id);
  assert.ok(retainedFirst?.text?.includes('[P2] 第2段：无限手套留在了地球的战场边缘。'));
  assert.ok(retainedFirst?.text?.includes('[P40] 第40段：无限手套留在了地球的战场边缘。'));
  assert.equal(retainedFirst?.range[1], chapterBody.length);
});

test('planBookReadBudget scales across small, medium, and 1M input windows', () => {
  const legacy = { ...bookReadBudget, evidenceCap: Math.floor(bookReadBudget.history * 0.75) };
  assert.deepEqual(planBookReadBudget(), legacy);
  assert.deepEqual(planBookReadBudget(0), legacy);
  assert.deepEqual(planBookReadBudget(32_000), legacy);
  assert.deepEqual(planBookReadBudget(100_000), legacy);
  assert.deepEqual(planBookReadBudget(256_000), {
    single: 5_120,
    batch: 38_400,
    history: 76_800,
    evidenceCap: 57_600,
  });
  assert.deepEqual(planBookReadBudget(512_000), {
    single: 10_240,
    batch: 76_800,
    history: 153_600,
    evidenceCap: 115_200,
  });
  const million = {
    single: 16_384,
    batch: 131_072,
    history: 262_144,
    evidenceCap: 196_608,
  };
  assert.deepEqual(planBookReadBudget(980_000), million);
  assert.deepEqual(planBookReadBudget(2_000_000), million);
});

test('fitBookPage respects dynamic page limit for full 6,000-char Chinese chapters', () => {
  const fullBody = '无限手套留在地球战场。'.repeat(545);
  assert.ok(fullBody.length >= 5_900 && fullBody.length <= 6_000);
  const page: DocumentPage = {
    document: {
      ...first,
      revision: oldRevision,
      body: fullBody,
      bodyLength: fullBody.length,
    },
    range: [0, fullBody.length],
    nextOffset: null,
    pageState: 'complete',
  };
  const legacyFitted = fitBookPage('book_get_context', page);
  assert.equal(legacyFitted.pageState, 'partial');
  assert.ok((legacyFitted.document.body?.length ?? 0) < fullBody.length);

  const dynamicLimit = planBookReadBudget(980_000).single;
  const largeFitted = fitBookPage('book_get_context', page, dynamicLimit);
  assert.equal(largeFitted.pageState, 'complete');
  assert.equal(largeFitted.nextOffset, null);
  assert.equal(largeFitted.document.body, fullBody);
});

test('ActiveContext preserves parallel read floor on 1M windows and retains more than 4 native cycles', () => {
  const context = new ActiveContext('fixture', '', [], '修订跨章设定', [], false, true);
  const longBody = '第六十六章战场原文。'.repeat(600);
  const calls: ToolCall[] = Array.from({ length: 16 }, (_, i) => ({
    id: `par-${i}`,
    name: 'book_get_context',
    args: JSON.stringify({ type: 'chapter', documentId: `ch-${i}` }),
  }));
  const results = calls.map(({ id }, i) => {
    const page: DocumentPage = {
      document: {
        type: 'chapter',
        id: `ch-${i}`,
        revision: oldRevision,
        body: longBody,
        bodyLength: longBody.length,
      },
      range: [0, longBody.length],
      nextOffset: null,
      pageState: 'complete',
    };
    context.observeBookRead('book_get_context', page);
    return { role: 'tool' as const, id, result: result(page) };
  });
  context.append({ role: 'assistant', text: '', calls }, results, []);
  context.keepRecentCycles();
  const fitted = context.fit(980_000);
  const batchCap = planBookReadBudget(980_000).batch;
  assert.ok(fitted.projection.newReadEstimate <= batchCap);
  const delivered = calls.map(({ id }) => fitted.latest.get(id)!.value as DocumentPage);
  const completeCount = delivered.filter(
    (page) => page.pageState === 'complete' && page.document.body === longBody,
  ).length;
  assert.ok(
    completeCount >= 12,
    `expected at least 12 complete chapters under 131K batch cap, got ${completeCount}`,
  );
  assert.ok(delivered.some((page) => page.pageState !== 'complete'));

  for (let i = 0; i < 8; i++) {
    const id = `later-${i}`;
    const tiny = documentPage({ type: 'chapter', id: `tiny-${i}` }, oldRevision, 0, `第${i}轮保留内容`);
    context.observeBookRead('book_get_context', tiny);
    context.append(
      { role: 'assistant', text: '', calls: [{ id, name: 'book_get_context', args: '{}' }] },
      [{ role: 'tool', id, result: result(tiny) }],
      [],
    );
    context.keepRecentCycles();
  }
  const retained = context.fit(980_000);
  assert.equal(context.stats.removed, 0);
  assert.match(JSON.stringify(retained.history), /ch-0/);
  assert.match(JSON.stringify(retained.history), /第7轮保留内容/);
});

test('ActiveBookEvidence scales history retention capacity dynamically for large windows', () => {
  const budget = planBookReadBudget(980_000);
  const store = new ActiveBookEvidence();
  store.setBudget(budget.history);
  const body = '正文证据段落内容。'.repeat(600);
  for (let i = 0; i < 12; i++) {
    const page: DocumentPage = {
      document: {
        type: 'chapter',
        id: `cap-${i}`,
        revision: oldRevision,
        body,
        bodyLength: body.length,
      },
      range: [0, body.length],
      nextOffset: null,
      pageState: 'complete',
    };
    store.observeRead('book_get_context', page);
    store.recordDispatch([read(page)]);
  }
  const projected = store.project([], budget.evidenceCap);
  const sources = carried(projected.text);
  assert.equal(sources.length, 12);
  assert.ok(projected.cost > bookReadBudget.history);
  assert.ok(projected.cost <= budget.evidenceCap);
});

test('context.compacted is not emitted for routine read projection without cycle removal', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-compact-diag-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: root });
  await workspace.init();
  const book = await workspace.createBook({
    title: '压缩诊断测试',
    summary: '验证常规投影不误报压缩。',
  });
  const hugeBody = '超长章节正文。'.repeat(1_500);
  assert.equal(
    (
      await workspace.writeChanges(book.id, [
        { ...first, fields: { title: '第一章', order: 1 }, body: hugeBody, expect: null },
      ])
    ).error,
    undefined,
  );
  const trace = collectDiagnostics();
  const context: RunContext = {
    id: randomUUID(),
    session: { id: randomUUID(), label: 'fixture', bookId: book.id, cwd: root, updated: '' },
    signal: AbortSignal.timeout(10_000),
    diagnostic: trace.report,
    text() {},
    async line() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
    async recordTool() {},
  };
  const provider = Object.assign(
    new ScriptedProvider([
      () => ({
        role: 'assistant',
        text: '',
        calls: Array.from({ length: 4 }, (_, i) => ({
          id: `read-${i}`,
          name: 'book_get_context',
          args: JSON.stringify({
            type: 'chapter',
            documentId: first.id,
            offset: i * 1_000,
            length: 4_000,
          }),
        })),
      }),
      () => ({ role: 'assistant', text: '完成核对。', calls: [] }),
    ]),
    { inputTokenBudget: 32_000 },
  );
  const tools = bookReadTools(workspace, book.id);
  await runAgent(context, provider, 'fixture', [], '核对第一章', tools, 20, {
    bootstrap: ['book_get_context'],
  });
  const projections = trace.rows.filter(({ event }) => event === 'context.projected');
  assert.ok(projections.some(({ fields }) => Number(fields.projectedResults) > 0));
  const compacted = trace.rows.filter(({ event }) => event === 'context.compacted');
  assert.equal(compacted.length, 0);
});

test('every committed revision invalidates evidence even beyond a truncated and omitted receipt', () => {
  const store = new ActiveBookEvidence();
  const page = documentPage(first),
    unaffected = documentPage(second);
  const entry = { ...first, revision: oldRevision, order: 1 };
  const scan: BookSearchPage = {
    offset: 0,
    nextOffset: null,
    pageState: 'complete',
    matches: [],
    search: {
      queries: ['风'],
      scope: { from: 1, to: 1 },
      scanned: 1,
      selected: 1,
      matched: 0,
      complete: true,
    },
    [bookSearchSources]: [entry],
  };
  store.observeRead('book_get_context', page);
  store.observeRead('book_get_context', unaffected);
  store.observeRead('book_search_text', scan, 'query');
  store.recordDispatch([
    read(page),
    read(unaffected),
    { tool: 'book_search_text', id: 'query', result: result(scan) },
  ]);
  const projected = () => store.project([], readResultBudget.single).text;
  assert.equal(carriedSearch(projected()).length, 1);
  assert.equal(carried(projected()).length, 2);
  const execution = new ToolExecutionFacts();
  for (let index = 0; index < 25; index++)
    execution.beginWrite(index).commits.push({
      changeId: randomUUID(),
      sequence: 0,
      bookId: 'book',
      document: index === 24 ? first : { type: 'subject', id: 'material' + index },
      operation: 'write',
      previousRevision: oldRevision,
      revision: newRevision,
    });
  const row: ToolReceipt = {
    runId: randomUUID(),
    round: 1,
    callRef: 'a'.repeat(24),
    tool: 'book_apply_changes',
    outcome: 'ok',
    commits: [],
    commitCount: 0,
    resultOmitted: true,
  };
  execution.collect(row, (commit) => store.observeCommit(commit));
  assert.equal(row.commitCount, 25);
  assert.deepEqual(
    row.commits.map((c) => c.id),
    Array.from({ length: 24 }, (_, i) => 'material' + i),
  );
  assert.deepEqual(carriedSearch(projected()), []);
  assert.deepEqual(
    carried(projected()).map((c) => c.id),
    [second.id],
  );
  store.observeRead('book_get_context', page);
  store.observeCommit({ ...first, operation: 'delete' });
  store.recordDispatch([read(page)]);
  assert.deepEqual(
    carried(projected()).map((c) => c.id),
    [second.id],
  );
  const next = documentPage(first, newRevision);
  store.observeRead('book_get_context', next);
  store.recordDispatch([read(next)]);
  assert.ok(carried(projected()).some((c) => c.revision === newRevision));
});
