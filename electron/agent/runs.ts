import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type {
  ChapterPreview,
  ChatAttachment,
  ChatLine,
  LocalWritingProgress,
  RunInfo,
  RuntimeOperation,
  RuntimeProjection,
  RuntimeQuery,
  RuntimeView,
  Session,
  SessionView,
  Target,
  ToolResult,
  WorkProgress,
} from '../../shared/contracts.js';
import { conversationRun } from '../../shared/runtime-projection.js';
import { previewOperation, RuntimePublications } from './runtime-publications.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { FeedbackError, feedbackOf } from '../feedback.js';
import { Journal } from '../journal.js';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';

import { readNovelTask, type NovelContinuation, type NovelTaskState } from './novel-goal.js';
import { readCheckpoint, type SessionCheckpoint, type SessionHistory } from './context-budget.js';
import {
  chapterCheckpoints,
  clearChapterCheckpoints,
  type ChapterCheckpoints,
  type DraftMode,
} from './chapter-checkpoint.js';
import {
  completedHumanization,
  readReceipt,
  recentReceiptLimit,
  type HumanizationStamp,
  type ToolReceipt,
} from './tool-receipts.js';
import {
  readEditPlan,
  readEditBasis,
  type EditBasis,
  readEditProposal,
  readEditCommit,
  renderEditProposal,
  type EditPlan,
  type EditProposal,
  type EditCommit,
  type BookEdit,
} from './edit-proposal.js';

import { readBookWorkNote, type BookWorkNote } from './book-work.js';

type StateEntry = {
  session: Session;
  line?: ChatLine;
  run?: RunInfo;
  novelTask?: NovelTaskState | null;
  bookWorkNote?: BookWorkNote;
  compaction?: SessionCheckpoint;
  toolReceipt?: ToolReceipt;
  editProposal?: EditProposal;
  editCommit?: { proposalId: string; commit: EditCommit };
};
export interface RunContext {
  id: string;
  callId?: string;
  diagnostic?: ReportDiagnostic;
  signal: AbortSignal;
  session: Session;
  text: (delta: string) => void;
  resetText?: () => void;
  line: (line: ChatLine) => Promise<void>;
  uncertainStop?: (reason: string, feedback?: FeedbackMessage) => void;
  preview: (value?: ChapterPreview) => void;
  progress: (value: WorkProgress) => void;
  taskOutcome?: (value: NonNullable<RunInfo['taskOutcome']>) => void;
  authorLine?: number;
  narrowedWriting?: boolean;
  history?: SessionHistory;
  chapterDrafts?: ChapterCheckpoints;
  chapterDraftPublished?: (
    chapterId: string,
    mode: DraftMode,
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
interface Active {
  controller: AbortController;
  settled: Promise<void>;
  directory: string;
  novel: boolean;
  exiting?: boolean;
}
interface SessionRemoval {
  cancelDecisions: (sessionId: string) => Promise<void>;
  clearReviews: (sessionId: string) => Promise<void>;
  clearArtifacts?: (sessionId: string) => Promise<void>;
}
export const directoryKey = (path: string) => {
  const key = normalize(path);
  return process.platform === 'win32' ? key.toLowerCase() : key;
};
function authorTitle(text: string) {
  const chars = Array.from(text.replace(/\s+/gu, ' ').trim());
  return chars.length > 44 ? `${chars.slice(0, 44).join('')}…` : chars.join('');
}
export class RunManager {
  private readonly states = new Map<string, SessionView>();
  private readonly publications = new RuntimePublications();
  private readonly checkpoints = new Map<string, SessionCheckpoint>();
  private readonly receipts = new Map<string, ToolReceipt[]>();
  // Keep actual per-chapter completion evidence after the recent-turn receipt window rolls over.
  private readonly humanizations = new Map<string, Map<string, HumanizationStamp>>();
  private readonly novelTasks = new Map<string, NovelTaskState>();
  private readonly bookWorkNotes = new Map<string, BookWorkNote>();
  private readonly bookEdits = new Map<string, BookEdit>();
  private readonly active = new Map<string, Active>();
  private readonly deleting = new Map<string, Promise<void>>();
  private readonly uncertain = new Map<string, { reason: string; feedback?: FeedbackMessage }>();
  private readonly unavailable = new Set<string>();
  private readonly deletingBooks = new Set<string>();
  private readonly targetEpochs = new Map<string, number>();
  private readonly historyUpdates = new Map<string, Promise<void>>();
  private readonly creating = new Map<Promise<Session>, Target>();
  private readonly unreadableHistories = new Set<string>();
  private resolveBookRoot?: (bookId: string) => string;
  private retryingHistoryReads?: Promise<void>;
  readonly directory: string;
  constructor(
    root: string,
    private readonly journal: Journal,
    private readonly diagnostic: ReportDiagnostic = noDiagnostic,
    private readonly removal?: SessionRemoval,
  ) {
    this.directory = join(root, 'sessions');
  }
  async init(resolveBookRoot?: (bookId: string) => string, signal?: AbortSignal) {
    this.resolveBookRoot = resolveBookRoot;
    await mkdir(this.directory, { recursive: true });
    for (const file of await readdir(this.directory)) {
      signal?.throwIfAborted();
      if (!/^[0-9a-f-]{36}\.jsonl$/.test(file)) continue;
      await this.loadHistory(file.slice(0, -6), signal);
    }
    for (const id of this.states.keys()) {
      signal?.throwIfAborted();
      try {
        await clearChapterCheckpoints(this.directory, id, true);
      } catch (error) {
        this.diagnostic('session.history_load_failed', { sessionRef: id, reason: classified(error) });
      }
    }
    signal?.throwIfAborted();
  }
  private async loadHistory(id: string, signal?: AbortSignal) {
    const path = this.historyPath(id);
    const retry = this.unreadableHistories.has(id);
    let raw: string;
    try {
      if (!(await lstat(path)).isFile()) throw new Error('Invalid session history file');
      raw = await readFile(path, { encoding: 'utf8', signal });
    } catch (error) {
      signal?.throwIfAborted();
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') this.unreadableHistories.delete(id);
      else {
        this.unreadableHistories.add(id);
        this.diagnostic('session.history_load_failed', { sessionRef: id, reason: classified(error) });
      }
      return;
    }
    let state: SessionView | undefined;
    let start = 0,
      batch = 0,
      deadline = performance.now() + 4;
    while (start < raw.length) {
      if (++batch > 128 || performance.now() >= deadline) {
        await setImmediate();
        signal?.throwIfAborted();
        batch = 1;
        deadline = performance.now() + 4;
      }
      const newline = raw.indexOf('\n', start);
      const end = newline < 0 ? raw.length : newline;
      const line = raw.slice(start, end);
      start = end + 1;
      if (!line) continue;
      try {
        const entry = JSON.parse(line) as StateEntry;
        if (
          entry.session?.id !== id ||
          typeof entry.session.cwd !== 'string' ||
          typeof entry.session.label !== 'string' ||
          typeof entry.session.updated !== 'string' ||
          (entry.session.bookId !== undefined && typeof entry.session.bookId !== 'string') ||
          (entry.session.missing !== undefined && typeof entry.session.missing !== 'boolean')
        )
          continue;
        state ??= { session: entry.session, messages: [], streaming: '' };
        state.session = entry.session;
        if (entry.line) state.messages.push(entry.line);
        if (entry.run) state.run = entry.run;
        const checkpoint = readCheckpoint(entry.compaction, state.messages.length);
        if (checkpoint && checkpoint.through >= (this.checkpoints.get(id)?.through ?? 0))
          this.checkpoints.set(id, checkpoint);
        const receipt = readReceipt(entry.toolReceipt);
        if (receipt && receipt.runId === state.run?.id) this.rememberReceipt(id, receipt);
        if (entry.editProposal && entry.run?.status === 'completed') {
          const proposal = readEditProposal(entry.editProposal, state.session, state.messages);
          if (proposal) this.bookEdits.set(id, { proposal, commits: [] });
        }
        if (entry.editCommit) {
          const edit = this.bookEdits.get(id);
          const commit =
            edit &&
            entry.editCommit.proposalId === edit.proposal.id &&
            readEditCommit(entry.editCommit.commit, edit.proposal.plan);
          if (commit) edit!.commits.push(commit);
        }
        const workNote = entry.session.bookId && readBookWorkNote(entry.bookWorkNote, state.messages);
        if (workNote) this.bookWorkNotes.set(id, workNote);
        if (entry.novelTask === null) this.novelTasks.delete(id);
        else if (entry.novelTask && entry.session.bookId) {
          const task = readNovelTask(entry.novelTask, state.messages);
          if (task) this.novelTasks.set(id, task);
        }
      } catch {
        /* A crash can leave the last log record incomplete. */
      }
    }
    signal?.throwIfAborted();
    // A nonempty file with no valid Session is not proof that its review is orphaned.
    // Keep ownership unknown and use the existing retry path before permanent deletion.
    if (!state && raw.length) {
      this.unreadableHistories.add(id);
      this.diagnostic('session.history_load_failed', { sessionRef: id, reason: 'input_validation' });
      return;
    }
    this.unreadableHistories.delete(id);
    if (state) {
      if (this.resolveBookRoot && state.session.bookId)
        state.session.cwd = this.resolveBookRoot(state.session.bookId);
      const first = state.messages.find((line) => line.role === 'user' && line.text.trim());
      if (first) state.session.label = authorTitle(first.text);
      if (state.run?.status === 'running') {
        state.run = {
          ...state.run,
          preview: undefined,
          status: 'interrupted',
          error: '应用已退出或后台曾中断',
          errorFeedback: { id: 'runRecoveredInterrupted' },
        };
        this.sessionTrace(state.session)('run.recovered', {
          runId: state.run.id,
          outcome: 'interrupted',
          reason: 'backend_exit',
        });
      }
      this.states.set(id, state);
      this.publications.load(state, !!first);
      if (retry) {
        this.publications.invalidate(state.session.bookId);
        this.journal.emit({ type: 'runtime-change', sessionId: id });
      }
    }
  }
  private async checkHistoryOwnership() {
    if (!this.unreadableHistories.size) return;
    this.retryingHistoryReads ??= Promise.all(
      [...this.unreadableHistories].map((id) => this.loadHistory(id)),
    )
      .then(() => {})
      .finally(() => {
        this.retryingHistoryReads = undefined;
      });
    await this.retryingHistoryReads;
    if (this.unreadableHistories.size)
      throw new DiagnosticFailure('io_failure', '无法确认部分会话的归属，请检查会话文件后重试。', {
        feedback: { id: 'bookDeleteHistoryUnreadable' },
      });
  }
  async cleanMissingBookSessions(bookMissing: (bookId: string) => Promise<boolean>) {
    for (const { session } of this.states.values()) {
      if (session.missing !== true || !session.bookId || this.isDeletingTarget(session)) continue;
      try {
        const key = directoryKey(session.cwd);
        const epoch = this.targetEpochs.get(key);
        if (
          (await bookMissing(session.bookId)) &&
          !this.isDeletingTarget(session) &&
          this.targetEpochs.get(key) === epoch
        )
          await this.remove(session.id);
      } catch (error) {
        this.sessionTrace(session)('session.legacy_cleanup_failed', { reason: classified(error) });
      }
    }
  }
  private rememberReceipt(id: string, receipt: ToolReceipt) {
    const list = this.receipts.get(id) ?? [];
    list.push(receipt);
    if (list.length > recentReceiptLimit) list.shift();
    this.receipts.set(id, list);
    const completed = completedHumanization(receipt);
    if (completed) {
      const indexed = this.humanizations.get(id) ?? new Map<string, HumanizationStamp>();
      indexed.set(completed.id, completed);
      this.humanizations.set(id, indexed);
    }
  }
  private historyPath(id: string) {
    return join(this.directory, `${id}.jsonl`);
  }
  // Only create() may create a history file. Updates never resurrect one.
  private async append(view: SessionView, additions: Omit<StateEntry, 'session'> = {}) {
    const file = await open(this.historyPath(view.session.id), constants.O_WRONLY | constants.O_APPEND);
    try {
      await file.writeFile(`\n${JSON.stringify({ session: view.session, ...additions })}\n`, 'utf8');
    } finally {
      await file.close();
    }
  }
  private updateHistory<T>(id: string, task: () => Promise<T>) {
    const update = (this.historyUpdates.get(id) ?? Promise.resolve()).then(task);
    const settled = update.then(
      () => {},
      () => {},
    );
    this.historyUpdates.set(id, settled);
    void settled.then(() => {
      if (this.historyUpdates.get(id) === settled) this.historyUpdates.delete(id);
    });
    return update;
  }
  private changed(view: SessionView, operation: RuntimeOperation, previousChapter?: string) {
    this.publications.publish(view, operation, previousChapter);
    this.journal.emit({
      type: 'runtime-change',
      sessionId: view.session.id,
      bookId: view.session.bookId,
      kind: operation.kind,
      ...(operation.kind === 'line' && operation.title && { hasTitle: true }),
    });
  }
  project(query: RuntimeQuery): RuntimeProjection {
    return this.publications.read(query, this.states.values(), this.journal.cursor);
  }
  private sessionTrace(session: Session, report: ReportDiagnostic = this.diagnostic) {
    return diagnosticScope(safeReporter(report), {
      sessionRef: session.id,
      workspaceRef: session.bookId ?? directoryKey(session.cwd),
    });
  }
  private isDeletingTarget(target: Target) {
    return (
      this.unavailable.has(directoryKey(target.cwd)) ||
      (target.bookId !== undefined && this.deletingBooks.has(target.bookId))
    );
  }
  targetEpoch(target: Target) {
    if (this.isDeletingTarget(target))
      throw new DiagnosticFailure('unavailable', '工作区不可用', {
        feedback: { id: 'runWorkspaceUnavailable' },
      });
    return this.targetEpochs.get(directoryKey(target.cwd)) ?? 0;
  }
  async create(
    target: Target,
    label: string,
    report = this.diagnostic,
    validate?: () => Promise<unknown>,
  ): Promise<Session> {
    if (this.isDeletingTarget(target))
      throw new DiagnosticFailure('unavailable', '工作区不可用', {
        feedback: { id: 'runWorkspaceUnavailable' },
      });
    const session: Session = { ...target, id: randomUUID(), label, updated: new Date().toISOString() };
    const view: SessionView = { session, messages: [], streaming: '' };
    const creation = Promise.resolve().then(async () => {
      await validate?.();
      await writeFile(this.historyPath(session.id), `${JSON.stringify({ session })}\n`, {
        encoding: 'utf8',
        flag: 'wx',
      });
      this.states.set(session.id, view);
      this.sessionTrace(session, report)('session.created');
      this.changed(view, { kind: 'create', session });
      return structuredClone(session);
    });
    this.creating.set(creation, target);
    try {
      return await creation;
    } finally {
      this.creating.delete(creation);
    }
  }
  snapshot(bookId?: string | null): RuntimeView {
    return {
      cursor: this.journal.cursor,
      sessions: structuredClone(
        [...this.states.values()].filter(
          (view) =>
            bookId === undefined || (typeof bookId === 'string' && view.session.bookId === bookId),
        ),
      ),
    };
  }
  bookDialogues(bookId: string): { sessionId: string; messages: readonly ChatLine[] }[] {
    return [...this.states.values()]
      .filter(
        ({ session, messages }) =>
          session.bookId === bookId &&
          !session.missing &&
          messages.length > 0 &&
          !this.active.has(session.id) &&
          !this.deleting.has(session.id),
      )
      .sort((a, b) => a.session.updated.localeCompare(b.session.updated))
      .map(({ session, messages }) => ({ sessionId: session.id, messages }));
  }
  get(id: string): SessionView {
    const view = this.states.get(id);
    if (!view || this.deleting.has(id))
      throw new DiagnosticFailure('missing', '会话不存在或正在删除', {
        feedback: { id: 'runSessionMissing' },
      });
    return structuredClone(view);
  }
  sessionLabel(id: string) {
    return this.states.get(id)?.session.label;
  }
  attachment(sessionId: string, attachmentId: string): ChatAttachment | undefined {
    const view = this.states.get(sessionId);
    if (!view || this.deleting.has(sessionId)) return;
    for (const line of view.messages) {
      if (line.role !== 'user' || !Array.isArray(line.attachments)) continue;
      const match = line.attachments.find((item) => item?.id === attachmentId);
      if (match && typeof match.name === 'string' && typeof match.path === 'string') return match;
    }
  }
  reviewAccess(bookId: string, sessionId: string) {
    const state = this.states.get(sessionId);
    if (
      !state ||
      !bookId ||
      state.session.bookId !== bookId ||
      state.session.missing ||
      this.deleting.has(sessionId) ||
      this.isDeletingTarget(state.session)
    )
      throw new DiagnosticFailure('missing', '会话不存在或正在删除', {
        feedback: { id: 'runSessionMissing' },
      });
    return this.active.has(sessionId) ? state.run?.id : undefined;
  }
  mayOwnReview(bookId: string, sessionId: string) {
    return (
      this.states.get(sessionId)?.session.bookId === bookId || this.unreadableHistories.has(sessionId)
    );
  }
  start(
    id: string,
    prompt: string,
    operation: (ctx: RunContext) => Promise<void>,
    effort?: RunInfo['effort'],
    report = this.diagnostic,
    expectedEpoch?: number,
    attachments: ChatAttachment[] = [],
    thinkingOption?: RunInfo['thinkingOption'],
  ) {
    const view = this.states.get(id);
    if (!view || this.deleting.has(id))
      throw new DiagnosticFailure('missing', '会话不存在或正在删除', {
        feedback: { id: 'runSessionMissing' },
      });
    const key = directoryKey(view.session.cwd);
    if (
      view.session.missing ||
      this.isDeletingTarget(view.session) ||
      (expectedEpoch !== undefined && expectedEpoch !== this.targetEpoch(view.session))
    )
      throw new DiagnosticFailure('unavailable', '工作区不可用', {
        feedback: { id: 'runWorkspaceUnavailable' },
      });
    const uncertain = this.uncertain.get(id);
    if (uncertain) throw new FeedbackError(uncertain.reason, uncertain.feedback);
    if (this.active.has(id))
      throw new DiagnosticFailure('busy', '该会话已有任务在运行', {
        feedback: { id: 'runSessionBusy' },
      });
    const novel = !!view.session.bookId;
    if ([...this.active.values()].some((run) => run.directory === key && (!novel || !run.novel)))
      throw new DiagnosticFailure('busy', '该工作区已有任务在运行', {
        feedback: { id: 'runWorkspaceBusy' },
      });
    const saved = this.novelTasks.get(id);
    const continuation: NovelContinuation | undefined = saved && {
      task: structuredClone(saved),
      originalDirection: view.messages[saved.originalLine].text,
      amendedDirection:
        saved.amendmentLine === undefined ? undefined : view.messages[saved.amendmentLine].text,
    };
    const local = view.run?.progress?.local;
    const previousLocalWork =
      view.session.bookId && local?.remaining?.length ? structuredClone(local) : undefined;
    let run: RunInfo = {
      id: randomUUID(),
      status: 'running',
      effort,
      ...(thinkingOption && { thinkingOption }),
    };
    const trace = diagnosticScope(this.sessionTrace(view.session, report), { runId: run.id });
    const started = performance.now();
    let reason = 'complete';
    let stagedEdit: { plan: EditPlan; basis: EditBasis } | undefined;
    let authorLine: number | undefined;
    const cancel = new AbortController();
    const chapterDrafts = view.session.bookId
      ? chapterCheckpoints(this.directory, id, view.session.bookId, cancel.signal)
      : undefined;
    const publishedDrafts = new Map<
      string,
      { chapterId: string; mode: DraftMode; revision: string; whole?: boolean }
    >();
    const clearPublishedDrafts = async (receipt?: ToolReceipt) => {
      for (const [key, draft] of publishedDrafts) {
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
          await chapterDrafts?.remove(draft.chapterId, draft.mode);
          publishedDrafts.delete(key);
        } catch {
          // The publish intent remains usable if cleanup fails.
        }
      }
    };
    const pushLine = async (line: ChatLine) => {
      if (view.run !== run || run.status !== 'running') return;
      const firstTitle =
        line.role === 'user' && !this.publications.hasAuthorMessage(id) ? authorTitle(line.text) : '';
      if (firstTitle) {
        const session = { ...view.session, label: firstTitle };
        await this.append({ ...view, session }, { line });
        view.session = session;
      } else await this.append(view, { line });
      view.messages.push(line);
      if (line.role === 'assistant') view.streaming = '';
      this.changed(view, {
        kind: 'line',
        title: firstTitle || undefined,
        message: { index: view.messages.length - 1, line },
      });
    };
    view.run = run;
    view.streaming = '';
    view.session = { ...view.session, updated: new Date().toISOString() };
    const publishRun = (final?: ChatLine) =>
      this.changed(view, {
        kind: 'run',
        run: conversationRun(run),
        session: view.session,
        hasAuthorMessage: this.publications.hasAuthorMessage(id),
        ...(final && { final: { index: view.messages.length - 1, line: final } }),
      });
    const active: Active = { controller: cancel, settled: Promise.resolve(), directory: key, novel };
    this.active.set(id, active);
    trace('run.started', { effort, thinkingOption });
    active.settled = (async () => {
      try {
        await this.append(view, { run: { ...run } });
        if (prompt) {
          await pushLine({ role: 'user', text: prompt, ...(attachments.length && { attachments }) });
          authorLine = view.messages.length - 1;
        }
        cancel.signal.throwIfAborted();
        await operation({
          id: run.id,
          diagnostic: trace,
          signal: cancel.signal,
          session: structuredClone(view.session),
          authorLine,
          chapterDrafts,
          chapterDraftPublished: (chapterId, mode, revision, whole) => {
            if (chapterDrafts)
              publishedDrafts.set(`${chapterId}/${mode}`, { chapterId, mode, revision, whole });
          },
          humanization: (chapterId) => this.humanizations.get(id)?.get(chapterId),
          bookWorkNote: structuredClone(this.bookWorkNotes.get(id)),
          saveBookWorkNote: async (value) => {
            cancel.signal.throwIfAborted();
            const note = view.session.bookId && readBookWorkNote(value, view.messages);
            if (!note || note.authorLine !== authorLine)
              throw new DiagnosticFailure('invalid_arguments', '无法保存当前作品的工作笔记。');
            await this.append(view, { bookWorkNote: note });
            this.bookWorkNotes.set(id, note);
          },
          continuation,
          previousLocalWork,
          bookEdit: structuredClone(this.bookEdits.get(id)),
          stageEditProposal: (value, proposedBasis) => {
            cancel.signal.throwIfAborted();
            const draft = readEditPlan(value);
            const basis = draft && readEditBasis(proposedBasis, draft);
            if (!draft || !basis || !view.session.bookId || authorLine === undefined)
              throw new DiagnosticFailure('invalid_options', '无法记录不完整或未绑定作品的方案', {
                feedback: { id: 'runPlanInvalid' },
              });
            stagedEdit = structuredClone({ plan: draft, basis });
          },
          recordEditCommit: async (proposalId, value) => {
            const edit = this.bookEdits.get(id);
            const commit =
              edit && proposalId === edit.proposal.id && readEditCommit(value, edit.proposal.plan);
            if (!commit || !edit)
              throw new DiagnosticFailure('io_failure', '无法保存此方案的实际提交回执', {
                feedback: { id: 'runPlanReceiptSaveFailed' },
              });
            await this.append(view, { editCommit: { proposalId, commit } });
            edit.commits.push(commit);
          },
          history: {
            lines: view.messages.slice(0, prompt ? -1 : undefined),
            checkpoint: this.checkpoints.get(id),
            receipts: [...(this.receipts.get(id) ?? [])],
            save: async (value) => {
              cancel.signal.throwIfAborted();
              const old = this.checkpoints.get(id)?.through ?? 0;
              const checkpoint = readCheckpoint(value, view.messages.length - Number(!!prompt));
              if (!checkpoint || checkpoint.through <= old)
                throw new DiagnosticFailure('context_limit', '无法保存会话压缩检查点', {
                  feedback: { id: 'runCompactionSaveFailed' },
                });
              await this.append(view, { compaction: checkpoint });
              this.checkpoints.set(id, checkpoint);
            },
          },
          recordTool: async (value) => {
            const receipt = readReceipt(value);
            if (!receipt || receipt.runId !== run.id)
              throw new DiagnosticFailure('io_failure', '无法保存工具执行回执', {
                feedback: { id: 'runToolReceiptSaveFailed' },
              });
            await this.append(view, { toolReceipt: receipt });
            this.rememberReceipt(id, receipt);
            await clearPublishedDrafts(receipt);
          },
          saveNovelTask: async (value) => {
            cancel.signal.throwIfAborted();
            const saved = value && readNovelTask(value, view.messages);
            if (!view.session.bookId || (value && !saved))
              throw new DiagnosticFailure('novel_goal_conflict', '无法保存当前小说的续接信息', {
                feedback: { id: 'runNovelGoalSaveFailed' },
              });
            await this.append(view, { novelTask: saved || null, run: { ...run, preview: undefined } });
            if (saved) this.novelTasks.set(id, saved);
            else this.novelTasks.delete(id);
          },
          line: pushLine,
          uncertainStop: (reason, feedback) => {
            this.uncertain.set(id, { reason, feedback });
            cancel.abort();
          },
          text: (delta) => {
            if (!cancel.signal.aborted && run.status === 'running') {
              const offset = view.streaming.length;
              view.streaming += delta;
              this.changed(view, { kind: 'stream', offset, text: delta });
            }
          },
          resetText: () => {
            if (run.status !== 'running') return;
            const offset = view.streaming.length;
            view.streaming = '';
            this.changed(view, { kind: 'stream', offset, text: null });
          },
          preview: (value) => {
            if (run.status === 'running' && (!cancel.signal.aborted || !value)) {
              const before = run.preview?.bookId === view.session.bookId ? run.preview : undefined;
              run.preview = value && { ...value };
              const after = run.preview?.bookId === view.session.bookId ? run.preview : undefined;
              this.changed(view, previewOperation(before, after), before?.chapterId);
            }
          },
          taskOutcome: (value) => {
            if (run.status !== 'running') return;
            run.taskOutcome = value;
            this.changed(view, { kind: 'activity', run: conversationRun(run) });
          },
          progress: (value) => {
            if (run.status !== 'running') return;
            run.progress = structuredClone(value);
            this.changed(view, { kind: 'activity', run: conversationRun(run) });
          },
        });
        // Keep all readers on the last published state until the terminal append settles.
        run = { ...run, status: cancel.signal.aborted ? 'cancelled' : 'completed' };
      } catch (e) {
        run = { ...run, status: cancel.signal.aborted ? 'cancelled' : 'failed' };
        reason = classified(e, cancel.signal);
        if (!cancel.signal.aborted) {
          run.error = e instanceof Error ? e.message : String(e);
          run.errorFeedback = feedbackOf(e);
        }
      } finally {
        if (run.status === 'cancelled') reason = 'cancelled';
        if (active.exiting) {
          reason = 'application_exit';
          run.status = 'interrupted';
          run.error = '应用退出，本轮未完成';
          run.errorFeedback = { id: 'runExitedIncomplete' };
        }
        const uncertain = this.uncertain.get(id);
        if (uncertain) {
          reason = 'termination_uncertain';
          run.status = 'failed';
          run.error = uncertain.reason;
          run.errorFeedback = uncertain.feedback;
        }
        if (run.taskOutcome && (run.status === 'cancelled' || run.status === 'interrupted'))
          run.taskOutcome = run.status;
        run.preview = undefined;
        let final: ChatLine | undefined;
        try {
          if (
            run.status === 'completed' &&
            stagedEdit &&
            view.session.bookId &&
            authorLine !== undefined
          ) {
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
            await this.append(view, { run: { ...run }, line, editProposal: proposal });
            final = line;
            this.bookEdits.set(id, { proposal, commits: [] });
          } else await this.append(view, { run: { ...run } });
          if (run.status === 'completed') await clearPublishedDrafts();
        } catch {
          run.status = 'failed';
          run.error = '无法保存会话状态';
          run.errorFeedback = { id: 'runStateSaveFailed' };
          reason = 'io_failure';
        }
        trace('run.finished', {
          outcome: run.status === 'completed' ? 'ok' : run.status,
          reason,
          elapsedMs: elapsed(started),
        });
        view.run = run;
        view.streaming = '';
        if (final) view.messages.push(final);
        this.active.delete(id);
        publishRun(final);
      }
    })();
    publishRun();
    return { runId: run.id };
  }
  async wait(id: string) {
    await this.active.get(id)?.settled;
  }
  async stop(id: string, report = this.diagnostic, stopReason = 'user') {
    const running = this.active.get(id),
      state = this.states.get(id);
    const trace = state
      ? diagnosticScope(this.sessionTrace(state.session, report), { runId: state.run?.id })
      : safeReporter(report);
    const started = performance.now();
    trace('run.stop_requested', { reason: stopReason });
    if (running) {
      running.controller.abort();
      if (state?.run?.preview) {
        const { chapterId } = state.run.preview;
        state.run.preview = undefined;
        this.changed(state, { kind: 'preview', value: null }, chapterId);
      }
      await running.settled;
    }
    const uncertain = this.uncertain.get(id);
    trace('run.stop_finished', {
      outcome: uncertain ? 'failed' : running ? 'ok' : 'skipped',
      reason: uncertain ? 'termination_uncertain' : stopReason,
      elapsedMs: elapsed(started),
    });
    if (uncertain)
      throw new DiagnosticFailure('termination_uncertain', uncertain.reason, {
        feedback: uncertain.feedback,
      });
  }
  async remove(id: string, report = this.diagnostic) {
    const pending = this.deleting.get(id);
    if (pending) return pending;
    const state = this.states.get(id);
    if (!state) return;
    const deletion = Promise.resolve().then(async () => {
      await this.removal?.cancelDecisions(id);
      await this.stop(id, report);
      await this.updateHistory(id, async () => {
        await this.removal?.clearReviews(id);
        await this.removal?.clearArtifacts?.(id);
        await clearChapterCheckpoints(this.directory, id);
        await unlink(this.historyPath(id)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
        this.states.delete(id);
        this.novelTasks.delete(id);
        this.bookWorkNotes.delete(id);
        this.bookEdits.delete(id);
        this.checkpoints.delete(id);
        this.receipts.delete(id);
        this.humanizations.delete(id);
        this.sessionTrace(state.session, report)('session.deleted');
        this.uncertain.delete(id);
        this.changed(state, { kind: 'remove' });
      });
    });
    this.deleting.set(id, deletion);
    try {
      await deletion;
    } finally {
      this.deleting.delete(id);
    }
  }
  async withStoppedTarget(
    target: Target & { bookId: string },
    operation: (sessions: SessionView[]) => Promise<void>,
    report = this.diagnostic,
    prepare?: () => Promise<void>,
  ) {
    const { bookId, cwd } = target;
    const key = directoryKey(cwd);
    if (this.isDeletingTarget(target))
      throw new FeedbackError('工作区正在处理', { id: 'runWorkspaceDeleting' });
    this.unavailable.add(key);
    this.deletingBooks.add(bookId);
    this.targetEpochs.set(key, (this.targetEpochs.get(key) ?? 0) + 1);
    const affected = (session: Target) => session.bookId === bookId || directoryKey(session.cwd) === key;
    try {
      await prepare?.();
      const pending = [...this.creating]
        .filter(([, session]) => affected(session))
        .map(([promise]) => promise);
      await Promise.allSettled(pending);
      const sessions = [...this.states.values()].filter(({ session }) => affected(session));
      const stops = await Promise.allSettled(
        sessions.map(({ session }) => this.stop(session.id, report, 'unavailable')),
      );
      const stopFailure = stops.find((result) => result.status === 'rejected');
      if (stopFailure) throw stopFailure.reason;
      await operation(sessions);
    } finally {
      this.unavailable.delete(key);
      this.deletingBooks.delete(bookId);
    }
  }
  async removeTarget(
    target: Target & { bookId: string },
    remove: () => Promise<void>,
    report = this.diagnostic,
    persistence?: {
      prepare: () => Promise<void>;
      clearArtifacts?: () => Promise<void>;
      complete: () => Promise<void>;
    },
  ) {
    const { bookId } = target;
    await this.withStoppedTarget(
      target,
      async (sessions) => {
        const linked = sessions.filter(({ session }) => session.bookId === bookId);
        const removals = await Promise.allSettled(
          linked.map(({ session }) => this.remove(session.id, report)),
        );
        const deleted = removals.filter((result) => result.status === 'fulfilled').length;
        const removalFailure = removals.find((result) => result.status === 'rejected');
        if (removalFailure) {
          throw new DiagnosticFailure(
            classified(removalFailure.reason),
            `部分会话未能删除。已删除 ${deleted} 个会话，清理未完成。`,
            {
              cause: removalFailure.reason,
              feedback: { id: 'bookDeleteSessionsFailed', params: { deleted } },
            },
          );
        }
        try {
          await remove();
        } catch (error) {
          throw new DiagnosticFailure(
            classified(error),
            `作品目录删除失败。已删除 ${deleted} 个会话。`,
            {
              cause: error,
              feedback: { id: 'bookDeleteDirectoryFailed', params: { deleted } },
            },
          );
        }

        try {
          await persistence?.clearArtifacts?.();
        } catch (error) {
          throw new DiagnosticFailure(
            classified(error),
            `作品目录已清理，关联状态清理失败。已删除 ${deleted} 个会话。`,
            {
              cause: error,
              feedback: { id: 'bookDeleteArtifactsFailed', params: { deleted } },
            },
          );
        }

        const marked = await Promise.allSettled(
          sessions
            .filter(({ session }) => !session.bookId)
            .map((state) => {
              const id = state.session.id;
              return this.updateHistory(id, async () => {
                if (this.states.get(id) !== state) return;
                state.session.missing = true;
                this.sessionTrace(state.session, report)('session.workspace_unavailable');
                try {
                  await this.append(state);
                } finally {
                  this.journal.emit({ type: 'runtime-change', sessionId: id });
                }
              });
            }),
        );
        const failure = marked.find((result) => result.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
        await persistence?.complete();
      },
      report,
      async () => {
        await persistence?.prepare();
        await this.checkHistoryOwnership();
      },
    );
  }
  async stopAll() {
    for (const active of this.active.values()) active.exiting = true;
    await Promise.allSettled(
      [...this.active.keys()].map((id) => this.stop(id, this.diagnostic, 'application_exit')),
    );
  }
}
