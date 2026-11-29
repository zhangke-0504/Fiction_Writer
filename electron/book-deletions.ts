import { lstat, mkdir, open, readdir, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { LibraryView } from '../shared/contracts.js';
import type { DiagnosticFeedback } from '../shared/feedback.js';
import { noDiagnostic, type ReportDiagnostic } from '../shared/diagnostics.js';
import type { RunManager } from './agent/runs.js';
import { classified, DiagnosticFailure } from './diagnostics/trace.js';
import { isId } from './documents.js';
import { FeedbackError, feedbackOf } from './feedback.js';
import type { WorkspaceService } from './workspace.js';

const suffix = '.pending';
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

export class BookDeletions {
  readonly directory: string;
  private readonly active = new Map<string, Promise<void>>();
  private readonly completed = new Set<string>();
  private readonly issues = new Map<string, DiagnosticFeedback>();

  constructor(
    stateRoot: string,
    private readonly workspace: WorkspaceService,
    private readonly runs: RunManager,
    private readonly changed: (bookId?: string) => void,
    private readonly diagnostic: ReportDiagnostic = noDiagnostic,
    private readonly clearReviews?: (bookId: string) => Promise<void>,
  ) {
    this.directory = join(stateRoot, 'pending-book-deletions');
  }

  private async hasDirectory() {
    try {
      if (!(await lstat(this.directory)).isDirectory())
        throw new Error('Invalid pending book deletions directory');
      return true;
    } catch (error) {
      if (absent(error)) return false;
      throw error;
    }
  }

  private async hasRecord(path: string) {
    if (!(await this.hasDirectory())) return false;
    try {
      const entry = await lstat(path);
      if (!entry.isFile() || entry.size !== 0) throw new Error('Invalid pending book deletion record');
      return true;
    } catch (error) {
      if (absent(error)) return false;
      throw error;
    }
  }

  async remove(bookId: string, report = this.diagnostic, recovering = false) {
    const cwd = this.workspace.bookRoot(bookId);
    const active = this.active.get(bookId);
    if (active) return active;
    const record = join(this.directory, bookId + suffix);
    const deletion = this.runs.removeTarget(
      { bookId, cwd },
      async () => {
        if (!(await this.workspace.bookDirectoryMissing(bookId)))
          await this.workspace.deleteBook(bookId, report);
        await this.clearReviews?.(bookId);
      },
      report,
      {
        prepare: () => this.prepare(bookId, record, recovering),
        complete: () => this.complete(record),
      },
    );
    this.active.set(bookId, deletion);
    try {
      await deletion;
      if (recovering) this.completed.add(bookId);
      if (this.issues.delete(bookId) || recovering) this.changed(bookId);
    } finally {
      this.active.delete(bookId);
    }
  }

  private async prepare(bookId: string, record: string, recovering: boolean) {
    let pending: boolean;
    try {
      pending = await this.hasRecord(record);
      if (recovering && !pending) throw new Error('Pending book deletion record disappeared');
    } catch (error) {
      throw new DiagnosticFailure(classified(error), '无法读取待删记录。', {
        cause: error,
        feedback: { id: 'bookDeleteRecordReadFailed' },
      });
    }
    if (!pending || !(await this.workspace.bookDirectoryMissing(bookId))) {
      const canonical = await this.workspace.checkedRoot(bookId);
      if (basename(canonical) !== bookId)
        throw new FeedbackError('无效作品 ID', { id: 'bookInvalidId' });
    }
    if (pending) return;
    try {
      await mkdir(this.directory, { recursive: true });
      await this.hasDirectory();
      // The empty entry's filename is the record, so exclusive creation publishes it atomically.
      const handle = await open(record, 'wx');
      await handle.close();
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

  async resume() {
    try {
      if (!(await this.hasDirectory())) return;
      for (const name of await readdir(this.directory)) {
        if (!name.endsWith(suffix)) continue;
        const bookId = name.slice(0, -suffix.length);
        if (!isId(bookId)) {
          this.reportFailure(undefined, new Error('Invalid pending book deletion record'));
          continue;
        }
        void this.remove(bookId, this.diagnostic, true).catch((error) =>
          this.reportFailure(bookId, error),
        );
      }
    } catch (error) {
      this.reportFailure(undefined, error);
    }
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
    this.changed(bookId);
  }

  async libraryView(): Promise<LibraryView> {
    const view = await this.workspace.listBooks();
    if (this.completed.size) view.completedBookDeletions = [...this.completed];
    if (this.issues.size) {
      view.diagnosticFeedback ??= view.diagnostics.map(() => null);
      for (const issue of this.issues.values()) {
        view.diagnostics.push(issue.scope);
        view.diagnosticFeedback.push(issue);
      }
    }
    return view;
  }
}
