import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { SessionRepository } from './session-repository.js';
import { directoryKey, type SessionExecutionState } from './session-state.js';
import type {
  ChatAttachment,
  ChatLine,
  RunInfo,
  RuntimeOperation,
  RuntimeProjection,
  RuntimeQuery,
  RuntimeView,
  Session,
  SessionView,
  Target,
} from '../../shared/contracts.js';
import { RuntimePublications } from './runtime-publications.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { FeedbackError } from '../feedback.js';
import { Journal } from '../journal.js';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';

import { clearChapterCheckpoints } from './chapter-checkpoint.js';
import { RunLifecycle, authorTitle, type RunContext } from './run-lifecycle.js';
export type { RunContext } from './run-lifecycle.js';

interface SessionRemoval {
  cancelDecisions: (sessionId: string) => Promise<void>;
  clearReviews: (sessionId: string) => Promise<void>;
  clearArtifacts?: (sessionId: string) => Promise<void>;
}
export { directoryKey };
export class RunManager {
  private readonly states = new Map<string, SessionExecutionState>();
  private readonly repository: SessionRepository;
  private readonly publications = new RuntimePublications();
  private readonly active = new Map<string, RunLifecycle>();
  private readonly deleting = new Map<string, Promise<void>>();
  private readonly uncertain = new Map<string, { reason: string; feedback?: FeedbackMessage }>();
  private readonly unavailable = new Set<string>();
  private readonly deletingBooks = new Set<string>();
  private readonly targetEpochs = new Map<string, number>();
  private readonly creating = new Map<Promise<Session>, Target>();
  private resolveBookRoot?: (bookId: string) => string;
  readonly directory: string;
  constructor(
    root: string,
    private readonly journal: Journal,
    private readonly diagnostic: ReportDiagnostic = noDiagnostic,
    private readonly removal?: SessionRemoval,
  ) {
    this.directory = join(root, 'sessions');
    this.diagnostic = safeReporter(diagnostic);
    this.repository = new SessionRepository(this.directory, this.diagnostic, (record, retry) =>
      this.restore(record, retry),
    );
  }
  async init(resolveBookRoot?: (bookId: string) => string, signal?: AbortSignal) {
    this.resolveBookRoot = resolveBookRoot;
    await this.repository.init(signal);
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
  private *views() {
    for (const record of this.states.values()) yield record.view;
  }
  private restore(record: SessionExecutionState, retry: boolean) {
    const state = record.view;
    const id = state.session.id;
    if (this.states.has(id) || this.deleting.has(id)) return;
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
    this.states.set(id, record);
    this.publications.load(state, !!first);
    if (retry) {
      this.publications.invalidate(state.session.bookId);
      this.journal.emit({ type: 'runtime-change', sessionId: id });
    }
  }
  async cleanMissingBookSessions(bookMissing: (bookId: string) => Promise<boolean>) {
    for (const { session } of this.views()) {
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
    return this.publications.read(query, this.views(), this.journal.cursor);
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
    const creation = Promise.resolve().then(async () => {
      await validate?.();
      const record = await this.repository.create(session);
      this.states.set(session.id, record);
      const { view } = record;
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
        [...this.views()].filter(
          (view) =>
            bookId === undefined || (typeof bookId === 'string' && view.session.bookId === bookId),
        ),
      ),
    };
  }
  bookDialogues(bookId: string): { sessionId: string; messages: readonly ChatLine[] }[] {
    return [...this.views()]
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
    const view = this.states.get(id)?.view;
    if (!view || this.deleting.has(id))
      throw new DiagnosticFailure('missing', '会话不存在或正在删除', {
        feedback: { id: 'runSessionMissing' },
      });
    return structuredClone(view);
  }
  sessionLabel(id: string) {
    return this.states.get(id)?.view.session.label;
  }
  attachment(sessionId: string, attachmentId: string): ChatAttachment | undefined {
    const view = this.states.get(sessionId)?.view;
    if (!view || this.deleting.has(sessionId)) return;
    for (const line of view.messages) {
      if (line.role !== 'user' || !Array.isArray(line.attachments)) continue;
      const match = line.attachments.find((item) => item?.id === attachmentId);
      if (match && typeof match.name === 'string' && typeof match.path === 'string') return match;
    }
  }
  reviewAccess(bookId: string, sessionId: string) {
    const state = this.states.get(sessionId)?.view;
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
      this.states.get(sessionId)?.view.session.bookId === bookId ||
      this.repository.unknownOwner(sessionId)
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
    const record = this.states.get(id);
    if (!record || this.deleting.has(id))
      throw new DiagnosticFailure('missing', '会话不存在或正在删除', {
        feedback: { id: 'runSessionMissing' },
      });
    const { view } = record;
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
    const active: RunLifecycle = new RunLifecycle(
      key,
      record,
      this.repository,
      this.sessionTrace(view.session, report),
      {
        hasAuthorMessage: () => this.publications.hasAuthorMessage(id),
        publish: (operation, previousChapter) => this.changed(view, operation, previousChapter),
        block: (failure) => this.uncertain.set(id, failure),
        release: () => {
          if (this.active.get(id) === active) this.active.delete(id);
        },
      },
      effort,
      thinkingOption,
    );
    this.active.set(id, active);
    return active.start(prompt, attachments, operation);
  }
  async wait(id: string) {
    await this.active.get(id)?.settled;
  }
  async stop(id: string, report = this.diagnostic, stopReason = 'user') {
    const running = this.active.get(id),
      state = this.states.get(id)?.view;
    const trace = state
      ? diagnosticScope(this.sessionTrace(state.session, report), { runId: state.run?.id })
      : safeReporter(report);
    const started = performance.now();
    trace('run.stop_requested', { reason: stopReason });
    if (running) await running.stop();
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
    const state = this.states.get(id)?.view;
    if (!state) return;
    const deletion = Promise.resolve().then(async () => {
      await this.removal?.cancelDecisions(id);
      await this.stop(id, report);
      await this.repository.updateHistory(id, async () => {
        await this.removal?.clearReviews(id);
        await this.removal?.clearArtifacts?.(id);
        await clearChapterCheckpoints(this.directory, id);
        await this.repository.remove(id);
        this.states.delete(id);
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
      const sessions = [...this.views()].filter(({ session }) => affected(session));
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
              return this.repository.updateHistory(id, async () => {
                if (this.states.get(id)?.view !== state) return;
                state.session.missing = true;
                this.sessionTrace(state.session, report)('session.workspace_unavailable');
                try {
                  await this.repository.append({ session: state.session });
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
        await this.repository.checkHistoryOwnership();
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
