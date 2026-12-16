import { randomUUID } from 'node:crypto';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';
import type { ArtifactPage } from './tool-context.js';
import type { TaskBrief, TaskOutcome, TaskReport, TaskStatus, TaskWaitResult } from './task-result.js';
import { TaskReportStore } from './task-report-store.js';

type Terminal = { status: TaskOutcome; reason?: string; report?: TaskReport };
type Entry = {
  controller: AbortController;
  settled: Promise<void>;
  terminal?: Terminal;
  seen: boolean;
  delivered: boolean;
  reportLength: number;
  deliveredRanges: [number, number][];
  listeners: Set<() => void>;
};

export interface TaskExecution {
  signal: AbortSignal;
  diagnostic: ReportDiagnostic;
  request(): void;
  read(): void;
  finished(): boolean;
  report(
    value: TaskReport,
    state: 'progress' | 'completed' | 'partial',
    content?: string,
  ): Promise<void>;
}

const stopped = () => new DOMException('本轮不再运行子任务', 'AbortError');

function mergeRange(ranges: [number, number][], next: [number, number]) {
  const sorted = [...ranges, next].sort(([a], [b]) => a - b);
  const merged: [number, number][] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (!last || start > last[1]) merged.push([start, end]);
    else last[1] = Math.max(last[1], end);
  }
  return merged;
}

export class RunTasks {
  private readonly entries = new Map<string, Entry>();
  private readonly reports = new TaskReportStore();
  private closing?: Promise<void>;

  constructor(
    private readonly signal: AbortSignal,
    private readonly run: (brief: TaskBrief, task: TaskExecution) => Promise<void>,
    private readonly diagnostic: ReportDiagnostic = noDiagnostic,
  ) {}

  start(brief: TaskBrief, origin = this.diagnostic) {
    this.signal.throwIfAborted();
    if (this.closing) throw stopped();

    const id = randomUUID();
    const started = performance.now();
    const controller = new AbortController();
    const signal = AbortSignal.any([this.signal, controller.signal]);
    const entry: Entry = {
      controller,
      settled: Promise.resolve(),
      seen: false,
      delivered: false,
      reportLength: 0,
      deliveredRanges: [],
      listeners: new Set(),
    };
    this.entries.set(id, entry);
    const diagnostic = diagnosticScope(safeReporter(this.diagnostic), { taskId: id, lane: 'task' });
    const usage = { requests: 0, reads: 0 };
    const reports = this.reports;
    let report: TaskReport | undefined;
    let final: 'completed' | 'partial' | undefined;
    const check = () => signal.throwIfAborted();

    entry.settled = Promise.resolve().then(async () => {
      let terminal: Terminal;
      try {
        check();
        await this.run(brief, {
          signal,
          diagnostic,
          request() {
            check();
            usage.requests++;
          },
          read() {
            check();
            usage.reads++;
          },
          finished: () => !!final,
          async report(value, state, content) {
            check();
            entry.reportLength = await reports.append(id, content ?? '');
            check();
            report = value;
            if (state !== 'progress') final = state;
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
      entry.terminal = terminal;
      diagnostic('task.finished', {
        taskStatus: terminal.status,
        reason: terminal.reason,
        hasReport: !!terminal.report,
        attemptedRequests: usage.requests,
        readCount: usage.reads,
        elapsedMs: elapsed(started),
      });
      for (const notify of entry.listeners) notify();
    });
    diagnosticScope(safeReporter(origin), { taskId: id })('task.accepted', {
      activeCount: [...this.entries.values()].filter((row) => !row.terminal).length,
    });
    return { taskId: id };
  }

  async wait(ids: readonly string[], waitMs: number, report = this.diagnostic): Promise<TaskWaitResult> {
    this.signal.throwIfAborted();
    const unique = [...new Set(ids)];
    const known = unique.flatMap((id) => this.entries.get(id) ?? []);
    const running = known.filter((row) => !row.terminal);
    const ready = known.some((row) => row.terminal && !row.seen);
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
    const tasks = unique.map((taskId): TaskStatus => {
      const row = this.entries.get(taskId);
      if (!row) return { taskId, status: 'unknown' };
      if (!row.terminal)
        return {
          taskId,
          status: 'running',
          ...(row.reportLength > 0 && { reportRef: { taskId, length: row.reportLength } }),
        };
      const { status, reason, report: summary } = row.terminal;
      return {
        taskId,
        status,
        reason,
        ...(!row.seen && summary && { report: summary }),
        ...(row.reportLength > 0 && { reportRef: { taskId, length: row.reportLength } }),
        ...(summary && { delivery: row.delivered ? 'sent' : 'deferred' }),
      };
    });
    const runningIds = tasks.filter(({ status }) => status === 'running').map(({ taskId }) => taskId);
    report('task.wait_finished', {
      count: tasks.length,
      activeCount: runningIds.length,
      timedOut: waitTimedOut,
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

  readReport(taskId: string, offset: number, limit: number, signal: AbortSignal) {
    if (!this.entries.has(taskId)) return Promise.resolve(undefined);
    return this.reports.read(taskId, offset, limit, signal);
  }

  observeDispatch(value: TaskWaitResult, report: ReportDiagnostic) {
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
      row.deliveredRanges = mergeRange(row.deliveredRanges, value.range);
    if (this.hasCompleteReport(row)) this.markDelivered(value.artifactId, row, report);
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
      await this.reports.close();
    });
    for (const row of rows) if (!row.terminal) row.controller.abort(stopped());
    return this.closing;
  }
}
