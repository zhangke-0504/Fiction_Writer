import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../shared/diagnostics.js';
import { classified, elapsed, safeReporter } from './diagnostics/trace.js';
import type { ReadProbe } from './read-probe.js';
import {
  BookIndex,
  documentFacts,
  type DocumentFacts,
  type IndexBudgets,
  type PlainChapter,
} from './book-index.js';
import { BatchWork, type BatchKind, type BatchOptions } from './batch-work.js';
import { SavedReads, ReadSet, staleRead, type ReadScope } from './saved-reads.js';
import { BookIndexes, directoryIdentity, type IndexedBook } from './book-indexes.js';
import type { ViewReadContext } from './view-reads.js';
import {
  invalidPlanReferences,
  invalidReferenceError,
  planBody,
  planChanges,
  type PlanningOptions,
} from './manuscript-plan.js';
import { waitForRead } from './view-reads.js';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { watch, promises as fs, type FSWatcher } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setImmediate as yieldToIo } from 'node:timers/promises';
import { documentStamp, initializeHistory, LibraryHistory, type FileRecord } from './library-history.js';
import { compareBooks, type PersonalBook } from '../shared/contracts.js';
import {
  confirmSource,
  CopySourceChanged,
  recoverBookCopies,
  stageManuscript,
  withCopyDirectory,
} from './book-copies.js';
import type {
  BookNavigationView,
  BookSummary,
  BookView,
  Change,
  DesktopChangesWriteReport,
  DesktopDocumentWriteReport,
  DocRef,
  DocMetadata,
  DocType,
  FileDiagnostics,
  InvalidReference,
  LibraryView,
  Manuscript,
  PendingCopy,
  TrashedBook,
  WriteReport,
} from '../shared/contracts.js';
import type { DiagnosticFeedback, FeedbackMessage } from '../shared/feedback.js';
import type { EditReviewRun, ReviewMapping } from '../shared/edit-review.js';
import { DocumentBusyError, type DocumentOccupancy } from './document-occupancy.js';
import { feedbackOf } from './feedback.js';
import {
  chapterPlacementFingerprint,
  digest,
  docKey,
  isId,
  itemFolders,
  maxDocBytes,
  parseDocument,
  parseDocumentMetadata,
  readFrontmatter,
  referenceErrors,
  renderDocument,
  storyBeats,
  unlinkRemoved,
  WorkspaceError,
} from './documents.js';
import type { CommitBatch, DocumentCommit } from './manuscript-commits.js';

export { WorkspaceError } from './documents.js';
export type Guard = DocRef & { revision: string };
export interface BatchSource {
  reads: ReadSet;
  snapshot?: Manuscript[];
  chapterCheck?: number;
  location: string;
  version: string;
  memoryRevision: number;
}
export type EditReviewOrigin = EditReviewRun & { callId: string };
export type ReviewReferenceField = 'beatIds' | 'setupBeatId' | 'payoffBeatId';
export type ReviewBaseline =
  Manuscript | (Omit<Manuscript, 'body' | 'revision'> & { body: ''; revision: null });
export interface ReviewCommitFile {
  before: ReviewBaseline;
  after: Manuscript;
  beforeIdentity?: string;
  fields: ReviewReferenceField[];
}
export interface ReviewCommit {
  origin: EditReviewOrigin;
  changeId: string;
  files: ReviewCommitFile[];
  coupled: boolean;
}
interface ReviewRecorder {
  prepare(commit: ReviewCommit): Promise<void>;
  confirm(commit: ReviewCommit, document: DocRef, identity?: string): Promise<void>;
  finish(commit: ReviewCommit, committed: DocRef[]): Promise<void>;
  saved?(bookId: string, before: Manuscript, after: Manuscript, mapping: ReviewMapping): Promise<void>;
  interrupt(bookId: string, documents: DocRef[]): void;
}
interface WorkspaceWriteOptions extends PlanningOptions {
  batch?: CommitBatch;
  onCommitted?: (document: DocRef, revision?: string) => Promise<void>;
}
type IndexedRead = {
  metadata: DocMetadata;
  body: Manuscript;
  dependencies: DocumentFacts;
  memory: Manuscript | PlainChapter;
};
interface WorkspaceOptions {
  batch?: BatchOptions;
  fullPlanning?: boolean;
  indexBudgets?: Partial<IndexBudgets>;
  directReads?: boolean;
  probe?: ReadProbe;
  libraryRoot: string;
  onChange?: (bookId: string, docs: DocRef[], changeId: string, autosaveId?: string) => number | void;
  beforeReplace?: (path: string) => void | Promise<void>;
  review?: ReviewRecorder;
  occupancy?: DocumentOccupancy;
}
const itemTypes = Object.keys(itemFolders) as (keyof typeof itemFolders)[];
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const refOf = ({ type, id }: DocRef): DocRef => ({ type, id });
async function fileIdentity(path: string) {
  const file = await fs.lstat(path, { bigint: true }).catch(() => undefined);
  if (file?.isFile()) return `${file.dev}:${file.ino}:${file.mtimeNs}:${file.ctimeNs}`;
}
const compare = (a: DocMetadata, b: DocMetadata) =>
  a.type === 'chapter' && b.type === 'chapter'
    ? a.fields.order! - b.fields.order! || a.id.localeCompare(b.id)
    : docKey(a).localeCompare(docKey(b));

function readDiagnostic(scope: string, message: string, feedback?: FeedbackMessage) {
  return { text: `${scope}: ${message}`, scope, feedback };
}

function documentReadDiagnostic(ref: DocRef, error: unknown) {
  return readDiagnostic(
    docKey(ref),
    error instanceof WorkspaceError ? error.message : '无法读取 Markdown 文件',
    error instanceof WorkspaceError ? error.feedback : { id: 'markdownUnreadable' },
  );
}

function diagnosticView(entries: ReturnType<typeof readDiagnostic>[]) {
  const diagnosticFeedback: (DiagnosticFeedback | null)[] = entries.map(({ scope, feedback }) =>
    feedback ? { scope, feedback } : null,
  );
  return {
    diagnostics: entries.map((entry) => entry.text),
    ...(entries.length && { diagnosticFeedback }),
  };
}
function beneath(root: string, path: string) {
  const rel = relative(root, path);
  return !!rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
function docPath(root: string, bookId: string, ref: DocRef) {
  if (!ref || !isId(ref.id))
    throw new WorkspaceError('无效文档 ID', undefined, { id: 'documentInvalidId' });
  if (ref.type === 'book' && ref.id === bookId) return join(root, 'book.md');
  if (ref.type === 'outline' && ref.id === 'outline') return join(root, 'outline.md');
  if (itemTypes.includes(ref.type as keyof typeof itemFolders))
    return join(root, itemFolders[ref.type as keyof typeof itemFolders], `${ref.id}.md`);
  throw new WorkspaceError('未知文档类型或身份', undefined, { id: 'documentInvalidType' });
}

const traceDocument = (ref: DocRef) => ({ documentRef: docKey(ref), docType: ref.type });
function beginCommit(
  bookId: string,
  report: ReportDiagnostic,
  operation: 'create' | 'write' | 'delete',
  count: number,
  changeId = randomUUID(),
) {
  const trace = diagnosticScope(safeReporter(report), { workspaceRef: bookId, changeId });
  const started = performance.now();
  trace('workspace.commit.started', { operation, count });
  return {
    changeId,
    trace,
    finish(outcome: string, committed: number, pending: number, reason?: string) {
      trace('workspace.commit.finished', {
        operation,
        outcome,
        committed,
        pending,
        reason,
        elapsedMs: elapsed(started),
      });
    },
  };
}

export class WorkspaceService {
  readonly batches: BatchWork;
  readonly libraryRoot: string;
  private canonicalRoot: string;
  // Every queued operation participates, including lifecycle and unknown/multi-file writes.
  private readonly writeScopes = new Map<string, Set<{ only?: string }>>();
  private readonly writes = new Map<string, Promise<unknown>>();
  private readonly locationEpochs = new Map<string, number>();
  private readonly manuscriptVersions = new Map<string, number>();
  private readonly suppliedSources = new WeakMap<
    Manuscript,
    { source: BatchSource; saved: Manuscript }
  >();
  private readonly externalVersions = new Map<
    string,
    { all: number; selection: number; directory: number }
  >();
  private readonly memoryRevisions = new Map<string, number>();
  private externalGeneration = 0;
  private readonly saved = new SavedReads();
  private readonly indexes: BookIndexes;
  private readonly histories = new Map<string, LibraryHistory>();
  private readonly pendingChecks = new Set<string>();
  private checking = false;
  private externalChange?: (id?: string) => void;
  private history(bookId: string) {
    let history = this.histories.get(bookId);
    if (!history) {
      history = new LibraryHistory(undefined, this.options.probe);
      this.histories.set(bookId, history);
    }
    return history;
  }
  constructor(private readonly options: WorkspaceOptions) {
    this.batches = new BatchWork(options.probe, options.batch, options.directReads);
    this.indexes = new BookIndexes(options.probe, options.indexBudgets);
    this.canonicalRoot = this.libraryRoot = resolve(options.libraryRoot);
  }
  discardIndex(bodiesOnly = false) {
    if (!bodiesOnly) this.batches.cacheOwner = {};
    if (bodiesOnly) this.indexes.clearBodies();
    else this.indexes.clear();
  }
  async init() {
    await fs.mkdir(this.libraryRoot, { recursive: true });
    this.canonicalRoot = await fs.realpath(this.libraryRoot);
    await recoverBookCopies(this.canonicalRoot);
  }
  bookRoot(bookId: string) {
    if (!isId(bookId)) throw new WorkspaceError('无效作品 ID', 'invalid_id', { id: 'bookInvalidId' });
    const path = join(this.canonicalRoot, bookId);
    if (!beneath(this.canonicalRoot, path))
      throw new WorkspaceError('路径不在作品库内', undefined, { id: 'bookPathOutsideLibrary' });
    return path;
  }
  private unavailableBook() {
    return new WorkspaceError('作品目录不可用', 'unavailable', { id: 'bookDirectoryUnavailable' });
  }
  private async entryExists(path: string) {
    try {
      await fs.lstat(path);
      return true;
    } catch (error) {
      if (!absent(error)) throw error;
      return false;
    }
  }
  private async checkedDirectory(path: string) {
    const info = await fs.lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink()) throw this.unavailableBook();
    const canonical = await fs.realpath(path);
    if (relative(path, canonical))
      throw new WorkspaceError('作品目录不在作品库内', undefined, { id: 'bookDirectoryOutsideLibrary' });
    return canonical;
  }
  private async trashRoot(create = false) {
    const root = join(this.canonicalRoot, '.trash');
    if (create) {
      await this.checkedDirectory(this.canonicalRoot);
      await fs.mkdir(root, { recursive: true });
    } else if (!(await this.entryExists(root))) return undefined;
    return this.checkedDirectory(root);
  }
  async trashStateDirectory(kind: 'entries' | 'pending', create = false) {
    const root = await this.trashRoot(create);
    if (!root) return undefined;
    const path = join(root, `.${kind}`);
    if (create) await fs.mkdir(path, { recursive: true });
    else if (!(await this.entryExists(path))) return undefined;
    return this.checkedDirectory(path);
  }
  async checkedRoot(bookId: string) {
    const path = this.bookRoot(bookId);
    // A replacement at the old path does not acquire a recycled book's identity.
    if (!(await this.trashDirectoryMissing(bookId))) throw this.unavailableBook();
    const pending = await this.trashStateDirectory('pending');
    if (pending && (await this.entryExists(join(pending, `${bookId}.pending`))))
      throw this.unavailableBook();
    return this.checkedDirectory(path);
  }
  async bookDirectoryMissing(bookId: string) {
    const path = this.bookRoot(bookId);
    if (await this.entryExists(path)) return false;
    // ENOENT for a child can also mean its library is currently unavailable.
    const root = await this.checkedDirectory(this.canonicalRoot);
    return !(await fs.readdir(root)).some((name) => !relative(path, join(root, name)));
  }
  async trashDirectoryMissing(bookId: string) {
    this.bookRoot(bookId);
    const root = await this.trashRoot();
    if (!root) {
      await this.checkedDirectory(this.canonicalRoot);
      return true;
    }
    const path = join(root, bookId);
    if (await this.entryExists(path)) return false;
    await this.checkedDirectory(root);
    return true;
  }
  trashBookRoot(bookId: string) {
    this.bookRoot(bookId);
    return join(this.canonicalRoot, '.trash', bookId);
  }
  async checkedTrashBook(bookId: string) {
    this.bookRoot(bookId);
    const root = await this.trashRoot();
    if (!root) throw this.unavailableBook();
    const path = await this.checkedDirectory(join(root, bookId));
    if (basename(path) !== bookId) throw this.unavailableBook();
    return path;
  }
  private trashConflict() {
    return new WorkspaceError('已有目录占用该作品的位置', 'conflict', { id: 'bookTrashConflict' });
  }
  private summaryOf({ id, fields: { title, author, genre }, body }: Manuscript): BookSummary {
    return { id, title: title!, author, genre, summary: body.trim().split(/\r?\n\s*\r?\n/)[0] ?? '' };
  }
  private async trashMetadata(
    bookId: string,
  ): Promise<Pick<TrashedBook, 'trashedAt' | 'title' | 'author'> | undefined> {
    const dir = await this.trashStateDirectory('entries');
    if (!dir) return undefined;
    const path = join(dir, `${bookId}.json`);
    try {
      const info = await fs.lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > maxDocBytes)
        throw this.unavailableBook();
      const value = JSON.parse(await fs.readFile(path, 'utf8'));
      if (
        typeof value?.title !== 'string' ||
        typeof value?.trashedAt !== 'string' ||
        !Number.isFinite(Date.parse(value.trashedAt))
      )
        throw this.unavailableBook();
      return {
        title: value.title,
        trashedAt: value.trashedAt,
        author: typeof value.author === 'string' ? value.author : undefined,
      };
    } catch (error) {
      if (!absent(error)) throw error;
    }
  }
  async clearTrashMetadata(bookId: string) {
    const dir = await this.trashStateDirectory('entries');
    if (!dir) return;
    try {
      await fs.unlink(join(dir, `${bookId}.json`));
    } catch (error) {
      if (!absent(error)) throw error;
    }
  }
  locationEpoch(bookId: string) {
    return this.locationEpochs.get(this.locationKey(bookId)) ?? 0;
  }
  private locationChanged(bookId: string) {
    const key = this.locationKey(bookId);
    this.locationEpochs.set(key, (this.locationEpochs.get(key) ?? 0) + 1);
    this.externalVersions.delete(key);
    this.memoryRevisions.delete(key);
    this.indexes.drop(key);
    for (const id of this.histories.keys()) if (this.locationKey(id) === key) this.histories.delete(id);
  }
  moveBookToTrash(bookId: string) {
    return this.enqueue(
      bookId,
      async () => {
        const source = await this.checkedDirectory(this.bookRoot(bookId));
        if (basename(source) !== bookId) throw this.unavailableBook();
        const destination = join((await this.trashRoot(true))!, bookId);
        if (await this.entryExists(destination)) throw this.trashConflict();
        const meta = (await this.trashStateDirectory('entries', true))!;
        const doc = await this.readActive(source, bookId, { type: 'book', id: bookId });
        const { title, author } = this.summaryOf(doc);
        const target = join(meta, `${bookId}.json`);
        const temp = join(meta, `.${randomUUID()}.tmp`);
        try {
          await fs.writeFile(
            temp,
            JSON.stringify({ title, author, trashedAt: new Date().toISOString() }),
            { flag: 'wx' },
          );
          await fs.rename(temp, target);
        } finally {
          await fs.unlink(temp).catch(() => {});
        }
        await this.moveDirectory(source, destination);
        this.locationChanged(bookId);
      },
      true,
    );
  }
  restoreTrashedBook(bookId: string) {
    return this.enqueue(
      bookId,
      async () => {
        const destination = this.bookRoot(bookId);
        await this.checkedDirectory(this.canonicalRoot);
        await this.moveDirectory(await this.checkedTrashBook(bookId), destination);
        this.locationChanged(bookId);
        // The move has committed. Orphaned metadata does not represent a trashed book.
        await this.clearTrashMetadata(bookId).catch(() => {});
      },
      true,
    );
  }
  private async moveDirectory(source: string, destination: string) {
    if (await this.entryExists(destination)) throw this.trashConflict();
    try {
      // Windows also rejects a directory rename if an external process creates the target first.
      await fs.rename(source, destination);
    } catch (error) {
      if (await this.entryExists(destination)) throw this.trashConflict();
      throw error;
    }
  }
  async listTrashedBooks(pending: ReadonlySet<string>, signal?: AbortSignal) {
    signal?.throwIfAborted();
    this.options.probe?.add('trash');
    const books: TrashedBook[] = [];
    const diagnostics: ReturnType<typeof readDiagnostic>[] = [];
    const ids = new Set(pending);
    try {
      const root = await this.trashRoot();
      if (root)
        for (const dir of await fs.readdir(root, { withFileTypes: true })) {
          if (!isId(dir.name)) continue;
          if (dir.isDirectory() && !dir.isSymbolicLink()) ids.add(dir.name);
          else
            diagnostics.push(
              readDiagnostic(dir.name, '回收站作品目录不可用', { id: 'bookDirectoryUnavailable' }),
            );
        }
    } catch {
      signal?.throwIfAborted();
      diagnostics.push(readDiagnostic('.trash', '无法读取回收站', { id: 'bookTrashUnreadable' }));
    }
    for (const id of ids) {
      signal?.throwIfAborted();
      const row: TrashedBook = { id, title: id, summary: '', pendingPurge: pending.has(id) };
      try {
        const meta = await this.trashMetadata(id);
        if (meta) Object.assign(row, meta);
        else if (!row.pendingPurge) throw this.unavailableBook();
      } catch {
        signal?.throwIfAborted();
        diagnostics.push(readDiagnostic(id, '无法读取回收站作品信息', { id: 'bookTrashUnreadable' }));
      }
      signal?.throwIfAborted();
      try {
        if (!row.pendingPurge || !(await this.trashDirectoryMissing(id))) {
          // On Windows a restore cannot rename the directory while its book.md
          // is open. Keep the handle lifetime on the same queue as the move,
          // even if the caller has stopped waiting for the list.
          const summary = this.enqueue(
            id,
            async () => {
              signal?.throwIfAborted();
              return this.readAt(await this.checkedTrashBook(id), id, { type: 'book', id }, signal);
            },
            false,
            'history',
          );
          const doc = await waitForRead(summary, signal);
          Object.assign(row, this.summaryOf(doc));
        }
      } catch {
        signal?.throwIfAborted();
        if (!row.pendingPurge)
          diagnostics.push(readDiagnostic(id, '无法读取作品', { id: 'bookUnreadable' }));
      }
      books.push(row);
    }
    signal?.throwIfAborted();
    books.sort(
      (a, b) => (b.trashedAt ?? '').localeCompare(a.trashedAt ?? '') || a.id.localeCompare(b.id),
    );
    return { books, ...diagnosticView(diagnostics) };
  }
  private async checkFileParent(root: string, path: string, create = false) {
    const dir = dirname(path);
    if (dir === root) return;
    try {
      const info = await fs.lstat(dir);
      if (!info.isDirectory() || info.isSymbolicLink())
        throw new WorkspaceError('资产目录不是普通目录', undefined, { id: 'assetDirectoryNotRegular' });
    } catch (e) {
      if (create && absent(e)) await fs.mkdir(dir);
      else throw e;
    }
    if (!beneath(root, await fs.realpath(dir)))
      throw new WorkspaceError('资产目录不在作品内', undefined, { id: 'assetDirectoryOutsideBook' });
  }
  private async checkedFile(root: string, path: string) {
    await this.checkFileParent(root, path);
    this.options.probe?.io('stat');
    const info = await fs.lstat(path, { bigint: true });
    if (!info.isFile() || info.isSymbolicLink())
      throw new WorkspaceError('不是普通 Markdown 文件', undefined, { id: 'documentNotRegularFile' });
    if (info.size > maxDocBytes + 24_000)
      throw new WorkspaceError('文档超过大小限制', undefined, { id: 'markdownTooLarge' });
    return info;
  }
  // Share the bytes already read for planning/guards. Never wait on the book
  // queue here: this can be the very operation at its head.
  private async readFileSource<T extends string | Manuscript>(
    root: string,
    bookId: string,
    ref: DocRef,
    signal: AbortSignal | undefined,
    observer: BatchSource | undefined,
    project: (bytes: Uint8Array, revision: string) => T,
  ): Promise<T> {
    const path = docPath(root, bookId, ref);
    using reading = observer?.reads.start(ref);
    const started = reading?.started ?? 0;
    const active = observer && this.indexes.get(this.locationKey(bookId));
    const book =
      active && observer.location === this.sourceLocation(bookId, active.identity) ? active : undefined;
    let stamp: string | undefined;
    const read = async (publish?: (update: () => void) => void) => {
      signal?.throwIfAborted();
      const finishRead = this.options.probe?.timer('read');
      const info = await this.checkedFile(root, path);
      if (observer) stamp = documentStamp(info);
      signal?.throwIfAborted();
      const bytes = await fs.readFile(path, { signal });
      finishRead?.();
      this.options.probe?.file(docKey(ref), bytes.length);
      signal?.throwIfAborted();
      const revision = this.readRevision(bytes);
      const result = project(bytes, revision);
      if (observer && stamp) {
        if (typeof result === 'string') observer.reads.observe(ref, started, revision, stamp);
        else observer.reads.header(ref, started, stamp, result.fields.order, revision);
        const verifiedStamp = stamp;
        if (book) publish?.(() => book.index.checkBytes(ref, verifiedStamp, revision));
      }
      return result;
    };
    if (!observer) return read();
    try {
      return await (book ? book.reading(ref, read) : read());
    } catch (error) {
      if (!signal?.aborted && (error as Error)?.name !== 'AbortError')
        observer.reads.observe(ref, started, undefined, stamp);
      throw error;
    }
  }

  private async directSource(root: string, bookId: string) {
    const epoch = this.locationEpoch(bookId);
    const identity = await directoryIdentity(root, this.options.probe);
    if (epoch !== this.locationEpoch(bookId)) throw this.unavailableBook();
    return this.batchSource(bookId, identity);
  }

  /** Standalone reads of an active (not trashed) book also observe actual changes. */
  private async readActive(root: string, bookId: string, ref: DocRef, signal?: AbortSignal) {
    const observer = await this.directSource(root, bookId);
    return this.readAt(root, bookId, ref, signal, { observer });
  }

  private readRevision(bytes: Uint8Array) {
    const stop = this.options.probe?.timer('index.digest');
    const revision = digest(bytes);
    stop?.();
    this.options.probe?.add('index.digest');
    return revision;
  }
  private async readAt(
    root: string,
    bookId: string,
    ref: DocRef,
    signal?: AbortSignal,
    options?: { reuse?: IndexedBook; observer?: BatchSource },
  ): Promise<Manuscript> {
    return this.readFileSource(root, bookId, ref, signal, options?.observer, (bytes, revision) =>
      this.decodeSource(ref, bytes, revision, options?.reuse),
    );
  }
  private decodeSource(ref: DocRef, bytes: Uint8Array, revision: string, reuse?: IndexedBook) {
    if (reuse && !reuse.retired) {
      // A caller requesting the current saved source can only reuse a parse of these exact bytes.
      const saved = reuse.use(() => reuse.index.atRevision(ref, revision));
      if (saved) return saved;
    }
    this.options.probe?.parsed(docKey(ref));
    const parsed = this.options.probe?.timer('parse');
    try {
      return parseDocument(refOf(ref), bytes, revision);
    } finally {
      parsed?.();
    }
  }
  private async waitForWrites(bookId: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const pending = this.writes.get(this.locationKey(bookId));
    if (pending) await waitForRead(pending, signal);
  }
  async readDocument(
    bookId: string,
    ref: DocRef,
    signal?: AbortSignal,
    foreground = false,
    begin?: () => void,
    reuseParse = false,
  ) {
    const key = this.locationKey(bookId);
    const scopes = this.writeScopes.get(key);
    const independent =
      foreground &&
      scopes &&
      [...scopes].every(({ only }) => only && only !== docKey(ref).toLowerCase());
    if (!independent) await this.waitForWrites(bookId, signal);
    signal?.throwIfAborted();
    begin?.();
    this.options.probe?.add('document');
    const epoch = this.locationEpochs.get(key);
    const root = await this.checkedRoot(bookId);
    // Readback and foreground reads always consume actual bytes, even with a warm index.
    const identity = await directoryIdentity(root, this.options.probe);
    const previous = this.indexes.get(key);
    const book = previous?.identity === identity ? previous : undefined;
    const source = this.batchSource(bookId, identity);
    const doc = await this.readEntry(root, bookId, ref, book, source, 'body', true, signal, {
      reuseParse,
    });
    if ((await directoryIdentity(root, this.options.probe)) !== identity) throw this.unavailableBook();
    signal?.throwIfAborted();
    if (epoch !== this.locationEpochs.get(key)) throw this.unavailableBook();
    if (!source.reads.valid) throw this.documentChanged(ref);
    return doc;
  }

  private async withIndex<T>(
    bookId: string,
    signal: AbortSignal | undefined,
    work: (root: string, book: IndexedBook | undefined, source: BatchSource) => Promise<T>,
    diagnostics = false,
    outer?: BatchSource,
    scope?: ReadScope,
  ) {
    const key = this.locationKey(bookId);
    const epoch = this.locationEpoch(bookId);
    let direct = this.options.directReads;
    for (;;) {
      await this.waitForWrites(bookId, signal);
      signal?.throwIfAborted();
      if (epoch !== this.locationEpoch(bookId)) throw this.unavailableBook();
      const root = await this.checkedRoot(bookId);
      const identity = await directoryIdentity(root, this.options.probe);
      if (epoch !== this.locationEpoch(bookId)) throw this.unavailableBook();
      const previous = this.indexes.get(key);
      if (previous && previous.identity !== identity) {
        this.indexes.drop(key);
        this.histories.delete(bookId);
      }
      const book = direct ? undefined : this.indexes.open(key, identity);
      const scan = diagnostics && book ? ++book.diagnostics : undefined;
      const version = book?.generation;
      const source = outer ?? this.batchSource(bookId, identity, scope);
      if (outer && outer.location !== this.sourceLocation(bookId, identity))
        throw this.unavailableBook();
      const result = await work(root, book, source);
      signal?.throwIfAborted();
      if (epoch !== this.locationEpoch(bookId)) throw this.unavailableBook();
      if (identity !== (await directoryIdentity(root, this.options.probe))) {
        if (book === this.indexes.get(key)) this.locationChanged(bookId);
        throw this.unavailableBook();
      }
      signal?.throwIfAborted();
      if (epoch !== this.locationEpoch(bookId)) throw this.unavailableBook();
      // Eviction cannot revive an old view. A displaced reader finishes directly
      // without competing again with other books for a cache slot.
      if (book && (book.retired || (scan !== undefined && scan !== book.diagnostics))) direct = true;
      // Search and recall retain one source across all batches and own the retry policy.
      else if (outer || ((scope || version === book?.generation) && this.sourceCurrent(bookId, source)))
        return result;
      // Re-enumerate after an overlapping edit, retaining unaffected verified entries.
      this.options.probe?.add('index.recheck');
      await yieldToIo(undefined, { signal });
    }
  }

  private async stamp(path: string) {
    this.options.probe?.io('stat');
    const stat = await fs.lstat(path, { bigint: true });
    return stat.isFile() ? documentStamp(stat) : undefined;
  }

  private documentChanged(ref: DocRef) {
    return new WorkspaceError('文档已变化，请重新读取', 'conflict', {
      id: 'documentChanged',
      params: { document: docKey(ref) },
    });
  }

  private async readEntry<K extends keyof IndexedRead>(
    root: string,
    bookId: string,
    ref: DocRef,
    book: IndexedBook | undefined,
    source: BatchSource,
    kind: K,
    force: boolean,
    signal?: AbortSignal,
    options: {
      stamps?: Map<string, string>;
      reuseParse?: boolean;
      eligibilityOnly?: boolean;
      scan?: boolean;
      inspect?: (document: Manuscript) => Promise<void>;
    } = {},
  ): Promise<IndexedRead[K]> {
    type Result = IndexedRead[K];
    using reading = source.reads.start(ref);
    const { started } = reading;
    let stamp: string | undefined;
    const path = docPath(root, bookId, ref);
    const load = async (publish?: (update: () => void) => void) => {
      const index = book?.index;
      const before = await this.stamp(path);
      stamp = before;
      if (before) options.stamps?.set(docKey(ref), before);
      signal?.throwIfAborted();
      const verify = force || (kind !== 'metadata' && source.reads.needsBytes(ref));
      if (index && before && !verify && !book.retired) {
        const cached = book.use(() =>
          kind === 'metadata'
            ? index.metadata(ref, before)
            : kind === 'dependencies'
              ? index.facts(ref, before)
              : (index.document(ref, before) ??
                (kind === 'memory' ? index.plainChapter(ref, before) : undefined)),
        );
        if (cached) return cached as Result;
      }
      const existing =
        kind === 'dependencies' && !verify && index && before && !book.retired
          ? book.use(() => index.document(ref, before))
          : undefined;
      const doc =
        kind === 'metadata'
          ? undefined
          : (existing ??
            (await this.readAt(
              root,
              bookId,
              ref,
              signal,
              options.reuseParse ? { reuse: book } : undefined,
            )));
      if (doc && options.inspect) await options.inspect(doc);
      const facts = kind === 'dependencies' && doc ? documentFacts(doc) : undefined;
      const value = facts ?? doc ?? (await this.readMetadata(root, bookId, ref, signal));
      if (before) {
        if (index && this.options.probe) await this.options.probe.pause('indexed', signal);
        const after = await this.stamp(path);
        signal?.throwIfAborted();
        if (before !== after) {
          source.reads.invalidate();
          publish?.(() => book!.invalidate(ref));
          throw this.documentChanged(ref);
        }
        if (index && publish)
          publish(() => {
            if (doc && !existing)
              index.putDocument(doc, before, kind === 'dependencies' || options.scan);
            if (!doc) index.putMetadata(value, before);
            if (facts) index.putFacts(facts, before);
          });
      }
      return value as Result;
    };
    try {
      const value = await (book ? book.reading(ref, load) : load());
      source.reads.header(
        ref,
        started,
        stamp,
        value.fields.order,
        'revision' in value ? value.revision : undefined,
        options.eligibilityOnly,
      );
      return value;
    } catch (error) {
      if (!signal?.aborted) {
        if (kind === 'metadata' || !stamp) source.reads.header(ref, started);
        if (kind !== 'metadata') source.reads.body(ref, started);
      }
      throw error;
    }
  }
  private async enumerate(
    root: string,
    bookId: string,
    signal?: AbortSignal,
    includeUnreadable = false,
    source?: BatchSource,
  ) {
    const finish = this.options.probe?.timer('enumerate');
    const diagnostics: ReturnType<typeof readDiagnostic>[] = [];
    const directories: BookNavigationView['directories'] = {
      chapter: 'complete',
      subject: 'complete',
      clue: 'complete',
    };
    const scope = source?.reads.scope;
    const refs: DocRef[] = [];
    const include = (ref: DocRef) => {
      if ((!scope?.type || scope.type === ref.type) && (!scope?.ids || scope.ids.has(ref.id)))
        refs.push(ref);
    };
    include({ type: 'book', id: bookId });
    include({ type: 'outline', id: 'outline' });
    for (const type of itemTypes) {
      if (scope?.type && type !== scope.type) continue;
      signal?.throwIfAborted();
      const dir = join(root, itemFolders[type]);
      const started = this.saved.begin();
      try {
        await this.checkFileParent(root, join(dir, '_'));
        this.options.probe?.io('enumerate');
        const files = await fs.readdir(dir, { withFileTypes: true });
        signal?.throwIfAborted();
        const names: string[] = [],
          invalid: string[] = [];
        for (const entry of files) {
          if (!entry.name.endsWith('.md')) continue;
          const id = entry.name.slice(0, -3);
          // Navigation can diagnose a .md directory, but it is not a manuscript member.
          const file = entry.isFile();
          if (type === 'chapter' && !isId(id)) {
            invalid.push(entry.name);
            if (scope?.chapterSelection) continue;
          } else if (file) names.push(entry.name);
          if (file || includeUnreadable) include({ type, id });
        }
        source?.reads.inventory(type, names, started, invalid);
      } catch (e) {
        signal?.throwIfAborted();
        if (absent(e)) source?.reads.inventory(type, [], started);
        else {
          directories[type] = 'unreadable';
          diagnostics.push(
            readDiagnostic(itemFolders[type], '无法读取目录', { id: 'assetDirectoryUnreadable' }),
          );
        }
      }
    }
    finish?.();
    return { refs, directories, diagnostics };
  }
  private async scan<T extends DocMetadata>(
    root: string,
    bookId: string,
    signal: AbortSignal | undefined,
    read: (ref: DocRef) => Promise<T>,
    width: number,
    background?: BatchKind,
    source?: BatchSource,
  ) {
    const list = () => this.enumerate(root, bookId, signal, false, source);
    const { refs, diagnostics, directories } = await (background
      ? this.batches.read(background, signal, list)
      : list());
    const documents: T[] = [];
    for (let offset = 0; offset < refs.length; offset += width) {
      signal?.throwIfAborted();
      const entries = await Promise.all(
        refs.slice(offset, offset + width).map(async (ref) => {
          try {
            return {
              document: await (background
                ? this.batches.read(background, signal, () => read(ref))
                : read(ref)),
            };
          } catch (e) {
            if (signal?.aborted) return {};
            return { diagnostic: documentReadDiagnostic(ref, e) };
          }
        }),
      );
      signal?.throwIfAborted();
      for (const { document, diagnostic } of entries) {
        if (document) documents.push(document);
        if (diagnostic) diagnostics.push(diagnostic);
      }
      if (background) await this.batches.checkpoint(background, signal);
    }
    documents.sort(compare);
    return {
      documents,
      diagnostics,
      refs,
      complete: Object.values(directories).every((value) => value === 'complete'),
    };
  }

  // Structural planning and replacement guards always have a direct path to the full manuscript.
  private load(root: string, bookId: string, observer: BatchSource) {
    return this.scan(
      root,
      bookId,
      undefined,
      (ref) => this.readAt(root, bookId, ref, undefined, { observer }),
      1,
      undefined,
      observer,
    );
  }

  async readAll(bookId: string, signal?: AbortSignal) {
    return this.withIndex(bookId, signal, async (root, book, source) => {
      const { documents, diagnostics } = await this.scan(
        root,
        bookId,
        signal,
        (ref) => this.readEntry(root, bookId, ref, book, source, 'body', false, signal),
        book ? 12 : 1,
        undefined,
        source,
      );
      // Bind individual members, not the mutable array identity. Keep an isolated
      // copy of metadata; the immutable body and revision strings need no copying.
      for (const doc of documents) {
        this.suppliedSources.set(doc, {
          source,
          saved: { ...doc, fields: structuredClone(doc.fields) },
        });
      }
      return { documents, ...this.fullDiagnostics(documents, diagnostics) };
    });
  }

  private fullDiagnostics(documents: Manuscript[], diagnostics: ReturnType<typeof readDiagnostic>[]) {
    const keys = new Set(documents.map(docKey)),
      beats = storyBeats(documents.find((d) => d.type === 'outline')?.body ?? '');
    const beatIds = new Set(beats);
    return this.diagnosticsView(
      diagnostics,
      beatIds.size !== beats.length,
      documents.map((doc) => [docKey(doc), referenceErrors(doc, keys, beatIds)]),
    );
  }

  private diagnosticsView(
    diagnostics: ReturnType<typeof readDiagnostic>[],
    duplicate: boolean,
    errors: Iterable<[string, string[]]>,
  ) {
    if (duplicate)
      diagnostics.push(
        readDiagnostic('outline/outline', '大纲情节点 ID 重复', { id: 'outlineDuplicateBeatIds' }),
      );
    for (const [key, broken] of errors) {
      if (broken.length)
        diagnostics.push(
          readDiagnostic(key, `断开的引用 ${broken.join('、')}`, {
            id: 'documentBrokenReferences',
            params: { references: broken },
          }),
        );
    }
    return diagnosticView(diagnostics);
  }

  async readDiagnostics(
    bookId: string,
    signal: AbortSignal,
    begin?: ViewReadContext['begin'],
  ): Promise<FileDiagnostics> {
    return this.withIndex(
      bookId,
      signal,
      async (root, book, source) => {
        const force = begin?.().reconcile === true;
        this.options.probe?.add('diagnostics');
        const generation = book?.generation;
        const scan = book?.diagnostics;
        const { documents, diagnostics, refs, complete } = await this.scan(
          root,
          bookId,
          signal,
          (ref) => this.readEntry(root, bookId, ref, book, source, 'dependencies', force, signal),
          2,
          'diagnostics',
          source,
        );
        signal.throwIfAborted();
        // A pending stamp may be resolved during withIndex's final identity check.
        // Compute all diagnostics locally, without publishing unverified edges.
        if (!book || !source.reads.valid) {
          const { duplicateBeats, broken } = new BookIndex().diagnose(documents);
          return this.diagnosticsView(diagnostics, duplicateBeats, broken);
        }
        if (generation !== book.generation || book.retired || scan !== book.diagnostics)
          return diagnosticView(diagnostics);
        const result = book.use(() => {
          if (complete) book.index.prune(refs);
          return book.index.diagnose(documents);
        });
        // A retired index is retried through the direct reader before leaving withIndex.
        return result
          ? this.diagnosticsView(diagnostics, result.duplicateBeats, result.broken)
          : diagnosticView(diagnostics);
      },
      true,
    );
  }

  /** Only a single, verified selection can supply text to a fact-based page. */
  private async selectedBodies(
    root: string,
    bookId: string,
    book: IndexedBook,
    source: BatchSource,
    targets: (DocMetadata & { revision?: string })[],
    signal?: AbortSignal,
  ) {
    const bodies = new Map<string, Manuscript>();
    const { width } = this.batches;
    for (let offset = 0; offset < targets.length; offset += width) {
      const batch = targets.slice(offset, offset + width);
      const documents = await Promise.all(
        batch.map((ref) =>
          this.batches
            .read('diagnostics', signal, () =>
              this.readEntry(root, bookId, ref, book, source, 'body', true, signal, {
                reuseParse: true,
              }),
            )
            .catch(() => undefined),
        ),
      );
      signal?.throwIfAborted();
      for (const [i, doc] of documents.entries()) {
        const ref = batch[i];
        if (
          !doc ||
          (ref.revision !== undefined && doc.revision !== ref.revision) ||
          (ref.type === 'chapter' && doc.fields.order !== ref.fields.order)
        )
          return;
        bodies.set(docKey(doc), doc);
      }
      await this.batches.checkpoint('diagnostics', signal);
    }
    return bodies;
  }

  /** Prepare the complete selection before dispatch. An ID set needs only its own
   * members; a range depends on every chapter's order, never on other asset types. */
  async readSelectedChapters(
    bookId: string,
    signal: AbortSignal,
    select: (doc: DocMetadata) => boolean,
    ids?: ReadonlySet<string>,
  ) {
    let attempts = 0;
    return this.withIndex(
      bookId,
      signal,
      async (root, book, source) => {
        if (++attempts > 2) throw new WorkspaceError('章节已变化，请重新读取', 'conflict');
        const { width } = this.batches;
        const list = async () => {
          const inventory = await this.batches.read('diagnostics', signal, () =>
            this.enumerate(root, bookId, signal, false, source),
          );
          if (inventory.directories.chapter !== 'complete') throw this.unavailableBook();
          return inventory.refs;
        };
        const refs = await list();
        const stamps = new Map<string, string>();
        const targets = new Map<string, Manuscript>();
        const eachBatch = async (work: (ref: DocRef) => Promise<void>) => {
          for (let i = 0; i < refs.length; i += width) {
            await Promise.all(
              refs
                .slice(i, i + width)
                .map((ref) => this.batches.read('diagnostics', signal, () => work(ref))),
            );
            await this.batches.checkpoint('diagnostics', signal);
            if (source.reads.retired) break;
          }
        };
        await eachBatch(async (ref) => {
          if (book && !ids) {
            const header = await this.readEntry(
              root,
              bookId,
              ref,
              book,
              source,
              'metadata',
              false,
              signal,
              { stamps },
            ).catch(() => undefined);
            signal.throwIfAborted();
            if (header && !select(header)) return;
          }
          // A missing order hint or a displaced index falls back to the actual file.
          const doc = await this.readEntry(root, bookId, ref, book, source, 'body', true, signal, {
            stamps,
            reuseParse: true,
          }).catch(() => undefined);
          signal.throwIfAborted();
          if (doc && select(doc)) targets.set(docKey(doc), doc);
        });
        // Verify against the stamps bracketing those exact bytes, including the
        // first batch. Re-enumeration also catches additions and removals.
        if (!source.reads.retired) {
          // Windows can report chapters/ alongside a named file. The following
          // stamp sweep and listing cover earlier directory hints. A hint that
          // overlaps or follows the sweep still requires a new selection.
          source.chapterCheck = this.externalVersions.get(this.locationKey(bookId))?.directory ?? 0;
          await eachBatch(async (ref) => {
            const current = await this.stamp(docPath(root, bookId, ref)).catch(() => undefined);
            const key = docKey(ref);
            if (stamps.get(key) === current && !(targets.has(key) && source.reads.needsBytes(ref)))
              return;
            // Only the target needs byte equality. For an excluded chapter, an
            // unchanged out-of-range order is enough to retain the selection.
            const original = targets.get(key);
            if (original) {
              const saved = await this.readEntry(root, bookId, ref, book, source, 'body', true, signal, {
                reuseParse: true,
              }).catch(() => undefined);
              if (saved?.revision !== original.revision) source.reads.invalidate();
            } else {
              const header = await this.readEntry(
                root,
                bookId,
                ref,
                book,
                source,
                'metadata',
                true,
                signal,
              ).catch(() => undefined);
              if (!header || select(header)) source.reads.invalidate();
            }
            signal.throwIfAborted();
          });
          await list();
        }
        return [...targets.values()].sort(compare);
      },
      false,
      undefined,
      { type: 'chapter', ids, chapterSelection: true },
    );
  }

  /** Readable, ordered revisions. This query never prunes the UI diagnostic inventory. */
  async readFacts(
    bookId: string,
    signal?: AbortSignal,
    include?: (docs: DocumentFacts[]) => DocumentFacts[],
  ) {
    return this.withIndex(bookId, signal, async (root, book, source) => {
      const full = async () => {
        // Independent full-scan oracle, also used after a failed or displaced index.
        const { documents, diagnostics, complete } = await this.scan(
          root,
          bookId,
          signal,
          (ref) => this.readEntry(root, bookId, ref, undefined, source, 'body', true, signal),
          1,
          'diagnostics',
          source,
        );
        const facts = documents.map(documentFacts);
        const selected = new Set(include?.(facts).map(docKey));
        const bodies = new Map(
          documents.filter((d) => selected.has(docKey(d))).map((doc) => [docKey(doc), doc]),
        );
        return {
          source,
          bodies,
          complete: complete && !diagnostics.length,
          documents: facts,
          ...this.fullDiagnostics(documents, diagnostics),
        };
      };
      if (!book) return full();
      const generation = book.generation;
      const scan = book.diagnostics;
      const { documents, diagnostics, complete } = await this.scan(
        root,
        bookId,
        signal,
        (ref) => this.readEntry(root, bookId, ref, book, source, 'dependencies', false, signal),
        this.batches.width,
        'diagnostics',
        source,
      );
      signal?.throwIfAborted();
      const bodies = await this.selectedBodies(
        root,
        bookId,
        book,
        source,
        include?.(documents) ?? [],
        signal,
      );
      if (!bodies) return full();
      // A superseded query can compute locally but must not update shared reverse edges.
      const result =
        source.reads.valid &&
        !book.retired &&
        generation === book.generation &&
        scan === book.diagnostics
          ? book.use(() => book.index.diagnose(documents))
          : new BookIndex().diagnose(documents);
      return {
        source,
        bodies,
        complete: complete && !diagnostics.length,
        documents,
        // withIndex retries retired owners directly before returning to the caller.
        ...(result
          ? this.diagnosticsView(diagnostics, result.duplicateBeats, result.broken)
          : diagnosticView(diagnostics)),
      };
    });
  }

  /** Full context requests still receive the whole ordered inventory, including local failures. */
  async readIndexed(bookId: string, signal?: AbortSignal) {
    return this.readAll(bookId, signal);
  }

  private sourceVersion(bookId: string, scope?: ReadScope) {
    const key = this.locationKey(bookId);
    const hints = this.externalVersions.get(key);
    return [
      // Scoped reads listen to individual commits and retain broad external hints.
      scope ? undefined : this.manuscriptVersions.get(key),
      (scope?.chapterSelection ? hints?.selection : hints?.all) ?? 0,
      this.externalGeneration,
    ].join('/');
  }

  sourceCurrent(bookId: string, source: BatchSource) {
    return (
      source.reads.valid &&
      source.version === this.sourceVersion(bookId, source.reads.scope) &&
      (source.chapterCheck === undefined ||
        source.chapterCheck === (this.externalVersions.get(this.locationKey(bookId))?.directory ?? 0))
    );
  }

  private sourceLocation(bookId: string, identity: string) {
    return [bookId, this.locationEpoch(bookId), identity].join('/');
  }

  private batchSource(bookId: string, identity: string, scope?: ReadScope): BatchSource {
    const key = this.locationKey(bookId);
    const location = this.sourceLocation(bookId, identity);
    return {
      location,
      reads: new ReadSet(this.saved, location, scope),
      version: this.sourceVersion(bookId, scope),
      memoryRevision: this.memoryRevisions.get(key) ?? 0,
    };
  }

  async captureSource(
    bookId: string,
    signal?: AbortSignal,
    supplied?: Manuscript[],
    scope?: ReadScope,
  ): Promise<BatchSource> {
    const epoch = this.locationEpoch(bookId);
    const capture = supplied && this.options.probe?.timer('batch.memory.suppliedSource');
    await this.waitForWrites(bookId, signal);
    const identity = await directoryIdentity(await this.checkedRoot(bookId), this.options.probe);
    signal?.throwIfAborted();
    if (epoch !== this.locationEpoch(bookId)) throw this.unavailableBook();
    const current = this.batchSource(bookId, identity, scope);
    if (!supplied) return current;
    const original = this.suppliedSources.get(supplied[0])?.source;
    if (!original || original.location !== current.location || !this.sourceCurrent(bookId, original))
      throw staleRead;
    const compareMembers = this.options.probe?.timer('batch.memory.compareMembers');
    const seen = new Set<Manuscript>();
    const snapshot: Manuscript[] = [];
    for (const doc of supplied) {
      const member = this.suppliedSources.get(doc);
      if (member?.source !== original || seen.has(doc) || !isDeepStrictEqual(doc, member.saved))
        throw staleRead;
      seen.add(doc);
      snapshot.push(member.saved);
    }
    compareMembers?.();
    capture?.();
    // A subset proves nothing about deletions outside it. Carry its original
    // dependencies through publication; only the durable memory is read afresh.
    return { ...original, memoryRevision: current.memoryRevision, snapshot };
  }

  // Legacy search exposes a book-wide diagnostics bit, including broken references
  // outside the filter. Keep only compact dependency facts while establishing it.
  async searchInventory(
    bookId: string,
    signal: AbortSignal,
    hasMatch: (document: Manuscript) => Promise<boolean>,
    outer?: BatchSource,
  ) {
    return this.withIndex(
      bookId,
      signal,
      async (root, book, source) => {
        const { documents, diagnostics } = await this.scan(
          root,
          bookId,
          signal,
          async (ref) => {
            // A cold dependency scan already has these bytes. A definitive miss saves
            // another disk read. Cached facts alone say nothing about this query.
            let matched: boolean | undefined;
            const facts = await this.readEntry(
              root,
              bookId,
              ref,
              book,
              source,
              'dependencies',
              false,
              signal,
              {
                inspect: async (document) => {
                  matched = await hasMatch(document);
                },
              },
            );
            return { ...facts, matched };
          },
          this.batches.width,
          'search',
          source,
        );
        const { duplicateBeats, broken } = new BookIndex().diagnose(documents);
        return {
          documents: documents.map(({ type, id, fields, revision, matched }) => ({
            type,
            id,
            fields,
            revision,
            matched,
          })),
          incomplete: !!(diagnostics.length || duplicateBeats || broken.size),
        };
      },
      false,
      outer,
    );
  }

  // One short batch shares root checks, never the bytes of an unverified candidate.
  async searchBatch<T>(
    bookId: string,
    source: BatchSource,
    refs: DocMetadata[],
    signal: AbortSignal,
    reuse: (ref: DocMetadata, revision: string) => T | undefined,
    compute: (ref: DocMetadata, document: Manuscript) => Promise<T | undefined>,
  ) {
    const key = this.locationKey(bookId);
    const { root, identity } = await this.batches.read('search', signal, async () => {
      await this.waitForWrites(bookId, signal);
      const root = await this.checkedRoot(bookId);
      return { root, identity: await directoryIdentity(root, this.options.probe) };
    });
    if (this.sourceLocation(bookId, identity) !== source.location) throw this.unavailableBook();
    const current = this.indexes.get(key);
    const book = current?.identity === identity ? current : undefined;
    const generation = book?.generation;
    const results = await Promise.all(
      refs.map((ref) =>
        this.batches.read('search', signal, async () => {
          using reading = source.reads.start(ref);
          const { started } = reading;
          const load = async (publish?: (update: () => void) => void) => {
            await this.waitForWrites(bookId, signal);
            if (this.sourceLocation(bookId, identity) !== source.location) throw this.unavailableBook();
            const path = docPath(root, bookId, ref);
            const before = documentStamp(await this.checkedFile(root, path));
            signal.throwIfAborted();
            const bytes = await fs.readFile(path, { signal });
            this.options.probe?.file(docKey(ref), bytes.length);
            signal.throwIfAborted();
            const revision = this.readRevision(bytes);
            if (before !== (await this.stamp(path))) {
              publish?.(() => book!.invalidate(ref));
              source.reads.invalidate();
              source.reads.body(ref, started);
              return;
            }
            signal.throwIfAborted();
            const result = reuse(ref, revision);
            if (result !== undefined) {
              publish?.(() => {
                if (book!.index.revision(ref, before) !== revision) book!.index.invalidate(ref);
              });
              source.reads.header(ref, started, before, ref.fields.order, revision);
              return { result };
            }
            const document = this.decodeSource(ref, bytes, revision, book);
            source.reads.header(ref, started, before, document.fields.order, revision);
            publish?.(() => book!.index.putDocument(document, before, true));
            return { document };
          };
          const entry = await (book ? book.reading(ref, load) : load()).catch(() => {
            if (!signal.aborted) source.reads.body(ref, started);
            return undefined;
          });
          signal.throwIfAborted();
          if (!entry || !entry.document) return entry?.result;
          const release = this.batches.track(entry.document.body);
          try {
            return await compute(ref, entry.document);
          } finally {
            release?.();
          }
        }),
      ),
    );
    const after = await this.batches.read('search', signal, () =>
      directoryIdentity(root, this.options.probe),
    );
    signal.throwIfAborted();
    if (this.sourceLocation(bookId, after) !== source.location) {
      if (book && this.indexes.get(key) === book) this.indexes.drop(key);
      throw this.unavailableBook();
    }
    return {
      results,
      cacheable: this.sourceCurrent(bookId, source) && !book?.retired && generation === book?.generation,
    };
  }

  // Keep the body inside the scheduled operation, returning only compact search results.
  async searchDocument<T>(
    bookId: string,
    ref: DocRef,
    signal: AbortSignal,
    compute: (document: Manuscript) => Promise<T>,
  ) {
    await this.waitForWrites(bookId, signal);
    return this.batches.read('search', signal, async () => {
      let document: Manuscript;
      try {
        document = await this.readDocument(bookId, ref, signal, false, undefined, true);
      } catch {
        signal.throwIfAborted();
        return;
      }
      const release = this.batches.track(document.body);
      try {
        return await compute(document);
      } finally {
        release?.();
      }
    });
  }

  async memoryDocuments(
    bookId: string,
    signal?: AbortSignal,
    defer?: { except?: string },
    outer?: BatchSource,
  ) {
    return this.withIndex(
      bookId,
      signal,
      async (root, book, source) => {
        const { documents, complete, diagnostics } = await this.scan(
          root,
          bookId,
          signal,
          (ref) =>
            this.readEntry(
              root,
              bookId,
              ref,
              book,
              source,
              defer && ref.type === 'chapter' && ref.id !== defer.except ? 'memory' : 'body',
              false,
              signal,
              { scan: true },
            ),
          this.batches.width,
          'memory',
          source,
        );
        return { documents, complete: complete && !diagnostics.length };
      },
      false,
      outer,
    );
  }

  /** For revision-sensitive consumers. Never serves a draft or a superseded saved revision. */
  async readSavedDocument(bookId: string, ref: DocRef, signal?: AbortSignal) {
    return this.withIndex(bookId, signal, (root, book, source) =>
      this.readEntry(root, bookId, ref, book, source, 'body', true, signal, { reuseParse: true }),
    );
  }
  async readBook(bookId: string): Promise<BookView> {
    const { documents, ...diagnostics } = await this.readAll(bookId);
    return { documents: documents.map(({ body: _, ...summary }) => summary), ...diagnostics };
  }
  private async readMetadata(
    root: string,
    bookId: string,
    ref: DocRef,
    signal?: AbortSignal,
  ): Promise<DocMetadata> {
    signal?.throwIfAborted();
    const path = docPath(root, bookId, ref);
    const info = await this.checkedFile(root, path);
    signal?.throwIfAborted();
    if (ref.type === 'outline') return { ...ref, fields: {} };
    const file = await fs.open(path, 'r');
    let header: Uint8Array | undefined;
    try {
      signal?.throwIfAborted();
      const probe = this.options.probe;
      probe?.io('header');
      header = await readFrontmatter(
        file,
        Number(info.size),
        probe && ((bytes) => probe.io('headerBytes', bytes)),
      );
    } finally {
      await file.close();
    }
    signal?.throwIfAborted();
    const fields = header
      ? parseDocumentMetadata(ref, header)
      : (await this.readAt(root, bookId, ref, signal)).fields;
    return { ...ref, fields };
  }
  async readNavigation(
    bookId: string,
    signal?: AbortSignal,
    begin?: ViewReadContext['begin'],
    background?: BatchKind,
    outer?: BatchSource,
  ): Promise<BookNavigationView> {
    return this.withIndex(
      bookId,
      signal,
      async (root, book, source) => {
        const force = begin?.().reconcile === true;
        this.options.probe?.add('navigation');
        const list = () => this.enumerate(root, bookId, signal, true, source);
        const { refs, directories, diagnostics } = await (background
          ? this.batches.read(background, signal, list)
          : list());
        if (this.options.probe) await this.options.probe.pause('enumerated', signal);
        const documents: DocMetadata[] = [],
          unreadable: DocRef[] = [];
        const width = background ? this.batches.width : 12;
        for (let offset = 0; offset < refs.length; offset += width) {
          if (offset && this.options.probe) await this.options.probe.pause('batch', signal);
          signal?.throwIfAborted();
          const results = await Promise.all(
            refs.slice(offset, offset + width).map(async (ref) => {
              try {
                this.options.probe?.add('metadata');
                const read = () =>
                  this.readEntry(root, bookId, ref, book, source, 'metadata', force, signal, {
                    eligibilityOnly: background === 'search',
                  });
                return {
                  document: await (background ? this.batches.read(background, signal, read) : read()),
                };
              } catch (e) {
                // Let the rest of the batch close its handles before reporting cancellation.
                if (signal?.aborted) return {};
                // A disappearance after enumeration is not proof that the directory was complete.
                const missingRootFile = (ref.type === 'book' || ref.type === 'outline') && absent(e);
                return {
                  unreadable: missingRootFile ? undefined : ref,
                  diagnostic: documentReadDiagnostic(ref, e),
                };
              }
            }),
          );
          signal?.throwIfAborted();
          for (const result of results) {
            if (result.document) documents.push(result.document);
            if (result.unreadable) unreadable.push(result.unreadable);
            if (result.diagnostic) diagnostics.push(result.diagnostic);
          }
          if (background) await this.batches.checkpoint(background, signal);
        }
        signal?.throwIfAborted();
        documents.sort(compare);
        return { documents, unreadable, directories, ...diagnosticView(diagnostics) };
      },
      false,
      outer,
    );
  }
  async listBooks(signal?: AbortSignal, reconcile = false): Promise<LibraryView> {
    signal?.throwIfAborted();
    this.options.probe?.add('library');
    if (this.options.probe) await this.options.probe.pause('library', signal);
    const books: PersonalBook[] = [],
      diagnostics: ReturnType<typeof readDiagnostic>[] = [];
    for (const dir of await fs.readdir(this.canonicalRoot, { withFileTypes: true })) {
      signal?.throwIfAborted();
      if (!dir.isDirectory() || dir.isSymbolicLink() || !isId(dir.name)) continue;
      try {
        const id = dir.name;
        const summary = this.enqueue(
          id,
          async () => {
            signal?.throwIfAborted();
            const root = await this.checkedRoot(id);
            signal?.throwIfAborted();
            this.options.probe?.add('libraryFiles');
            const doc = await this.readActive(root, id, { type: 'book', id }, signal);
            const first = !this.histories.has(id);
            const history = this.history(id);
            const times = await history.read(root, this.externalChange ? 'summary' : 'reconcile');
            if ((first || reconcile) && this.externalChange) this.pendingChecks.add(id);
            if (history.failed)
              diagnostics.push(readDiagnostic(id, '作品时间记录不可用', { id: 'bookTimeUnavailable' }));
            return { ...this.summaryOf(doc), ...times };
          },
          false,
          'history',
        );
        books.push(await waitForRead(summary, signal));
      } catch (e) {
        signal?.throwIfAborted();
        diagnostics.push(
          readDiagnostic(
            dir.name,
            e instanceof WorkspaceError ? e.message : '无法读取作品',
            e instanceof WorkspaceError ? e.feedback : { id: 'bookUnreadable' },
          ),
        );
      }
    }
    signal?.throwIfAborted();
    books.sort(compareBooks);
    if (this.pendingChecks.size) void this.checkLibraryTimes();
    return { books, trash: [], ...diagnosticView(diagnostics) };
  }
  async createBook(
    input: { title: string; summary: string; genre?: string; style?: string },
    diagnostic = noDiagnostic,
  ) {
    const id = randomUUID();
    const operation = beginCommit(id, diagnostic, 'create', 2);
    try {
      const root = this.bookRoot(id);
      const title = input.title?.trim(),
        body = input.summary?.trim();
      const text = renderDocument(
        { type: 'book', id },
        { title, genre: input.genre?.trim() || undefined, style: input.style?.trim() || undefined },
        body,
      );
      const staging = join(this.canonicalRoot, `.pending-${id}`);
      await fs.mkdir(staging);
      try {
        for (const folder of Object.values(itemFolders)) await fs.mkdir(join(staging, folder));
        await fs.writeFile(join(staging, 'book.md'), text, 'utf8');
        await fs.writeFile(join(staging, 'outline.md'), '', 'utf8');
        const initial = await initializeHistory(staging, new Date().toISOString());
        await fs.rename(staging, root);
        this.histories.set(id, new LibraryHistory(initial, this.options.probe));
      } catch (error) {
        const actual = await fs.realpath(staging).catch(() => undefined);
        if (actual && beneath(this.canonicalRoot, actual) && !relative(actual, staging))
          await fs.rm(actual, { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
      const ref = { type: 'book', id } as const;
      operation.trace('workspace.document.committed', {
        ...traceDocument(ref),
        operation: 'write',
        revision: digest(text),
      });
      operation.trace('workspace.document.committed', {
        ...traceDocument({ type: 'outline', id: 'outline' }),
        operation: 'write',
        revision: digest(''),
      });
      operation.finish('ok', 2, 0);
      this.changed(id, [ref], operation);
      return { id, title };
    } catch (error) {
      operation.finish('failed', 0, 2, classified(error));
      throw error;
    }
  }
  get busyWithManuscripts() {
    return this.writes.size > 0 || this.batches.busy;
  }
  // Only sample the version under the queue. Snapshot file I/O happens on the transfer thread.
  exportVersion(bookId: string) {
    return this.enqueue(bookId, async () => {
      const key = this.locationKey(bookId);
      const root = await this.checkedRoot(bookId);
      const stat = await fs.lstat(root, { bigint: true });
      return {
        root,
        location: [stat.dev, stat.ino, this.locationEpochs.get(key)].join('/'),
        version: this.manuscriptVersions.get(key) ?? 0,
      };
    });
  }
  async publishImport(id: string, staging: string) {
    return this.enqueue(id, async () => {
      if (!(await this.trashDirectoryMissing(id))) throw this.trashConflict();
      await this.moveDirectory(staging, this.bookRoot(id));
    });
  }
  prepareDuplicate(bookId: string) {
    return this.enqueue(bookId, async () => {
      const root = await this.checkedRoot(bookId);
      const original = await this.readActive(root, bookId, { type: 'book', id: bookId });
      const key = this.locationKey(bookId);
      const epoch = this.locationEpochs.get(key);
      const version = this.manuscriptVersions.get(key);
      const identity = await fs.lstat(root, { bigint: true });
      const id = randomUUID();
      const book: PendingCopy = {
        ...this.summaryOf(original),
        id,
        createdAt: new Date().toISOString(),
        lastEditedAt: null,
        copying: true,
      };
      const publish = (beforePublish?: () => Promise<void>) =>
        withCopyDirectory(this.canonicalRoot, id, async (staging) => {
          const { files, initial } = await stageManuscript(root, staging, original, book);
          await beforePublish?.();
          await this.enqueue(bookId, async () => {
            if (epoch !== this.locationEpochs.get(key) || version !== this.manuscriptVersions.get(key))
              throw new CopySourceChanged();
            const current = await fs.lstat(await this.checkedRoot(bookId), { bigint: true });
            if (current.dev !== identity.dev || current.ino !== identity.ino)
              throw new CopySourceChanged();
            await confirmSource(root, files);
            if (!(await this.trashDirectoryMissing(id))) throw this.trashConflict();
            await this.moveDirectory(staging, this.bookRoot(id));
            this.histories.set(id, new LibraryHistory(initial, this.options.probe));
          });
        });
      return { book, publish };
    });
  }
  private locationKey(bookId: string) {
    if (!isId(bookId)) throw new WorkspaceError('无效作品 ID', 'invalid_id', { id: 'bookInvalidId' });
    return process.platform === 'win32' ? bookId.toLowerCase() : bookId;
  }
  private enqueue<T>(
    bookId: string,
    issue: () => Promise<T>,
    lifecycle = false,
    only?: DocRef | 'history',
  ) {
    if (!isId(bookId))
      return Promise.reject(new WorkspaceError('无效作品 ID', 'invalid_id', { id: 'bookInvalidId' }));
    const key = this.locationKey(bookId);
    const epoch = this.locationEpochs.get(key);
    const scopes = this.writeScopes.get(key) ?? new Set<{ only?: string }>();
    const scope = { only: only === 'history' ? only : only && docKey(only).toLowerCase() };
    scopes.add(scope);
    this.writeScopes.set(key, scopes);
    const turn = (this.writes.get(key) ?? Promise.resolve()).then(() => {
      if (!lifecycle && epoch !== this.locationEpochs.get(key)) throw this.unavailableBook();
      return issue();
    });
    const tail = turn.catch(() => undefined);
    this.writes.set(key, tail);
    void tail.then(() => {
      scopes.delete(scope);
      if (!scopes.size) this.writeScopes.delete(key);
      if (this.writes.get(key) === tail) this.writes.delete(key);
    });
    return turn;
  }
  private changed(
    bookId: string,
    docs: DocRef[],
    operation: ReturnType<typeof beginCommit>,
    autosaveId?: string,
  ) {
    const journalSeq = this.options.onChange?.(bookId, docs, operation.changeId, autosaveId);
    if (typeof journalSeq === 'number')
      operation.trace('workspace.notified', { journalSeq, count: docs.length, reason: 'managed' });
  }
  deleteBook(bookId: string, diagnostic = noDiagnostic, location: 'personal' | 'trash' = 'personal') {
    return this.enqueue(
      bookId,
      async () => {
        const operation = beginCommit(bookId, diagnostic, 'delete', 1);
        const ref = { type: 'book', id: bookId } as const;
        try {
          const dir =
            location === 'trash' ? await this.checkedTrashBook(bookId) : await this.checkedRoot(bookId);
          operation.trace('workspace.preconditions', { outcome: 'ok', count: 1 });
          await fs.rm(dir, { recursive: true, force: false });
          this.locationChanged(bookId);
          operation.trace('workspace.document.committed', {
            ...traceDocument(ref),
            operation: 'delete',
          });
          operation.finish('ok', 1, 0);
        } catch (error) {
          operation.finish('failed', 0, 1, classified(error));
          throw error;
        }
        this.changed(bookId, [ref], operation);
      },
      true,
    );
  }
  /** The one book-local memory sidecar shares the book's write/delete queue. */
  updateBookMemory<T>(
    bookId: string,
    edit: (source?: string) => { value: T; replacement?: string },
    options: { signal?: AbortSignal; bestEffort?: boolean; source?: BatchSource } = {},
  ): Promise<{ value: T; storage: 'unchanged' | 'created' | 'updated' | 'write_failed' }> {
    return this.enqueue(bookId, async () => {
      options.signal?.throwIfAborted();
      const root = await this.checkedRoot(bookId);
      const path = join(root, '.fiction-writer', 'memory.json');
      const limit = 2_000_000;
      let source: string | undefined;
      try {
        await this.checkFileParent(root, path);
        const file = await fs.lstat(path);
        if (!file.isFile() || file.isSymbolicLink() || file.size > limit)
          throw new WorkspaceError('作品记忆文件不可用', undefined, { id: 'memoryFileUnavailable' });
        source = await fs.readFile(path, { encoding: 'utf8', signal: options.signal });
        if (Buffer.byteLength(source) > limit)
          throw new WorkspaceError('作品记忆超过限制', undefined, { id: 'memoryTooLarge' });
      } catch (error) {
        if (!absent(error)) throw error;
      }
      options.signal?.throwIfAborted();
      const expected = options.source;
      const verify =
        expected &&
        (async () => {
          const identity = await directoryIdentity(root, this.options.probe);
          if (
            !this.sourceCurrent(bookId, expected) ||
            this.sourceLocation(bookId, identity) !== expected.location
          )
            throw staleRead;
        });
      await verify?.();
      options.signal?.throwIfAborted();
      const { value, replacement } = edit(source);
      if (replacement !== undefined && replacement !== source) {
        // A newer derived inventory takes precedence over an older one.
        if (
          expected &&
          expected.memoryRevision !== (this.memoryRevisions.get(this.locationKey(bookId)) ?? 0)
        )
          return { value, storage: 'unchanged' };
        try {
          if (Buffer.byteLength(replacement) > limit)
            throw new WorkspaceError('作品记忆超过限制', undefined, { id: 'memoryTooLarge' });
          await this.checkFileParent(root, path, true);
          await this.replace(path, replacement, options.signal, verify);
          if (options.source)
            this.memoryRevisions.set(this.locationKey(bookId), options.source.memoryRevision + 1);
          return { value, storage: source === undefined ? 'created' : 'updated' };
        } catch (error) {
          options.signal?.throwIfAborted();
          if (error === staleRead || !options.bestEffort) throw error;
          return { value, storage: 'write_failed' };
        }
      }
      return { value, storage: 'unchanged' };
    });
  }
  private async revision(root: string, bookId: string, ref: DocRef, observer?: BatchSource) {
    try {
      const source = observer ?? (await this.directSource(root, bookId));
      return await this.readFileSource(
        root,
        bookId,
        ref,
        undefined,
        source,
        (_bytes, revision) => revision,
      );
    } catch (e) {
      if (absent(e)) return null;
      throw e;
    }
  }
  private async replace(
    path: string,
    text: string,
    signal?: AbortSignal,
    checkRevision?: () => Promise<void>,
  ) {
    const temp = join(dirname(path), `.${randomUUID()}.tmp`);
    try {
      const staged = this.options.probe?.timer('stage');
      await fs.writeFile(temp, text, { encoding: 'utf8', flag: 'wx', signal });
      staged?.();
      signal?.throwIfAborted();
      await this.options.beforeReplace?.(path);
      if (this.options.probe) await this.options.probe.pause('beforeReplace', signal);
      if (checkRevision && this.options.probe) await this.options.probe.run('verify', checkRevision);
      else await checkRevision?.();
      signal?.throwIfAborted();
      const replaced = this.options.probe?.timer('replace');
      await fs.rename(temp, path);
      replaced?.();
    } finally {
      await fs.unlink(temp).catch(() => undefined);
    }
  }
  private reserveDocuments(bookId: string, sessionId: string | undefined, docs: DocRef[]) {
    return sessionId && this.options.occupancy
      ? this.options.occupancy.reserve(bookId, sessionId, docs)
      : undefined;
  }
  private async describeBusy(bookId: string, error: DocumentBusyError) {
    // A rejection can happen inside the write queue or while its head is publishing.
    const doc = await this.checkedRoot(bookId)
      .then((root) => this.readActive(root, bookId, error.busy.document))
      .catch(() => undefined);
    const title = doc?.fields.title || doc?.fields.name;
    return title ? new DocumentBusyError({ ...error.busy, title }) : error;
  }
  async withWriterDocument<T>(bookId: string, sessionId: string, doc: DocRef, work: () => Promise<T>) {
    let release: (() => void) | undefined;
    try {
      release = this.reserveDocuments(bookId, sessionId, [doc]);
    } catch (error) {
      throw error instanceof DocumentBusyError ? await this.describeBusy(bookId, error) : error;
    }
    try {
      return await work();
    } finally {
      release?.();
    }
  }
  async writeChanges(
    bookId: string,
    changes: Change[],
    signal?: AbortSignal,
    guards: Guard[] = [],
    diagnostic = noDiagnostic,
    bindNewClues = false,
    expectedChapterPlacement?: string,
    options?: WorkspaceWriteOptions,
  ): Promise<WriteReport> {
    let release: (() => void) | undefined;
    try {
      if (!signal?.aborted)
        release = this.reserveDocuments(
          bookId,
          options?.writerSessionId ?? options?.origin?.sessionId,
          changes,
        );
    } catch (error) {
      if (!(error instanceof DocumentBusyError)) throw error;
      const busy = await this.describeBusy(bookId, error);
      const operation = beginCommit(
        bookId,
        diagnostic,
        changes.every((change) => 'delete' in change) ? 'delete' : 'write',
        changes.length,
      );
      operation.trace('workspace.preconditions', {
        outcome: 'failed',
        reason: 'document_busy',
        count: changes.length,
      });
      operation.finish('failed', 0, changes.length, 'document_busy');
      return Object.defineProperty(
        {
          committed: [],
          pending: changes.map(refOf),
          reason: 'document_busy',
          error: busy.message,
          documentBusy: busy.busy,
        },
        'errorFeedback',
        { value: feedbackOf(busy) },
      );
    }
    try {
      const probe = this.options.probe;
      const dequeued = probe?.timer('queue');
      const write = () =>
        this.commit(
          bookId,
          changes,
          signal,
          guards,
          diagnostic,
          bindNewClues,
          expectedChapterPlacement,
          options,
        );
      return await this.enqueue(
        bookId,
        () => {
          dequeued?.();
          return probe ? probe.run('planning', write) : write();
        },
        false,
        options?.autosaveId && changes.length === 1 ? changes[0] : undefined,
      );
    } finally {
      release?.();
    }
  }
  private async commit(
    bookId: string,
    changes: Change[],
    signal: AbortSignal | undefined,
    guards: Guard[],
    diagnostic: ReportDiagnostic,
    bindNewClues: boolean,
    expectedChapterPlacement?: string,
    options?: WorkspaceWriteOptions,
  ): Promise<WriteReport> {
    let pending = changes.map(refOf);
    let invalidReferences: InvalidReference[] | undefined;
    const committed: DocRef[] = [];
    const changedDocuments: DocRef[] = [];
    const savedRevisions = new Map<string, FileRecord | undefined>();
    if (!changes.length) return { committed, pending };
    const operation = beginCommit(
      bookId,
      diagnostic,
      changes.every((change) => 'delete' in change) ? 'delete' : 'write',
      changes.length,
    );
    let attempting: DocRef | undefined;
    let preconditionsPassed = false;
    let plan: Awaited<ReturnType<typeof planChanges>> | undefined;
    let failure: string | undefined;
    let review: ReviewCommit | undefined;
    let releasePlanned: (() => void) | undefined;
    try {
      signal?.throwIfAborted();
      const root = await this.checkedRoot(bookId);
      const observer = await this.directSource(root, bookId);
      const matchesRevision = async (
        ref: DocRef,
        expected: string | null,
        step: 'guard' | 'plan' | 'replace',
        observed?: string,
      ) => {
        const actual = observed ?? (await this.revision(root, bookId, ref, observer));
        if (actual === expected) return true;
        operation.trace('workspace.conflict', {
          ...traceDocument(ref),
          step,
          reason: 'conflict',
          expectedRevision: expected ?? undefined,
          actualRevision: actual ?? undefined,
        });
        return false;
      };
      await fs.access(join(root, 'book.md'));
      const paths = changes.map((change) => docPath(root, bookId, change));
      if (paths.some((path) => !beneath(root, path)))
        throw new WorkspaceError('无效文件路径', undefined, { id: 'writeInvalidPath' });
      if (
        new Set(paths.map((path) => (process.platform === 'win32' ? path.toLowerCase() : path))).size !==
        changes.length
      )
        throw new WorkspaceError('同一次批量操作不能重复修改同一文档', undefined, {
          id: 'writeDuplicateDocument',
        });
      for (const guard of guards)
        if (!(await matchesRevision(guard, guard.revision, 'guard')))
          throw new WorkspaceError(`${docKey(guard)} 已变化，请重新读取`, 'conflict', {
            id: 'documentChanged',
            params: { document: docKey(guard) },
          });
      const probe = this.options.probe;
      const request = { changes, options, guards, bindNewClues, expectedChapterPlacement };
      const checkPlan = (ref: DocRef, expected: string | null, observed?: string) =>
        matchesRevision(ref, expected, 'plan', observed);
      const readCurrent = async (ref: DocRef) => {
        try {
          const doc = await this.readAt(root, bookId, ref, undefined, { observer });
          // A path can resolve even though the exact ID is absent from the full inventory.
          const path = docPath(root, bookId, ref);
          probe?.io('stat');
          return basename(await fs.realpath(path)) === basename(path) ? doc : null;
        } catch (error) {
          if (
            absent(error) ||
            error instanceof WorkspaceError ||
            (error as NodeJS.ErrnoException)?.code === 'ERR_ENCODING_INVALID_ENCODED_DATA'
          )
            return null;
          return undefined;
        }
      };
      const local = this.options.fullPlanning
        ? 'disabled'
        : await planBody(request, readCurrent, checkPlan, () => probe?.timer('references'));
      let references: (() => void) | undefined;
      if (typeof local === 'string') {
        probe?.add('plan:full');
        probe?.add('plan:full:' + local);
        const { documents, diagnostics } = await this.load(root, bookId, observer);
        if (expectedChapterPlacement !== undefined) {
          const actualRevision = chapterPlacementFingerprint(documents);
          if (actualRevision !== expectedChapterPlacement) {
            operation.trace('workspace.conflict', {
              ...traceDocument(refOf(changes[0])),
              step: 'guard',
              reason: 'conflict',
              expectedRevision: expectedChapterPlacement,
              actualRevision,
            });
            throw new WorkspaceError('章节顺序或前后已写状态已变化，请重新核对衔接。', 'conflict', {
              id: 'writeChapterOrderChanged',
            });
          }
        }
        plan = await planChanges(request, documents, diagnostics.length > 0, checkPlan, () => {
          references = probe?.timer('references');
        });
      } else {
        probe?.add('plan:local');
        plan = local.plan;
      }
      const { original, projected, ordered, removed, removedBeats, planned, referenceFields } = plan;
      pending = ordered.map((item) => item.ref);
      releasePlanned = this.reserveDocuments(
        bookId,
        options?.writerSessionId ?? options?.origin?.sessionId,
        pending,
      );
      invalidReferences =
        typeof local === 'string' ? invalidPlanReferences(plan, bindNewClues) : local.invalid;
      references?.();
      if (invalidReferences) throw invalidReferenceError(invalidReferences);
      if (this.options.review && options?.origin?.bookId === bookId) {
        const requested = new Map(changes.map((change) => [docKey(change), change]));
        const eligible = ordered.flatMap<ReviewCommitFile>(({ ref, expect, text }) => {
          const key = docKey(ref);
          const before = original.get(key);
          const after = projected.get(key);
          const change = requested.get(key);
          const bodyChanged = change && 'body' in change && change.body !== before?.body;
          const fields = referenceFields.get(key) ?? [];
          if (ref.type === 'book' || text === undefined || !after) return [];
          if (!before) {
            // The creation itself is outside review. Only its confirmed initial description
            // gets an empty-body baseline, with no fabricated pre-creation file revision.
            if (
              expect !== null ||
              !bodyChanged ||
              !after.body.trim() ||
              (ref.type !== 'subject' && ref.type !== 'clue')
            )
              return [];
            const baseline: ReviewBaseline = { ...after, body: '', revision: null };
            return [{ before: baseline, after, fields: [] }];
          }
          if (
            before.revision !== expect ||
            (!fields.length && (!bodyChanged || before.body === after.body))
          )
            return [];
          return [{ before, after, fields }];
        });
        if (eligible.some(({ before, after }) => before.body !== after.body)) {
          review = {
            origin: options.origin,
            changeId: operation.changeId,
            files: await Promise.all(
              eligible.map(async (file) => ({
                ...file,
                beforeIdentity:
                  file.before.revision === null
                    ? undefined
                    : await fileIdentity(docPath(root, bookId, file.before)),
              })),
            ),
            coupled: !!options.coupled || referenceFields.size > 0,
          };
          await this.options.review.prepare(review).catch(() => undefined);
        }
      }
      preconditionsPassed = true;
      operation.trace('workspace.preconditions', {
        outcome: 'ok',
        count: pending.length,
        guardCount: guards.length,
      });
      for (const item of ordered) {
        signal?.throwIfAborted();
        attempting = item.ref;
        const path = docPath(root, bookId, item.ref);
        const checkRevision = async () => {
          if (!(await matchesRevision(item.ref, item.expect, 'replace')))
            throw new WorkspaceError(`${docKey(item.ref)} 的文件已变化，请重新读取`, 'conflict', {
              id: 'documentFileChanged',
              params: { document: docKey(item.ref) },
            });
        };
        const checkReplacement =
          options?.reviewUndo || (options?.autosaveId && removedBeats.size)
            ? async () => {
                await checkRevision();
                if (item.ref.type !== 'outline' || !removedBeats.size) return;
                // An external editor can add references while the temporary replacement is being written.
                const current = await this.load(root, bookId, observer);
                if (options?.autosaveId && current.diagnostics.length)
                  throw new WorkspaceError('无法核对关联，请手动保存', 'manual_required');
                for (const doc of current.documents) {
                  const key = docKey(doc);
                  const replacement = planned.get(key);
                  const next = projected.get(key);
                  const final = next && replacement?.expect === doc.revision ? next : doc;
                  if (unlinkRemoved(final, removed, removedBeats).changed) {
                    if (options?.autosaveId)
                      throw new WorkspaceError('大纲关联已变化，请手动保存', 'manual_required');
                    throw new WorkspaceError('撤回会修改审阅范围外的关联。', 'invalid_references', {
                      id: 'documentInvalidReferences',
                      params: { document: key, references: [...removedBeats] },
                    });
                  }
                }
                await checkRevision();
              }
            : checkRevision;
        if (item.text === undefined || options?.reviewUndo) await checkRevision();
        if (item.text === undefined) await fs.unlink(path);
        else {
          await this.checkFileParent(root, path, true);
          await this.replace(path, item.text, signal, checkReplacement);
        }
        // Confirm before any probe, secondary observer or readback can intervene.
        const fact: DocumentCommit = {
          changeId: operation.changeId,
          sequence: committed.length,
          bookId,
          document: item.ref,
          previousRevision: item.expect,
          ...(item.text === undefined
            ? { operation: 'delete' as const }
            : { operation: 'write' as const, revision: projected.get(docKey(item.ref))!.revision }),
        };
        committed.push(fact.document);
        options?.batch?.commits.push(fact);
        attempting = undefined;
        pending.shift();
        const { revision } = fact;
        // The receipt describes what was replaced. A subsequent stat can already refer to
        // an external edit, so bind a fresh stamp only after a verified file read.
        this.indexes.get(this.locationKey(bookId))?.invalidate(item.ref);
        if (this.options.probe) await this.options.probe.pause('afterReplace');
        savedRevisions.set(
          relative(root, path).split(sep).join('/'),
          revision ? { revision, stamp: '' } : undefined,
        );
        if (item.text === undefined || revision !== item.expect) {
          changedDocuments.push(item.ref);
          observer.reads.committed(item.ref, revision, projected.get(docKey(item.ref))?.fields.order);
        }
        operation.trace('workspace.document.committed', {
          ...traceDocument(fact.document),
          operation: fact.operation,
          revision,
          expectedRevision: fact.previousRevision ?? undefined,
        });
        if (review?.files.some(({ after }) => docKey(after) === docKey(item.ref)) && this.options.review)
          await this.options.review
            .confirm(review, item.ref, await fileIdentity(path))
            .catch(() => undefined);
        try {
          await options?.onCommitted?.(fact.document, revision);
        } catch {
          // A best-effort listener cannot revoke a completed replacement.
        }
        if (options?.reviewMapping) {
          const key = docKey(item.ref),
            before = original.get(key),
            after = projected.get(key);
          if (before && after && before.revision === options.reviewMapping.base)
            await this.options.review
              ?.saved?.(bookId, before, after, options.reviewMapping)
              .catch(() => undefined);
        }
      }
      return { committed, pending };
    } catch (error) {
      const e = error instanceof DocumentBusyError ? await this.describeBusy(bookId, error) : error;
      failure = classified(e, signal);
      if (options?.batch && preconditionsPassed) {
        options.batch.stop(
          attempting,
          pending,
          plan?.removedBeats,
          (ref) => plan?.original.get(docKey(ref))?.fields,
        );
      }
      if (!preconditionsPassed)
        operation.trace('workspace.preconditions', {
          outcome: 'failed',
          reason: failure,
          count: pending.length,
          guardCount: guards.length,
        });
      for (const ref of pending.slice(0, 64))
        operation.trace('workspace.document.pending', traceDocument(ref));
      const report: WriteReport = {
        committed,
        pending,
        ...(invalidReferences && { invalidReferences }),
        ...(e instanceof DocumentBusyError && { documentBusy: e.busy }),
        reason: e instanceof WorkspaceError && e.code === 'manual_required' ? e.code : failure,
        error: e instanceof Error ? e.message : '写入失败',
      };
      const feedback = e instanceof Error ? feedbackOf(e) : { id: 'writeFailed' };
      // The desktop RPC copies this property onto its reply. Tool receipts keep their original JSON.
      return feedback ? Object.defineProperty(report, 'errorFeedback', { value: feedback }) : report;
    } finally {
      if (committed.length) {
        const key = this.locationKey(bookId);
        if (changedDocuments.length)
          this.manuscriptVersions.set(key, (this.manuscriptVersions.get(key) ?? 0) + 1);
        const updated = this.options.probe?.timer('historyUpdate');
        await this.history(bookId).committed(
          this.bookRoot(bookId),
          savedRevisions,
          changedDocuments.length > 0,
        );
        updated?.();
      }
      const reviewed = this.options.probe?.timer('review');
      if (review) await this.options.review?.finish(review, committed).catch(() => undefined);
      const captured = new Set(review?.files.map(({ after }) => docKey(after)));
      this.options.review?.interrupt(
        bookId,
        changedDocuments.filter((ref) => !captured.has(docKey(ref))),
      );
      reviewed?.();
      const outcome = !failure
        ? 'ok'
        : committed.length
          ? 'partial'
          : ['conflict', 'cancelled'].includes(failure)
            ? failure
            : 'failed';
      operation.finish(outcome, committed.length, pending.length, failure);
      try {
        const notified = this.options.probe?.timer('notify');
        if (committed.length) this.changed(bookId, committed, operation, options?.autosaveId);
        notified?.();
      } finally {
        releasePlanned?.();
      }
    }
  }
  async deleteDocument(
    bookId: string,
    ref: DocRef,
    signal?: AbortSignal,
    diagnostic = noDiagnostic,
    options?: WorkspaceWriteOptions,
  ) {
    let expect: string;
    try {
      const key = this.locationKey(bookId);
      const epoch = this.locationEpochs.get(key);
      await this.writes.get(key);
      const root = await this.checkedRoot(bookId),
        current = await this.revision(root, bookId, ref);
      if (epoch !== this.locationEpochs.get(key)) throw this.unavailableBook();
      if (!current) throw new WorkspaceError('文档不存在', 'ENOENT', { id: 'documentMissing' });
      expect = current;
    } catch (error) {
      const operation = beginCommit(bookId, diagnostic, 'delete', 1),
        reason = classified(error, signal);
      operation.trace('workspace.preconditions', {
        ...traceDocument(ref),
        outcome: 'failed',
        reason,
        count: 1,
      });
      operation.finish('failed', 0, 1, reason);
      throw error;
    }
    return this.writeChanges(
      bookId,
      [{ ...refOf(ref), expect, delete: true }],
      signal,
      [],
      diagnostic,
      false,
      undefined,
      options,
    );
  }
  writeDocument(bookId: string, doc: Manuscript, signal?: AbortSignal, diagnostic = noDiagnostic) {
    return this.writeChanges(
      bookId,
      [{ ...refOf(doc), expect: doc.revision || null, fields: doc.fields, body: doc.body }],
      signal,
      [],
      diagnostic,
    );
  }
  async writeDesktopDocument(
    bookId: string,
    doc: Manuscript,
    diagnostic = noDiagnostic,
    reviewMapping?: ReviewMapping,
    autosaveId?: string,
  ): Promise<DesktopDocumentWriteReport> {
    const { committedRevisions, ...report } = await this.writeDesktopChanges(
      bookId,
      [{ ...refOf(doc), expect: doc.revision || null, fields: doc.fields, body: doc.body }],
      diagnostic,
      reviewMapping,
      autosaveId,
      true,
    );
    const committedRevision = committedRevisions.find(
      ({ doc: target }) => docKey(target) === docKey(doc),
    )?.revision;
    return committedRevision === undefined ? report : { ...report, committedRevision };
  }
  async writeDesktopChanges(
    bookId: string,
    changes: Change[],
    diagnostic = noDiagnostic,
    reviewMapping?: ReviewMapping,
    autosaveId?: string,
    desktopDocument = false,
  ): Promise<DesktopChangesWriteReport> {
    const committedRevisions: DesktopChangesWriteReport['committedRevisions'] = [];
    const report = await this.writeChanges(
      bookId,
      changes,
      undefined,
      [],
      diagnostic,
      false,
      undefined,
      {
        desktopDocument,
        reviewMapping,
        autosaveId,
        onCommitted: async (doc, revision) => {
          if (revision !== undefined) committedRevisions.push({ doc, revision });
        },
      },
    );
    return {
      ...report,
      committedRevisions,
      ...(report.errorFeedback && { errorFeedback: report.errorFeedback }),
    };
  }
  managedPath(path: string): { bookId: string; doc: DocRef } | undefined {
    const parts = relative(this.canonicalRoot, path).split(sep),
      [bookId, second, third] = parts;
    if (!isId(bookId)) return undefined;
    const file = second?.toLowerCase();
    if (parts.length === 2 && file === 'book.md') return { bookId, doc: { type: 'book', id: bookId } };
    if (parts.length === 2 && file === 'outline.md')
      return { bookId, doc: { type: 'outline', id: 'outline' } };
    if (parts.length === 3 && third.endsWith('.md')) {
      const type = itemTypes.find((type) => itemFolders[type] === file),
        id = third.slice(0, -3);
      if (type && isId(id)) return { bookId, doc: { type, id } };
    }
  }
  async writeRaw(
    bookId: string,
    doc: DocRef,
    content: string,
    signal: AbortSignal,
    expect?: string,
    diagnostic = noDiagnostic,
    options?: WorkspaceWriteOptions,
  ) {
    let current: string | null | undefined, parsed: Manuscript;
    try {
      const key = this.locationKey(bookId);
      const epoch = this.locationEpochs.get(key);
      current = await this.revision(await this.checkedRoot(bookId), bookId, doc);
      if (expect !== undefined && current !== expect)
        throw new WorkspaceError('文件已变化，请重新读取', 'conflict', { id: 'fileChanged' });
      if (epoch !== this.locationEpochs.get(key)) throw this.unavailableBook();
      parsed = parseDocument(doc, Buffer.from(content));
    } catch (error) {
      const operation = beginCommit(bookId, diagnostic, 'write', 1),
        reason = classified(error, signal);
      if (reason === 'conflict')
        operation.trace('workspace.conflict', {
          ...traceDocument(doc),
          reason,
          step: 'plan',
          actualRevision: current ?? undefined,
          expectedRevision: expect,
        });
      operation.trace('workspace.preconditions', {
        ...traceDocument(doc),
        outcome: 'failed',
        reason,
        count: 1,
      });
      operation.finish(reason === 'conflict' ? 'conflict' : 'failed', 0, 1, reason);
      throw error;
    }
    const report = await this.writeChanges(
      bookId,
      [{ ...parsed, expect: current }],
      signal,
      [],
      diagnostic,
      false,
      undefined,
      options,
    );
    if (report.error)
      throw new WorkspaceError(JSON.stringify(report), report.reason, report.errorFeedback);
    return report;
  }
  async reconcileBookTime(id: string, changed?: ReadonlySet<string>) {
    return this.enqueue(
      id,
      async () => {
        const root = await this.checkedRoot(id);
        const history = this.history(id);
        const before = await history.read(root, 'summary');
        const failed = history.failed;
        this.options.probe?.add('checks');
        const book = this.indexes.get(this.locationKey(id));
        const index =
          book && book.identity === (await directoryIdentity(root, this.options.probe))
            ? book.index
            : undefined;
        const after = await history.read(root, 'reconcile', {
          changed,
          revision: (name, stamp) => {
            const target = this.managedPath(join(root, name));
            return target && index?.revision(target.doc, stamp);
          },
        });
        if (this.options.probe) await this.options.probe.pause('checked');
        return (
          failed !== history.failed ||
          before.createdAt !== after.createdAt ||
          before.lastEditedAt !== after.lastEditedAt
        );
      },
      false,
      'history',
    );
  }
  async checkLibraryTimes(ids: string[] = []) {
    for (const id of ids) this.pendingChecks.add(id);
    if (this.checking) return;
    this.checking = true;
    try {
      // Scan one book at a time, yielding between books to keep desktop requests responsive.
      for (const id of this.pendingChecks) {
        await yieldToIo();
        if (!this.pendingChecks.delete(id)) continue;
        const probe = this.options.probe;
        const work = () => this.reconcileBookTime(id);
        if (await (probe ? probe.run('history', work) : work()).catch(() => false))
          this.externalChange?.(id);
      }
    } finally {
      this.checking = false;
    }
  }
  watchExternal(invalidate: (bookId?: string) => void) {
    let watcher: FSWatcher | undefined, debounce: ReturnType<typeof setTimeout> | undefined;
    const books = new Map<string, Set<string> | undefined>();
    try {
      watcher = watch(this.canonicalRoot, { recursive: true, persistent: false }, (_type, name) => {
        if (this.options.probe?.suppressWatch) return;
        if (name?.endsWith('.tmp') || name?.startsWith('.pending-')) return;
        const parts = name?.split(/[\\/]/) ?? [];
        const [id, folder] = parts[0] === '.trash' ? parts.slice(1) : parts;
        if (folder === '.fiction-writer') return;
        if (id && !isId(id)) return;
        const probe = this.options.probe;
        if (!books.size) probe?.add('active');
        const bookId = id || '';
        const path = name && join(this.canonicalRoot, name);
        const target = path && this.managedPath(path);
        if (bookId) {
          const key = this.locationKey(bookId);
          const owner = this.indexes.get(key);
          if (owner && target && target.bookId === bookId)
            this.saved.hint(this.sourceLocation(bookId, owner.identity), target.doc);
          else {
            // A known invalid chapter name matters to diagnostics but cannot enter
            // a score. Unknown paths and directory events remain conservative.
            const invalidChapter =
              parts.length === 3 &&
              parts[1].toLowerCase() === itemFolders.chapter &&
              parts[2].endsWith('.md') &&
              !isId(parts[2].slice(0, -3));
            const hints = this.externalVersions.get(key) ?? { all: 0, selection: 0, directory: 0 };
            hints.all++;
            if (parts.length === 2 && parts[1].toLowerCase() === itemFolders.chapter) hints.directory++;
            else if (!invalidChapter) hints.selection++;
            this.externalVersions.set(key, hints);
          }
        } else this.externalGeneration++;
        if (target && target.bookId === id) {
          this.indexes.get(this.locationKey(id))?.invalidate(target.doc);
          if (!books.has(id)) books.set(id, new Set());
          books.get(id)?.add(parts.slice(1).join('/'));
        } else {
          // A broad event dominates any file-specific events in the same batch.
          books.set(bookId, undefined);
          if (!bookId) this.indexes.clear();
          else this.indexes.get(this.locationKey(bookId))?.recheck();
        }
        clearTimeout(debounce);
        debounce = setTimeout(() => {
          const impacted = [...books];
          books.clear();
          probe?.add('active', -1);
          for (const [bookId, changed] of impacted) {
            // Queue the time update before the existing notification. A library reread waits on
            // this same book queue, so the timestamp does not need a second journal entry.
            const affected = bookId ? [bookId] : [...this.histories.keys()];
            for (const id of affected) {
              const pending = this.pendingChecks.delete(id);
              const work = () => this.reconcileBookTime(id, pending ? undefined : changed);
              void (probe ? probe.run('watcher', work) : work()).catch(() => {});
            }
            probe?.add('watch');
            invalidate(bookId || undefined);
          }
        }, 120);
      });
      this.externalChange = invalidate;
      watcher.on('error', () => {
        this.indexes.clear();
        watcher?.close();
        watcher = undefined;
        this.externalChange = undefined;
        invalidate();
      });
    } catch {
      /* Focus reconciling still works when recursive watch is unavailable. */
    }
    return () => {
      this.externalChange = undefined;
      if (books.size) this.options.probe?.add('active', -1);
      clearTimeout(debounce);
      watcher?.close();
    };
  }
}
