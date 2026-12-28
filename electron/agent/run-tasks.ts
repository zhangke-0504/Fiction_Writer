import { randomUUID } from 'node:crypto';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, elapsed, safeReporter } from '../diagnostics/trace.js';
import { excerpt, tokens } from './context-budget.js';
import { callRef } from './tool-receipts.js';
import type { TaskFindings } from './task-findings.js';
import {
  fitPlanningFindings,
  PlanningResearch,
  type PlanningFinding,
  type PlanningFindingsPage,
  type TaskReportStatus,
} from './task-planning.js';
import type { ArtifactPage } from './tool-context.js';
import {
  mergeTaskRange,
  taskReportBudget,
  type TaskBrief,
  type PlanningOverview,
  type TaskOutcome,
  type TaskReport,
  type TaskStatus,
  type TaskWaitResult,
} from './task-result.js';
import { TaskReportStore } from './task-report-store.js';

type Terminal = { status: TaskOutcome; reason?: string; report?: TaskReport };
type Entry = {
  controller: AbortController;
  planning?: PlanningResearch;
  settled: Promise<void>;
  terminal?: Terminal;
  seen: boolean;
  progress?: TaskReport;
  update: number;
  acknowledged: number;
  statusSeen: number;
  delivered: boolean;
  reportLength: number;
  deliveredRanges: [number, number][];
  listeners: Set<() => void>;
};

export interface TaskExecution {
  signal: AbortSignal;
  diagnostic: ReportDiagnostic;
  request(round?: number): void;
  read(): void;
  finished(): boolean;
  planning?: PlanningResearch;
  report(
    value: TaskReport,
    state: TaskReportStatus,
    content?: string,
    planningArgs?: Record<string, unknown>,
    reportTrace?: ReportDiagnostic,
  ): Promise<{
    status: TaskReportStatus;
    pending?: string[];
    unverified?: { point: string; reason: string }[];
    unmatched?: string[];
    recorded?: { point: string; findingId: string }[];
    gap?: string;
  }>;
}

const stopped = () => new DOMException('本轮不再运行子任务', 'AbortError');

export class RunTasks {
  private readonly entries = new Map<string, Entry>();
  private readonly reports = new TaskReportStore();
  private closing?: Promise<void>;
  private readonly readyOrder = new WeakMap<PlanningFinding, number>();
  private nextFindingOrder = 0;

  constructor(
    private readonly signal: AbortSignal,
    private readonly run: (brief: TaskBrief, task: TaskExecution) => Promise<void>,
    private readonly diagnostic: ReportDiagnostic = noDiagnostic,
    private readonly updates = false,
    private readonly findings?: TaskFindings,
    private readonly planningLimit?: number,
  ) {}

  start(brief: TaskBrief, origin = this.diagnostic) {
    this.signal.throwIfAborted();
    if (this.closing) throw stopped();

    const id = randomUUID();
    const started = performance.now();
    const controller = new AbortController();
    const signal = AbortSignal.any([this.signal, controller.signal]);
    const planning = brief.planningResearch
      ? new PlanningResearch(brief.planningResearch, this.planningLimit)
      : undefined;
    const entry: Entry = {
      controller,
      planning,
      settled: Promise.resolve(),
      seen: false,
      update: 0,
      acknowledged: 0,
      statusSeen: 0,
      delivered: false,
      reportLength: 0,
      deliveredRanges: [],
      listeners: new Set(),
    };
    this.entries.set(id, entry);
    const diagnostic = diagnosticScope(safeReporter(this.diagnostic), { taskId: id, lane: 'task' });
    const usage = { requests: 0, reads: 0, rounds: 0 };
    const reports = this.reports;
    const remember = (item: PlanningFinding) => this.readyOrder.set(item, this.nextFindingOrder++);
    const progressKeys = this.updates ? new Set<string>() : undefined;
    let report: TaskReport | undefined;
    let lastPlanningResult: TaskReport | undefined;
    let final: 'completed' | 'partial' | undefined;
    const check = () => signal.throwIfAborted();
    const changed = (kind: 'progress' | 'terminal', hasReport: boolean) => {
      entry.update++;
      diagnostic('task.summary_ready', { kind, hasReport });
      for (const notify of entry.listeners) notify();
    };

    entry.settled = Promise.resolve().then(async () => {
      let terminal: Terminal;
      try {
        check();
        await this.run(brief, {
          signal,
          diagnostic,
          planning,
          request(round) {
            check();
            usage.requests++;
            if (round !== undefined) usage.rounds = round;
          },
          read() {
            check();
            usage.reads++;
          },
          finished: () => !!final,
          async report(value, state, content, planningArgs, reportTrace = diagnostic) {
            check();
            // Keep room for source excerpts in a scoped notification. The full submitted summary
            // and its auxiliary references are still available through the existing report pages.
            const compact = planning
              ? {
                  summary: excerpt(value.summary, 224),
                  references: [],
                  unresolved: value.unresolved.map((item) => excerpt(item, 48)),
                }
              : value;
            const overflow =
              compact !== value && JSON.stringify(compact) !== JSON.stringify(value)
                ? JSON.stringify(value)
                : undefined;
            const details = [overflow, content].filter(Boolean).join('\n\n');
            entry.reportLength = await reports.append(id, details);
            check();
            const outcome = planning?.accept(planningArgs ?? {}, state);
            const status = outcome?.status ?? state;
            report = outcome
              ? {
                  ...compact,
                  summary:
                    (outcome.qualifiedCount === 0 && planning?.findingCount()
                      ? '仅有线索，官方依据不足。'
                      : compact.summary) ||
                    excerpt(
                      outcome.added.find((item) => item.qualified)?.claim ??
                        (status === 'completed' ? '必查点已答完' : '尚有未证条件'),
                      224,
                    ),
                  unresolved: [
                    ...new Set([
                      ...(outcome.gap ? [outcome.gap] : []),
                      ...outcome.unverified.map(
                        ({ point, reason }) => point + ': ' + excerpt(reason, 48),
                      ),
                      ...compact.unresolved,
                    ]),
                  ].slice(0, 8),
                  planning: outcome.counts,
                  qualifiedCount: outcome.qualifiedCount,
                }
              : value;
            if (outcome) {
              // An unmatched locator cannot erase earlier results. Keep only explicit unresolved
              // items here: point gaps are rebuilt from current state if the budget runs out.
              if (
                outcome.added.length ||
                value.summary ||
                value.unresolved.length ||
                details ||
                (!lastPlanningResult && (outcome.unverified.length || outcome.gap || outcome.gapCount))
              )
                lastPlanningResult = { ...report, unresolved: value.unresolved };
              reportTrace('task.research_report', {
                ...outcome.counts,
                newFindingCount: outcome.added.length,
                qualifiedCount: outcome.qualifiedCount,
                gapCount: outcome.gapCount,
                unmatchedCount: outcome.unmatched.length,
                duplicateCount: outcome.duplicates,
                taskStatus: status === 'progress' ? 'running' : status,
              });
              for (const item of outcome.added) {
                remember(item);
                const { findingId, sourceKind, applicability, qualified } = item;
                reportTrace('task.finding_ready', { findingId, sourceKind, applicability, qualified });
              }
            }
            if (status !== 'progress') final = status;
            else if (progressKeys) {
              const key = callRef(JSON.stringify(value));
              if (outcome ? outcome.changed : !progressKeys.has(key)) {
                if (!outcome) progressKeys.add(key);
                entry.progress = report;
                changed('progress', true);
              }
            }
            return {
              status,
              ...(outcome && {
                pending: outcome.pending,
                recorded: outcome.recorded,
                points: planning?.reportPoints(),
                qualifiedCount: outcome.qualifiedCount,
                gap: outcome.gap,
                unverified: outcome.unverified,
                unmatched: outcome.unmatched,
              }),
            };
          },
        });
        check();
        terminal = final
          ? { status: final, report }
          : { status: report ? 'partial' : 'failed', report, reason: 'task_no_report' };
      } catch (error) {
        const reason = classified(error, signal);
        terminal =
          this.signal.aborted || this.closing || reason === 'cancelled'
            ? { status: 'cancelled', reason: 'cancelled' }
            : reason === 'timeout'
              ? { status: 'timed_out', report, reason: 'timeout' }
              : { status: report ? 'partial' : 'failed', report, reason };
      }
      if (planning && terminal.reason === 'task_budget') {
        terminal = lastPlanningResult
          ? await this.exhausted(id, entry, planning, lastPlanningResult)
          : { status: 'failed', reason: 'task_budget' };
        if (signal.aborted) terminal = { status: 'cancelled', reason: 'cancelled' };
      }
      planning?.releaseSourceText();
      entry.terminal = terminal;
      diagnostic('task.finished', {
        taskStatus: terminal.status,
        reason: terminal.reason,
        hasReport: !!terminal.report,
        attemptedRequests: usage.requests,
        readCount: usage.reads,
        ...(planning && {
          findingCount: planning.findingCount(),
          roundLimit: planning.roundLimit,
          roundsUsed: usage.rounds,
        }),
        elapsedMs: elapsed(started),
      });
      if (this.updates) changed('terminal', !!terminal.report);
      else for (const notify of entry.listeners) notify();
    });
    diagnosticScope(safeReporter(origin), { taskId: id })('task.accepted', {
      activeCount: [...this.entries.values()].filter((row) => !row.terminal).length,
      ...(planning && { planningResearch: true, roundLimit: planning.roundLimit }),
    });
    return { taskId: id };
  }

  private async exhausted(
    id: string,
    entry: Entry,
    planning: PlanningResearch,
    last: TaskReport,
  ): Promise<Terminal> {
    const gaps = [...new Set([...planning.remainingQuestions(), ...last.unresolved])];
    const unresolved = gaps.slice(0, 8).map((item) => excerpt(item, 64));
    const report = { ...last, planning: planning.pointCounts(), unresolved };
    if (gaps.some((item, i) => item !== unresolved[i])) {
      try {
        entry.reportLength = await this.reports.append(
          id,
          '调查到限，剩余问题：' + JSON.stringify(gaps),
        );
      } catch {
        // An optional detail page failure must not discard already accepted findings.
        report.summary = '剩余问题详情保存失败。' + report.summary;
      }
    }
    return { status: 'partial', reason: 'task_budget', report };
  }

  async wait(
    ids: readonly string[],
    waitMs: number,
    report = this.diagnostic,
    until?: 'settled',
  ): Promise<TaskWaitResult> {
    this.signal.throwIfAborted();
    const unique = [...new Set(ids)];
    const known = unique.flatMap((id) => this.entries.get(id) ?? []);
    const running = known.filter((row) => !row.terminal);
    const ready =
      until !== 'settled' &&
      known.some((row) =>
        this.updates
          ? row.update > row.acknowledged || !!this.supplement(row)
          : row.terminal && !row.seen,
      );
    const started = performance.now();
    let waitTimedOut = false;
    if (!ready && running.length && waitMs > 0) {
      waitTimedOut = await new Promise<boolean>((resolve, reject) => {
        const clean = () => {
          this.signal.removeEventListener('abort', abort);
          clearTimeout(timer);
          for (const row of running) row.listeners.delete(readyEvent);
        };
        const readyEvent = () => {
          if (until === 'settled' && running.some((row) => !row.terminal)) return;
          clean();
          resolve(false);
        };
        const abort = () => {
          clean();
          reject(this.signal.reason);
        };
        const timer = setTimeout(() => {
          clean();
          resolve(true);
        }, waitMs);
        this.signal.addEventListener('abort', abort, { once: true });
        for (const row of running) row.listeners.add(readyEvent);
      });
      this.signal.throwIfAborted();
    }
    const tasks = unique.map((id): TaskStatus => this.status(id, this.entries.get(id)));
    const runningIds = tasks.filter(({ status }) => status === 'running').map(({ taskId }) => taskId);
    report('task.wait_finished', {
      count: tasks.length,
      activeCount: runningIds.length,
      timedOut: waitTimedOut,
      ...(until && { until }),
      elapsedMs: elapsed(started),
    });
    for (const row of tasks) {
      if (row.status !== 'unknown')
        report('task.wait_status', {
          taskId: row.taskId,
          taskStatus: row.status,
          hasReport: !!row.report || !!row.reportRef,
        });
    }
    return { tasks, runningIds, waitTimedOut };
  }

  private withFindings(value: TaskReport, planning?: PlanningResearch): TaskReport {
    if (!planning?.hasUndelivered()) return value;
    const findings: PlanningFinding[] = [];
    for (const item of planning.pendingFindings(value.findingsOnly)) {
      const inclusion = [...findings, item];
      if (tokens(JSON.stringify({ ...value, findings: inclusion })) > taskReportBudget.single) {
        if (findings.length) break;
        continue;
      }
      findings.push(item);
    }
    return findings.length ? { ...value, findings } : value;
  }

  private supplement(row: Entry) {
    if (!this.updates || row.update > row.acknowledged || !row.planning?.firstPending()) return;
    const extra = this.withFindings(
      { summary: '', references: [], unresolved: [], findingsOnly: true },
      row.planning,
    );
    // If even a standalone item exceeds the single-notice budget, the original
    // index remains pageable. Do not repeatedly wake a waiter with no payload.
    return extra.findings?.length ? extra : undefined;
  }

  private status(taskId: string, row?: Entry): TaskStatus {
    if (!row) return { taskId, status: 'unknown' };
    const index = row.planning?.index();
    const version =
      this.updates && row.update > 0
        ? { update: row.update, ...(index && { findingIndex: index }) }
        : {};
    const findingCount = row.planning?.findingCount();
    const reportRef = row.reportLength > 0 ? { reportRef: { taskId, length: row.reportLength } } : {};
    const pending = row.update > row.acknowledged;
    const extra = this.supplement(row);
    const supplemental = extra ? { report: extra } : {};
    if (!row.terminal)
      return {
        ...supplemental,
        taskId,
        status: 'running',
        ...version,
        ...reportRef,
        ...(findingCount && { findingCount }),
        ...(this.updates &&
          pending &&
          row.progress && { report: this.withFindings(row.progress, row.planning) }),
      };
    const { status, reason, report } = row.terminal;
    return {
      ...supplemental,
      taskId,
      status,
      reason,
      ...version,
      ...reportRef,
      ...(findingCount && { findingCount }),
      ...((this.updates ? pending : !row.seen) &&
        report && { report: this.withFindings(report, row.planning) }),
      ...(report && { delivery: row.delivered ? 'sent' : 'deferred' }),
    };
  }

  canSend(update: TaskStatus) {
    const row = this.entries.get(update.taskId);
    return (
      !!row &&
      update.update !== undefined &&
      (update.report?.findingsOnly
        ? !!row.planning?.firstPending()
        : update.update > row.acknowledged) &&
      update.update <= row.update
    );
  }

  planningOverview(): PlanningOverview | undefined {
    if (this.closing || this.signal.aborted) return;
    const result: PlanningOverview = {
      running: 0,
      pendingTerminal: 0,
      terminalSent: 0,
      pendingPoints: 0,
      unverified: 0,
      runningIds: [],
    };
    for (const [id, row] of this.entries) {
      if (!row.planning) continue;
      if (!row.terminal) {
        result.running++;
        if (result.runningIds.length < 4) result.runningIds.push(id);
      } else if (row.acknowledged < row.update) result.pendingTerminal++;
      else result.terminalSent++;
      const counts = row.planning.pointCounts();
      result.pendingPoints += counts.pendingCount;
      result.unverified += counts.unverifiedCount;
    }
    return result.running + result.pendingTerminal + result.terminalSent ? result : undefined;
  }

  pendingUpdates() {
    if (this.signal.aborted || this.closing) return [];
    const priority = (row: Entry) => {
      const first = row.planning?.firstPending();
      return first ? (this.readyOrder.get(first) ?? Infinity) : Infinity;
    };
    return [...this.entries]
      .filter(([, row]) => row.update > row.acknowledged || row.planning?.firstPending())
      .sort(([, a], [, b]) => priority(a) - priority(b) || Number(!!b.terminal) - Number(!!a.terminal))
      .flatMap(([id, row]) => {
        const update = this.status(id, row);
        return row.update > row.acknowledged || update.report ? [update] : [];
      });
  }

  observeUpdates(updates: readonly TaskStatus[], report: ReportDiagnostic, source: 'notice' | 'wait') {
    for (const update of updates) {
      const row = this.entries.get(update.taskId);
      const version = update.update;
      if (!row || !version || version > row.update) continue;
      if (update.report?.findingsOnly) {
        this.observeFindingDispatch(update.taskId, update.report.findings, report, source);
        this.checkComplete(update.taskId, row, report);
        continue;
      }
      if (version <= row.acknowledged) continue;
      const terminal = update.status !== 'running';
      const trace = diagnosticScope(report, { taskId: update.taskId });
      if (update.findingCount && !update.report?.findings?.length && row.planning?.hasUndelivered())
        trace('task.finding_index', { source, count: update.findingCount });
      if (!update.report) {
        if (row.statusSeen < version) {
          row.statusSeen = version;
          trace('task.summary_dispatch', {
            delivery: 'status',
            source,
            taskStatus: update.status,
            reason: update.reason,
          });
        }
        // A real terminal with no report has no summary left to deliver.
        if (version === row.update && terminal && !row.terminal?.report) row.acknowledged = version;
        continue;
      }
      row.acknowledged = version;
      trace('task.summary_dispatch', { delivery: terminal ? 'terminal' : 'progress', source });
      this.findings?.observeSummary(update.taskId, update.report);
      this.observeFindingDispatch(update.taskId, update.report.findings, trace, source);
      if (terminal) this.checkComplete(update.taskId, row, report);
    }
  }

  readFindings(taskId: string, offset: number, limit: number, findingId?: string, point?: string) {
    const planning = this.entries.get(taskId)?.planning;
    if (!planning || this.closing || this.signal.aborted) return;
    const selected = planning.select(findingId, point);
    const from = Math.min(offset, selected.length);
    const page: PlanningFindingsPage = {
      kind: 'planning-findings',
      taskId,
      offset: from,
      total: selected.length,
      entries: selected.slice(from),
    };
    return fitPlanningFindings(page, limit).value;
  }

  observeFindingDispatch(
    taskId: string,
    entries: readonly PlanningFinding[] | undefined,
    report: ReportDiagnostic,
    source: 'notice' | 'wait' | 'read',
  ) {
    const row = this.entries.get(taskId);
    if (!row?.planning || !entries?.length) return;
    const trace = diagnosticScope(report, { taskId });
    for (const finding of entries) {
      if (!row.planning.acknowledge(finding)) continue;
      this.findings?.observeFinding(taskId, finding);
      trace('task.finding_dispatch', { findingId: finding.findingId, source });
    }
    if (source === 'read') this.checkComplete(taskId, row, report);
  }

  private checkComplete(taskId: string, row: Entry, report: ReportDiagnostic) {
    if (
      row.terminal &&
      row.acknowledged === row.update &&
      !row.delivered &&
      !row.planning?.hasUndelivered() &&
      (!row.reportLength || this.hasCompleteReport(row))
    )
      this.markDelivered(taskId, row, report);
  }

  readReport(taskId: string, offset: number, limit: number, signal: AbortSignal) {
    if (!this.entries.has(taskId)) return Promise.resolve(undefined);
    return this.reports.read(taskId, offset, limit, signal);
  }

  observeDispatch(value: TaskWaitResult, report: ReportDiagnostic) {
    if (this.updates) return this.observeUpdates(value.tasks, report, 'wait');
    for (const { taskId, status, report: included } of value.tasks) {
      const row = this.entries.get(taskId);
      if (!row?.terminal || row.terminal.status !== status) continue;
      if (!included) continue;
      row.seen = true;
      if (row.delivered) continue;
      if (row.reportLength > 0) {
        if (this.hasCompleteReport(row)) this.markDelivered(taskId, row, report);
      } else if (
        included &&
        row.terminal.report &&
        JSON.stringify(included) === JSON.stringify(row.terminal.report)
      )
        this.markDelivered(taskId, row, report);
    }
  }

  observeReportPageDispatch(value: ArtifactPage, report: ReportDiagnostic) {
    const row = this.entries.get(value.artifactId);
    if (!row || row.delivered) return;
    if (value.range[1] > value.range[0])
      row.deliveredRanges = mergeTaskRange(row.deliveredRanges, value.range);
    if (
      this.hasCompleteReport(row) &&
      !row.planning?.hasUndelivered() &&
      (!row.planning || row.acknowledged === row.update)
    )
      this.markDelivered(value.artifactId, row, report);
    else
      diagnosticScope(report, { taskId: value.artifactId })('task.report_dispatch', {
        delivery: 'projected',
      });
  }

  private hasCompleteReport(row: Entry) {
    return (
      !!row.terminal &&
      row.reportLength > 0 &&
      row.deliveredRanges.length === 1 &&
      row.deliveredRanges[0][0] === 0 &&
      row.deliveredRanges[0][1] >= row.reportLength
    );
  }
  private markDelivered(taskId: string, row: Entry, report: ReportDiagnostic) {
    row.delivered = true;
    diagnosticScope(report, { taskId })('task.report_dispatch', { delivery: 'full' });
  }

  close() {
    if (this.closing) return this.closing;
    const rows = [...this.entries.values()];
    this.closing = Promise.allSettled(rows.map(({ settled }) => settled)).then(async () => {
      this.entries.clear();
      this.findings?.clear();
      await this.reports.close();
    });
    for (const row of rows) if (!row.terminal) row.controller.abort(stopped());
    return this.closing;
  }
}
