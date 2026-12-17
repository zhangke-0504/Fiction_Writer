import { lstat, open, readdir, realpath, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { LibraryView } from '../shared/contracts.js';
import type { DiagnosticFeedback } from '../shared/feedback.js';
import { noDiagnostic, type ReportDiagnostic } from '../shared/diagnostics.js';
import { directoryKey, type RunManager } from './agent/runs.js';
import { classified, DiagnosticFailure } from './diagnostics/trace.js';
import { isId } from './documents.js';
import { FeedbackError, feedbackOf } from './feedback.js';
import type { WorkspaceService } from './workspace.js';

const suffix = '.pending';
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
type Source = 'personal' | 'trash';
type PendingDeletion = { source: Source; bookId: string };
type Action = 'move' | 'restore' | Source;
const alreadyPending = () => new FeedbackError('作品已有待清理记录', { id: 'bookTrashPending' });

export class BookDeletions {
  private readonly directory: string;
  private readonly active = new Map<string, { action: Action; promise: Promise<void> }>();
  private readonly completed = new Set<string>();
  // Unlike trash entries, legacy removals still live under the ordinary library root.
  private readonly pendingPersonal = new Set<string>();
  private revision = 0;
  private readonly issues = new Map<string, DiagnosticFeedback>();

  constructor(
    stateRoot: string,
    private readonly workspace: WorkspaceService,
    private readonly runs: RunManager,
    private readonly changed: (bookId?: string, report?: ReportDiagnostic) => void,
    private readonly diagnostic: ReportDiagnostic = noDiagnostic,
    private readonly clearReviews?: (bookId: string) => Promise<void>,
    private readonly drainReviews?: (bookId: string) => Promise<void>,
  ) {
    this.directory = join(stateRoot, 'pending-book-deletions');
  }

  private async recordDirectory(source: Source, create = false) {
    if (source === 'trash') return this.workspace.trashStateDirectory('pending', create);
    try {
      if (!(await lstat(this.directory)).isDirectory()) throw new Error('Invalid pending directory');
      return this.directory;
    } catch (error) {
      if (absent(error)) return undefined;
      throw error;
    }
  }

  private async hasRecord(path: string) {
    try {
      const entry = await lstat(path);
      if (!entry.isFile() || entry.size !== 0 || basename(await realpath(path)) !== basename(path))
        throw new Error('Invalid pending book deletion record');
      return true;
    } catch (error) {
      if (absent(error)) return false;
      throw error;
    }
  }

  private async recordPath(bookId: string, source: Source) {
    const directory = await this.recordDirectory(source);
    return directory && join(directory, bookId + suffix);
  }

  private async pending(bookId: string, source: Source) {
    const record = await this.recordPath(bookId, source);
    return !!record && (await this.hasRecord(record));
  }

  private async operate(bookId: string, action: Action, run: (cwd: string) => Promise<void>) {
    const cwd = this.workspace.bookRoot(bookId);
    const key = directoryKey(cwd);
    const active = this.active.get(key);
    if (active) {
      if (active.action === action) return active.promise;
      throw alreadyPending();
    }
    const promise = run(cwd);
    this.active.set(key, { action, promise });
    try {
      await promise;
    } finally {
      this.active.delete(key);
    }
  }

  move(bookId: string, report = this.diagnostic) {
    return this.operate(bookId, 'move', (cwd) =>
      this.runs.withStoppedTarget(
        { bookId, cwd },
        async () => {
          await this.drainReviews?.(bookId);
          await this.changeLocation(
            bookId,
            () => this.workspace.moveBookToTrash(bookId),
            'bookTrashMoveFailed',
            report,
          );
        },
        report,
        async () => {
          if ((await this.pending(bookId, 'personal')) || (await this.pending(bookId, 'trash')))
            throw alreadyPending();
        },
      ),
    );
  }

  restore(bookId: string, report = this.diagnostic) {
    return this.operate(bookId, 'restore', async (cwd) =>
      this.runs.withStoppedTarget(
        { bookId, cwd },
        async () => {
          await this.changeLocation(
            bookId,
            () => this.workspace.restoreTrashedBook(bookId),
            'bookTrashRestoreFailed',
            report,
          );
        },
        report,
        async () => {
          if ((await this.pending(bookId, 'personal')) || (await this.pending(bookId, 'trash')))
            throw alreadyPending();
        },
      ),
    );
  }

  private async changeLocation(
    bookId: string,
    action: () => Promise<void>,
    fallback: 'bookTrashMoveFailed' | 'bookTrashRestoreFailed',
    report: ReportDiagnostic,
  ) {
    try {
      await action();
    } catch (error) {
      throw new DiagnosticFailure(classified(error), '无法移动作品目录。', {
        cause: error,
        feedback: feedbackOf(error) ?? { id: fallback },
      });
    }
    this.notify(bookId, report);
  }

  purge(bookId: string, report = this.diagnostic) {
    return this.remove(bookId, 'trash', report);
  }

  private remove(bookId: string, source: Source, report: ReportDiagnostic, recovering = false) {
    return this.operate(bookId, source, async (cwd) => {
      const target = { bookId, cwd: source === 'trash' ? this.workspace.trashBookRoot(bookId) : cwd };
      let record: string | undefined;
      try {
        await this.runs.removeTarget(
          target,
          async () => {
            const missing =
              source === 'trash'
                ? await this.workspace.trashDirectoryMissing(bookId)
                : await this.workspace.bookDirectoryMissing(bookId);
            if (!missing) await this.workspace.deleteBook(bookId, report, source);
          },
          report,
          {
            prepare: async () => {
              record = await this.prepare(bookId, source, recovering);
              if (source === 'trash') this.notify(bookId, report);
            },
            clearArtifacts: async () => {
              await this.clearReviews?.(bookId);
              if (source === 'trash') await this.workspace.clearTrashMetadata(bookId);
            },
            complete: () => this.complete(record!),
          },
        );
        this.completed.add(bookId);
        if (source === 'personal') this.pendingPersonal.delete(directoryKey(bookId));
        this.issues.delete(bookId);
        this.notify(bookId, report);
      } catch (error) {
        if (record || recovering) this.reportFailure(bookId, error);
        throw error;
      }
    });
  }

  private async prepare(bookId: string, source: Source, recovering: boolean) {
    let record: string | undefined, pending: boolean;
    try {
      record = await this.recordPath(bookId, source);
      pending = !!record && (await this.hasRecord(record));
      if (recovering && !pending) throw new Error('Pending book deletion record disappeared');
      if (await this.pending(bookId, source === 'trash' ? 'personal' : 'trash')) throw alreadyPending();
    } catch (error) {
      if (error instanceof FeedbackError) throw error;
      throw new DiagnosticFailure(classified(error), '无法读取待删记录。', {
        cause: error,
        feedback: { id: 'bookDeleteRecordReadFailed' },
      });
    }
    if (source === 'personal') {
      // Never let a pre-upgrade record clean a recycled work or its history.
      if (!(await this.workspace.trashDirectoryMissing(bookId))) throw alreadyPending();
      if (!(await this.workspace.bookDirectoryMissing(bookId))) {
        const canonical = await this.workspace.checkedRoot(bookId);
        if (basename(canonical) !== bookId)
          throw new FeedbackError('无效作品 ID', { id: 'bookInvalidId' });
      }
    } else if (!pending || !(await this.workspace.trashDirectoryMissing(bookId))) {
      try {
        await this.workspace.checkedTrashBook(bookId);
      } catch (error) {
        if (absent(error) || (await this.workspace.trashDirectoryMissing(bookId)))
          throw new FeedbackError('作品不在回收站', { id: 'bookTrashNotFound' });
        throw error;
      }
    }
    if (pending) return record!;
    try {
      const directory = await this.recordDirectory(source, true);
      if (!directory) throw new Error('Missing pending book deletion directory');
      const path = join(directory, bookId + suffix);
      // The empty entry's filename is the record. Exclusive creation is its commit point.
      const handle = await open(path, 'wx');
      await handle.close();
      return path;
    } catch (error) {
      throw new DiagnosticFailure(classified(error), '无法保存待删记录，删除未开始。', {
        cause: error,
        feedback: { id: 'bookDeleteRecordWriteFailed' },
      });
    }
  }

  private async complete(record: string) {
    try {
      await unlink(record);
    } catch (error) {
      if (absent(error)) return;
      throw new DiagnosticFailure(classified(error), '作品和会话已删除，但待删记录尚未清理。', {
        cause: error,
        feedback: { id: 'bookDeleteRecordClearFailed' },
      });
    }
  }

  private async listPending(source: Source, onInvalid: () => void) {
    const dir = await this.recordDirectory(source);
    const ids = new Set<string>();
    if (dir)
      for (const name of await readdir(dir)) {
        if (!name.endsWith(suffix)) continue;
        const bookId = name.slice(0, -suffix.length);
        if (!isId(bookId)) onInvalid();
        else ids.add(bookId);
      }
    return ids;
  }

  /** Identify both sources before opening the library. Removal itself requires recovered owners. */
  async identify() {
    const records: PendingDeletion[] = [];
    for (const source of ['personal', 'trash'] as const) {
      try {
        for (const bookId of await this.listPending(source, () =>
          this.reportFailure(undefined, new Error('Invalid pending book deletion record')),
        )) {
          if (source === 'personal') this.pendingPersonal.add(directoryKey(bookId));
          records.push({ source, bookId });
        }
      } catch (error) {
        this.reportFailure(undefined, error);
      }
    }
    return records;
  }

  async resume(records?: PendingDeletion[]) {
    for (const { source, bookId } of records ?? (await this.identify()))
      void this.remove(bookId, source, this.diagnostic, true).catch(() => {});
  }

  async settle() {
    await Promise.allSettled([...this.active.values()].map(({ promise }) => promise));
  }

  pendingPersonalRemoval(bookId: string) {
    return this.pendingPersonal.size > 0 && this.pendingPersonal.has(directoryKey(bookId));
  }

  async confirmedMissing(bookId: string) {
    return (
      isId(bookId) &&
      (await this.workspace.bookDirectoryMissing(bookId)) &&
      (await this.workspace.trashDirectoryMissing(bookId)) &&
      !(await this.pending(bookId, 'trash')) &&
      !(await this.pending(bookId, 'personal'))
    );
  }

  private reportFailure(bookId: string | undefined, error: unknown) {
    const scope = bookId ?? 'book deletion';
    this.diagnostic('workspace.book_deletion_recovery_failed', {
      workspaceRef: bookId,
      reason: classified(error),
    });
    this.issues.set(scope, {
      scope,
      feedback: feedbackOf(error) ?? { id: 'bookDeleteRecoveryFailed' },
    });
    this.notify(bookId);
  }

  private notify(bookId?: string, report?: ReportDiagnostic) {
    this.revision++;
    this.changed(bookId, report);
  }

  async libraryView(signal?: AbortSignal, reconcile = false): Promise<LibraryView> {
    // A scan spanning a directory move can otherwise show both locations or neither.
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      const revision = this.revision;
      const view = await this.readLibraryView(signal, reconcile);
      signal?.throwIfAborted();
      if (this.revision === revision || attempt === 2) return view;
    }
  }

  private async readLibraryView(signal?: AbortSignal, reconcile = false): Promise<LibraryView> {
    const view = await this.workspace.listBooks(signal, reconcile);
    signal?.throwIfAborted();
    if (this.pendingPersonal.size)
      view.books = view.books.filter(({ id }) => !this.pendingPersonalRemoval(id));
    let pending = new Set<string>();
    const issues = [...this.issues.values()];
    const reportInvalid = () =>
      issues.push({ scope: '.trash', feedback: { id: 'bookDeleteRecordReadFailed' } });
    try {
      pending = await this.listPending('trash', reportInvalid);
    } catch {
      reportInvalid();
    }
    const trash = await this.workspace.listTrashedBooks(pending, signal);
    view.trash = trash.books;
    if (this.completed.size) view.completedBookDeletions = [...this.completed];
    if (trash.diagnostics.length || issues.length) {
      view.diagnosticFeedback ??= view.diagnostics.map(() => null);
      view.diagnostics.push(...trash.diagnostics, ...issues.map((issue) => issue.scope));
      view.diagnosticFeedback.push(...(trash.diagnosticFeedback ?? []), ...issues);
    }
    return view;
  }
}
