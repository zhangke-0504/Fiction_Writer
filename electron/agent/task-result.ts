import type { DocRef } from '../../shared/contracts.js';
import type { ReportDiagnostic } from '../../shared/diagnostics.js';
import { tokens } from './context-budget.js';
import type {
  PlanningCounts,
  PlanningFinding,
  PlanningResearchBrief,
  PlanningResearch,
} from './task-planning.js';

export type TaskReference =
  | (DocRef & { revision: string; range?: [number, number] })
  | {
      path: string;
      line?: number;
    };

export type TaskBrief = {
  brief: string;
  deliverable: string;
  references?: TaskReference[];
  planningResearch?: PlanningResearchBrief;
};

export type TaskWebSource =
  { kind: 'read'; url: string; citation: string } | { kind: 'candidate'; url: string };

export type TaskReport = {
  summary: string;
  references: TaskReference[];
  unresolved: string[];
  candidate?: string;
  webSources?: TaskWebSource[];
  planning?: PlanningCounts;
  qualifiedCount?: number;
  findings?: PlanningFinding[];
  findingsOnly?: true;
};

export type TaskOutcome = 'completed' | 'partial' | 'failed' | 'timed_out' | 'cancelled';

export type TaskStatus = {
  taskId: string;
  status: TaskOutcome | 'running' | 'unknown';
  reason?: string;
  report?: TaskReport;
  delivery?: 'sent' | 'deferred';
  update?: number;
  findingCount?: number;
  findingIndex?: ReturnType<PlanningResearch['index']>;
  reportRef?: { taskId: string; length: number };
};

export type TaskWaitResult = {
  tasks: TaskStatus[];
  runningIds: string[];
  waitTimedOut: boolean;
};

/** Counts at request assembly. A delivered summary does not imply every excerpt was read. */
export type PlanningOverview = {
  running: number;
  pendingTerminal: number;
  terminalSent: number;
  pendingPoints: number;
  unverified: number;
  runningIds: string[];
};

export interface TaskHandoff {
  overview(): PlanningOverview | undefined;
  pending(): TaskStatus[];
  canSend(row: TaskStatus): boolean;
  observe(rows: readonly TaskStatus[], diagnostic: ReportDiagnostic): void;
}

export const taskReportBudget = { single: 2_048, batch: 4_096, history: 4_096 } as const;

export function mergeTaskRange(ranges: [number, number][], next: [number, number]) {
  const sorted = [...ranges, next].sort(([a], [b]) => a - b);
  const merged: [number, number][] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (!last || start > last[1]) merged.push([start, end]);
    else last[1] = Math.max(last[1], end);
  }
  return merged;
}

// Keep the complete compact summary and the highest priority whole findings that fit. The
// task-level count remains an index for any evidence deferred to read_task_report.
export function fitTaskSummary(row: TaskStatus, fits: (candidate: TaskStatus) => boolean) {
  if (fits(row)) return row;
  const findings = row.report?.findings;
  if (!row.report || !findings?.length) return;
  for (let n = findings.length - 1; n >= (row.report.findingsOnly ? 1 : 0); n--) {
    const candidate = {
      ...row,
      report: { ...row.report, findings: n ? findings.slice(0, n) : undefined },
    };
    if (fits(candidate)) return candidate;
  }
}

/** Leave capacity for another task's first usable excerpt instead of packing one large report. */
export function firstExcerpt(
  row: TaskStatus,
  competing: boolean,
  explicit?: ReadonlySet<string>,
): TaskStatus {
  if (!row.report?.findings?.length) return row;
  let findings = row.report.findings;
  if (explicit?.size) findings = findings.filter((f) => !explicit.has(f.findingId));
  if (competing) findings = findings.slice(0, 1);
  return {
    ...row,
    report:
      !findings.length && row.report.findingsOnly
        ? undefined
        : { ...row.report, findings: findings.length ? findings : undefined },
  };
}

export function projectTaskReports(
  value: TaskWaitResult,
  limit: number,
  seen: Set<string>,
  include?: (row: TaskStatus) => boolean,
) {
  let cost = 0;
  let changed = false;
  const competing = value.tasks.filter((t) => t.findingIndex?.priority).length > 1;
  const tasks = value.tasks.map((item): TaskStatus => {
    const row = competing ? firstExcerpt(item, true) : item;
    if (row !== item) changed = true;
    const { report, ...status } = row;
    if (!report) return row;
    if (!seen.has(row.taskId) && (!include || include(row))) {
      const budget = Math.min(taskReportBudget.single, limit - cost);
      const fitted = fitTaskSummary(
        row,
        (candidate) => tokens(JSON.stringify(candidate.report)) <= budget,
      );
      if (fitted) {
        seen.add(row.taskId);
        cost += tokens(JSON.stringify(fitted.report));
        if (fitted !== row) changed = true;
        return fitted;
      }
    }
    changed = true;
    return { ...status, delivery: 'deferred' };
  });
  return { cost, value: changed ? { ...value, tasks } : value };
}
