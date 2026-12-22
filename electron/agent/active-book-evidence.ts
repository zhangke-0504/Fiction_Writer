import type { DocRef, ToolResult } from '../../shared/contracts.js';
import { docKey } from '../documents.js';
import { formatNumberedSlice, type ParagraphSpanRef } from './chapter-patch.js';
import { tokens } from './context-budget.js';
import type { CommitReceipt } from './tool-receipts.js';
import {
  bookParagraphSpans,
  bookReadBudget,
  bookSearchSources,
  charBoundary,
  type BookSearchPage,
  type BookSearchScan,
  type BookSearchSource,
  type DocumentPage,
  type ReadDocument,
} from './tool-context.js';

export type ReadHandoff = { id?: string; tool: string; result: ToolResult };
type Revision = DocRef & { revision: string };
type Fragment = Revision & { kind: 'read' | 'search'; range: [number, number]; text: string };
type SearchSnapshot = { scan: BookSearchScan; sources: Map<string, BookSearchSource> };
type ReturnedPage = {
  offset: number;
  returned: number;
  nextOffset: number | null;
  pageState: BookSearchPage['pageState'];
};
type DispatchedPage = ReturnedPage & { id: string };
type SearchCoverage = SearchSnapshot & { pages: DispatchedPage[] };
const searchCoverageLimit = 12;
const searchSourceLimit = 1_024;
const searchPageLimit = 6;
const searchSummaryBudget = 512;

function pages(tool: string, value: unknown) {
  if (tool !== 'book_get_context' || !value || typeof value !== 'object') return [];
  const page = value as Partial<DocumentPage> & { documents?: ReadDocument[] };
  if (page.document && Array.isArray(page.range))
    return [{ document: page.document, range: page.range }];
  const documents = Array.isArray(page.documents) ? page.documents : [];
  return documents.map((document) => ({
    document,
    range: [0, document.bodyLength] as [number, number],
  }));
}

export function bookReadFragments({ tool, result }: ReadHandoff): Fragment[] {
  if (!result.ok) return [];
  if (tool === 'book_search_text') {
    return (searchPage(result.value)?.matches ?? []).flatMap((hit) =>
      fragment(hit, 'search', hit.excerpt?.range, hit.excerpt?.text),
    );
  }
  return pages(tool, result.value).flatMap(({ document, range }) =>
    fragment(document, 'read', range, document.body),
  );
}

function fragment(
  { type, id, revision }: Revision,
  kind: Fragment['kind'],
  range: [number, number] | undefined,
  text: string | undefined,
): Fragment[] {
  return typeof text === 'string' && range && range[1] > range[0] && text.length === range[1] - range[0]
    ? [{ type, id, revision, kind, range, text }]
    : [];
}

function searchPage(value: unknown) {
  const page = value as BookSearchPage | undefined;
  return Array.isArray(page?.matches) ? page : undefined;
}

const searchIdentity = ({ queries, scope, type, documentId }: BookSearchScan) =>
  JSON.stringify([queries, scope?.from, scope?.to, type, documentId]);

const returnedPage = ({ offset, nextOffset, pageState, matches }: BookSearchPage): ReturnedPage => ({
  offset,
  returned: matches.length,
  nextOffset,
  pageState,
});

function inSearchScope({ scope, type, documentId }: BookSearchScan, document: DocRef, order?: number) {
  return (
    (!type || document.type === type) &&
    (!documentId || document.id === documentId) &&
    (!scope ||
      (document.type === 'chapter' &&
        order !== undefined &&
        order >= (scope.from ?? 1) &&
        order <= (scope.to ?? Infinity)))
  );
}

function intersection(left: Fragment, right: Fragment) {
  if (left.type !== right.type || left.id !== right.id || left.revision !== right.revision) return;
  const start = Math.max(left.range[0], right.range[0]);
  const end = Math.min(left.range[1], right.range[1]);
  if (end <= start || part(left, start, end).text !== part(right, start, end).text) return;
  return [start, end] as const;
}

function part(fragment: Fragment, start: number, end: number): Fragment {
  return {
    ...fragment,
    range: [start, end],
    text: fragment.text.slice(start - fragment.range[0], end - fragment.range[0]),
  };
}

function subtract(fragment: Fragment, covered: Fragment) {
  const overlap = intersection(fragment, covered);
  if (!overlap) return [fragment];
  const [start, end] = overlap;
  return [
    ...(fragment.range[0] < start ? [part(fragment, fragment.range[0], start)] : []),
    ...(end < fragment.range[1] ? [part(fragment, end, fragment.range[1])] : []),
  ];
}

function prefix(fragment: Fragment, length: number): Fragment {
  return part(fragment, fragment.range[0], fragment.range[0] + charBoundary(fragment.text, length));
}

const estimate = (value: unknown) => tokens(JSON.stringify(value));
const note = '本轮已派发的作品资料。text 为逐字原文（章节含 [Pn] 段号）；仅定位可回读。';
type Source = Omit<Fragment, 'text' | 'kind'> & {
  text?: string;
  rereadRange?: [number, number];
};

/** In-memory source excerpts scoped to one book Run. */
export class ActiveBookEvidence {
  private readonly recent: Fragment[] = [];
  // Only the current sequential batch can contribute new excerpts, in fresh execution order.
  private readonly observed = new Map<string, string | null>();
  private readonly chapterSpans = new Map<
    string,
    { revision: string; spans: readonly ParagraphSpanRef[] }
  >();
  private readonly pendingSearches = new Map<string, SearchSnapshot>();
  private readonly searchCoverage = new Map<string, SearchCoverage>();
  private historyBudget: number;

  constructor(historyBudget: number = bookReadBudget.history) {
    this.historyBudget = Math.max(bookReadBudget.history, Math.floor(historyBudget));
  }

  setBudget(historyBudget: number) {
    if (typeof historyBudget !== 'number' || !Number.isFinite(historyBudget)) return;
    this.historyBudget = Math.max(bookReadBudget.history, Math.floor(historyBudget));
  }

  private renderSource(row: Fragment): Source {
    const { kind: _kind, ...source } = row;
    if (source.type !== 'chapter') return source;
    const cached = this.chapterSpans.get(docKey(source));
    if (!cached || cached.revision !== source.revision) return source;
    return { ...source, text: formatNumberedSlice(source.text, source.range[0], cached.spans) };
  }

  private observe(document: DocRef, revision: string | null | undefined, order?: number) {
    const key = docKey(document);
    if (revision !== undefined) {
      this.observed.set(key, revision);
      if (this.chapterSpans.get(key)?.revision !== revision) this.chapterSpans.delete(key);
      for (let i = this.recent.length - 1; i >= 0; i--) {
        const source = this.recent[i];
        if (docKey(source) === key && source.revision !== revision) this.recent.splice(i, 1);
      }
    }
    for (const records of [this.pendingSearches, this.searchCoverage]) {
      for (const [id, { scan, sources }] of records) {
        const previous = sources.get(key);
        const changed = previous
          ? (revision !== undefined && revision !== previous.revision) ||
            (order !== undefined && previous.order !== undefined && order !== previous.order)
          : scan.complete && revision !== null && inSearchScope(scan, document, order);
        if (changed) records.delete(id);
      }
    }
  }

  observeRead(tool: string, value: unknown, id?: string) {
    for (const { document } of pages(tool, value)) {
      this.observe(document, document.revision, document.fields?.order);
      if (document.type === 'chapter' && document[bookParagraphSpans]?.length) {
        this.chapterSpans.set(docKey(document), {
          revision: document.revision,
          spans: document[bookParagraphSpans],
        });
      }
    }
    if (tool === 'book_get_context') {
      const index = value as { index?: string; rows?: { id: string; order?: number }[] } | undefined;
      if (index?.index === 'chapters' && Array.isArray(index.rows)) {
        for (const { id, order } of index.rows) this.observe({ type: 'chapter', id }, undefined, order);
      }
    }
    if (tool === 'book_search_text') {
      const page = searchPage(value);
      if (!page) return;
      const sources = page[bookSearchSources];
      for (const source of sources ?? page.matches) this.observe(source, source.revision, source.order);
      if (id && page.search && sources && sources.length <= searchSourceLimit) {
        this.pendingSearches.set(id, {
          scan: page.search,
          sources: new Map(sources.map((source) => [docKey(source), source])),
        });
        if (this.pendingSearches.size > searchCoverageLimit)
          this.pendingSearches.delete(this.pendingSearches.keys().next().value!);
      }
    }
  }

  observeCommit(receipt: CommitReceipt) {
    this.observe(receipt, receipt.operation === 'delete' ? null : (receipt.revision ?? null));
  }

  recordDispatch(results: readonly ReadHandoff[]) {
    for (const handoff of results) {
      for (const fragment of bookReadFragments(handoff)) {
        if (this.observed.get(docKey(fragment)) === fragment.revision) this.remember(fragment);
      }
      this.recordSearchDispatch(handoff);
    }
    this.observed.clear();
    this.pendingSearches.clear();
  }

  private recordSearchDispatch({ id, tool, result }: ReadHandoff) {
    if (!id || tool !== 'book_search_text' || !result.ok) return;
    const pending = this.pendingSearches.get(id);
    const actual = searchPage(result.value);
    if (!pending || !actual?.search) return;
    const key = searchIdentity(pending.scan);
    const previous = this.searchCoverage.get(key);
    const sameSources =
      previous?.sources.size === pending.sources.size &&
      [...pending.sources].every(([id, source]) => {
        const last = previous.sources.get(id);
        return last?.revision === source.revision && last.order === source.order;
      });
    const { complete, matched, scanned, selected } = actual.search;
    const comparable =
      sameSources &&
      previous.scan.complete === complete &&
      previous.scan.matched === matched &&
      previous.scan.scanned === scanned &&
      previous.scan.selected === selected;
    const page = { ...returnedPage(actual), id };
    const previousPages = comparable ? previous.pages : [];
    const samePage = previousPages.find((entry) => entry.offset === page.offset);
    const pages = [
      samePage && samePage.returned > page.returned ? samePage : page,
      ...previousPages.filter((entry) => entry.offset !== page.offset),
    ].slice(0, searchPageLimit);
    this.searchCoverage.delete(key);
    this.searchCoverage.set(key, { ...pending, scan: actual.search, pages });
    if (this.searchCoverage.size > searchCoverageLimit)
      this.searchCoverage.delete(this.searchCoverage.keys().next().value!);
  }

  private remember(incoming: Fragment) {
    let merged = incoming;
    for (let i = this.recent.length - 1; i >= 0; i--) {
      const previous = this.recent[i];
      if (!intersection(previous, merged)) continue;
      if (
        merged === incoming &&
        previous.range[0] <= incoming.range[0] &&
        previous.range[1] >= incoming.range[1]
      ) {
        if (previous.kind === 'search' && incoming.kind === 'read')
          this.recent[i] = { ...previous, kind: 'read' };
        return;
      }
      const start = Math.min(previous.range[0], merged.range[0]);
      const end = Math.max(previous.range[1], merged.range[1]);
      const before = part(previous, start, merged.range[0]).text;
      const after = part(previous, merged.range[1], end).text;
      merged = {
        ...merged,
        kind: previous.kind === 'read' || merged.kind === 'read' ? 'read' : 'search',
        range: [start, end],
        text: before + merged.text + after,
      };
      this.recent.splice(i, 1);
    }
    // A broad merged range may exceed the entire cache. Keep the newest exact page in that case.
    this.recent.unshift(estimate(merged) <= this.historyBudget ? merged : incoming);
    let cost = this.recent.reduce((total, fragment) => total + estimate(fragment), 0);
    // Evict older search excerpts before evicting full chapter reads.
    while (cost > this.historyBudget && this.recent.length > 1) {
      let evictIndex = -1;
      for (let i = this.recent.length - 1; i >= 1; i--) {
        if (this.recent[i].kind === 'search') {
          evictIndex = i;
          break;
        }
      }
      if (evictIndex < 0) evictIndex = this.recent.length - 1;
      const [removed] = this.recent.splice(evictIndex, 1);
      cost -= estimate(removed);
    }
  }

  private projectSearches(native: readonly ReadHandoff[], limit: number) {
    if (limit <= 0 || !this.searchCoverage.size) return { text: '', count: 0 };
    const nativePages = new Map<string, ReturnedPage>();
    for (const { id, tool, result } of native) {
      const page = tool === 'book_search_text' && result.ok ? searchPage(result.value) : undefined;
      if (id && page?.search) nativePages.set(id, returnedPage(page));
    }
    const note =
      '本轮已查范围与实际返页。complete 且 matched 为 0 表示该范围无命中；返页是匹配结果，不等于已读原文。';
    const selected: (BookSearchScan & { pages: ReturnedPage[] })[] = [];
    const render = (records: typeof selected) => `${note}\n${JSON.stringify(records)}`;
    for (const { scan, pages } of [...this.searchCoverage.values()].reverse()) {
      const uncovered = pages.flatMap(({ id, ...page }) => {
        const native = nativePages.get(id);
        return native?.returned === page.returned &&
          native.nextOffset === page.nextOffset &&
          native.pageState === page.pageState
          ? []
          : [page];
      });
      for (let count = uncovered.length; count > 0; count--) {
        const entry = { ...scan, pages: uncovered.slice(0, count) };
        if (tokens(render([...selected, entry])) > limit) continue;
        selected.push(entry);
        break;
      }
    }
    return { text: selected.length ? render(selected) : '', count: selected.length };
  }

  private projectFragments(native: readonly ReadHandoff[], limit: number) {
    if (limit <= 0 || !this.recent.length) return { text: '', count: 0 };
    const covered = native.flatMap(bookReadFragments);
    const candidates = this.recent
      .slice()
      .sort((left, right) => (left.kind === 'read' ? 0 : 1) - (right.kind === 'read' ? 0 : 1));
    const render = (sources: Source[]) => `${note}\n${JSON.stringify(sources)}`;
    const retained: Source[] = [];
    for (const fragment of candidates) {
      const uncovered = covered.reduce(
        (parts, prior) => parts.flatMap((row) => subtract(row, prior)),
        [fragment],
      );
      for (const row of uncovered) {
        const fits = (source: Source) => tokens(render([...retained, source])) <= limit;
        const rendered = this.renderSource(row);
        if (fits(rendered)) {
          retained.push(rendered);
          continue;
        }
        const { text: _, kind: _kind, ...locator } = row;
        if (!fits(locator)) continue;
        let low = 1;
        let high = row.text.length;
        let selected: Source = locator;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          const excerpt = prefix(row, middle);
          const candidate: Source = {
            ...this.renderSource(excerpt),
            rereadRange: [excerpt.range[1], row.range[1]],
          };
          if (fits(candidate)) {
            if (excerpt.text) selected = candidate;
            low = middle + 1;
          } else high = middle - 1;
        }
        retained.push(selected);
      }
    }
    return {
      text: retained.length ? render(retained) : '',
      count: retained.filter(({ text }) => !!text).length,
    };
  }

  project(native: readonly ReadHandoff[], limit: number) {
    const searches = this.projectSearches(native, Math.min(limit, searchSummaryBudget));
    const excerpts = this.projectFragments(
      native,
      limit - tokens(searches.text) - Number(!!searches.text),
    );
    const text = [excerpts.text, searches.text].filter(Boolean).join('\n\n');
    return { text, cost: tokens(text), sourceCount: excerpts.count, searchCount: searches.count };
  }
}
