import { randomUUID } from 'node:crypto';
import type { ToolResult } from '../../shared/contracts.js';
import { digest } from '../documents.js';
import { tokens } from './context-budget.js';
import { object, str, type LocalTool, type ReadToolContext } from './local-tool.js';
import { webSourceFingerprint } from './web-research.js';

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

type Paragraph = { paragraph: number; text: string };
type Source = {
  sourceKind: PlanningSourceKind;
  sourceId: string;
  url: string;
  citation: string;
  title?: string;
};
type Snapshot = Source & { fragments: Map<number, string> };
type SourcePage = Source & {
  kind: 'planning-source';
  paragraphs: Paragraph[];
  offset?: number;
  nextOffset?: number;
};
type IndexPage = {
  kind: 'planning-index';
  sources: (Pick<Source, 'sourceId' | 'title' | 'sourceKind'> & { url: string; count: number })[];
  offset: number;
  nextOffset?: number;
};

export type PointPage = {
  kind: 'planning-points';
  points: {
    point: string;
    status: 'answered' | 'unverified' | 'pending';
    saved: number;
    qualified: number;
    lastSource?: PlanningSourceKind;
    lastFit?: string;
    findingId?: string;
    gap?: string;
  }[];
  offset: number;
  nextOffset?: number;
};

export function isPlanningPage(value: unknown): value is SourcePage | IndexPage | PointPage {
  const kind = (value as { kind?: unknown } | undefined)?.kind;
  return kind === 'planning-source' || kind === 'planning-index' || kind === 'planning-points';
}

// Number contiguous slices before projection. Keep separators so legacy exact quotes
// can still span adjacent fragments, never the missing range of a projected page.
function paragraphs(text: string): Paragraph[] {
  const parts: Paragraph[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 440, text.length);
    const newline = text.indexOf('\n', start + 8);
    if (newline >= 0 && newline < end) end = newline + 1;
    else if (end < text.length && /[\uD800-\uDBFF]/u.test(text[end - 1])) end--;
    parts.push({ paragraph: parts.length + 1, text: text.slice(start, end) });
    start = end;
  }
  return parts;
}

/** Never cut a numbered passage or silently change its number. Local pages use an offset;
 * web results can show the beginning and end of a long document. */
export function projectPlanningPage(page: SourcePage | IndexPage | PointPage, limit: number) {
  const rows =
    page.kind === 'planning-points'
      ? page.points
      : page.kind === 'planning-index'
        ? page.sources
        : page.paragraphs;
  let cost = 0,
    left = 0,
    right = rows.length;
  while (left < right) {
    const tail = page.offset === undefined && left > rows.length - right;
    const charge = tokens(JSON.stringify(rows[tail ? right - 1 : left])) + 1;
    if (cost + charge > limit) break;
    cost += charge;
    if (tail) right--;
    else left++;
  }
  if (left === right) return { value: page, cost };
  const cursor = page.offset === undefined ? {} : { nextOffset: page.offset + left };
  const projection = cost ? 'excerpt' : 'reference';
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
      paragraphs: [...page.paragraphs.slice(0, left), ...page.paragraphs.slice(right)],
    },
  };
}

export class PlanningSources {
  private readonly salt = randomUUID();
  private readonly pages = new Map<string, Snapshot>();

  private readonly targets: Set<string>;

  constructor(hosts?: string[]) {
    this.targets = new Set(planningHosts(hosts));
  }

  classify(url: string): PlanningSourceKind {
    const host = URL.parse(url)?.hostname.replace(/\.$/u, '');
    if (!host) return 'unknown';
    if (/(?:^|\.)(?:fandom\.com|wikipedia\.org|wikia\.com|wiki\.gg|wikidata\.org)$/u.test(host))
      return 'secondary';
    return this.targets.has(host) ? 'target' : 'unknown';
  }

  /** Preallocate a task-local version ID. Nothing is readable until observe() sees a dispatch. */
  prepare(value: unknown) {
    const page = value as { url?: string; text?: string; citation?: string; title?: string };
    if (!page?.text || !page.url || !page.citation) return value;
    const { text, ...meta } = page;
    const key = webSourceFingerprint(page.url);
    if (!key) return value;
    const sourceId = 'W' + digest(JSON.stringify([this.salt, key, text])).slice(0, 16);
    return {
      ...meta,
      kind: 'planning-source',
      sourceKind: this.classify(page.url),
      sourceId,
      paragraphs: paragraphs(text),
    };
  }

  observe(result: ToolResult): ToolResult {
    if (!result.ok) return result;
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
    const snapshot = this.pages.get(sourceId) ?? {
      sourceId,
      url,
      citation,
      title,
      sourceKind: this.classify(url),
      fragments: new Map<number, string>(),
    };
    for (const p of page.paragraphs) snapshot.fragments.set(p.paragraph, p.text);
    this.pages.set(sourceId, snapshot);
    // Existing source diagnostics and legacy webSources use the ordinary text envelope.
    return { ok: true, value: { url, citation, text: page.paragraphs.map((p) => p.text).join('\n') } };
  }

  resolve(sourceId: string, paragraph: number) {
    const page = this.pages.get(sourceId);
    const text = page?.fragments.get(paragraph)?.trim();
    if (page && text) return { sourceId, url: page.url, citation: page.citation, excerpt: text };
  }

  match(url: string, quote: string) {
    const key = webSourceFingerprint(url);
    if (!key) return;
    for (const page of this.pages.values()) {
      if (webSourceFingerprint(page.url) !== key) continue;
      let previous = 0,
        contiguous = '';
      for (const [number, text] of [...page.fragments].sort(([a], [b]) => a - b)) {
        contiguous = previous + 1 === number ? contiguous + text : text;
        previous = number;
        if (contiguous.includes(quote))
          return { sourceId: page.sourceId, url: page.url, citation: page.citation, excerpt: quote };
      }
    }
  }

  read(
    sourceId?: string,
    paragraph?: number,
    offset = 0,
    limit = 8,
  ): SourcePage | IndexPage | undefined {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 16
    )
      return;
    if (sourceId === undefined) {
      if (paragraph !== undefined) return;
      const sources = [...this.pages.values()]
        .slice(offset, offset + limit)
        .map(({ sourceId, title, url, sourceKind, fragments }) => ({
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
    const numbers = paragraph === undefined ? [...fragments.keys()].sort((a, b) => a - b) : [paragraph];
    const rows = numbers
      .slice(offset, offset + limit)
      .map((number) => ({ paragraph: number, text: fragments.get(number)! }));
    const next = offset + rows.length;
    return {
      kind: 'planning-source',
      ...meta,
      paragraphs: rows,
      offset,
      ...(next < numbers.length && { nextOffset: next }),
    };
  }

  tool(
    points?: (offset: number, limit: number, point?: string) => PointPage,
  ): LocalTool<ReadToolContext> {
    return {
      name: 'read_task_source',
      description:
        '只回看本次子任务实读的网页原文，不联网。无参数列出来源；view=points 列必查点的已存候选 ID 和缺口，也可传 point 指定某一点；传 sourceId 重看片段，可指定 paragraph 段号。offset 按条目计，从 nextOffset 继续。',
      discovery: {
        purpose: '按来源编号回看规划子任务实读的网页和原文片段',
        aliases: ['回看来源', '查看原文段落'],
      },
      schema: object(
        {
          view: { type: 'string', enum: ['points'] },
          point: str('按必查点找回已存候选和缺口', 32),
          sourceId: str('本任务的实读来源号', 32),
          paragraph: { type: 'integer', minimum: 1 },
          offset: { type: 'integer', minimum: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 16 },
        },
        [],
      ),
      onResultDispatched(result, trace) {
        const page = result.value;
        const delivery = !isPlanningPage(page)
          ? 'unavailable'
          : page.kind === 'planning-index' || page.kind === 'planning-points'
            ? 'index'
            : page.paragraphs.length
              ? 'text'
              : 'deferred';
        trace('task.source_recall', { delivery });
      },
      execute: async ({ sourceId, paragraph, offset = 0, limit = 8, view, point }, ctx) => {
        ctx.signal.throwIfAborted();
        if (view === 'points' || point !== undefined) {
          if (
            !points ||
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 16
          )
            return { pageState: 'unavailable' };
          return points(offset, limit, point);
        }
        return this.read(sourceId, paragraph, offset, limit) ?? { pageState: 'unavailable' };
      },
    };
  }

  clear() {
    this.pages.clear();
  }
}
