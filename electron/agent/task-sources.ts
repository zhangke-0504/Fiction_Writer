import { randomUUID } from 'node:crypto';
import type { ToolResult } from '../../shared/contracts.js';
import { digest } from '../documents.js';
import { tokens } from './context-budget.js';
import { object, str, type LocalTool, type ReadToolContext } from './local-tool.js';
import type { PlanningBoundary, PlanningFinding } from './task-planning.js';
import { webSourceFingerprint, type PlanningLink } from './web-research.js';

export type PlanningSourceKind = 'target' | 'secondary' | 'unknown';

// Search hints, not a network policy. A host match says nothing about the contents.
export function planningHosts(input: unknown): string[] {
  const hosts = new Set<string>();
  if (Array.isArray(input))
    for (const raw of input.slice(0, 8)) {
      if (typeof raw !== 'string' || raw.length > 253 || !/^[\p{L}\p{N}.-]+$/u.test(raw)) continue;
      const url = URL.parse('https://' + raw);
      const host = url?.hostname.replace(/\.$/u, '');
      if (host && !host.includes('..') && !host.startsWith('.')) hosts.add(host);
    }
  return [...hosts];
}

type Paragraph = {
  paragraph: number;
  text: string;
  hardCutBefore?: true;
  hardCutAfter?: true;
};
type Source = {
  linkHint?: 'available' | 'noneVisible' | 'unknown';
  sourceKind: PlanningSourceKind;
  sourceId: string;
  url: string;
  citation: string;
  title?: string;
};
type PagePurpose = 'content' | 'navigation' | 'limited' | 'unknown';
type LinkPage = {
  kind: 'planning-links';
  purpose: PagePurpose;
  nextOffset?: never; // Navigation is a single bounded result, not a cached page set.
  url: string;
  citation: string;
  title: string;
  sourceKind: PlanningSourceKind;
  links: (PlanningLink & { target: boolean; alreadyRead: boolean })[];
  limited: boolean;
  truncated: boolean;
  projection?: 'reference' | 'excerpt';
};
type Snapshot = Source & { fragments: Map<number, Paragraph>; incomplete: boolean };
type SourceRow = Paragraph & { match?: boolean; previousAvailable?: boolean; nextAvailable?: boolean };
export type SourcePage = Source & {
  // Only for listed sources: preserve the expected extent across head/tail projections.
  paragraphCount?: number;
  redirectedEntry?: number;
  kind: 'planning-source';
  purpose?: PagePurpose;
  truncated?: boolean;
  projection?: 'reference' | 'excerpt';
  paragraphs: SourceRow[];
  incomplete?: boolean;
  pageState?: 'no_match' | 'deferred';
  offset?: number;
  nextOffset?: number;
};
type SearchScope = 'target' | 'all';
type SearchRow = SourceRow & Pick<Source, 'sourceId' | 'sourceKind'>;
type SearchPage = {
  kind: 'planning-search';
  scope: SearchScope;
  searched: number;
  rangeVersion: number;
  incomplete: boolean;
  onlyLeads: boolean;
  rows: SearchRow[];
  pageState?: 'no_match' | 'no_sources' | 'deferred' | 'changed';
  projection?: 'reference' | 'excerpt';
  offset: number;
  nextOffset?: number;
};
type IndexPage = {
  kind: 'planning-index';
  sources: (Pick<Source, 'sourceId' | 'title' | 'sourceKind' | 'linkHint'> & {
    url: string;
    count: number;
  })[];
  offset: number;
  nextOffset?: number;
  projection?: 'reference' | 'excerpt';
};

export type PointSummary = {
  point: string;
  status: 'answered' | 'unverified' | 'pending';
  saved: number;
  qualified: number;
  lastSource?: PlanningSourceKind;
  lastFit?: string;
  findingId?: string;
  gap?: string;
};

type PointFinding = Pick<
  PlanningFinding,
  'findingId' | 'claim' | 'version' | 'sourceKind' | 'applicability' | 'qualified'
>;
export type PointPage = {
  kind: 'planning-points';
  points: (PointSummary & {
    need: string;
    findings: PointFinding[];
    moreFindings?: number;
    hint?: string;
  })[];
  offset: number;
  nextOffset?: number;
  projection?: 'reference' | 'excerpt';
};

type FindingPage = {
  kind: 'planning-point-findings';
  point: string;
  rows: (PointFinding & Pick<PlanningFinding, 'excerpt' | 'url'>)[];
  total: number;
  offset: number;
  nextOffset?: number;
  pageState?: 'deferred';
  projection?: 'reference' | 'excerpt';
};
type PlanningPage = FindingPage | SourcePage | IndexPage | PointPage | LinkPage | SearchPage;
export function isPlanningPage(value: unknown): value is PlanningPage {
  const kind = (value as { kind?: unknown } | undefined)?.kind;
  return (
    kind === 'planning-point-findings' ||
    kind === 'planning-search' ||
    kind === 'planning-links' ||
    kind === 'planning-source' ||
    kind === 'planning-index' ||
    kind === 'planning-points'
  );
}

const fragmentLimit = 440;

// Prefer the last clear sentence end in the latter half. A decimal point is not a stop.
function sentenceEnd(text: string, limit: number) {
  for (let end = limit; end >= limit - fragmentLimit / 2; end--) {
    const mark = text[end - 1];
    if (/[。！？]/u.test(mark) || (/[.!?]/u.test(mark) && /\s/u.test(text[end]))) return end;
  }
}

// Number before projection. Never drop separators: exact quotations can cross a cut.
function paragraphs(text: string): Paragraph[] {
  const parts: Paragraph[] = [];
  // Pack adjacent tiny lines on dense pages: thousands of row labels can otherwise
  // overflow the tool result before the ordinary context projection gets a chance.
  const packWidth = Math.min(8, Math.ceil(text.length / 1024));
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + fragmentLimit, text.length);
    let hardCut = false;
    // A newline just outside the preceding window belongs to the next row, not its own.
    let line = start;
    while (line < end && (text[line] === '\n' || text[line] === '\r')) line++;
    const newline = text.indexOf('\n', line);
    if (newline >= 0 && newline < end) {
      end = newline + 1;
      if (end < start + packWidth) end = text.lastIndexOf('\n', start + packWidth - 1) + 1;
      while (end < start + fragmentLimit && text[end] === '\n') end++;
    } else if (text[end] === '\n') {
      if (text[end - 1] === '\r') end--;
    } else if (end < text.length && !text.startsWith('\r\n', end)) {
      const stop = sentenceEnd(text, end);
      if (stop !== undefined) end = stop;
      else {
        hardCut = true;
        if (/[\uD800-\uDBFF]/u.test(text[end - 1])) end--;
      }
    }
    parts.push({
      paragraph: parts.length + 1,
      text: text.slice(start, end),
      ...(parts.at(-1)?.hardCutAfter && { hardCutBefore: true }),
      ...(hardCut && { hardCutAfter: true }),
    });
    start = end;
  }
  return parts;
}

// Only adjacent, dispatched rows may be searched together. Reuse the same ranges for quotes.
function contiguous(fragments: Snapshot['fragments']) {
  const groups: Paragraph[][] = [];
  for (const row of [...fragments.values()].sort((a, b) => a.paragraph - b.paragraph)) {
    const group = groups.at(-1);
    if (group && group.at(-1)!.paragraph + 1 === row.paragraph) group.push(row);
    else groups.push([row]);
  }
  return groups;
}

type MatchMode = 'exact' | 'folded';

// Fold only the lookup string. The hit map always returns whole, untouched original rows.
function fold(text: string) {
  return text
    .replace(/[\uff01-\uffef]+/gu, (part) => part.normalize('NFKC'))
    .replace(/[A-Z]/gu, (c) => c.toLowerCase())
    .replace(/\s+/gu, ' ');
}
function literalHits(rows: Paragraph[], literal: string, mode: MatchMode) {
  const needle = mode === 'folded' ? fold(literal) : literal;
  let text = '';
  const ends = rows.map((row) => {
    let part = mode === 'folded' ? fold(row.text) : row.text;
    if (mode === 'folded' && text.endsWith(' ') && part.startsWith(' ')) part = part.slice(1);
    text += part;
    return text.length;
  });
  let offset = 0,
    hit = text.indexOf(needle);
  return ends.map((end) => {
    // A single hit can span consecutive fragments. Include overlapping matches too.
    while (hit !== -1 && hit + needle.length <= offset) hit = text.indexOf(needle, hit + 1);
    offset = end;
    return hit !== -1 && hit < end;
  });
}

function windowRows(
  rows: Paragraph[],
  paragraph: number | undefined,
  literal: string | undefined,
  radius: number,
  mode: MatchMode = 'exact',
): SourceRow[] {
  if (literal === undefined && paragraph === undefined) return rows;
  const hits =
    literal === undefined
      ? rows.map((row) => row.paragraph === paragraph)
      : literalHits(rows, literal, mode);
  return rows.flatMap((row, i) => {
    if (!hits.slice(Math.max(0, i - radius), i + radius + 1).some(Boolean)) return [];
    return [{ ...row, match: hits[i] }];
  });
}

function withBoundaries(row: SourceRow, fragments: Snapshot['fragments']): SourceRow {
  return {
    ...row,
    ...(row.hardCutBefore && { previousAvailable: fragments.has(row.paragraph - 1) }),
    ...(row.hardCutAfter && { nextAvailable: fragments.has(row.paragraph + 1) }),
  };
}

function validPage(offset: number, limit: number) {
  return (
    Number.isSafeInteger(offset) &&
    offset >= 0 &&
    Number.isSafeInteger(limit) &&
    limit >= 1 &&
    limit <= 16
  );
}

/** Never cut a numbered passage or silently change its number. Local pages use an offset;
 * web results can show the beginning and end of a long document. */
export function projectPlanningPage(
  page: PlanningPage,
  limit: number,
): { value: PlanningPage; cost: number } {
  const rows =
    page.kind === 'planning-links'
      ? page.links
      : page.kind === 'planning-search' || page.kind === 'planning-point-findings'
        ? page.rows
        : page.kind === 'planning-points'
          ? page.points
          : page.kind === 'planning-index'
            ? page.sources
            : page.paragraphs;
  let cost = 0,
    left = 0,
    right = rows.length;
  while (left < right) {
    const tail =
      page.kind === 'planning-source' && page.offset === undefined && left > rows.length - right;
    const charge = tokens(JSON.stringify(rows[tail ? right - 1 : left])) + 1;
    if (cost + charge > limit) break;
    cost += charge;
    if (tail) right--;
    else left++;
  }
  // Fit whole passages first. A clipped result cannot inherit a page-wide positive or negative.
  if (page.kind === 'planning-source' && page.linkHint) {
    const { linkHint, ...body } = page;
    const hint = left === right ? linkHint : 'unknown';
    const charge = tokens(JSON.stringify({ linkHint: hint }));
    if (!cost || cost + charge > limit) page = body;
    else {
      cost += charge;
      if (hint !== linkHint) page = { ...body, linkHint: hint };
    }
  }
  if (left === right) return { value: page, cost };
  const projection = cost ? 'excerpt' : 'reference';
  if (page.kind === 'planning-links')
    return { cost, value: { ...page, limited: true, projection, links: page.links.slice(0, left) } };
  const cursor = page.offset === undefined ? {} : { nextOffset: page.offset + left };
  if (page.kind === 'planning-point-findings' || page.kind === 'planning-search') {
    const value: FindingPage | SearchPage = { ...page, ...cursor, projection };
    value.rows = value.rows.slice(0, left);
    if (!left) value.pageState = 'deferred';
    return { cost, value };
  }
  if (page.kind === 'planning-points')
    return { cost, value: { ...page, ...cursor, projection, points: page.points.slice(0, left) } };
  if (page.kind === 'planning-index')
    return { cost, value: { ...page, ...cursor, projection, sources: page.sources.slice(0, left) } };
  return {
    cost,
    value: {
      ...page,
      ...cursor,
      projection,
      ...(page.offset !== undefined && !left && { pageState: 'deferred' as const }),
      paragraphs: [...page.paragraphs.slice(0, left), ...page.paragraphs.slice(right)],
    },
  };
}

export class PlanningSources {
  private readonly salt = randomUUID();
  private readonly pages = new Map<string, Snapshot>();

  private readonly targets: Set<string>;
  private readonly entries: string[];
  private readonly mode?: PlanningBoundary['mode'];
  private readonly redirects = new Set<number>();
  private released = false;
  // New snapshots append. Only newly visible parts of an *existing* snapshot can reorder prior hits.
  private rangeVersion = 0;

  constructor(
    hosts?: string[],
    private readonly byPoint?: (key: string) => PlanningFinding[] | undefined,
    boundary?: PlanningBoundary,
  ) {
    this.targets = new Set(planningHosts(hosts));
    this.mode = boundary?.mode;
    this.entries = (boundary?.entries ?? []).map((url) => webSourceFingerprint(url)!);
  }

  classify(url: string): PlanningSourceKind {
    const host = URL.parse(url)?.hostname.replace(/\.$/u, '');
    if (!host) return 'unknown';
    if (/(?:^|\.)(?:fandom\.com|wikipedia\.org|wikia\.com|wiki\.gg|wikidata\.org)$/u.test(host))
      return 'secondary';
    return this.targets.has(host) ? 'target' : 'unknown';
  }

  /** Preallocate a task-local version ID. Nothing is readable until observe() sees a dispatch. */
  prepare(value: unknown, requestedUrl?: string) {
    const page = value as {
      url?: string;
      text?: string;
      citation?: string;
      title?: string;
      kind?: string;
      links?: PlanningLink[];
    };
    if (page?.kind === 'planning-links' && page.url && page.links) {
      const read = new Set([...this.pages.values()].map((p) => webSourceFingerprint(p.url)));
      return {
        ...page,
        sourceKind: this.classify(page.url),
        links: page.links.map((link) => ({
          ...link,
          target: this.classify(link.url) === 'target',
          alreadyRead: read.has(webSourceFingerprint(link.url)),
        })),
      };
    }
    if (!page?.text || !page.url || !page.citation) return value;
    const { text, ...meta } = page;
    const key = webSourceFingerprint(page.url);
    if (!key) return value;
    const sourceId = 'W' + digest(JSON.stringify([this.salt, key, text])).slice(0, 16);
    const rows = paragraphs(text);
    const requested =
      requestedUrl && this.entries.length ? webSourceFingerprint(requestedUrl) : undefined;
    const redirect = requested && requested !== key ? this.entries.indexOf(requested) : -1;
    return {
      ...(redirect >= 0 && { redirectedEntry: redirect + 1 }),
      ...(this.entries.includes(key) && { paragraphCount: rows.length }),
      ...meta,
      kind: 'planning-source',
      sourceKind: this.classify(page.url),
      sourceId,
      paragraphs: rows,
    };
  }

  // Preview and dispatch use the same merge. A preview must not publish text or mutate a cursor.
  private merge(page: SourcePage, previous?: Snapshot): Snapshot {
    const { sourceId, url, citation, title } = page;
    const fragments = new Map(previous?.fragments);
    for (const row of page.paragraphs) fragments.set(row.paragraph, { ...row });
    const missing =
      page.paragraphCount !== undefined
        ? fragments.size !== page.paragraphCount
        : !!page.projection || [...fragments.keys()].some((n) => n > fragments.size);
    // A narrower replay cannot undo a known complete dispatch of this snapshot.
    const incomplete =
      previous?.incomplete !== false && (!!page.truncated || !!page.incomplete || missing);
    // Identical extracted text can have different anchors. Never resolve a conflict by replay order.
    let linkHint = previous?.linkHint;
    if (page.linkHint && !page.projection) {
      const observed = page.linkHint === 'noneVisible' && incomplete ? 'unknown' : page.linkHint;
      linkHint = linkHint && linkHint !== observed ? 'unknown' : observed;
    }
    return {
      sourceId,
      url,
      citation,
      title,
      sourceKind: this.classify(url),
      fragments,
      incomplete,
      ...(linkHint && { linkHint }),
    };
  }

  coverage(incoming: readonly SourcePage[]) {
    if (!this.mode || this.released) return;
    const mode = this.mode;
    const total = this.entries.length;
    if (!total) return { mode, state: 'unknown' as const };
    const pending = new Map(this.pages);
    const redirects = new Set(this.redirects);
    for (const page of incoming) {
      if (page.redirectedEntry) redirects.add(page.redirectedEntry);
      pending.set(page.sourceId, this.merge(page, pending.get(page.sourceId)));
    }
    // Group only after merging by snapshot. Two partial editions never make a complete page.
    const read = new Map<string, boolean>();
    for (const page of pending.values()) {
      const key = webSourceFingerprint(page.url);
      if (key && this.entries.includes(key)) read.set(key, read.get(key) !== false && !page.incomplete);
    }
    const complete = [...read.values()].filter(Boolean).length;
    const incomplete = read.size - complete;
    const unknown = this.entries.filter((key, i) => !read.has(key) && redirects.has(i + 1)).length;
    const unread = total - read.size - unknown;
    const state: 'unknown' | 'incomplete' | 'unread' | 'complete' = unknown
      ? 'unknown'
      : incomplete
        ? 'incomplete'
        : unread
          ? 'unread'
          : 'complete';
    return { mode, state, total, complete, incomplete, unknown, unread };
  }

  observe(result: ToolResult): ToolResult {
    if (!result.ok || this.released) return result;
    if (!isPlanningPage(result.value)) {
      // Plain result compatibility for a caller without the numbered-page adapter.
      const page = result.value as { text?: string; projection?: string };
      if (page?.text && page.projection !== 'reference') {
        const ranges = page.projection === 'excerpt' ? page.text.split('\n[…]\n') : [page.text];
        for (const text of ranges) {
          const prepared = this.prepare({ ...page, text });
          if (isPlanningPage(prepared)) this.observe({ ok: true, value: prepared });
        }
      }
      return result;
    }
    const page = result.value;
    if (page.kind !== 'planning-source' || !page.paragraphs.length) return result;
    const { sourceId, url, citation, title } = page;
    if (!webSourceFingerprint(url)) return result;
    const previous = this.pages.get(sourceId);
    const snapshot = this.merge(page, previous);
    if (previous && previous.fragments.size !== snapshot.fragments.size) this.rangeVersion++;
    if (page.redirectedEntry) this.redirects.add(page.redirectedEntry);
    this.pages.set(sourceId, snapshot);
    // Existing source diagnostics and legacy webSources use the ordinary text envelope.
    return { ok: true, value: { url, citation, text: page.paragraphs.map((p) => p.text).join('\n') } };
  }

  resolve(sourceId: string, paragraph: number) {
    const page = this.pages.get(sourceId);
    const text = page?.fragments.get(paragraph)?.text.trim();
    if (page && text) return { sourceId, url: page.url, citation: page.citation, excerpt: text };
  }

  matchSnapshot(sourceId: string, quote: string) {
    const page = this.pages.get(sourceId);
    if (!page) return;
    for (const rows of contiguous(page.fragments)) {
      const text = rows.map((row) => row.text).join('');
      const start = text.indexOf(quote);
      if (start >= 0)
        return {
          sourceId,
          url: page.url,
          citation: page.citation,
          excerpt: text.slice(start, start + quote.length),
        };
    }
  }

  match(url: string, quote: string) {
    const key = webSourceFingerprint(url);
    if (!key) return;
    for (const page of this.pages.values()) {
      if (webSourceFingerprint(page.url) !== key) continue;
      const match = this.matchSnapshot(page.sourceId, quote);
      if (match) return match;
    }
  }

  read(
    sourceId?: string,
    paragraph?: number,
    offset = 0,
    limit = 8,
    {
      literal,
      radius = 0,
      matchMode = 'exact',
    }: { literal?: string; radius?: number; matchMode?: MatchMode } = {},
  ): SourcePage | IndexPage | undefined {
    if (!validPage(offset, limit) || !Number.isSafeInteger(radius) || radius < 0 || radius > 2) return;
    if (
      literal !== undefined &&
      (typeof literal !== 'string' || !literal.trim() || literal.length > 120 || paragraph !== undefined)
    )
      return;
    if (radius && paragraph === undefined && literal === undefined) return;
    if (sourceId === undefined) {
      if (paragraph !== undefined || literal !== undefined) return;
      const sources = [...this.pages.values()]
        .slice(offset, offset + limit)
        .map(({ sourceId, title, url, sourceKind, fragments, linkHint }) => ({
          ...(linkHint && { linkHint }),
          sourceId,
          title,
          url,
          sourceKind,
          count: fragments.size,
        }));
      const next = offset + sources.length;
      return {
        kind: 'planning-index',
        sources,
        offset,
        ...(next < this.pages.size && { nextOffset: next }),
      };
    }
    const stored = this.pages.get(sourceId);
    if (!stored) return;
    const { fragments, ...meta } = stored;
    if (paragraph !== undefined && !fragments.has(paragraph)) return;
    const selected =
      paragraph !== undefined && radius === 0
        ? [fragments.get(paragraph)!]
        : contiguous(fragments).flatMap((rows) =>
            windowRows(rows, paragraph, literal, radius, matchMode),
          );
    const rows = selected.slice(offset, offset + limit).map((row) => withBoundaries(row, fragments));
    const next = offset + rows.length;
    return {
      kind: 'planning-source',
      ...meta,
      paragraphs: rows,
      offset,
      ...(literal !== undefined && !selected.length && { pageState: 'no_match' }),
      ...(next < selected.length && { nextOffset: next }),
    };
  }

  // The scope is the current task's dispatched fragments, never the web or raw fetch output.
  private search(
    literal: string,
    scope: SearchScope,
    signal: AbortSignal,
    {
      radius = 0,
      offset,
      limit,
      matchMode = 'exact',
      rangeVersion = 0,
    }: { radius?: number; offset: number; limit: number; matchMode?: MatchMode; rangeVersion?: number },
  ): SearchPage {
    if (offset && rangeVersion !== this.rangeVersion)
      return {
        kind: 'planning-search',
        scope,
        searched: 0,
        rangeVersion: this.rangeVersion,
        incomplete: false,
        onlyLeads: false,
        rows: [],
        pageState: 'changed',
        offset: 0,
        nextOffset: 0,
      };
    const rows: SearchRow[] = [];
    let total = 0,
      searched = 0,
      incomplete = false,
      targetHit = false;
    for (const { sourceId, sourceKind, fragments, incomplete: partial } of this.pages.values()) {
      signal.throwIfAborted();
      if (scope === 'target' && sourceKind !== 'target') continue;
      searched++;
      incomplete ||= !!partial;
      for (const group of contiguous(fragments)) {
        for (const row of windowRows(group, undefined, literal, radius, matchMode)) {
          if (row.match && sourceKind === 'target') targetHit = true;
          if (total++ < offset || rows.length === limit) continue;
          rows.push({ sourceId, sourceKind, ...withBoundaries(row, fragments) });
        }
      }
    }
    const next = offset + rows.length;
    return {
      kind: 'planning-search',
      scope,
      searched,
      incomplete,
      rangeVersion: this.rangeVersion,
      onlyLeads: total > 0 && !targetHit,
      rows,
      offset,
      ...(!total && { pageState: searched ? ('no_match' as const) : ('no_sources' as const) }),
      ...(next < total && { nextOffset: next }),
    };
  }

  private findings(point: string, offset: number, limit: number): FindingPage | undefined {
    const all = this.byPoint?.(point);
    if (!all) return;
    const rows = all
      .slice(offset, offset + limit)
      .map(({ findingId, claim, version, sourceKind, applicability, qualified, excerpt, url }) => ({
        findingId,
        claim,
        version,
        sourceKind,
        applicability,
        qualified,
        excerpt,
        url,
      }));
    const next = offset + rows.length;
    return {
      kind: 'planning-point-findings',
      point,
      rows,
      total: all.length,
      offset,
      ...(next < all.length && { nextOffset: next }),
    };
  }

  tool(
    points?: (offset: number, limit: number, point?: string) => PointPage,
  ): LocalTool<ReadToolContext> {
    return {
      name: 'read_task_source',
      description:
        '本任务私有回看，不联网。无参数列实读来源；view=points 或 point 对照需求、版本和缺口；view=findings 加 point 展开该点全部发现。' +
        '条件齐用 task_report 的 answers:[{point,findingId}] 确认。view=search 加 literal 查已读原文，scope=target 只查目标；' +
        '单源传 sourceId，可选 paragraph 或 literal。例：{sourceId,literal:"第七期",radius:1} 带前后各一段，match 标明命中；' +
        'hardCutBefore/After 表示硬切，previousAvailable/nextAvailable 表示该侧已读。只查连续实读范围，按行从 nextOffset 继续。',
      discovery: {
        purpose: '按来源编号回看规划子任务实读的网页和原文片段',
        aliases: ['回看来源', '查看原文段落'],
      },
      schema: object(
        {
          view: { type: 'string', enum: ['points', 'search', 'findings'] },
          scope: {
            type: 'string',
            enum: ['target', 'all'],
            description: 'view=search 配 literal，默认查全部已读来源；target 只查目标主机。',
          },
          point: str('按必查点找回已存候选和缺口', 32),
          sourceId: str('本任务的实读来源号', 32),
          paragraph: { type: 'integer', minimum: 1 },
          literal: str('在实读正文中定位，默认原样精确匹配，不与段号并用', 120),
          matchMode: {
            type: 'string',
            enum: ['exact', 'folded'],
            description: 'folded 仅在定位时忽略英文大小写、全半角与连续空白；交证仍用原文。',
          },
          radius: {
            type: 'integer',
            minimum: 0,
            maximum: 2,
            description: '命中片段每侧的相邻实读段数，默认 0',
          },
          rangeVersion: {
            type: 'integer',
            minimum: 0,
            description: '跨来源查找翻页时带回上页的 rangeVersion；changed 时从 0 重新定位。',
          },
          offset: { type: 'integer', minimum: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 16 },
        },
        [],
      ),
      onResultDispatched(result, trace) {
        const page = result.value;
        if (
          isPlanningPage(page) &&
          (page.kind === 'planning-search' || page.kind === 'planning-point-findings')
        ) {
          trace('task.source_recall', {
            delivery: page.rows.length
              ? 'text'
              : page.pageState === 'deferred'
                ? 'deferred'
                : 'unavailable',
          });
          return;
        }
        const delivery =
          !isPlanningPage(page) || (page.kind === 'planning-source' && page.pageState === 'no_match')
            ? 'unavailable'
            : page.kind !== 'planning-source'
              ? 'index'
              : page.paragraphs.length
                ? 'text'
                : 'deferred';
        trace('task.source_recall', { delivery });
      },
      execute: async (
        {
          sourceId,
          paragraph,
          literal,
          radius,
          offset = 0,
          limit = 8,
          view,
          point,
          scope,
          matchMode,
          rangeVersion,
        },
        ctx,
      ) => {
        ctx.signal.throwIfAborted();
        const unavailable = {
          pageState: 'unavailable',
          hint: '无参列来源；按点传 point；按原文传 sourceId，可选 paragraph 或 literal 及 radius。',
        };
        if (this.released) return unavailable;
        if (
          matchMode !== undefined &&
          (literal === undefined || !['exact', 'folded'].includes(matchMode))
        )
          return unavailable;
        if (view === 'search') {
          if (
            !validPage(offset, limit) ||
            sourceId !== undefined ||
            point !== undefined ||
            paragraph !== undefined ||
            typeof literal !== 'string' ||
            !literal.trim() ||
            literal.length > 120 ||
            (scope !== undefined && scope !== 'target' && scope !== 'all') ||
            (radius !== undefined && (!Number.isSafeInteger(radius) || radius < 0 || radius > 2))
          )
            return unavailable;
          return this.search(literal, scope ?? 'all', ctx.signal, {
            radius,
            offset,
            limit,
            matchMode,
            rangeVersion,
          });
        }
        if (scope !== undefined || rangeVersion !== undefined) return unavailable;
        if (view === 'points' || view === 'findings' || point !== undefined) {
          if (
            !validPage(offset, limit) ||
            sourceId !== undefined ||
            paragraph !== undefined ||
            literal !== undefined ||
            radius !== undefined
          )
            return unavailable;
          if (view === 'findings')
            return typeof point === 'string' && point
              ? (this.findings(point, offset, limit) ?? unavailable)
              : unavailable;
          return points?.(offset, limit, point) ?? unavailable;
        }
        return (
          this.read(sourceId, paragraph, offset, limit, { literal, radius, matchMode }) ?? unavailable
        );
      },
    };
  }

  clear() {
    this.released = true;
    this.entries.length = 0;
    this.redirects.clear();
    this.pages.clear();
  }
}
