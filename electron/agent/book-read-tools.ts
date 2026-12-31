import { literalHits, pageText } from './literal-search.js';
import { documentFacts, type DocumentFacts } from '../book-index.js';
import { DerivedCache } from '../batch-work.js';
import type { DocRef, Manuscript, ToolResult } from '../../shared/contracts.js';
import type { ReportDiagnostic } from '../../shared/diagnostics.js';
import { digest, docKey } from '../documents.js';
import type { BatchSource, WorkspaceService } from '../workspace.js';
import type { GuideReader } from '../writing-guide-store.js';
import { indexChapterParagraphs } from './chapter-patch.js';
import type { RunContext } from './runs.js';
import type { HumanizationStamp } from './tool-receipts.js';
import { object, str, ToolFailure, type LocalTool, type ReadToolContext } from './local-tool.js';
import {
  bookChapterOrder,
  bookParagraphSpans,
  bookReadBudget,
  bookSearchSources,
  charBoundary,
  documentRef,
  documentRow,
  fitBookPage,
  type BookChapterHitCount,
  type BookHit,
  type BookSearchPage,
  type BookSearchScan,
  type BookSearchSource,
  type DocumentPage,
  type ReadDocument,
  type ReadPage,
} from './tool-context.js';

const indexes = ['chapters', 'subjects', 'beats'] as const;
export type ReferenceIndex = (typeof indexes)[number];
const indexPageSize = 60;
const documentPageSize = 6_000;
const types = ['book', 'outline', 'subject', 'clue', 'chapter'] as const;
const typeSchema = { type: 'string', enum: types };
export const bookDocumentIdSchema = str('使用文件的稳定 ID，而不是名称', 128);
export const bookRevisionSchema = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const page = { type: 'integer', minimum: 0 };
export const bookContextProperties = {
  type: typeSchema,
  documentId: bookDocumentIdSchema,
  offset: page,
  length: {
    type: 'integer',
    minimum: 1,
    maximum: documentPageSize,
    description: '定向读取原文时可选；兼用于取修订所需的精确短句',
  },
  includeBodies: {
    type: 'boolean',
    description: '显式请求目录页中能装下的完整短资料；章节正文仍按 ID 读。',
  },
  includeOutlineTemplate: {
    type: 'boolean',
    description:
      '单独生成、扩写或重拟大纲前，按 type=outline、documentId=outline 定向读取时可设为 true，为下一轮选用大纲模板。普通查看时省略。',
  },
  revision: bookRevisionSchema,
  index: {
    type: 'string',
    enum: [...indexes, 'summary'],
    description: 'summary 一次统计完整的现有目录、正文和资料，不返回分页原文。',
  },
};
export const bookContextDescription =
  '读取当前作品。index=summary 一次核对全部已保存的大纲、主体、伏笔、目录和正文数量，不需翻页；按 type/documentId 定向读取（章节正文返回带全章稳定段落号 [P1]..[Pn] 与 totalParagraphs 的 numberedBody，跨分页延续段标 [Pn续]，供 book_patch_chapter 按 blocks 修订）；index=chapters/subjects/beats 查真实 ID；offset/length 只读有界原文；按实际 nextOffset 和 revision 续页。目录默认仅元数据，includeBodies 可请求完整短资料，长资料按 ID 翻页。';
export const bookContextDiscovery = {
  purpose: '按章节编号或文档 ID 读取指定范围原文和修订，查看作品目录',
  aliases: ['查章节顺序', '核对章节原文', '回读资料', '读取当前版本'],
};

type BookQuery = { type?: Manuscript['type']; documentId?: string; offset?: number };
type ChapterScope = NonNullable<BookSearchScan['scope']>;
type BookSearchArgs = BookQuery & { query?: string; queries?: string[]; scope?: ChapterScope };
type BookSearchContext = ReadToolContext & Pick<RunContext, 'onToolResultDispatch'>;
export type BookContextArgs = BookQuery & {
  length?: number;
  index?: ReferenceIndex | 'summary';
  includeBodies?: boolean;
  includeOutlineTemplate?: boolean;
  revision?: string;
};

type HumanizationLookup = (chapterId: string) => HumanizationStamp | undefined;

function referenceIndex(
  documents: DocumentFacts[],
  index: ReferenceIndex,
  offset: number,
  humanization?: HumanizationLookup,
) {
  const rows =
    index === 'beats'
      ? [...(documents.find((doc) => doc.type === 'outline')?.beats.keys() ?? [])].map((id) => ({ id }))
      : documents
          .filter((doc) => doc.type === (index === 'chapters' ? 'chapter' : 'subject'))
          .map(({ id, fields, hasBody, revision }) => {
            if (index !== 'chapters') return { id, name: fields.name?.slice(0, 120), kind: fields.kind };
            const stamp = humanization?.(id);
            return {
              id,
              title: fields.title?.slice(0, 120),
              order: fields.order,
              hasBody,
              ...(stamp && {
                humanization: stamp.revision === revision ? stamp.status : 'revision_changed',
              }),
            };
          });
  return {
    index,
    offset,
    rows: rows.slice(offset, offset + indexPageSize),
    nextOffset: offset + indexPageSize < rows.length ? offset + indexPageSize : null,
    pageState: offset + indexPageSize < rows.length ? 'partial' : 'complete',
  };
}

function indexKey(value: ReturnType<typeof referenceIndex>) {
  return `index:${value.index}:${value.offset}:${digest(JSON.stringify(value))}`;
}

export function bookIndexReadKey(documents: Manuscript[], index: ReferenceIndex, offset: number) {
  return indexKey(referenceIndex(documents.map(documentFacts), index, offset));
}

function documentPage(
  doc: Manuscript,
  args: BookContextArgs,
  offset: number,
  pageBudget: number = bookReadBudget.single,
): DocumentPage & { hint?: string } {
  const row = documentRow(doc, false);
  if (args.revision && args.revision !== doc.revision)
    return {
      document: documentRef(row),
      range: [0, 0],
      nextOffset: 0,
      pageState: 'changed',
      hint: '修订已变化，请按现版重新定位原文，不与旧页合并。',
    };
  const start = charBoundary(doc.body, Math.min(offset, doc.body.length));
  let end = charBoundary(doc.body, Math.min(doc.body.length, start + (args.length ?? documentPageSize)));
  if (end === start && start < doc.body.length) end += doc.body.codePointAt(start)! > 0xffff ? 2 : 1;
  const slice = doc.body.slice(start, end);
  const spans =
    doc.type === 'chapter' && doc.body
      ? indexChapterParagraphs(doc.body).map(({ index, start, end }) => ({ index, start, end }))
      : undefined;
  return fitBookPage(
    'book_get_context',
    {
      document: {
        ...row,
        body: slice,
        ...(spans?.length && { totalParagraphs: spans.length, [bookParagraphSpans]: spans }),
      },
      range: [start, end],
      nextOffset: end < doc.body.length ? end : null,
      pageState: end < doc.body.length ? 'partial' : 'complete',
    } satisfies DocumentPage,
    pageBudget,
  );
}

export async function readBookContext(
  workspace: WorkspaceService,
  bookId: string,
  args: BookContextArgs,
  signal: AbortSignal,
  humanization?: HumanizationLookup,
  pageBudget: number = bookReadBudget.single,
) {
  signal.throwIfAborted();
  const offset = Math.min(Number.MAX_SAFE_INTEGER, args.offset ?? 0);
  if (!args.index && args.type && args.documentId) {
    const doc = await workspace
      .readDocument(bookId, { type: args.type, id: args.documentId }, signal)
      .catch((e) => {
        signal.throwIfAborted();
        throw new Error('文档不存在或无法读取，请核对 type 和 ID', { cause: e });
      });
    signal.throwIfAborted();
    return { value: documentPage(doc, args, offset, pageBudget), requestedOffset: offset };
  }
  if (args.index === 'summary') {
    const { documents, diagnostics } = await workspace.readFacts(bookId, signal);
    signal.throwIfAborted();
    const count = (type: Manuscript['type']) => {
      const group = documents.filter((doc) => doc.type === type);
      return { total: group.length, withBody: group.filter(({ hasBody }) => hasBody).length };
    };
    const outline = documents.find((doc) => doc.type === 'outline');
    const chapters = count('chapter');
    return {
      value: {
        index: 'summary' as const,
        chapters: {
          catalog: chapters.total,
          withProse: chapters.withBody,
          withoutProse: chapters.total - chapters.withBody,
        },
        subjects: count('subject'),
        clues: count('clue'),
        outline: outline ? documentRef(outline) : null,
        diagnosticCount: diagnostics.length,
      },
    };
  }
  const sortedPage = (documents: DocumentFacts[]) =>
    documents
      .filter((doc) => !args.type || doc.type === args.type)
      .sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type));
  const select = (documents: DocumentFacts[]) => {
    if (args.documentId) {
      const matches = documents.filter((d) => d.id === args.documentId);
      return matches.length === 1 ? matches : [];
    }
    return sortedPage(documents)
      .slice(offset, offset + 45)
      .filter((d) => d.type !== 'chapter' && d.bodyLength <= documentPageSize);
  };
  const { documents, bodies } = await workspace.readFacts(
    bookId,
    signal,
    !args.index && (args.includeBodies || args.documentId) ? select : undefined,
  );
  signal.throwIfAborted();
  if (args.index) {
    const value = referenceIndex(documents, args.index, offset, humanization);
    return { value: fitBookPage('book_get_context', value, pageBudget), indexKey: indexKey(value) };
  }
  if (args.documentId) {
    const [doc] = bodies.values();
    if (!doc) throw new Error('文档不存在或 ID 不唯一，请同时指定 type');
    return { value: documentPage(doc, args, offset, pageBudget), requestedOffset: offset };
  }
  const sorted = sortedPage(documents);
  const rows = sorted.slice(offset, offset + 45).map((doc) => {
    const body = bodies.get(docKey(doc));
    if (body) return documentRow(body, true);
    const { type, id, fields, revision, bodyLength } = doc;
    return { type, id, fields, revision, bodyLength };
  });
  const nextOffset = offset + rows.length < sorted.length ? offset + rows.length : null;
  const value: ReadPage<ReadDocument, 'documents'> & { hint: string } = {
    offset,
    documents: rows,
    nextOffset,
    pageState: nextOffset === null ? 'complete' : 'partial',
    hint: '按 type/documentId 定向读取缺少正文的文档。目录默认仅元数据；需要成批读取短资料时使用 includeBodies。',
  };
  return { value: fitBookPage('book_get_context', value, pageBudget) };
}

const searchPageSize = 8;
const excerptContext = 72;
const excerptLimit = 360;
const groupHitLimit = 12;
const chapterHitDistributionLimit = 60;

type Range = [number, number];
type HitGroup = { range: Range; hits: NonNullable<BookHit['hits']> };

function searchTerms(query: string | undefined, queries: string[] | undefined) {
  if (queries !== undefined && !Array.isArray(queries))
    throw new ToolFailure('invalid_arguments', 'queries 应为字面词列表。');
  const terms = [...new Set([...(query === undefined ? [] : [query]), ...(queries ?? [])])];
  if (
    !terms.length ||
    terms.some((term) => typeof term !== 'string' || !term.length || term.length > 120)
  )
    throw new ToolFailure('invalid_arguments', '请在 query 或 queries 提供要搜索的非空字面词。');
  return terms;
}

function checkChapterScope(scope: ChapterScope | undefined) {
  if (scope === undefined) return;
  const ordinal = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
  if (!scope || typeof scope !== 'object' || Array.isArray(scope))
    throw new ToolFailure('invalid_arguments', 'scope 应为章号范围。');
  const { from, to } = scope;
  if (
    (from !== undefined && !ordinal(from)) ||
    (to !== undefined && !ordinal(to)) ||
    (from !== undefined && to !== undefined && from > to)
  )
    throw new ToolFailure('invalid_arguments', '请提供有效的起止章号。');
  return { ...(from !== undefined && { from }), ...(to !== undefined && { to }) };
}

function inChapterScope(order: number | undefined, scope: ChapterScope) {
  return order !== undefined && order >= (scope.from ?? 1) && order <= (scope.to ?? Infinity);
}

function chapterEnvelope(documents: readonly Pick<Manuscript, 'type' | 'fields'>[]) {
  let from = Infinity;
  let to = 0;
  for (const {
    type,
    fields: { order },
  } of documents) {
    if (type !== 'chapter' || typeof order !== 'number' || !Number.isSafeInteger(order) || order < 1)
      continue;
    from = Math.min(from, order);
    to = Math.max(to, order);
  }
  return to ? { chapterFrom: from, chapterTo: to } : {};
}

function sourceRange(body: string, [start, end]: Range): Range {
  const floor = charBoundary(body, Math.max(0, start - excerptContext));
  const ceiling = charBoundary(body, Math.min(body.length, end + excerptContext));
  const preceding = /(?:\r?\n)[ \t]*(?:\r?\n)/g;
  let left = floor;
  for (const boundary of body.slice(floor, start).matchAll(preceding))
    left = floor + boundary.index + boundary[0].length;
  const following = body.slice(end, ceiling).search(/(?:\r?\n)[ \t]*(?:\r?\n)/u);
  return [left, following < 0 ? ceiling : end + following];
}

function* literalGroups(body: string, terms: string[]): Generator<HitGroup | undefined> {
  let group: HitGroup | undefined;
  for (const hit of literalHits(body, terms)) {
    if (!hit) {
      yield undefined;
      continue;
    }
    const [start, end] = hit.range;
    if (charBoundary(body, start) !== start || charBoundary(body, end) !== end) continue;
    const [left, right] = sourceRange(body, hit.range);
    if (group) {
      const [prevStart, prevEnd] = group.range;
      const combined: Range = [Math.min(prevStart, left), Math.max(prevEnd, right)];
      const nearby = left <= prevEnd || (left - prevEnd <= 4 && !body.slice(prevEnd, left).trim());
      if (nearby && combined[1] - combined[0] <= excerptLimit && group.hits.length < groupHitLimit) {
        group.range = combined;
        group.hits.push(hit);
        continue;
      }
      yield group;
    }
    group = { range: [left, right], hits: [hit] };
  }
  if (group) yield group;
}

function searchRow(document: Manuscript, { range, hits }: HitGroup): BookHit {
  const { type, id, revision, fields, body } = document;
  const [start, end] = hits[0].range;
  const left = charBoundary(body, Math.max(0, start - 24));
  const right = charBoundary(body, Math.min(body.length, end + 24));
  return {
    type,
    id,
    revision,
    ...(type === 'chapter' && { order: fields.order }),
    range: [start, end],
    hits: hits.map(({ query, range }) => ({ query, range: [...range] })),
    preview: pageText(body, left, right),
    excerpt: { range: [...range], text: pageText(body, ...range) },
  };
}

async function currentSource(
  workspace: WorkspaceService,
  bookId: string,
  signal: AbortSignal,
  source: BatchSource,
) {
  const current = await workspace.captureSource(bookId, signal);
  if (current.location !== source.location)
    throw new ToolFailure('conflict', '作品位置已变化，请重新检索。');
  return workspace.sourceCurrent(bookId, source);
}

type SearchSummary = { count: number; hits: number; first: HitGroup[]; order?: number };
type SearchResult = { ref: BookSearchSource; summary: SearchSummary; rows: BookHit[]; payload?: number };
const searchCaches = new WeakMap<object, DerivedCache<SearchSummary>>();

function searchCache({ batches }: WorkspaceService) {
  let cache = searchCaches.get(batches.cacheOwner);
  if (!cache) {
    cache = new DerivedCache(batches.searchBytes, 'search', batches.probe);
    searchCaches.set(batches.cacheOwner, cache);
  }
  return cache;
}

async function summarize(
  workspace: WorkspaceService,
  document: Manuscript,
  terms: string[],
  signal: AbortSignal,
) {
  const { batches } = workspace;
  const summary: SearchSummary = {
    count: 0,
    hits: 0,
    first: [],
    order: document.type === 'chapter' ? document.fields.order : undefined,
  };
  let payload = 64;
  batches.probe?.add('batch.search.scanBytes', document.body.length * 2);
  for (const group of literalGroups(document.body, terms)) {
    if (!group) {
      await batches.checkpoint('search', signal);
      continue;
    }
    summary.count++;
    summary.hits += group.hits.length;
    if (summary.first.length < searchPageSize) {
      summary.first.push(group);
      payload += 160 + group.hits.length * 128;
    }
  }
  return { summary, payload };
}

// The first r rounds contain sum(min(document groups, r)) rows. Skip whole rounds
// without retaining their excerpts, even on an arbitrarily deep page.
function pageSlots(counts: number[], offset: number, total: number) {
  const slots: { index: number; round: number }[] = [];
  if (offset >= total) return slots;
  const through = (round: number) => counts.reduce((n, count) => n + Math.min(count, round), 0);
  let lo = 0,
    hi = offset + 1;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (through(mid) <= offset) lo = mid;
    else hi = mid;
  }
  let seen = through(lo);
  for (let round = lo; seen < total && slots.length < searchPageSize; round++) {
    for (let index = 0; index < counts.length && slots.length < searchPageSize; index++) {
      if (counts[index] > round && seen++ >= offset) slots.push({ index, round });
    }
  }
  return slots;
}

async function searchBookExcerpts(
  workspace: WorkspaceService,
  bookId: string,
  { query, queries: terms, scope: rawScope, type, documentId }: BookSearchArgs,
  offset: number,
  { signal, onToolResultDispatch }: BookSearchContext,
  pageBudget: number = bookReadBudget.single,
): Promise<BookSearchPage> {
  const queries = searchTerms(query, terms);
  const scope = checkChapterScope(rawScope);
  const filter =
    scope || type || documentId
      ? {
          type: scope ? ('chapter' as const) : type,
          ids: documentId ? new Set([documentId]) : undefined,
        }
      : undefined;
  const source = await workspace.captureSource(bookId, signal, undefined, filter);
  const navigation = await workspace.readNavigation(bookId, signal, undefined, 'search', source);
  signal.throwIfAborted();
  const requested = (doc: DocRef) =>
    (!scope || doc.type === 'chapter') &&
    (!type || doc.type === type) &&
    (!documentId || doc.id === documentId);
  const candidates = navigation.documents.filter(
    (doc) => requested(doc) && (!scope || inChapterScope(doc.fields.order, scope)),
  );
  const unreadable = navigation.unreadable.filter(requested);
  let complete =
    !unreadable.length &&
    !Object.entries(navigation.directories).some(
      ([name, state]) =>
        state === 'unreadable' && (!scope || name === 'chapter') && (!type || name === type),
    );
  const sources: BookSearchSource[] = [];
  const chapterStats: BookChapterHitCount[] = [];
  const counts: number[] = [];
  const { batches } = workspace;
  const head: { index: number; round: number; hit: BookHit }[] = [];
  const cache = searchCache(workspace);
  const prefix = JSON.stringify([source.location, queries, scope, type, documentId]);
  const keyOf = (ref: DocRef, revision: string) => prefix + docKey(ref) + '/' + revision;
  let matched = 0;
  for (let i = 0; i < candidates.length; i += batches.width) {
    const batch = candidates.slice(i, i + batches.width);
    const needHead = offset === 0 && head[searchPageSize - 1]?.round !== 0;
    const materialize = new Map<string, SearchSummary>();
    const { results, cacheable } = await workspace.searchBatch<SearchResult>(
      bookId,
      source,
      batch,
      signal,
      (candidate, revision) => {
        const { type, id, fields } = candidate;
        const key = keyOf(candidate, revision);
        const summary = cache.get(key);
        if (!summary) return;
        if ((needHead && summary.count) || (type === 'chapter' && summary.order !== fields.order)) {
          materialize.set(key, summary);
          return;
        }
        return {
          ref: { id, type, revision, ...(type === 'chapter' && { order: summary.order }) },
          summary,
          rows: [],
        };
      },
      async (candidate, document) => {
        const { id, type, revision, fields } = document;
        if (type === 'chapter' && candidate.fields.order !== fields.order) {
          complete = false;
          if (scope && !inChapterScope(fields.order, scope)) return;
        }
        const existing = materialize.get(keyOf(document, revision));
        const item = existing
          ? { summary: existing }
          : await summarize(workspace, document, queries, signal);
        return {
          ref: { id, type, revision, ...(type === 'chapter' && { order: fields.order }) },
          ...item,
          rows: needHead ? item.summary.first.map((group) => searchRow(document, group)) : [],
        };
      },
    );
    for (const result of results) {
      if (!result) {
        complete = false;
        continue;
      }
      const { ref, summary, rows, payload } = result;
      if (cacheable && payload !== undefined) cache.put(keyOf(ref, ref.revision), summary, payload);
      const { count, hits } = summary;
      const index = sources.push(ref) - 1;
      counts.push(count);
      matched += count;
      if (ref.type === 'chapter' && hits)
        chapterStats.push({
          id: ref.id,
          ...(ref.order !== undefined && { order: ref.order }),
          count: hits,
        });
      if (rows.length) {
        rows.forEach((hit, round) => head.push({ index, round, hit }));
        head.sort((a, b) => a.round - b.round || a.index - b.index);
        head.length = Math.min(head.length, searchPageSize);
      }
    }
    await batches.checkpoint('search', signal);
  }
  const matches: BookHit[] = head.map((row) => row.hit);
  if (offset > 0) {
    const slots = pageSlots(counts, offset, matched);
    const rows = new Map<number, BookHit>();
    for (const index of new Set(slots.map((slot) => slot.index))) {
      const required = new Map<number, number>();
      slots.forEach((slot, pos) => {
        if (slot.index === index) required.set(slot.round, pos);
      });
      const ref = sources[index];
      const valid = await workspace.searchDocument(bookId, ref, signal, async (doc) => {
        if (doc.revision !== ref.revision) return false;
        const cached = cache.get(keyOf(ref, ref.revision));
        if (cached && [...required.keys()].every((round) => round < cached.first.length)) {
          for (const [round, pos] of required) rows.set(pos, searchRow(doc, cached.first[round]));
          return true;
        }
        batches.probe?.add('batch.search.rescanBytes', doc.body.length * 2);
        let round = 0;
        for (const group of literalGroups(doc.body, queries)) {
          if (!group) {
            await batches.checkpoint('search', signal);
            continue;
          }
          const pos = required.get(round++);
          if (pos === undefined) continue;
          rows.set(pos, searchRow(doc, group));
          required.delete(round - 1);
          if (!required.size) break;
        }
        return !required.size;
      });
      if (!valid) {
        complete = false;
        break;
      }
    }
    for (let i = 0; rows.has(i); i++) matches.push(rows.get(i)!);
  }
  if (!(await currentSource(workspace, bookId, signal, source))) {
    // An earlier batch, including a zero-hit source, is no longer evidence.
    complete = false;
    sources.length = matches.length = chapterStats.length = matched = 0;
  }
  signal.throwIfAborted();
  const chapterHits = chapterStats
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
    .slice(0, chapterHitDistributionLimit);
  const nextOffset =
    matches.length && offset + matches.length < matched ? offset + matches.length : null;
  const search: BookSearchScan = {
    queries,
    ...(scope && { scope }),
    ...(type && { type }),
    ...(documentId && { documentId }),
    scanned: sources.length,
    selected: candidates.length + unreadable.length,
    complete,
    matched,
  };
  observeSearchDispatch(onToolResultDispatch, {
    mode: 'expanded',
    ...chapterEnvelope(candidates),
    queryCount: queries.length,
    scannedCount: search.scanned,
    selectedCount: search.selected,
    matchedCount: matched,
    scanComplete: complete,
    docType: scope ? 'chapter' : type,
    documentScoped: !!documentId,
  });
  const value = fitBookPage(
    'book_search_text',
    {
      offset,
      matches,
      nextOffset,
      pageState: nextOffset === null ? 'complete' : 'partial',
      search,
      ...(chapterHits.length && { chapterHits }),
      ...(!complete && { incomplete: true }),
      hint: complete
        ? 'excerpt.text 是当前修订的逐字原文；chapterHits 展示全扫描范围内各章命中分布，可用于锁定核心章区间。'
        : '范围未完整扫描。已返 excerpt.text 为对应修订的原文；未读取部分可另行核对。',
    } satisfies BookSearchPage,
    pageBudget,
  );
  return { ...value, [bookSearchSources]: sources };
}

function reportBookSource(
  doc: DocRef & { revision: string },
  range: Range,
  report: ReportDiagnostic,
  order?: number,
) {
  report('book.context.source_dispatched', {
    documentRef: docKey(doc),
    revision: doc.revision,
    rangeStart: range[0],
    rangeEnd: range[1],
    ...(doc.type === 'chapter' &&
      typeof order === 'number' &&
      Number.isSafeInteger(order) &&
      order > 0 && { chapterOrder: order }),
  });
}

type SearchScanDiagnostic = {
  mode: 'legacy' | 'expanded';
  chapterFrom?: number;
  chapterTo?: number;
  queryCount: number;
  scannedCount: number;
  selectedCount: number;
  matchedCount: number;
  scanComplete: boolean;
  docType?: DocRef['type'];
  documentScoped: boolean;
};

function exactSearchExcerpt(match: BookHit) {
  const excerpt = match.excerpt;
  if (excerpt?.text && excerpt.text.length === excerpt.range[1] - excerpt.range[0]) return excerpt;
}

function observeSearchDispatch(
  register: RunContext['onToolResultDispatch'],
  scan: SearchScanDiagnostic,
) {
  register?.(
    (report, result) => {
      if (!result.ok || !result.value) return;
      const page = result.value as BookSearchPage;
      report('book.search.dispatched', {
        ...scan,
        scanSent: !!page.search,
        offset: page.offset,
        nextOffset: page.nextOffset ?? undefined,
        pageState: page.pageState,
        matchCount: page.matches.length,
        excerptCount: page.matches.filter(exactSearchExcerpt).length,
      });
    },
    { diagnosticOnly: true },
  );
}

export function bookSearchTool(
  workspace: WorkspaceService,
  bookId: string,
  pageBudget: number = bookReadBudget.single,
): LocalTool<BookSearchContext> {
  return {
    name: 'book_search_text',
    description:
      '在当前作品搜索字面词。用 queries 一次查多个词（任一命中），scope.from/to 指定含首尾章号的范围，可再按 type 或 documentId 筛选。扩展查询返回分组定位、修订、excerpt.text 逐字原文以及按章聚合命中分布 chapterHits；旧 query 单词查询仅给预览。按 nextOffset 翻页。',
    discovery: {
      purpose: '在按章号选定的范围内同时搜索多个字面词，查找修订所需的精确原文',
      aliases: ['全文搜索', '章内关键词', '查找原文片段', '多词范围检索', '只读查找'],
    },
    schema: object(
      {
        query: str('要查的原文字面词句', 120),
        queries: {
          type: 'array',
          minItems: 1,
          items: str('任一字面词命中即收录', 120),
        },
        scope: object(
          {
            from: { type: 'integer', minimum: 1, description: '起始章号，包含此章，可省略' },
            to: { type: 'integer', minimum: 1, description: '结束章号，包含此章，可省略' },
          },
          [],
        ),
        type: typeSchema,
        documentId: bookDocumentIdSchema,
        offset: page,
      },
      [],
    ),
    async execute(args: BookSearchArgs, ctx) {
      const { query, type, documentId, offset: start } = args;
      const { signal, onToolResultDispatch } = ctx;
      signal.throwIfAborted();
      const offset = Math.min(Number.MAX_SAFE_INTEGER, start ?? 0);
      if (args.queries !== undefined || args.scope !== undefined)
        return searchBookExcerpts(workspace, bookId, args, offset, ctx, pageBudget);
      if (typeof query !== 'string' || !query.length)
        throw new ToolFailure('invalid_arguments', '请提供要搜索的非空文字。');
      const source = await workspace.captureSource(bookId, signal);
      const cache = searchCache(workspace);
      const prefix = JSON.stringify(['legacy', source.location, query]);
      const keyOf = (doc: DocRef & { revision: string }) => prefix + docKey(doc) + '/' + doc.revision;
      const selectedDoc = (doc: DocRef) =>
        (!type || doc.type === type) && (!documentId || doc.id === documentId);
      const miss = { count: 0, hits: 0, first: [] };
      const inventory = await workspace.searchInventory(
        bookId,
        signal,
        async (doc) => {
          if (!selectedDoc(doc)) return true;
          const key = keyOf(doc);
          if (cache.get(key)) return false;
          const release = workspace.batches.track(doc.body);
          workspace.batches.probe?.add('batch.search.screenBytes', doc.body.length * 2);
          try {
            for (const hit of literalHits(doc.body, [query])) {
              if (hit) return true;
              await workspace.batches.checkpoint('search', signal);
            }
            cache.put(key, miss, 64);
            return false;
          } finally {
            release?.();
          }
        },
        source,
      );
      const selected = inventory.documents.filter(selectedDoc);
      const matches: BookHit[] = [];
      let scanned = 0,
        seen = 0,
        more = false,
        incomplete = inventory.incomplete;
      for (const candidate of selected) {
        const key = keyOf(candidate);
        if (candidate.matched === false || (candidate.matched === undefined && cache.get(key))) {
          scanned++;
          continue;
        }
        const read = await workspace.searchDocument(bookId, candidate, signal, async (doc) => {
          if (doc.revision !== candidate.revision) return false;
          const before = seen;
          workspace.batches.probe?.add('batch.search.scanBytes', doc.body.length * 2);
          for (const hit of literalHits(doc.body, [query])) {
            if (!hit) {
              await workspace.batches.checkpoint('search', signal);
              continue;
            }
            if (seen++ < offset) continue;
            if (matches.length === searchPageSize) {
              more = true;
              break;
            }
            const [at, end] = hit.range;
            const left = charBoundary(doc.body, Math.max(0, at - 56));
            const right = charBoundary(doc.body, Math.min(doc.body.length, end + 56));
            matches.push({
              type: doc.type,
              id: doc.id,
              revision: doc.revision,
              range: hit.range,
              preview: pageText(doc.body, left, right),
            });
          }
          if (before === seen) cache.put(key, miss, 64);
          return true;
        });
        if (!read) incomplete = true;
        if (more) break;
        if (read) scanned++;
      }
      if (!(await currentSource(workspace, bookId, signal, source))) incomplete = true;
      signal.throwIfAborted();
      observeSearchDispatch(onToolResultDispatch, {
        mode: 'legacy',
        ...(documentId && chapterEnvelope(selected)),
        queryCount: 1,
        scannedCount: scanned,
        selectedCount: selected.length,
        matchedCount: seen,
        scanComplete: !more && !incomplete,
        docType: type,
        documentScoped: !!documentId,
      });
      return fitBookPage(
        'book_search_text',
        {
          offset,
          matches,
          nextOffset: more ? offset + matches.length : null,
          pageState: more ? 'partial' : 'complete',
          ...(incomplete && { incomplete: true }),
          hint: '命中仅用于定位；需精确依据时在同一修订按范围回读。',
        },
        pageBudget,
      );
    },
    onResultDispatched(result, report) {
      if (!result.ok || !result.value) return;
      for (const match of (result.value as BookSearchPage).matches) {
        const excerpt = exactSearchExcerpt(match);
        if (excerpt) reportBookSource(match, excerpt.range, report, match.order);
      }
    },
  };
}

export function bookReadTools(
  workspace: WorkspaceService,
  bookId: string,
  humanization?: HumanizationLookup,
  pageBudget: number = bookReadBudget.single,
  guides?: GuideReader,
): LocalTool<ReadToolContext>[] {
  return [
    {
      name: 'book_get_context',
      description: bookContextDescription,
      discovery: bookContextDiscovery,
      schema: object(bookContextProperties, []),
      readGuides: guides && ((ids) => guides.readGuides(ids)),
      selectsOutlineTemplate(args, value) {
        if (
          args.includeOutlineTemplate !== true ||
          args.index !== undefined ||
          args.type !== 'outline' ||
          args.documentId !== 'outline'
        )
          return false;
        const { document, pageState } = (value ?? {}) as Partial<DocumentPage>;
        if (document?.type !== 'outline' || document.id !== 'outline') return false;
        // A new book has a real empty outline. A deferred or stale page may only carry its revision.
        return (
          (pageState === 'complete' || pageState === 'partial') &&
          typeof document.body === 'string' &&
          (document.body.length > 0 || (pageState === 'complete' && document.bodyLength === 0))
        );
      },
      async execute(args, { signal }) {
        return (await readBookContext(workspace, bookId, args, signal, humanization, pageBudget)).value;
      },
      onResultDispatched(result: ToolResult, report) {
        if (!result.ok || !result.value) return;
        const page = result.value as Partial<DocumentPage> & { documents?: ReadDocument[] };
        const source = (doc: ReadDocument, range: [number, number]) => {
          if (typeof doc.body !== 'string' || range[1] <= range[0]) return;
          reportBookSource(doc, range, report, doc.fields?.order ?? doc[bookChapterOrder]);
        };
        if (page.document && page.range) source(page.document, page.range);
        for (const doc of page.documents ?? []) source(doc, [0, doc.bodyLength]);
      },
    },
    bookSearchTool(workspace, bookId, pageBudget),
  ];
}
