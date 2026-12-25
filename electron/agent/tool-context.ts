import { isPlanningPage, projectPlanningPage } from './task-sources.js';
import { fitPlanningFindings, isPlanningFindingsPage } from './task-planning.js';
import type { DocRef, Fields, Manuscript, ToolResult } from '../../shared/contracts.js';
import type { BookRecall } from './book-memory.js';
import { formatNumberedSlice, type ParagraphSpanRef } from './chapter-patch.js';
import { excerpt, tokens } from './context-budget.js';

export const readResultBudget = { single: 2_048, batch: 6_144, history: 8_192 } as const;
export const bookReadBudget = { single: 5_120, batch: 16_384, history: 65_536 } as const;
export type BookReadBudget = {
  single: number;
  batch: number;
  history: number;
  evidenceCap: number;
};

export function planBookReadBudget(inputTokens?: number): BookReadBudget {
  const input =
    typeof inputTokens === 'number' && Number.isFinite(inputTokens) && inputTokens > 0 ? inputTokens : 0;
  const single = Math.min(16_384, Math.max(bookReadBudget.single, Math.floor(input * 0.02)));
  const batch = Math.min(131_072, Math.max(bookReadBudget.batch, Math.floor(input * 0.15)));
  const history = Math.min(262_144, Math.max(bookReadBudget.history, Math.floor(input * 0.3)));
  const evidenceCap = Math.min(Math.floor(history * 0.75), history);
  return { single, batch, history, evidenceCap };
}
const rereadHint = '此结果只保留可回读信息；需要原文时缩小查询或单独回读。';

export const bookChapterOrder = Symbol('bookChapterOrder');
export const bookParagraphSpans = Symbol('bookParagraphSpans');
export type ReadDocument = DocRef & {
  revision: string;
  fields?: Fields;
  bodyLength: number;
  totalParagraphs?: number;
  body?: string;
  [bookChapterOrder]?: number;
  [bookParagraphSpans]?: readonly ParagraphSpanRef[];
};
export type DocumentPage = {
  document: ReadDocument;
  range: [number, number];
  nextOffset: number | null;
  pageState: 'partial' | 'complete' | 'deferred' | 'changed' | 'reference';
  rereadRange?: [number, number];
};
export type ReadPage<T, K extends string> = {
  offset: number;
  nextOffset: number | null;
  pageState: 'partial' | 'complete' | 'deferred';
} & Record<K, T[]>;
export type BookHit = DocRef & {
  revision: string;
  range: [number, number];
  preview: string;
  order?: number;
  hits?: { query: string; range: [number, number] }[];
  excerpt?: { range: [number, number]; text?: string };
};
export type BookSearchScan = {
  queries: string[];
  scope?: { from?: number; to?: number };
  type?: DocRef['type'];
  documentId?: string;
  scanned: number;
  selected: number;
  complete: boolean;
  matched: number;
};
export type BookChapterHitCount = { id: string; order?: number; count: number };
export type BookSearchSource = DocRef & { revision: string; order?: number };
// The main loop can observe revisions from the scan before serializing the public result.
export const bookSearchSources = Symbol('bookSearchSources');
export type BookSearchPage = ReadPage<BookHit, 'matches'> & {
  search?: BookSearchScan;
  chapterHits?: BookChapterHitCount[];
  incomplete?: boolean;
  hint?: string;
  [bookSearchSources]?: BookSearchSource[];
};
export type ArtifactPage = {
  artifactId: string;
  length: number;
  range: [number, number];
  text: string;
  nextOffset: number | null;
  pageState: 'partial' | 'complete' | 'deferred';
};
type Result = { value: unknown; cost: number };

const estimate = (value: unknown) => tokens(JSON.stringify(value ?? null));
const charge = (value: unknown, base: unknown) => Math.max(0, estimate(value) - estimate(base));
const objectValue = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Boundaries use UTF-16 offsets into the parsed Markdown body. Never split a surrogate pair. */
export function charBoundary(text: string, offset: number) {
  return offset > 0 &&
    /[\uDC00-\uDFFF]/u.test(text.charAt(offset)) &&
    /[\uD800-\uDBFF]/u.test(text.charAt(offset - 1))
    ? offset - 1
    : offset;
}

export const documentRef = ({ type, id, revision, bodyLength }: ReadDocument): ReadDocument => ({
  type,
  id,
  revision,
  bodyLength,
});

export function documentRow(doc: Manuscript, include: boolean): ReadDocument {
  const { body, ...metadata } = doc;
  return { ...metadata, bodyLength: body.length, ...(include && { body }) };
}

function projectDocument(page: DocumentPage, limit: number, historical: boolean): Result {
  const {
    range: [start, end],
    document,
  } = page;
  const { body, fields, totalParagraphs } = document;
  const order = document[bookChapterOrder] ?? fields?.order;
  const spans = document[bookParagraphSpans];
  if (body === undefined && page.pageState !== 'changed') return { value: page, cost: 0 };
  const base: DocumentPage = {
    ...page,
    document: documentRef(document),
    range: [start, start],
    nextOffset: start,
    pageState: historical ? 'reference' : 'deferred',
    ...(historical && { rereadRange: [start, end] }),
  };
  if (page.pageState === 'changed') return { value: page, cost: 0 };
  const pageCost = (value: DocumentPage) => Math.max(estimate(value.document.body), charge(value, base));
  if (pageCost(page) <= limit) return { value: page, cost: pageCost(page) };
  if (limit < 1 || !body) return { value: base, cost: 0 };
  const candidate = (length: number, includeFields: boolean): DocumentPage => {
    const next = start + length;
    const slice = body.slice(0, length);
    return {
      document: {
        ...documentRef(document),
        ...(typeof totalParagraphs === 'number' && { totalParagraphs }),
        ...(includeFields && { fields }),
        ...(document.type === 'chapter' && typeof order === 'number' && { [bookChapterOrder]: order }),
        ...(spans && { [bookParagraphSpans]: spans }),
        body: slice,
      },
      range: [start, next],
      nextOffset: next < document.bodyLength ? next : null,
      pageState: next < document.bodyLength ? 'partial' : 'complete',
    };
  };
  const first = body.codePointAt(0)! > 0xffff ? 2 : 1;
  const includeFields = pageCost(candidate(first, true)) <= limit;
  let low = 1,
    high = body.length,
    best: DocumentPage | undefined;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const size = charBoundary(body, mid);
    const next = candidate(size, includeFields);
    if (pageCost(next) > limit) high = mid - 1;
    else {
      if (size) best = next;
      low = mid + 1;
    }
  }
  return best ? { value: best, cost: pageCost(best) } : { value: base, cost: 0 };
}

function projectRows<K extends string>(value: Record<string, unknown>, key: K, limit: number): Result {
  const entries = value[key] as unknown[];
  const rowCost = (rows: unknown[]) => estimate(rows) - estimate([]);
  if (rowCost(entries) <= limit) return { value, cost: rowCost(entries) };
  const offset = value.offset as number;
  const base = { ...value, [key]: [], nextOffset: offset, pageState: 'deferred' };
  const rows: unknown[] = [];
  let output: Record<string, unknown> = base;
  for (const entry of entries) {
    const row = entry as ReadDocument;
    const hit = entry as BookHit;
    const choices =
      key === 'documents'
        ? [entry, { ...row, body: undefined }, documentRef(row)]
        : key === 'matches' && (value.search || hit.excerpt)
          ? searchHitChoices(hit)
          : [entry];
    let appended = false;
    for (const choice of choices) {
      const nextOffset =
        rows.length + 1 === entries.length ? value.nextOffset : offset + rows.length + 1;
      const candidate = {
        ...value,
        [key]: [...rows, choice],
        nextOffset,
        pageState: nextOffset === null ? 'complete' : 'partial',
      };
      if (rowCost(candidate[key] as unknown[]) <= limit) {
        rows.push(choice);
        output = candidate;
        appended = true;
        break;
      }
    }
    if (!appended) break;
  }
  if (!entries.length) return { value, cost: 0 };
  if (!rows.length) return { value: base, cost: 0 };
  return { value: output, cost: rowCost(rows) };
}

function searchHitChoices(hit: BookHit) {
  const { type, id, revision, range, order, excerpt } = hit;
  const locator = {
    type,
    id,
    revision,
    range,
    order,
    preview: '',
    ...(excerpt && { excerpt: { range: excerpt.range } }),
  };
  return excerpt?.text
    ? [hit, { ...hit, preview: '' }, { ...locator, excerpt }, locator]
    : [hit, locator];
}

function projectSearchPage(page: Record<string, unknown>, limit: number): Result {
  if (!page.search) return projectRows(page, 'matches', limit);
  const withoutMeta = { ...page, search: undefined, chapterHits: undefined };
  const metaCost = charge(page, withoutMeta);
  const retainedMeta = metaCost <= limit ? metaCost : 0;
  const source = retainedMeta ? page : withoutMeta;
  const available = limit - retainedMeta;
  const matches = page.matches as BookHit[];
  // Spend space on exact text across the page before keeping duplicate preview text.
  const compact =
    estimate(matches) - estimate([]) > available
      ? {
          ...source,
          matches: matches.map((hit) =>
            hit.excerpt?.text && hit.preview ? { ...hit, preview: '' } : hit,
          ),
        }
      : source;
  const result = projectRows(compact, 'matches', available);
  return { value: result.value, cost: result.cost + retainedMeta };
}

function projectMemory(value: BookRecall, limit: number): Result {
  const base = {
    ...value,
    conventions: [],
    earlierStory: [],
    plans: [],
    reference: [],
    ...(value.dreamNotes && { dreamNotes: [] }),
  };
  const output: BookRecall = { ...base };
  const cost = charge(value, base);
  if (cost <= limit) return { value, cost };
  for (const key of ['conventions', 'earlierStory', 'plans', 'reference', 'dreamNotes'] as const) {
    for (const item of value[key] ?? []) {
      const next = { ...output, [key]: [...(output[key] ?? []), item] };
      if (charge(next, base) > limit) break;
      Object.assign(output, next);
    }
  }
  return { value: { ...output, limited: true, hint: rereadHint }, cost: charge(output, base) };
}

export function fitBookPage<T>(
  name: 'book_get_context' | 'book_search_text',
  value: T,
  limit: number = bookReadBudget.single,
): T {
  return (projectReadResult(name, { ok: true, value }, limit)?.value ?? value) as T;
}

export function wireToolResult(result: ToolResult): ToolResult {
  if (!result.ok) return result;
  const row = objectValue(result.value);
  const doc = objectValue(row?.document) as ReadDocument | undefined;
  if (
    !row ||
    !Array.isArray(row.range) ||
    doc?.type !== 'chapter' ||
    typeof doc.body !== 'string' ||
    !doc[bookParagraphSpans]
  )
    return result;
  const { body, ...rest } = doc;
  const numberedBody = formatNumberedSlice(body, Number(row.range[0]) || 0, doc[bookParagraphSpans]);
  return { ...result, value: { ...row, document: { ...rest, numberedBody } } };
}

function projectArtifact(page: ArtifactPage, limit: number): { value: ArtifactPage; cost: number } {
  const cost = (text: string) => (text ? estimate(text) : 0);
  const pageCost = cost(page.text);
  if (pageCost <= limit) return { value: page, cost: pageCost };
  const start = page.range[0];
  let low = 1;
  let high = page.text.length;
  let width = 0;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const size = charBoundary(page.text, mid);
    if (cost(page.text.slice(0, size)) <= limit) {
      width = size;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const end = start + width;
  const text = page.text.slice(0, width);
  return {
    value: {
      ...page,
      text,
      range: [start, end],
      pageState: width ? 'partial' : 'deferred',
      nextOffset: end,
    },
    cost: cost(text),
  };
}

export function fitArtifactPage(value: ArtifactPage): ArtifactPage {
  return projectArtifact(value, readResultBudget.single).value;
}

const webRereadHint = '网页结果已缩减；需要更多原文时按保留的来源链接重新读取。';

function projectWebPage(value: Record<string, unknown>, text: string, limit: number): Result {
  if (!text) return { value, cost: 0 };
  const cost = estimate(text);
  if (cost <= limit) return { value, cost };
  const base = {
    url: value.url,
    title: value.title,
    ...(typeof value.citation === 'string' && { citation: value.citation }),
    truncated: true,
    hint: webRereadHint,
  };
  const excerptText = excerpt(text, Math.max(0, limit - 16));
  if (excerptText && estimate(excerptText) <= limit)
    return { value: { ...base, text: excerptText, projection: 'excerpt' }, cost: estimate(excerptText) };
  return { value: { ...base, projection: 'reference' }, cost: 0 };
}

function projectWebSearch(value: Record<string, unknown>, entries: unknown[], limit: number): Result {
  const cost = (results: unknown[]) => estimate(results) - estimate([]);
  if (cost(entries) <= limit) return { value, cost: cost(entries) };
  const results: unknown[] = [];
  for (const entry of entries) {
    if (cost([...results, entry]) > limit) break;
    results.push(entry);
  }
  const hint = results.length ? webRereadHint : '搜索有候选，但本次请求的空间不足，未带入链接。';
  return { value: { ...value, results, limited: true, hint }, cost: cost(results) };
}

/** Work on disposable model-facing data only. A structured reference is outside the elastic text quota. */
export function projectReadResult(
  tool: string,
  envelope: ToolResult,
  limit: number,
  historical = false,
): Result | undefined {
  if (!envelope.ok) return;
  const value = envelope.value;
  const row = objectValue(value);
  if ((tool === 'web_fetch' || tool === 'read_task_source') && isPlanningPage(value))
    return projectPlanningPage(value, historical ? Math.min(768, limit) : limit);
  if (tool === 'read_task_report' && isPlanningFindingsPage(value))
    return fitPlanningFindings(value, limit);
  if (tool === 'web_fetch' && row && typeof row.url === 'string') {
    const budget = historical ? Math.min(768, limit) : limit;
    return projectWebPage(row, typeof row.text === 'string' ? row.text : '', budget);
  }
  if (tool === 'web_search' && row && Array.isArray(row.results))
    return projectWebSearch(row, row.results, historical ? Math.min(768, limit) : limit);
  if (
    (tool === 'book_read_writing_artifact' || tool === 'read_task_report') &&
    row &&
    typeof row.text === 'string'
  )
    return projectArtifact(row as ArtifactPage, limit);
  if (tool === 'book_get_context' && row && typeof row.pageState === 'string') {
    if (row.document && Array.isArray(row.range))
      return projectDocument(row as DocumentPage, limit, historical);
    for (const key of ['documents', 'rows'] as const)
      if (Array.isArray(row[key])) return projectRows(row, key, limit);
  }
  if (tool === 'book_search_text' && row && Array.isArray(row.matches))
    return projectSearchPage(row, limit);
  if (tool === 'book_memory_recall' && row && Array.isArray(row.earlierStory))
    return projectMemory(row as BookRecall, limit);
  if (tool === 'read_file' || tool === 'search_text' || tool === 'list_files') {
    const cost = estimate(value);
    if (cost <= limit) return { value, cost };
    const base = {
      ...(typeof row?.start === 'number' && { start: row.start }),
      ...(typeof row?.total === 'number' && { total: row.total }),
      limited: true,
      hint: rereadHint,
    };
    if (tool === 'read_file' && limit > 80) {
      const text = excerpt(
        typeof row?.text === 'string' ? row.text : typeof value === 'string' ? value : '',
        limit - 80,
      );
      if (text && charge({ ...base, text }, base) <= limit)
        return { value: { ...base, text }, cost: charge({ ...base, text }, base) };
    }
    const key = tool === 'list_files' ? 'files' : 'matches';
    const rows: unknown[] = [];
    if (Array.isArray(row?.[key]))
      for (const entry of row[key]) {
        if (charge({ ...base, [key]: [...rows, entry] }, base) > limit) break;
        rows.push(entry);
      }
    return {
      value: rows.length ? { ...base, [key]: rows } : base,
      cost: rows.length ? charge({ ...base, [key]: rows }, base) : 0,
    };
  }
}

export function readIdentity(tool: string, value: unknown) {
  if (tool === 'read_task_report' && isPlanningFindingsPage(value) && value.entries.length)
    return JSON.stringify([tool, value.taskId, ...value.entries.map(({ findingId }) => findingId)]);
  const row = objectValue(value);
  if (
    (tool === 'book_read_writing_artifact' || tool === 'read_task_report') &&
    typeof row?.artifactId === 'string' &&
    typeof row.text === 'string' &&
    row.text &&
    Array.isArray(row.range)
  )
    return JSON.stringify([tool, row.artifactId, ...row.range]);
  if (tool !== 'book_get_context' || !row?.document || !Array.isArray(row.range)) return;
  const { type, id, revision, body } = row.document as ReadDocument;
  if (typeof body === 'string' && body.length) return JSON.stringify([type, id, revision, ...row.range]);
}
