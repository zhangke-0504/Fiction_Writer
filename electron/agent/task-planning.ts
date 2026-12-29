import { randomUUID } from 'node:crypto';
import { digest } from '../documents.js';
import type { ToolResult } from '../../shared/contracts.js';
import { tokens } from './context-budget.js';
import {
  isPlanningPage,
  planningHosts,
  PlanningSources,
  type PlanningSourceKind,
  type PointPage,
  type PointSummary,
  type SourcePage,
} from './task-sources.js';
import type { ReadHandoff } from './active-book-evidence.js';
import { webSourceFingerprint } from './web-research.js';
import { object, str, ToolFailure } from './local-tool.js';

const boundaryModes = ['open', 'listed', 'linked'] as const;
const entryLimit = 8;
export const planningRoundLimit = 8;
export type PlanningBoundary = { mode: (typeof boundaryModes)[number]; entries?: string[] };

export type PlanningResearchBrief = {
  question: string;
  use: string;
  sourceScope: string;
  boundary?: PlanningBoundary;
  officialHosts?: string[];
  required: { key: string; need: string }[];
};

export const pointKey = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,32}$' };
const validKey = new RegExp(pointKey.pattern, 'u');

export const planningResearchSchema = {
  ...object(
    {
      question: str('分给本任务的公开问题', 320),
      use: str('成稿用途，如站点卡和伏笔的灯号', 200),
      sourceScope: str('本题官方出处范围、作品与设定版本', 240),
      boundary: object(
        {
          mode: {
            type: 'string',
            enum: boundaryModes,
            description:
              '按作者限制选调查边界：open 或省略可查其他同版第一方资料；listed 只核对列明资料；linked 可沿入口明确指向的相关资料补查。',
          },
          entries: {
            type: 'array',
            items: str('公开 HTTP(S) 资料入口', 2048),
            maxItems: entryLimit,
            description:
              '列全本题起点，保留共享或可能相关的入口；列不全则省略，文字限制仍写进 brief。非必读清单或官方认证。',
          },
        },
        ['mode'],
      ),
      officialHosts: {
        type: 'array',
        items: str('出版方目标主机，精确到子域，例如 www.example.org', 253),
        maxItems: 8,
        description: '已知时列出官方站实际主机，不含路径、协议或百科。未确认的来源仅作线索。',
      },
      required: {
        type: 'array',
        minItems: 1,
        items: object({
          key: pointKey,
          need: str('本题必查事实，如指定版本的使用次数和重置条件，不泛查背景', 240),
        }),
      },
    },
    ['question', 'use', 'sourceScope', 'required'],
  ),
  description:
    '多路官方取材：brief 写职责及作者要求的独立复核，boundary 不因分工收窄。deliverable 可约定逐点先交或说明未证。',
};

const record = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const bounded = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && !!value.trim();

const invalid = () =>
  new ToolFailure('invalid_arguments', '请提供规划取材的独立问题、拟用位置、来源范围及唯一必查点。');

// A partial list would silently narrow the assignment. Keep the mode even if the list is unusable.
function readBoundary(value: unknown): PlanningBoundary | undefined {
  const raw = record(value);
  const mode = boundaryModes.find((m) => m === raw?.mode);
  if (!mode) return;
  const entries = raw?.entries;
  if (!Array.isArray(entries) || !entries.length || entries.length > entryLimit) return { mode };
  const unique = new Map<string, string>();
  for (const entry of entries) {
    if (!bounded(entry, 2048)) return { mode };
    const key = webSourceFingerprint(entry);
    if (!key) return { mode };
    if (!unique.has(key)) unique.set(key, entry.trim());
  }
  return { mode, entries: [...unique.values()] };
}

export function readPlanningResearch(value: unknown): PlanningResearchBrief {
  const {
    question,
    use,
    sourceScope,
    required,
    officialHosts,
    boundary: rawBoundary,
  } = record(value) ?? {};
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
  const boundary = readBoundary(rawBoundary);
  return {
    ...(boundary && { boundary }),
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
type Coverage = ReturnType<PlanningSources['coverage']>;

function pointAction(info: PointSummary, coverage: Coverage) {
  if (info.findingId) return info.gap ? '复核旧缺口，已补齐才确认' : '对照需求，条件齐才确认';
  if (info.saved) return '仅有线索，核对同版原文';
  if (coverage?.mode === 'listed' && coverage.state === 'complete') return '核对已读资料，无据可留缺';
  return coverage && coverage.mode !== 'open' ? '只核对范围内的必要线索' : '按需查必要条件';
}

const evidenceFields = {
  point: pointKey,
  gap: str('该点仍缺的必要条件；已补齐就用 answers', 240),
  claim: str('本条连续原文直接支持的独立事实，不借其他出处补足本条结论', 320),
  applicability: {
    type: 'string',
    enum: applicabilityValues,
    description:
      'direct 仅表示正文直接支撑该事实且符合目标版本；错版用 wrong_version、背景用 background、二手用 secondary，不确定用 unknown。',
  },
  version: str('实际适用的官方作品或设定版本，不确定则列为未证', 120),
  sourceId: str('本任务实读来源号，配 paragraph 或连续原文 excerpt', 32),
  paragraph: { type: 'integer', minimum: 1, description: '该来源中支持结论的片段号' },
  url: str('兼容：未使用来源号时填最终 URL', 2048),
  excerpt: str('与 sourceId 配合，逐字摘取连续已读原文（8–500 码元，省略 paragraph）；兼容 url', 500),
};

export const planningReportFields = {
  evidence: {
    type: 'array',
    description:
      '先交独立事实，不结清该点。填 point、claim、version、applicability、sourceId 和 paragraph 或 excerpt；缺口写在该项 gap。',
    items: object(evidenceFields, ['point']),
  },
  gap: str('还要核实的具体条件，无需重复总任务', 240),
  answers: {
    type: 'array',
    description:
      '结合同点已有依据核齐必要条件后，直接填同 evidence 的证据字段，或用 point 和本任务同点合规 findingId 确认。全答完即结束。',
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
    description: '无可行核实路径的点和原因。其他点仍可查时用 progress，不以搜索失败断言事实不存在。',
    items: object({
      point: pointKey,
      reason: str('仍无法查证的具体原因；旧 gap 仍成立且无可查路径时可在这里明确复用', 240),
    }),
  },
};

/** Classify only the projected handoff. Do not put URLs, tool payloads or gaps into events. */
export function planningReadKind(tool: string, result: ToolResult) {
  if (tool === 'web_search') {
    if (!result.ok) return result.reason === 'http_error' ? 'searchHttpError' : 'searchFailed';
    const page = record(result.value);
    if (!Array.isArray(page?.results)) return 'searchFailed';
    if (page.results.length) return 'candidate';
    return page.limited === true ? 'searchDeferred' : 'noMatch';
  }
  if (tool !== 'web_fetch') return;
  if (!result.ok) return 'fetchFailed';
  const page = result.value;
  return isPlanningPage(page) && page.kind === 'planning-source' && page.paragraphs.length
    ? page.sourceKind
    : 'reference';
}

// Advisory only: a label can identify an item without establishing a broader rule.
function looksLikeLabel(text: string) {
  return /^(?:\p{Nd}+|#{1,6}\s+.+|[\p{L}\p{N}][\p{L}\p{N} :：_·-]{0,31})$/u.test(text.trim());
}

const recallAdvice = {
  hit: '按已显示的命中原文核对条件。',
  leadHit: '此查找只命中非目标线索。',
  leadPage: '本页只显示非目标命中，按需查目标范围。',
  noTarget: '没有已实读的目标来源可查。',
  noSources: '尚无已实读的网页片段。',
  singleMiss: '指定来源的已读范围未命中。',
  targetMiss: '已查目标来源未命中。',
  allMiss: '已查全部实读来源未命中。',
  incomplete: '实读范围有缺段或截断，不代表全文。',
  deferred: '回看结果未装入，请从 nextOffset 续读。',
  changed: '已读范围已变化，从 0 重新定位。',
  expanded: '用展开的原短摘对照该点需求。',
  neighbor: '当前只显示相邻段，可按 nextOffset 续查命中。',
  label:
    '若只有数字、标签或标题，可证编号或名称；更宽结论可查同一快照的相邻已读段，另引直接依据或缩小结论。重报不替换旧短摘。',
  recallUnavailable: '回看不可用，核对来源和段号，不代表无证据。',
};

type BatchSignal =
  | keyof typeof recallAdvice
  | NonNullable<ReturnType<typeof planningReadKind>>
  | 'repeat'
  | 'sameContent'
  | 'newVersion'
  | 'links'
  | 'linksDeferred'
  | 'noLinks'
  | 'noEntry'
  | 'uncertainEntry'
  | 'hasEntry'
  | 'directory'
  | 'limitedContent'
  | 'points'
  | 'emptyPoints'
  | 'pointsDeferred';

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
  private readonly points: Map<string, string>;
  private readonly states = new Map<string, PointState>();
  private readonly advanced = new Set<string>();
  private readonly seenSources = new Set<string>();
  private readonly seenSnapshots = new Set<string>();
  private readonly contentOrigins = new Map<string, string>();
  private recent: string[] = [];
  private taskGap?: string;
  private readonly gaps = new Map<string, string>();
  private readonly byPoint = new Map<
    string,
    { saved: number; qualified: number; candidate?: PlanningFinding; lead?: PlanningFinding }
  >();
  private qualifiedCount = 0;
  private latestPoints: string[] = [];

  private pointInfo(point: string): PointSummary {
    const state = this.states.get(point);
    const stats = this.byPoint.get(point);
    const candidate = state && 'answer' in state ? state.answer : stats?.candidate;
    const representative = candidate ?? stats?.lead;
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

  // Keep claims and versions out of automatic feedback and the task_report receipt.
  reportPoints() {
    return this.brief.required.slice(0, 4).map(({ key }) => this.pointInfo(key));
  }

  pointPage = (offset: number, limit: number, point?: string): PointPage => {
    const keys = point === undefined ? [...this.points.keys()] : this.points.has(point) ? [point] : [];
    const points = keys.slice(offset, offset + limit).map((key) => {
      const info = this.pointInfo(key);
      const candidates = new Set([
        info.findingId ? this.byId.get(info.findingId) : undefined,
        this.firstByPoint.get(key),
        this.byPoint.get(key)?.lead,
      ]);
      const findings = [];
      for (const item of candidates) {
        if (!item) continue;
        const { findingId, claim, version, sourceKind, applicability, qualified } = item;
        findings.push({ findingId, claim, version, sourceKind, applicability, qualified });
        if (findings.length === 2) break;
      }
      return {
        ...info,
        need: this.points.get(key)!,
        findings,
        ...(info.saved > findings.length && {
          moreFindings: info.saved - findings.length,
          hint: '用 view=findings 和 point 按页查看该点全部发现。',
        }),
      };
    });
    const next = offset + points.length;
    return { kind: 'planning-points', points, offset, ...(next < keys.length && { nextOffset: next }) };
  };

  pointCounts(): PlanningCounts {
    const answeredCount = [...this.states.values()].filter((state) => 'answer' in state).length;
    return {
      answeredCount,
      pendingCount: this.points.size - this.states.size,
      unverifiedCount: this.states.size - answeredCount,
    };
  }

  // Budget exhaustion is not a decision about the truth of a pending point.
  remainingQuestions() {
    const result: string[] = [];
    for (const [point, need] of this.points) {
      const state = this.states.get(point);
      if (!state) result.push('待查 ' + point + '：' + (this.gaps.get(point) ?? need));
      else if ('reason' in state) result.push('未证 ' + point + '：' + state.reason);
    }
    if (this.taskGap) result.push(this.taskGap);
    return result;
  }

  private currentGap() {
    if (this.taskGap) return this.taskGap;
    return this.gaps.size === 1 ? [...this.gaps.values()][0] : undefined;
  }

  constructor(
    private readonly brief: PlanningResearchBrief,
    readonly roundLimit = planningRoundLimit,
  ) {
    if (!Number.isSafeInteger(roundLimit) || roundLimit < 1)
      throw new RangeError('Invalid planning round limit');
    this.points = new Map(brief.required.map(({ key, need }) => [key, need]));
    this.sources = new PlanningSources(
      brief.officialHosts,
      (point) => (this.points.has(point) ? this.select(undefined, point) : undefined),
      readBoundary(brief.boundary),
    );
  }

  count = () => this.advanced.size;
  findingCount = () => this.byId.size;

  observeWeb(result: ToolResult) {
    return this.sources.observe(result);
  }

  releaseSourceText() {
    this.sources.clear();
    this.seenSources.clear();
    this.seenSnapshots.clear();
    this.contentOrigins.clear();
    this.passages.clear();
    this.recent = [];
  }

  // Preview the projected results in this request, not the unprojected tool output.
  // A cancelled request must not change the counts and a replay must not count twice.
  preview = (batch: readonly ReadHandoff[], round?: number) => {
    // Unlike the rolling web trail, advice describes just this projected batch.
    const signals = new Set<BatchSignal>();
    const viewed: PointSummary[] = [];
    const incoming: SourcePage[] = [];
    const fresh = new Set<string>();
    const snapshots = new Set<string>();
    const origins = new Map<string, string>();
    const newTargets = new Set<string>();
    const trail = [...this.recent];
    const passages: { sourceId: string; paragraph: number; sourceKind: PlanningSourceKind }[] = [];
    for (const { tool, result } of batch) {
      const page = result.value;
      if (tool === 'task_report' && result.ok) {
        const recorded = record(page)?.recorded;
        if (
          Array.isArray(recorded) &&
          recorded.some((ref) => {
            const id = record(ref)?.findingId;
            const saved = typeof id === 'string' && this.byId.get(id);
            return saved && looksLikeLabel(saved.excerpt);
          })
        )
          signals.add('label');
        continue;
      }
      if (tool === 'read_task_source') {
        this.recallSignals(result, signals, viewed);
        continue;
      }
      if (tool === 'web_fetch' && result.ok && isPlanningPage(page) && page.kind === 'planning-links') {
        signals.add(
          page.links.length ? 'links' : page.projection === 'reference' ? 'linksDeferred' : 'noLinks',
        );
        trail.push('reference');
        continue;
      }
      const kind = planningReadKind(tool, result);
      if (!kind) continue;
      if (tool === 'web_search' || !result.ok) {
        signals.add(kind);
        trail.push(kind);
        continue;
      }
      const source =
        isPlanningPage(page) && page.kind === 'planning-source' && page.paragraphs.length
          ? page
          : undefined;
      const key = source && webSourceFingerprint(source.url);
      if (!source || !key) {
        signals.add('reference');
        trail.push('reference');
        continue;
      }
      incoming.push(source);
      this.navigationSignal(source, signals);
      if (source.purpose === 'navigation') signals.add('directory');
      if (source.purpose === 'limited') signals.add('limitedContent');
      passages.push({
        sourceId: source.sourceId,
        paragraph: source.paragraphs[0].paragraph,
        sourceKind: source.sourceKind,
      });
      // Compare only actually visible rows. The row numbers keep projection holes distinct.
      const content = digest(JSON.stringify(source.paragraphs.map((p) => [p.paragraph, p.text])));
      const prior = this.contentOrigins.get(content);
      const sameBatch = origins.get(content);
      if ((prior && prior !== key) || (sameBatch && sameBatch !== key)) {
        signals.add('sameContent');
        // Suppress just this copy, regardless of which host appeared first in the batch.
        newTargets.delete(content);
      } else if (
        !prior &&
        !sameBatch &&
        source.sourceKind === 'target' &&
        source.purpose !== 'navigation'
      ) {
        const hasUnread =
          !this.seenSnapshots.has(source.sourceId) ||
          source.paragraphs.some((row) => !this.sources.resolve(source.sourceId, row.paragraph));
        if (hasUnread) newTargets.add(content);
      }
      if (!sameBatch) origins.set(content, key);
      const repeated = this.seenSources.has(key) || fresh.has(key);
      const newVersion =
        repeated && !this.seenSnapshots.has(source.sourceId) && !snapshots.has(source.sourceId);
      if (newVersion) signals.add('newVersion');
      if (repeated && !newVersion) signals.add('repeat');
      if (source.sourceKind !== 'target') signals.add(source.sourceKind);
      if (!this.seenSources.has(key)) fresh.add(key);
      snapshots.add(source.sourceId);
      trail.push(repeated ? 'repeat' : 'new');
    }
    if (newTargets.size) signals.add('target');
    const recent = trail.slice(-6);
    const pending = [...this.points.keys()].filter((point) => !this.states.has(point));
    const keys = [
      ...new Set([
        ...this.latestPoints.filter((p) => !this.states.has(p)),
        ...pending.filter((p) => this.byPoint.get(p)?.candidate),
        ...pending,
      ]),
    ];
    const coverage = this.sources.coverage(incoming);
    const remaining = round === undefined ? undefined : this.roundLimit - round;
    const points = keys.slice(0, 4).map((key) => {
      const info = this.pointInfo(key);
      const action = remaining === 0 ? '核对后答复或说明缺口' : pointAction(info, coverage);
      return { ...info, action };
    });
    const closing =
      remaining === 1
        ? '下一轮收尾，本轮只补关键缺口。'
        : remaining === 2
          ? '还可再用两轮，先交已核实事实。'
          : '';
    const hint =
      remaining === 0
        ? (signals.has('points') ? '核对刚展示的必查点。' : '') +
          '末轮，立即 task_report；按已读同版原文交 answers 或用本任务同点 findingId 确认。缺条件先交 evidence 并列明缺口，用 partial 收尾，不再查询。'
        : closing +
          this.batchAdvice(signals, coverage) +
          this.pointAdvice([...points, ...viewed]) +
          this.boundaryAdvice(coverage);
    return {
      data: {
        ...(coverage && { coverage }),
        ...(remaining !== undefined && { remainingRounds: remaining }),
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
        for (const id of snapshots) this.seenSnapshots.add(id);
        for (const [key, origin] of origins)
          if (!this.contentOrigins.has(key)) this.contentOrigins.set(key, origin);
        this.recent = recent;
      },
    };
  };

  private navigationSignal(page: SourcePage, signals: Set<BatchSignal>) {
    if (!page.paragraphs.length || !page.linkHint) return;
    signals.add(
      page.linkHint === 'available'
        ? 'hasEntry'
        : page.linkHint === 'noneVisible'
          ? 'noEntry'
          : 'uncertainEntry',
    );
  }

  private recallSignals(result: ToolResult, signals: Set<BatchSignal>, viewed: PointSummary[]) {
    const page = result.value;
    if (!result.ok || !isPlanningPage(page)) {
      signals.add('recallUnavailable');
      return;
    }
    if (page.kind === 'planning-points') {
      if (page.points.length) {
        signals.add('points');
        // A targeted read may expose a pending point outside the four automatic summaries.
        for (const row of page.points) if (!this.states.has(row.point)) viewed.push(row);
      } else signals.add(page.projection === 'reference' ? 'pointsDeferred' : 'emptyPoints');
      return;
    }
    if (page.kind === 'planning-links' || page.kind === 'planning-index') return;
    if (page.kind === 'planning-point-findings') {
      if (page.pageState === 'deferred') signals.add('deferred');
      else if (page.rows.length) {
        signals.add('expanded');
        if (page.rows.some((row) => looksLikeLabel(row.excerpt))) signals.add('label');
        if (!this.states.has(page.point)) viewed.push(this.pointInfo(page.point));
      }
      return;
    }
    if (page.kind === 'planning-source') this.navigationSignal(page, signals);
    const rows = page.kind === 'planning-source' ? page.paragraphs : page.rows;
    if (rows.some((row) => row.match !== false && looksLikeLabel(row.text))) signals.add('label');
    if (rows.length && rows.every((row) => row.match === false) && page.nextOffset !== undefined)
      signals.add('neighbor');
    if (page.incomplete) signals.add('incomplete');
    if (page.pageState === 'deferred') signals.add('deferred');
    else if (page.kind === 'planning-source') {
      if (page.pageState === 'no_match') signals.add('singleMiss');
      else if (page.paragraphs.some((row) => row.match))
        signals.add(page.sourceKind === 'target' ? 'hit' : 'leadHit');
    } else if (page.pageState === 'changed') signals.add('changed');
    else if (page.pageState === 'no_sources')
      signals.add(page.scope === 'target' ? 'noTarget' : 'noSources');
    else if (page.pageState === 'no_match')
      signals.add(page.scope === 'target' ? 'targetMiss' : 'allMiss');
    else if (page.rows.some((row) => row.match && row.sourceKind === 'target')) signals.add('hit');
    else if (page.rows.some((row) => row.match)) signals.add(page.onlyLeads ? 'leadHit' : 'leadPage');
  }

  private pointAdvice(points: PointSummary[]) {
    if (!this.brief.officialHosts?.length)
      return '未指明第一方目标，资料仅作线索。无法核实的点用 unverified 说明原因。';
    const advice = [];
    if (this.taskGap) advice.push('总 gap 是任务备注，不套用到各点。');
    if (points.some((p) => p.gap)) advice.push('先复核各点旧 gap 是否已补齐。');
    if (points.some((p) => p.saved && !p.qualified)) advice.push('只有线索的点不能确认。');
    advice.push(
      points.some((p) => p.findingId)
        ? '代表项不等于已答；核对原需求，条件齐就用 answers:[{point,findingId}] 确认，不等其他点。'
        : '按点核对版本，能用的事实先交 evidence，条件齐直接用 answers。',
    );
    if (points.some((p) => p.qualified)) advice.push('补证只写新短摘自身支持的事实。');
    if (points.length > 1) advice.push('有明确待查项可同轮先报已读事实再查缺口。');
    advice.push('只补必要条件；无核实路径的点用 unverified.reason 明示仍成立的缺口。');
    return advice.join('');
  }

  private boundaryAdvice(coverage: Coverage) {
    if (!coverage) return '';
    if (coverage.mode === 'open') return '起点不是上限；仍有必要缺口且有新第一方线索时才补查。';
    const status = {
      unknown: '清单覆盖不明，保留派单文字限制。',
      incomplete: '列明正文有缺段或截断，无法取得时说明限制。',
      unread: '仍有列明正文未实读，只查相关缺口。',
      complete: '列明正文已完整实读，仍须核对内容。',
    };
    return (
      status[coverage.state] +
      (coverage.mode === 'linked'
        ? '可沿明确指向的相关附录补查，入口已读不等于附录已读。'
        : '仅限清单，不扩搜；仍无依据可说明指定资料内未证。')
    );
  }

  private batchAdvice(signals: ReadonlySet<BatchSignal>, coverage: Coverage) {
    const limited = !!coverage && coverage.mode !== 'open';
    const listed = coverage?.mode === 'listed';
    const advice = [];
    if (signals.has('links')) advice.push('目录入口只供定位，已知地址直接读取范围内的具体页正文。');
    if (signals.has('noLinks')) advice.push('可见范围未识别到入口，不代表没有依据。');
    if (signals.has('linksDeferred')) advice.push('候选入口未装入本次请求。');
    if (signals.has('noEntry')) advice.push('未见入口的正文优先复用，不默认重抓导航。');
    if (signals.has('uncertainEntry'))
      advice.push(listed ? '入口情况不明。' : '入口不明不等于没有；有具体线索才核对导航区。');
    if (listed && (signals.has('directory') || signals.has('hasEntry')))
      advice.push('可见入口不扩大清单范围。');
    else if (signals.has('directory'))
      advice.push('目录为主，已知目的地址直接读正文，缺地址才考虑 view=links。');
    else if (signals.has('hasEntry')) advice.push('正文含入口线索，已知目的地址直接读相关正文。');
    if (signals.has('limitedContent')) advice.push('内容有限，先核对是否直接支撑所需事实。');
    if (signals.has('target'))
      advice.push('目标站有新原文，核对派单范围、版本和条件，直接支撑就立即 task_report。');
    if (signals.has('repeat')) advice.push('重复来源优先用已读段落。');
    if (signals.has('newVersion')) advice.push('同址有不同快照，按各自版本和段号核对。');
    if (signals.has('sameContent'))
      advice.push('不同地址的可见内容相同，不算独立佐证；各自出处仍须核对。');
    if (signals.has('reference')) advice.push('仅有引用不算实读。');
    if (signals.has('secondary') || signals.has('unknown')) advice.push('二手或未确认来源仅作线索。');
    if (signals.has('candidate')) advice.push('搜索候选只用于定位。');
    if (signals.has('searchDeferred'))
      advice.push(limited ? '未装入搜索候选。' : '未装入搜索候选，可查已知第一方入口。');
    if (signals.has('points')) advice.push('对照刚展示的必查点判断，缺信息才定向回看。');
    else if (signals.has('pointsDeferred')) advice.push('本次未装入必查点详情，不代表无证据。');
    else if (signals.has('emptyPoints')) advice.push('必查点空页不代表无证据。');
    for (const [key, tip] of Object.entries(recallAdvice))
      if (signals.has(key as keyof typeof recallAdvice)) advice.push(tip);
    if (
      !limited &&
      !signals.has('hit') &&
      (signals.has('singleMiss') || signals.has('targetMiss') || signals.has('allMiss'))
    )
      advice.push('可换用原文词形、folded 定位或核对具体入口，不必逐页重查。');
    const failures = [];
    if (signals.has('noMatch')) failures.push('搜索无匹配');
    if (signals.has('searchHttpError') || signals.has('searchFailed')) failures.push('搜索失败');
    if (signals.has('fetchFailed')) failures.push('抓取失败');
    if (failures.length) {
      advice.push(failures.join('、') + '不代表不存在。');
      if (!limited)
        advice.push(
          signals.has('points')
            ? '必要时查已知第一方入口。'
            : '优先回看原文或查已知第一方入口，不猜网址。',
        );
    }
    return advice.join('');
  }

  private locate(fields: Record<string, unknown>) {
    const { sourceId, paragraph, url, excerpt } = fields;
    if (paragraph !== undefined) {
      if (typeof sourceId !== 'string' || typeof paragraph !== 'number') return;
      return this.sources.resolve(sourceId, paragraph);
    }
    if (!bounded(excerpt, 500) || excerpt.trim().length < 8) return;
    // An explicit snapshot must never fall through to another edition at the same URL.
    if (sourceId !== undefined)
      return typeof sourceId === 'string' ? this.sources.matchSnapshot(sourceId, excerpt) : undefined;
    if (bounded(url, 2048)) return this.sources.match(url, excerpt.trim());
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
        // All locators resolve against the child's dispatched snapshot. A passage can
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
          if (finding.qualified) {
            this.advanced.add(webSourceFingerprint(source.url)!);
            stats.candidate = finding;
            if (!this.firstByPoint.has(point)) this.firstByPoint.set(point, finding);
            stats.qualified++;
            this.qualifiedCount++;
          } else stats.lead = finding;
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
    let pending = [...this.points.keys()].filter((point) => !this.states.has(point));
    this.latestPoints = [...touched].reverse().slice(0, 4);
    if (bounded(args.gap, 240)) {
      const candidates = touched.size ? [...touched].filter((p) => !this.states.has(p)) : pending;
      if (candidates.length === 1) this.gaps.set(candidates[0], args.gap.trim());
      else if (pending.length) this.taskGap = args.gap.trim();
    }
    for (const key of this.states.keys()) this.gaps.delete(key);
    const { answeredCount } = this.pointCounts();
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
