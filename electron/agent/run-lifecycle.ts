import { randomUUID } from 'node:crypto';
import type {
  ChapterPreview,
  ChatAttachment,
  ChatLine,
  LocalWritingProgress,
  RunInfo,
  RuntimeOperation,
  Session,
  ToolResult,
  WorkProgress,
} from '../../shared/contracts.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { conversationRun } from '../../shared/runtime-projection.js';
import { diagnosticScope, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure, elapsed } from '../diagnostics/trace.js';
import { feedbackOf } from '../feedback.js';
import { previewOperation } from './runtime-publications.js';
import type { SessionRepository } from './session-repository.js';
import type { SessionExecutionState, StateEntry } from './session-state.js';
import { readNovelTask, type NovelContinuation, type NovelTaskState } from './novel-goal.js';
import { readCheckpoint, type SessionHistory } from './context-budget.js';
import { chapterCheckpoints, type ChapterCheckpoints, type DraftMode } from './chapter-checkpoint.js';
import { readReceipt, type HumanizationStamp, type ToolReceipt } from './tool-receipts.js';
import {
  readEditPlan,
  readEditBasis,
  type EditBasis,
  readEditCommit,
  renderEditProposal,
  type EditPlan,
  type EditProposal,
  type EditCommit,
  type BookEdit,
} from './edit-proposal.js';

import { DeliverySummary, type Delivery, type DeliverySource } from './delivery-summary.js';
import type { ToolExecutionFacts } from './tool-execution.js';
import { readBookWorkNote, type BookWorkNote } from './book-work.js';

export interface RunContext {
  id: string;
  callId?: string;
  execution?: ToolExecutionFacts;
  diagnostic?: ReportDiagnostic;
  signal: AbortSignal;
  session: Session;
  text: (delta: string) => void;
  resetText?: () => void;
  line: (line: ChatLine) => Promise<void>;
  uncertainStop?: (reason: string, feedback?: FeedbackMessage) => void;
  preview: (value?: ChapterPreview) => void;
  progress: (value: WorkProgress) => void;
  taskOutcome?: (value: Delivery, source?: DeliverySource) => Delivery | void;
  authorLine?: number;
  narrowedWriting?: boolean;
  history?: SessionHistory;
  chapterDrafts?: ChapterCheckpoints;
  chapterDraftPublished?: (
    chapterId: string,
    mode: DraftMode,
    checkpointId: string,
    revision: string,
    whole?: boolean,
  ) => void;
  recordTool?: (receipt: ToolReceipt) => Promise<void>;
  humanization?: (chapterId: string) => HumanizationStamp | undefined;
  /** Observe the result after handoff. Diagnostic observers also see connection replays. */
  onToolResultDispatch?: (
    observe: (report: ReportDiagnostic, result: ToolResult) => void,
    options?: { diagnosticOnly: true },
  ) => void;
  bookWorkNote?: BookWorkNote;
  saveBookWorkNote?: (value: BookWorkNote) => Promise<void>;
  continuation?: NovelContinuation;
  previousLocalWork?: LocalWritingProgress;
  bookEdit?: BookEdit;
  stageEditProposal?: (value: EditPlan, basis: EditBasis) => void;
  recordEditCommit?: (proposalId: string, value: EditCommit) => Promise<void>;
  saveNovelTask: (value: NovelTaskState | null) => Promise<void>;
}
export function authorTitle(text: string) {
  const chars = Array.from(text.replace(/\s+/gu, ' ').trim());
  return chars.length > 44 ? `${chars.slice(0, 44).join('')}…` : chars.join('');
}

type StopFailure = { reason: string; feedback?: FeedbackMessage };
interface RunHooks {
  hasAuthorMessage(): boolean;
  publish(operation: RuntimeOperation, previousChapter?: string): void;
  block(failure: StopFailure): void;
  release(): void;
}

/** One accepted execution. The Session remains occupied through the terminal append. */
export class RunLifecycle {
  private readonly cancel = new AbortController();
  private readonly run: RunInfo;
  private readonly started = performance.now();
  private readonly trace: ReportDiagnostic;
  private readonly delivery = new DeliverySummary();
  private readonly chapterDrafts?: ChapterCheckpoints;
  private readonly publishedDrafts = new Map<
    string,
    { chapterId: string; mode: DraftMode; id: string; revision: string; whole?: boolean }
  >();
  private stagedEdit?: { plan: EditPlan; basis: EditBasis };
  private authorLine?: number;
  private previousLocalWork?: LocalWritingProgress;
  private uncertain?: StopFailure;
  private closing = false;
  private pending = Promise.resolve();
  exiting = false;
  settled = Promise.resolve();
  readonly novel: boolean;

  constructor(
    readonly directory: string,
    private readonly record: SessionExecutionState,
    private readonly repository: SessionRepository,
    report: ReportDiagnostic,
    private readonly hooks: RunHooks,
    effort?: RunInfo['effort'],
    thinkingOption?: RunInfo['thinkingOption'],
  ) {
    this.run = {
      id: randomUUID(),
      status: 'running',
      effort,
      ...(thinkingOption && { thinkingOption }),
    };
    this.trace = diagnosticScope(report, { runId: this.run.id });
    const { id, bookId } = record.view.session;
    this.novel = !!bookId;
    if (bookId)
      this.chapterDrafts = chapterCheckpoints(repository.directory, id, bookId, this.cancel.signal);
  }
  private get current() {
    return !this.closing && this.record.view.run === this.run;
  }

  start(prompt: string, attachments: ChatAttachment[], operation: (ctx: RunContext) => Promise<void>) {
    const { view } = this.record;
    const local = view.run?.progress?.local;
    if (this.novel && local?.remaining?.length) this.previousLocalWork = structuredClone(local);
    view.run = this.run;
    view.streaming = '';
    view.session = { ...view.session, updated: new Date().toISOString() };
    const { id, effort, thinkingOption } = this.run;
    this.trace('run.started', { effort, thinkingOption });
    this.settled = this.execute(prompt, attachments, operation);
    this.publishRun();
    return { runId: id };
  }
  stop() {
    this.cancel.abort();
    const { view } = this.record;
    if (view.run === this.run && this.run.preview) {
      const { chapterId } = this.run.preview;
      this.run.preview = undefined;
      this.hooks.publish({ kind: 'preview', value: null }, chapterId);
    }
    return this.settled;
  }
  private publishRun(final?: ChatLine) {
    const { view } = this.record;
    this.hooks.publish({
      kind: 'run',
      run: conversationRun(view.run!),
      session: view.session,
      hasAuthorMessage: this.hooks.hasAuthorMessage(),
      ...(final && { final: { index: view.messages.length - 1, line: final } }),
    });
  }
  private async clearPublishedDrafts(receipt?: ToolReceipt) {
    for (const [key, draft] of this.publishedDrafts) {
      if (
        receipt &&
        (!draft.whole ||
          !receipt.commits.some(
            ({ type, id, operation, revision }) =>
              type === 'chapter' &&
              id === draft.chapterId &&
              operation === 'write' &&
              revision === draft.revision,
          ))
      )
        continue;
      try {
        await this.chapterDrafts?.remove(draft.chapterId, draft.mode, draft);
        this.publishedDrafts.delete(key);
      } catch {
        // The publish intent remains usable if cleanup fails.
      }
    }
  }
  // Drain admitted effects even on abort. A retained callback cannot enqueue work once closing.
  private append(additions: Omit<StateEntry, 'session'>, title?: string) {
    if (!this.current) return Promise.resolve();
    const { view } = this.record;
    const result = this.pending.then(async () => {
      const session = title ? { ...view.session, label: title } : view.session;
      const entry = { session, ...additions };
      await this.repository.append(entry);
      if (view.run !== this.run) return;
      this.record.confirm(entry, this.run);
      if (entry.toolReceipt) await this.clearPublishedDrafts(entry.toolReceipt);
      if (entry.line) {
        if (entry.line.role === 'assistant') view.streaming = '';
        this.hooks.publish({
          kind: 'line',
          title,
          message: { index: view.messages.length - 1, line: entry.line },
        });
      }
    });
    this.pending = result.catch(() => {});
    return result;
  }
  private pushLine(line: ChatLine) {
    if (!this.current) return Promise.resolve();
    const title = line.role === 'user' && !this.hooks.hasAuthorMessage() ? authorTitle(line.text) : '';
    return this.append({ line }, title || undefined);
  }
  private context(prompt: string): RunContext {
    const { record, run, trace, cancel, authorLine, chapterDrafts, previousLocalWork } = this;
    const { view } = record;
    const saved = record.novelTask;
    const continuation: NovelContinuation | undefined = saved && {
      task: structuredClone(saved),
      originalDirection: view.messages[saved.originalLine].text,
      amendedDirection:
        saved.amendmentLine === undefined ? undefined : view.messages[saved.amendmentLine].text,
    };

    return {
      id: run.id,
      diagnostic: trace,
      signal: cancel.signal,
      session: structuredClone(view.session),
      authorLine,
      chapterDrafts: chapterDrafts && {
        ...chapterDrafts,
        save: async (value) => {
          if (this.current) await chapterDrafts.save(value);
        },
        remove: async (...args) => {
          if (this.current) await chapterDrafts.remove(...args);
        },
      },
      chapterDraftPublished: (chapterId, mode, id, revision, whole) => {
        if (this.current && chapterDrafts)
          this.publishedDrafts.set(`${chapterId}/${mode}`, { chapterId, mode, id, revision, whole });
      },
      humanization: (chapterId) => record.humanizations.get(chapterId),
      bookWorkNote: structuredClone(record.bookWorkNote),
      saveBookWorkNote: async (value) => {
        if (!this.current) return;
        cancel.signal.throwIfAborted();
        const note = view.session.bookId && readBookWorkNote(value, view.messages);
        if (!note || note.authorLine !== authorLine)
          throw new DiagnosticFailure('invalid_arguments', '无法保存当前作品的工作笔记。');
        await this.append({ bookWorkNote: note });
      },
      continuation,
      previousLocalWork,
      bookEdit: structuredClone(record.bookEdit),
      stageEditProposal: (value, proposedBasis) => {
        if (!this.current) return;
        cancel.signal.throwIfAborted();
        const draft = readEditPlan(value);
        const basis = draft && readEditBasis(proposedBasis, draft);
        if (!draft || !basis || !view.session.bookId || authorLine === undefined)
          throw new DiagnosticFailure('invalid_options', '无法记录不完整或未绑定作品的方案', {
            feedback: { id: 'runPlanInvalid' },
          });
        this.stagedEdit = structuredClone({ plan: draft, basis });
      },
      recordEditCommit: async (proposalId, value) => {
        if (!this.current) return;
        const edit = record.bookEdit;
        const commit =
          edit && proposalId === edit.proposal.id && readEditCommit(value, edit.proposal.plan);
        if (!commit || !edit)
          throw new DiagnosticFailure('io_failure', '无法保存此方案的实际提交回执', {
            feedback: { id: 'runPlanReceiptSaveFailed' },
          });
        await this.append({ editCommit: { proposalId, commit } });
      },
      history: {
        lines: view.messages.slice(0, prompt ? -1 : undefined),
        checkpoint: record.checkpoint,
        receipts: [...record.receipts],
        save: async (value) => {
          if (!this.current) return;
          cancel.signal.throwIfAborted();
          const old = record.checkpoint?.through ?? 0;
          const checkpoint = readCheckpoint(value, view.messages.length - Number(!!prompt));
          if (!checkpoint || checkpoint.through <= old)
            throw new DiagnosticFailure('context_limit', '无法保存会话压缩检查点', {
              feedback: { id: 'runCompactionSaveFailed' },
            });
          await this.append({ compaction: checkpoint });
        },
      },
      recordTool: async (value) => {
        if (!this.current) return;
        const receipt = readReceipt(value);
        if (!receipt || receipt.runId !== run.id)
          throw new DiagnosticFailure('io_failure', '无法保存工具执行回执', {
            feedback: { id: 'runToolReceiptSaveFailed' },
          });
        await this.append({ toolReceipt: receipt });
      },
      saveNovelTask: async (value) => {
        if (!this.current) return;
        cancel.signal.throwIfAborted();
        const saved = value && readNovelTask(value, view.messages);
        if (!view.session.bookId || (value && !saved))
          throw new DiagnosticFailure('novel_goal_conflict', '无法保存当前小说的续接信息', {
            feedback: { id: 'runNovelGoalSaveFailed' },
          });
        await this.append({ novelTask: saved || null, run: { ...run, preview: undefined } });
      },
      line: (line) => this.pushLine(line),
      uncertainStop: (reason, feedback) => {
        if (!this.current) return;
        this.uncertain = { reason, feedback };
        this.hooks.block(this.uncertain);
        cancel.abort();
      },
      text: (delta) => {
        if (!cancel.signal.aborted && this.current) {
          const offset = view.streaming.length;
          view.streaming += delta;
          this.hooks.publish({ kind: 'stream', offset, text: delta });
        }
      },
      resetText: () => {
        if (!this.current) return;
        const offset = view.streaming.length;
        view.streaming = '';
        this.hooks.publish({ kind: 'stream', offset, text: null });
      },
      preview: (value) => {
        if (this.current && (!cancel.signal.aborted || !value)) {
          const before = run.preview?.bookId === view.session.bookId ? run.preview : undefined;
          run.preview = value && { ...value };
          const after = run.preview?.bookId === view.session.bookId ? run.preview : undefined;
          this.hooks.publish(previewOperation(before, after), before?.chapterId);
        }
      },
      taskOutcome: (value, source) => {
        if (!this.current) return;
        const outcome = this.delivery.update(value, source);
        if (!outcome) return;
        run.taskOutcome = outcome;
        this.hooks.publish({ kind: 'activity', run: conversationRun(run) });
        return outcome;
      },
      progress: (value) => {
        if (!this.current) return;
        run.progress = structuredClone(value);
        this.hooks.publish({ kind: 'activity', run: conversationRun(run) });
      },
    };
  }
  private async execute(
    prompt: string,
    attachments: ChatAttachment[],
    operation: (ctx: RunContext) => Promise<void>,
  ) {
    let reason = 'complete';
    let status: RunInfo['status'] = 'completed';
    let failure: Pick<RunInfo, 'error' | 'errorFeedback'> = {};
    try {
      await this.append({ run: { ...this.run } });
      if (prompt) {
        await this.pushLine({ role: 'user', text: prompt, ...(attachments.length && { attachments }) });
        this.authorLine = this.record.view.messages.length - 1;
      }
      this.cancel.signal.throwIfAborted();
      await operation(this.context(prompt));
    } catch (error) {
      status = 'failed';
      reason = classified(error, this.cancel.signal);
      if (!this.cancel.signal.aborted)
        failure = {
          error: error instanceof Error ? error.message : String(error),
          errorFeedback: feedbackOf(error),
        };
    } finally {
      this.closing = true;
      await this.pending;
      if (this.cancel.signal.aborted) status = 'cancelled';
      await this.finish({ ...this.run, status, ...failure }, reason);
    }
  }
  private async finish(run: RunInfo, reason: string) {
    const { authorLine, stagedEdit } = this;
    const { view } = this.record;
    const { id } = view.session;
    if (run.status === 'cancelled') reason = 'cancelled';
    if (this.exiting) {
      reason = 'application_exit';
      run.status = 'interrupted';
      run.error = '应用退出，本轮未完成';
      run.errorFeedback = { id: 'runExitedIncomplete' };
    }
    const uncertain = this.uncertain;
    if (uncertain) {
      reason = 'termination_uncertain';
      run.status = 'failed';
      run.error = uncertain.reason;
      run.errorFeedback = uncertain.feedback;
    }
    if (run.taskOutcome && (run.status === 'cancelled' || run.status === 'interrupted'))
      run.taskOutcome = run.status;
    run.preview = undefined;
    let terminal: StateEntry | undefined = { session: view.session, run: { ...run } };
    try {
      if (run.status === 'completed' && stagedEdit && view.session.bookId && authorLine !== undefined) {
        const proposal: EditProposal = {
          id: randomUUID(),
          sessionId: id,
          bookId: view.session.bookId,
          authorLine,
          proposalLine: view.messages.length,
          ...stagedEdit,
        };
        const line = { role: 'assistant' as const, text: renderEditProposal(stagedEdit.plan) };
        // The saved proposal is authoritative only together with its visible line and completed Run.
        terminal = { ...terminal, line, editProposal: proposal };
      }
      await this.repository.append(terminal);
      if (run.status === 'completed') await this.clearPublishedDrafts();
    } catch {
      run.status = 'failed';
      run.error = '无法保存会话状态';
      run.errorFeedback = { id: 'runStateSaveFailed' };
      terminal = undefined;
      reason = 'io_failure';
    }
    this.trace('run.finished', {
      outcome: run.status === 'completed' ? 'ok' : run.status,
      reason,
      elapsedMs: elapsed(this.started),
    });
    if (terminal) this.record.confirm(terminal, run);
    else view.run = run;
    view.streaming = '';
    this.hooks.release();
    this.publishRun(terminal?.line);
  }
}
