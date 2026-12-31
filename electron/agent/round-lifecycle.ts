import type { ToolResult } from '../../shared/contracts.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { diagnosticScope, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { elapsed } from '../diagnostics/trace.js';
import type { AssistantTurn } from './model.js';
import { callRef, completedHumanization, type ToolReceipt } from './tool-receipts.js';

export interface Candidate {
  callId: string;
  report: ReportDiagnostic;
  context: ReportDiagnostic;
  selectsOutlineTemplate?: (value: unknown) => boolean;
  fieldCount?: number;
  parseFailure?: string;
  notDispatched?: boolean;
  rejected?: boolean;
  executed?: boolean;
  observeDispatch?: (report: ReportDiagnostic, result: ToolResult) => void;
  traceDispatch?: (report: ReportDiagnostic, result: ToolResult) => void;
}
interface Round {
  number: number;
  answer?: AssistantTurn;
  receipts: ToolReceipt[];
  started: number;
  report: ReportDiagnostic;
  candidates: Map<string, Candidate>;
  failure?: string;
  failureFeedback?: FeedbackMessage;
}
export function reject(candidate: Candidate, reason: string) {
  if (candidate.rejected || candidate.executed) return;
  candidate.rejected = true;
  candidate.report('tool.rejected', { reason });
}
export const defaultRoundLimit = 200;
export interface AgentBudget {
  roundLimit(): number;
}

interface ResearchWindow {
  planningRoundLimit?: number;
  researchProgress?: () => number;
}

/** A transport replay belongs to an existing decision. Only the Pi stream starts a round. */
export class RoundLifecycle {
  active?: Round;
  number = 0;
  private window = 1;
  private windowRounds = 0;
  private windowProgressStart = 0;
  private readonly knownProgress = new Set<string>();
  private readonly limit: number;
  readonly limitReason: 'iteration_limit' | 'task_budget';
  private advance = false;
  exhausted = false;

  constructor(
    private readonly trace: ReportDiagnostic,
    private readonly windows: boolean,
    budget: number | AgentBudget,
    private readonly task?: ResearchWindow,
  ) {
    const planningLimit = task?.planningRoundLimit;
    this.limit =
      planningLimit ??
      (typeof budget === 'number' ? budget : Math.min(defaultRoundLimit, budget.roundLimit()));
    this.limitReason = planningLimit === undefined ? 'iteration_limit' : 'task_budget';
  }
  start(spanId: string, aborted: boolean) {
    if (!aborted) this.windowRounds++;
    const number = ++this.number;
    const report = diagnosticScope(this.trace, {
      turn: number,
      spanId,
      ...(this.windows && { window: this.window }),
    });
    const round: Round = {
      number,
      started: performance.now(),
      report,
      candidates: new Map(),
      receipts: [],
    };
    this.active = round;
    report('loop.round.started');
    return round;
  }
  finish(outcome: string, reason: string, toolCount = 0) {
    this.active?.report('loop.round.finished', {
      outcome,
      reason,
      toolCount,
      elapsedMs: elapsed(this.active.started),
    });
    this.active = undefined;
  }
  private progressCount() {
    return this.task ? (this.task.researchProgress?.() ?? 0) : this.knownProgress.size;
  }
  savedUnit(unitId: string) {
    this.knownProgress.add(`checkpoint:${unitId}`);
  }
  observeRead(name: string, result: ToolResult) {
    if (
      this.windows &&
      !this.task &&
      result.ok &&
      ['book_get_context', 'book_search_text', 'book_memory_recall', 'web_fetch'].includes(name)
    )
      this.knownProgress.add(callRef(name + JSON.stringify(result.value)));
  }
  observeReceipts() {
    for (const receipt of this.active?.receipts ?? []) {
      for (const commit of receipt.commits)
        this.knownProgress.add(
          JSON.stringify([commit.type, commit.id, commit.operation, commit.revision]),
        );
      const humanized = completedHumanization(receipt);
      if (humanized?.status === 'unchanged')
        this.knownProgress.add(`humanized:${humanized.id}:${humanized.revision}`);
    }
  }
  atBoundary(toolCount: number, aborted: boolean) {
    if (!toolCount || this.windowRounds < this.limit) return false;
    this.advance =
      this.limitReason === 'iteration_limit' &&
      this.windows &&
      !aborted &&
      this.progressCount() > this.windowProgressStart;
    this.exhausted = !this.advance;
    this.finish(
      this.advance ? 'ok' : 'failed',
      this.advance ? 'continue_tools' : this.limitReason,
      toolCount,
    );
    return true;
  }
  startWindow() {
    if (this.windows) this.trace('loop.window.started', { window: this.window });
  }
  nextWindow() {
    if (!this.advance) return false;
    this.finishWindow('continue_tools');
    this.advance = false;
    this.window++;
    this.windowRounds = 0;
    this.windowProgressStart = this.progressCount();
    return true;
  }
  finishWindow(failure?: string) {
    if (this.windows)
      this.trace('loop.window.finished', {
        window: this.window,
        outcome:
          !failure || failure === 'continue_tools'
            ? 'ok'
            : failure === 'cancelled'
              ? 'cancelled'
              : 'failed',
        reason: failure ?? 'complete',
        count: this.windowRounds,
      });
  }
}
