import { setImmediate as yieldToWorker } from 'node:timers/promises';
import type { DocRef, Manuscript, ToolResult } from '../../shared/contracts.js';
import type { ReportDiagnostic } from '../../shared/diagnostics.js';
import { digest, docKey, storyBeats } from '../documents.js';
import type { WorkspaceService } from '../workspace.js';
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
  revision?: string;
};

type HumanizationLookup = (chapterId: string) => HumanizationStamp | undefined;

function referenceIndex(
  documents: Manuscript[],
  index: ReferenceIndex,
  offset: number,
  humanization?: HumanizationLookup,
) {
  const rows =
    index === 'beats'
      ? [...new Set(storyBeats(documents.find((doc) => doc.type === 'outline')?.body ?? ''))].map(
          (id) => ({ id }),
        )
      : documents
          .filter((doc) => doc.type === (index === 'chapters' ? 'chapter' : 'subject'))
          .map(({ id, fields, body, revision }) => {
            if (index !== 'chapters') return { id, name: fields.name?.slice(0, 120), kind: fields.kind };
            const stamp = humanization?.(id);
            return {
              id,
              title: fields.title?.slice(0, 120),
              order: fields.order,
              hasBody: !!body.trim(),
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
  return indexKey(referenceIndex(documents, index, offset));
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
  const { documents, diagnostics } = await workspace.readIndexed(bookId, signal);
  signal.throwIfAborted();
  if (args.index === 'summary') {
    const count = (type: Manuscript['type']) => {
      const group = documents.filter((doc) => doc.type === type);
      return { total: group.length, withBody: group.filter(({ body }) => body.trim()).length };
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
        outline: outline ? documentRef(documentRow(outline, false)) : null,
        diagnosticCount: diagnostics.length,
      },
    };
  }
  if (args.index) {
    const value = referenceIndex(documents, args.index, offset, humanization);
    return { value: fitBookPage('book_get_context', value, pageBudget), indexKey: indexKey(value) };
  }
  if (args.documentId) {
    const matches = documents.filter((doc) => doc.id === args.documentId);
    if (matches.length !== 1) throw new Error('文档不存在或 ID 不唯一，请同时指定 type');
    return { value: documentPage(matches[0], args, offset, pageBudget), requestedOffset: offset };
  }
  const sorted = documents
    .filter((doc) => !args.type || doc.type === args.type)
    .sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type));
  const rows = sorted
    .slice(offset, offset + 45)
    .map((doc) =>
      documentRow(
        doc,
        !!args.includeBodies && doc.type !== 'chapter' && doc.body.length <= documentPageSize,
      ),
    );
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
type LiteralHit = NonNullable<BookHit['hits']>[number];
type HitGroup = { range: Range; hits: LiteralHit[] };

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

function* literalGroups(body: string, terms: string[]): Generator<HitGroup> {
  const positions = terms.map((term) => body.indexOf(term));
  let group: HitGroup | undefined;
  for (;;) {
    let next = -1;
    for (const [i, at] of positions.entries()) {
      if (at >= 0 && (next < 0 || at < positions[next])) next = i;
    }
    if (next < 0) break;
    const query = terms[next];
    const start = positions[next];
    const end = start + query.length;
    positions[next] = body.indexOf(query, end);
    if (charBoundary(body, start) !== start || charBoundary(body, end) !== end) continue;
    const hit: LiteralHit = { query, range: [start, end] };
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
    range: hits[0].range,
    hits,
    preview: body.slice(left, right),
    excerpt: { range, text: body.slice(...range) },
  };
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
  const navigation = await workspace.readNavigation(bookId, signal);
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
  let streams: {
    document: Manuscript;
    groups: Generator<HitGroup>;
    stat?: BookChapterHitCount;
  }[] = [];
  for (const candidate of candidates) {
    let document: Manuscript;
    try {
      document = await workspace.readDocument(bookId, candidate, signal);
    } catch {
      signal.throwIfAborted();
      complete = false;
      continue;
    }
    if (scope && candidate.fields.order !== document.fields.order) {
      complete = false;
      if (!inChapterScope(document.fields.order, scope)) continue;
    }
    const { id, type, revision, fields } = document;
    sources.push({ id, type, revision, ...(type === 'chapter' && { order: fields.order }) });
    streams.push({
      document,
      groups: literalGroups(document.body, queries),
      ...(type === 'chapter' && {
        stat: { id, ...(fields.order !== undefined && { order: fields.order }), count: 0 },
      }),
    });
  }

  const chapterStats: BookChapterHitCount[] = [];
  const matches: BookHit[] = [];
  let matched = 0;
  // Page in catalog order across documents before returning secondary passages from any one document.
  while (streams.length) {
    const remaining: typeof streams = [];
    for (const stream of streams) {
      const group = stream.groups.next();
      if (group.done) continue;
      if (stream.stat) {
        if (stream.stat.count === 0) chapterStats.push(stream.stat);
        stream.stat.count += group.value.hits.length;
      }
      if (matched >= offset && matches.length < searchPageSize)
        matches.push(searchRow(stream.document, group.value));
      remaining.push(stream);
      if (++matched % 512 === 0) {
        await yieldToWorker();
        signal.throwIfAborted();
      }
    }
    streams = remaining;
  }
  signal.throwIfAborted();
  const chapterHits = chapterStats
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))
    .slice(0, chapterHitDistributionLimit);
  const nextOffset = offset + matches.length < matched ? offset + matches.length : null;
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
      const { documents, diagnostics } = await workspace.readAll(bookId, signal);
      const isSelected = (doc: DocRef) =>
        (!type || doc.type === type) && (!documentId || doc.id === documentId);
      const selected = documents.filter(isSelected);
      const matches: BookHit[] = [];
      let scanned = 0,
        seen = 0,
        more = false;
      for (const [i, doc] of documents.entries()) {
        if (i && i % 16 === 0) await yieldToWorker();
        signal.throwIfAborted();
        if (!isSelected(doc)) continue;
        for (
          let at = doc.body.indexOf(query);
          at !== -1;
          at = doc.body.indexOf(query, at + query.length)
        ) {
          if (seen++ < offset) {
            if (seen % 8192 === 0) {
              await yieldToWorker();
              signal.throwIfAborted();
            }
            continue;
          }
          if (matches.length === searchPageSize) {
            more = true;
            break;
          }
          const end = at + query.length;
          const left = charBoundary(doc.body, Math.max(0, at - 56));
          const right = charBoundary(doc.body, Math.min(doc.body.length, end + 56));
          matches.push({
            type: doc.type,
            id: doc.id,
            revision: doc.revision,
            range: [at, end],
            preview: doc.body.slice(left, right),
          });
        }
        if (more) break;
        scanned++;
      }
      signal.throwIfAborted();
      observeSearchDispatch(onToolResultDispatch, {
        mode: 'legacy',
        ...(documentId && chapterEnvelope(selected)),
        queryCount: 1,
        scannedCount: scanned,
        selectedCount: selected.length,
        matchedCount: seen,
        scanComplete: !more && !diagnostics.length,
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
          ...(diagnostics.length && { incomplete: true }),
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
): LocalTool<ReadToolContext>[] {
  return [
    {
      name: 'book_get_context',
      description: bookContextDescription,
      discovery: bookContextDiscovery,
      schema: object(bookContextProperties, []),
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
