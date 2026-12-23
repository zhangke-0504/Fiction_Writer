import { randomUUID } from 'node:crypto';
import type { ToolResult } from '../../shared/contracts.js';
import { tokens } from './context-budget.js';
import {
  isPlanningPage,
  planningHosts,
  PlanningSources,
  type PlanningSourceKind,
  type PointPage,
} from './task-sources.js';
import type { ReadHandoff } from './active-book-evidence.js';
import { webSourceFingerprint } from './web-research.js';
import { object, str, ToolFailure } from './local-tool.js';

export type PlanningResearchBrief = {
  question: string;
  use: string;
  sourceScope: string;
  officialHosts?: string[];
  required: { key: string; need: string }[];
};

export const pointKey = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,32}$' };
const validKey = new RegExp(pointKey.pattern, 'u');

export const planningResearchSchema = {
  ...object(
    {
      question: str('一个独立的公开取材问题', 320),
      use: str('拟支持的具体大纲小节、主体或伏笔', 200),
      sourceScope: str('所需的官方来源范围与作品、设定版本', 240),
      officialHosts: {
        type: 'array',
        items: str('出版方目标主机，精确到子域，例如 www.example.org', 253),
        maxItems: 8,
        description: '已知时列出官方站实际主机，不含路径、协议或百科。未确认的来源仅作线索。',
      },
      required: {
        type: 'array',
        minItems: 1,
        items: object({ key: pointKey, need: str('要查清的必查点，非可选扩展', 240) }),
      },
    },
    ['question', 'use', 'sourceScope', 'required'],
  ),
  description:
    '仅在大纲、主体、伏笔确需多路官方资料时使用。每题给出具体落点及必要的证据，不交整书查证。',
};

const record = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const bounded = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && !!value.trim();

const invalid = () =>
  new ToolFailure('invalid_arguments', '请提供规划取材的独立问题、拟用位置、来源范围及唯一必查点。');

export function readPlanningResearch(value: unknown): PlanningResearchBrief {
  const { question, use, sourceScope, required, officialHosts } = record(value) ?? {};
  if (
    !bounded(question, 320) ||
    !bounded(use, 200) ||
    !bounded(sourceScope, 240) ||
    !Array.isArray(required) ||
    !required.length
  )
    throw invalid();
  const keys = new Set<string>();
  const points = required.map((value) => {
    const { key, need } = record(value) ?? {};
    if (typeof key !== 'string' || !validKey.test(key) || keys.has(key) || !bounded(need, 240))
      throw invalid();
    keys.add(key);
    return { key, need: need.trim() };
  });
  return {
    question: question.trim(),
    use: use.trim(),
    sourceScope: sourceScope.trim(),
    ...(officialHosts !== undefined && { officialHosts: planningHosts(officialHosts) }),
    required: points,
  };
}

export type TaskReportStatus = 'progress' | 'completed' | 'partial';

const applicabilityValues = ['direct', 'wrong_version', 'background', 'secondary', 'unknown'] as const;
type Applicability = (typeof applicabilityValues)[number];
export type PlanningFinding = {
  sourceKind: PlanningSourceKind;
  applicability: Applicability;
  qualified: boolean;
  findingId: string;
  point: string;
  use: string;
  claim: string;
  version: string;
  url: string;
  citation: string;
  excerpt: string;
};

function findingReference({ point, findingId, sourceKind, applicability, qualified }: PlanningFinding) {
  return { point, findingId, sourceKind, applicability, qualified };
}

export type PlanningCounts = { answeredCount: number; pendingCount: number; unverifiedCount: number };

export type PlanningUpdate = {
  status: TaskReportStatus;
  counts: PlanningCounts;
  qualifiedCount: number;
  gapCount: number;
  pending: string[];
  unverified: { point: string; reason: string }[];
  unmatched: string[];
  added: PlanningFinding[];
  recorded: ReturnType<typeof findingReference>[];
  gap?: string;
  duplicates: number;
  changed: boolean;
};

type PointState = { answer: PlanningFinding } | { reason: string };

const evidenceFields = {
  point: pointKey,
  gap: str('该点还缺的具体条件；已足够直接用 answers', 240),
  claim: str('能独立使用的具体事实', 320),
  applicability: {
    type: 'string',
    enum: applicabilityValues,
    description:
      'direct 仅表示正文直接支撑该事实且符合目标版本；错版用 wrong_version、背景用 background、二手用 secondary，不确定用 unknown。',
  },
  version: str('实际适用的官方作品或设定版本，不确定则列为未证', 120),
  sourceId: str('web_fetch 或本地回看中的实读来源号，与 paragraph 一起用', 32),
  paragraph: { type: 'integer', minimum: 1, description: '该来源中支持结论的片段号' },
  url: str('兼容：未使用来源号时填最终 URL', 2048),
  excerpt: str('兼容：与 url 一起用的逐字原文（8–500 字）', 500),
};

export const planningReportFields = {
  evidence: {
    type: 'array',
    description:
      '先交可用事实，不结清该点。每项填 point、claim、version、applicability、sourceId、paragraph。',
    items: object(evidenceFields, ['point']),
  },
  gap: str('还要核实的具体条件，无需重复总任务', 240),
  answers: {
    type: 'array',
    description:
      '已完整回答的点，填同样的证据字段，也可用 point 和本任务该点已存的 findingId。全部答完即结束。',
    items: object(
      {
        ...evidenceFields,
        findingId: str('此前该点已保存的发现标识', 36),
        // Accept a recorded entry verbatim. Echoed labels never grant qualification.
        sourceKind: { type: 'string', enum: ['target', 'secondary', 'unknown'] },
        qualified: { type: 'boolean' },
      },
      ['point'],
    ),
  },
  unverified: {
    type: 'array',
    description: '已不能查证的必查点；不以搜索结果、链接或推测代替答案。',
    items: object({ point: pointKey, reason: str('仍无法查证的原因', 240) }),
  },
};

/** Classify only the projected handoff. Do not put URLs, tool payloads or gaps into events. */
export function planningReadKind(tool: string, result: ToolResult) {
  if (tool === 'web_search') {
    if (!result.ok) return result.reason === 'http_error' ? 'searchHttpError' : 'searchFailed';
    const matches = record(result.value)?.results;
    return Array.isArray(matches) && matches.length ? 'candidate' : 'noMatch';
  }
  if (tool !== 'web_fetch') return;
  if (!result.ok) return 'fetchFailed';
  const page = result.value;
  return isPlanningPage(page) && page.kind === 'planning-source' && page.paragraphs.length
    ? page.sourceKind
    : 'reference';
}

/** Scoped working state. Source text can be released as soon as the child ends. */
export class PlanningResearch {
  readonly sources: PlanningSources;
  private readonly passages = new Map<
    string,
    { claims: Map<string, PlanningFinding>; disputed: string[] }
  >();
  private readonly byId = new Map<string, PlanningFinding>();
  private readonly delivered = new Set<string>();
  private readonly firstByPoint = new Map<string, PlanningFinding>();
  private readonly points: Set<string>;
  private readonly states = new Map<string, PointState>();
  private readonly advanced = new Set<string>();
  private readonly seenSources = new Set<string>();
  private recent: string[] = [];
  private taskGap?: string;
  private readonly gaps = new Map<string, string>();
  private readonly byPoint = new Map<
    string,
    { saved: number; qualified: number; candidate?: PlanningFinding; latest?: PlanningFinding }
  >();
  private qualifiedCount = 0;
  private latestPoints: string[] = [];

  private pointInfo(point: string): PointPage['points'][number] {
    const state = this.states.get(point);
    const stats = this.byPoint.get(point);
    const candidate = state && 'answer' in state ? state.answer : stats?.candidate;
    const representative = candidate ?? stats?.latest;
    return {
      point,
      status: !state ? 'pending' : 'answer' in state ? 'answered' : 'unverified',
      saved: stats?.saved ?? 0,
      qualified: stats?.qualified ?? 0,
      findingId: candidate?.findingId,
      gap: state ? ('reason' in state ? state.reason : undefined) : this.gaps.get(point),
      lastSource: representative?.sourceKind,
      lastFit: representative?.applicability,
    };
  }

  pointPage = (offset: number, limit: number, point?: string): PointPage => {
    const keys = point === undefined ? [...this.points] : this.points.has(point) ? [point] : [];
    const points = keys.slice(offset, offset + limit).map((key) => this.pointInfo(key));
    const next = offset + points.length;
    return { kind: 'planning-points', points, offset, ...(next < keys.length && { nextOffset: next }) };
  };

  private currentGap() {
    if (this.taskGap) return this.taskGap;
    return this.gaps.size === 1 ? [...this.gaps.values()][0] : undefined;
  }

  constructor(private readonly brief: PlanningResearchBrief) {
    this.sources = new PlanningSources(brief.officialHosts);
    this.points = new Set(brief.required.map(({ key }) => key));
  }

  count = () => this.advanced.size;
  findingCount = () => this.byId.size;

  observeWeb(result: ToolResult) {
    return this.sources.observe(result);
  }

  releaseSourceText() {
    this.sources.clear();
    this.seenSources.clear();
    this.passages.clear();
    this.recent = [];
  }

  // Preview the projected results in this request, not the unprojected tool output.
  // A cancelled request must not change the counts and a replay must not count twice.
  preview = (batch: readonly ReadHandoff[]) => {
    const fresh = new Set<string>();
    const trail = [...this.recent];
    const passages: { sourceId: string; paragraph: number; sourceKind: PlanningSourceKind }[] = [];
    for (const { tool, result } of batch) {
      const kind = planningReadKind(tool, result);
      if (!kind) continue;
      if (tool === 'web_search' || !result.ok) {
        trail.push(kind);
        continue;
      }
      const page = result.value;
      const key =
        isPlanningPage(page) &&
        page.kind === 'planning-source' &&
        page.paragraphs.length &&
        webSourceFingerprint(page.url);
      if (key && isPlanningPage(page) && page.kind === 'planning-source')
        passages.push({
          sourceId: page.sourceId,
          paragraph: page.paragraphs[0].paragraph,
          sourceKind: page.sourceKind,
        });
      if (!key) trail.push('reference');
      else if (this.seenSources.has(key) || fresh.has(key)) trail.push('repeat');
      else {
        fresh.add(key);
        trail.push('new');
      }
    }
    const recent = trail.slice(-6);
    const pending = [...this.points].filter((point) => !this.states.has(point));
    const keys = [
      ...new Set([
        ...this.latestPoints.filter((p) => !this.states.has(p)),
        ...pending.filter((p) => this.byPoint.get(p)?.candidate),
        ...pending,
      ]),
    ];
    const points = keys.slice(0, 4).map((k) => this.pointInfo(k));
    const hint = this.nextAction(
      points,
      recent.at(-1),
      passages.some((p) => p.sourceKind === 'target'),
    );
    return {
      data: {
        distinctSources: this.seenSources.size + fresh.size,
        savedFindings: this.byId.size,
        points,
        morePoints: keys.length - points.length,
        qualifiedCount: this.qualifiedCount,
        recentFindings: points.flatMap(({ findingId }) =>
          findingId ? [findingReference(this.byId.get(findingId)!)] : [],
        ),
        pending: pending.slice(0, 8),
        pendingCount: pending.length,
        gap: this.currentGap(),
        recent,
        passages: passages.slice(-3),
        hint,
      },
      commit: () => {
        for (const key of fresh) this.seenSources.add(key);
        this.recent = recent;
      },
    };
  };

  private nextAction(points: PointPage['points'], latest: string | undefined, hasTarget: boolean) {
    if (!this.brief.officialHosts?.length)
      return '未指明可核对的第一方目标，实读资料只能作线索。说明缺口，无法核实用 unverified + partial，不泛搜。';
    if (points.some((p) => p.findingId))
      return '已有候选。条件齐就用 answers:[{point,findingId}] 结清，不重写；只查 gap 或尚缺的点，查不到列 unverified。';
    if (hasTarget && latest === 'new')
      return '有目标站原文，核对作品版本和段号。直接支撑就立即 task_report：evidence 先交或 answers 答完，填 applicability=direct，不必遍历更多页。';
    if (latest === 'repeat' || latest === 'reference')
      return '优先回看 read_task_source 的已读段落或按 point 找候选，不重复抓页；不足且无法补证就 partial。';
    if (
      latest === 'searchHttpError' ||
      latest === 'searchFailed' ||
      latest === 'noMatch' ||
      latest === 'fetchFailed'
    ) {
      const reason =
        latest === 'noMatch'
          ? '搜索无匹配'
          : latest === 'fetchFailed'
            ? '抓取失败'
            : latest === 'searchHttpError'
              ? '搜索 HTTP 失败'
              : '搜索失败';
      return (
        reason +
        '不代表不存在。优先回看原文或改读已知的第一方档案、发布稿，不要猜网址；无可核实路径就 unverified + partial。'
      );
    }
    if (latest === 'new' || points.some((p) => p.saved))
      return '二手、未确认、错版和背景只能作线索，优先核实同版第一方原文。无合适来源就列 unverified，部分交付。';
    return '对照必查点和版本，证实一条即可先交 evidence；已足够则用 answers 答完。';
  }

  private locate(fields: Record<string, unknown>) {
    const { sourceId, paragraph, url, excerpt } = fields;
    if (sourceId !== undefined || paragraph !== undefined) {
      if (typeof sourceId !== 'string' || typeof paragraph !== 'number') return;
      return this.sources.resolve(sourceId, paragraph);
    }
    if (bounded(url, 2048) && bounded(excerpt, 500) && excerpt.trim().length >= 8)
      return this.sources.match(url, excerpt.trim());
  }

  accept(args: Record<string, unknown>, requested: TaskReportStatus): PlanningUpdate {
    const added: PlanningFinding[] = [];
    const recorded = new Map<string, PlanningFinding>();
    const unmatched = new Set<string>();
    let duplicates = 0;
    if (Array.isArray(args.unverified)) {
      for (const entry of args.unverified) {
        const { point, reason } = record(entry) ?? {};
        if (
          typeof point === 'string' &&
          this.points.has(point) &&
          !this.states.has(point) &&
          bounded(reason, 240)
        )
          this.states.set(point, { reason: reason.trim() });
      }
    }
    const touched = new Set<string>();
    for (const field of ['evidence', 'answers'] as const) {
      const values = args[field];
      if (!Array.isArray(values)) continue;
      for (const value of values) {
        const item = record(value) ?? {};
        const { point, claim, version } = item;
        if (typeof point !== 'string' || !this.points.has(point)) {
          unmatched.add(typeof point === 'string' && validKey.test(point) ? point : '?');
          continue;
        }
        if (item.findingId !== undefined) {
          const saved = typeof item.findingId === 'string' && this.byId.get(item.findingId);
          if (field === 'answers' && saved && saved.point === point) {
            if (
              saved.qualified &&
              (item.applicability === undefined || item.applicability === saved.applicability) &&
              (item.sourceKind === undefined || item.sourceKind === saved.sourceKind) &&
              item.qualified !== false
            )
              this.states.set(point, { answer: saved });
            touched.add(point);
          } else unmatched.add(point);
          continue;
        }
        const source = this.locate(item);
        if (!source || !bounded(claim, 320) || !bounded(version, 120)) {
          unmatched.add(point);
          continue;
        }
        // Both locators resolve against the child's dispatched snapshot. A passage can
        // support multiple claims; locator spelling and a new version label are not facts.
        const identity = JSON.stringify([point, source.sourceId]);
        const passage = this.passages.get(identity) ?? {
          claims: new Map<string, PlanningFinding>(),
          disputed: [],
        };
        const { claims, disputed } = passage;
        const key = claim.trim().normalize().replace(/\s+/gu, ' ');
        let finding = claims.get(key);
        if (!finding) {
          const applicability = applicabilityValues.find((v) => v === item.applicability) ?? 'unknown';
          const sourceKind =
            applicability === 'secondary' ? 'secondary' : this.sources.classify(source.url);
          // A new claim may cite the same passage, but shortening a known wrong-edition
          // or secondary source is not independent evidence of a different provenance.
          const conflict = disputed.some(
            (text) => text.includes(source.excerpt) || source.excerpt.includes(text),
          );
          if (applicability === 'wrong_version' || applicability === 'secondary')
            disputed.push(source.excerpt);
          finding = {
            sourceKind,
            applicability,
            qualified: sourceKind === 'target' && applicability === 'direct' && !conflict,
            findingId: randomUUID(),
            point,
            use: this.brief.use,
            claim: claim.trim(),
            version: version.trim(),
            url: source.url,
            citation: source.citation,
            excerpt: source.excerpt,
          };
          claims.set(key, finding);
          this.passages.set(identity, passage);
          this.byId.set(finding.findingId, finding);
          added.push(finding);
          const stats = this.byPoint.get(point) ?? { saved: 0, qualified: 0 };
          stats.saved++;
          stats.latest = finding;
          if (finding.qualified) {
            this.advanced.add(webSourceFingerprint(source.url)!);
            stats.candidate = finding;
            if (!this.firstByPoint.has(point)) this.firstByPoint.set(point, finding);
            stats.qualified++;
            this.qualifiedCount++;
          }
          this.byPoint.set(point, stats);
        } else duplicates++;
        if (bounded(item.gap, 240)) this.gaps.set(point, item.gap.trim());
        touched.add(point);
        recorded.set(finding.findingId, finding);
        // Deduplication reuses the original finding, not permission to answer on this submission.
        if (field === 'answers' && item.applicability === 'direct' && finding.qualified)
          this.states.set(point, { answer: finding });
      }
    }
    let pending = [...this.points].filter((point) => !this.states.has(point));
    this.latestPoints = [...touched].reverse().slice(0, 4);
    if (bounded(args.gap, 240)) {
      const candidates = touched.size ? [...touched].filter((p) => !this.states.has(p)) : pending;
      if (candidates.length === 1) this.gaps.set(candidates[0], args.gap.trim());
      else if (pending.length) this.taskGap = args.gap.trim();
    }
    for (const key of this.states.keys()) this.gaps.delete(key);
    const answeredCount = [...this.states.values()].filter((state) => 'answer' in state).length;
    const status =
      answeredCount === this.points.size
        ? 'completed'
        : pending.length && requested === 'progress'
          ? 'progress'
          : 'partial';
    if (status === 'partial') {
      for (const point of pending)
        this.states.set(point, { reason: this.gaps.get(point) ?? '缺少符合来源与版本要求的原文答案' });
      pending = [];
    }
    if (status === 'completed') this.taskGap = undefined;
    const unverified = [...this.states].flatMap(([point, state]) =>
      'reason' in state ? [{ point, reason: state.reason }] : [],
    );
    return {
      status,
      counts: { answeredCount, pendingCount: pending.length, unverifiedCount: unverified.length },
      qualifiedCount: this.qualifiedCount,
      gapCount: this.gaps.size,
      pending,
      unverified,
      gap: this.currentGap(),
      unmatched: [...unmatched],
      added,
      duplicates,
      recorded: [...recorded.values()].map(findingReference),
      changed: added.length > 0,
    };
  }

  hasUndelivered() {
    return this.byId.size > this.delivered.size;
  }

  firstPending() {
    for (const first of this.firstByPoint.values())
      if (!this.delivered.has(first.findingId)) return first;
  }

  index() {
    if (!this.hasUndelivered()) return;
    const next = this.pendingFindings().next().value;
    if (!next) return;
    return {
      pending: this.byId.size - this.delivered.size,
      qualifiedCount: this.qualifiedCount,
      ...findingReference(next),
      priority: this.firstByPoint.get(next.point) === next,
    };
  }

  *pendingFindings(firstOnly = false) {
    for (const first of this.firstByPoint.values())
      if (!this.delivered.has(first.findingId)) yield first;
    if (firstOnly) return;
    for (const qualified of [true, false])
      for (const [id, finding] of this.byId) {
        if (
          finding.qualified === qualified &&
          !this.delivered.has(id) &&
          this.firstByPoint.get(finding.point) !== finding
        )
          yield finding;
      }
  }

  select(findingId?: string, point?: string): PlanningFinding[] {
    if (findingId) {
      const row = this.byId.get(findingId);
      return row && (!point || row.point === point) ? [row] : [];
    }
    return [...this.byId.values()].filter((row) => !point || row.point === point);
  }

  acknowledge(finding: PlanningFinding) {
    if (this.delivered.has(finding.findingId)) return false;
    // Tool results cross a JSON boundary before onDispatch. Compare the whole immutable item,
    // not its object identity (or just its ID, which could be a projected reference).
    const stored = this.byId.get(finding.findingId);
    if (!stored || (stored !== finding && JSON.stringify(stored) !== JSON.stringify(finding)))
      return false;
    this.delivered.add(finding.findingId);
    return true;
  }
}

export type PlanningFindingsPage = {
  kind: 'planning-findings';
  taskId: string;
  offset: number;
  total: number;
  entries: PlanningFinding[];
  nextOffset?: number;
  nextFinding?: ReturnType<typeof findingReference>;
};

export function isPlanningFindingsPage(value: unknown): value is PlanningFindingsPage {
  return record(value)?.kind === 'planning-findings';
}

/** Page and project whole evidence items; an index cannot be used for attribution. */
export function fitPlanningFindings(page: PlanningFindingsPage, limit: number) {
  const entries: PlanningFinding[] = [];
  let cost = 0;
  for (const row of page.entries) {
    const charge = tokens(JSON.stringify(row)) + 1;
    if (cost + charge > limit) break;
    entries.push(row);
    cost += charge;
  }
  const { nextOffset: _, nextFinding, ...base } = page;
  const end = page.offset + entries.length;
  const deferred = page.entries[entries.length] ?? nextFinding;
  return {
    value: {
      ...base,
      entries,
      ...(end < page.total && { nextOffset: end }),
      ...(deferred && {
        nextFinding: findingReference(deferred),
      }),
    },
    cost,
  };
}
