import type {
  ChapterPreview,
  RuntimeChange,
  RuntimeOperation,
  RuntimeProjection,
  RuntimeQuery,
  RuntimeRow,
  RuntimeScope,
  SessionView,
} from '../../shared/contracts.js';
import { runtimeProtocol, scopedSession, summaryRun } from '../../shared/runtime-projection.js';

const maxChanges = 512;
const maxBytes = 2 * 1024 * 1024;

interface Publication {
  bookId: string;
  bytes: number;
  change: RuntimeChange;
  previousChapter?: string;
}

function visibleChange(
  { change, bookId, previousChapter }: Publication,
  query: RuntimeScope,
): RuntimeChange | undefined {
  if (bookId !== query.bookId) return;
  const op = change.operation;
  const selected = query.scope === 'panel' && query.sessionId === change.sessionId;
  switch (op.kind) {
    case 'create':
      return query.scope === 'panel' ? change : undefined;
    case 'remove':
      return change;
    case 'run': {
      if (selected) return change;
      const { session, run, hasAuthorMessage } = op;
      return { ...change, operation: { kind: 'run', session, hasAuthorMessage, run: summaryRun(run) } };
    }
    case 'line':
      if (selected) return change;
      if (op.title) return { ...change, operation: { kind: 'title', title: op.title } };
      return;
    case 'activity':
    case 'stream':
      return selected ? change : undefined;
    case 'preview':
      if (query.scope !== 'book' || !query.chapterId) return;
      if (op.value?.chapterId === query.chapterId && op.value.bookId === bookId) return change;
      if (previousChapter === query.chapterId)
        return { ...change, operation: { kind: 'preview', value: null } };
      return;
    case 'splice':
      return query.scope === 'book' && op.chapterId === query.chapterId ? change : undefined;
  }
}

/** Draft composition can insert in the middle of a chapter or retract a failed attempt. */
export function previewOperation(before?: ChapterPreview, after?: ChapterPreview): RuntimeOperation {
  if (
    !before ||
    !after ||
    before.chapterId !== after.chapterId ||
    before.bookId !== after.bookId ||
    before.base !== after.base
  )
    return { kind: 'preview', value: after ?? null };
  const a = before.content,
    b = after.content;
  let from = 0,
    suffix = 0;
  if (b.startsWith(a)) from = a.length;
  else {
    const end = Math.min(a.length, b.length);
    while (from < end && a.charCodeAt(from) === b.charCodeAt(from)) from++;
    while (
      from + suffix < end &&
      a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)
    )
      suffix++;
  }
  return {
    kind: 'splice',
    chapterId: after.chapterId,
    base: after.base,
    length: a.length,
    from,
    to: a.length - suffix,
    // A V8 substring can pin the entire old preview for every small edit in the log.
    // Copy just this interval, preserving even partial UTF-16 pairs at a chunk boundary.
    text: Buffer.from(b.slice(from, b.length - suffix), 'utf16le').toString('utf16le'),
  };
}

/** A bounded read-through log. It never owns a second copy of the conversation history. */
export class RuntimePublications {
  private readonly retained: (Publication | undefined)[] = [];
  private readonly identities = new Map<
    string,
    { generation: number; hasAuthorMessage: boolean; historyFloor: number }
  >();
  private readonly books = new Map<
    string,
    { members: number; summaryFloor: number; previewFloor: number }
  >();
  private generation = 0;
  private version = 0;
  private bytes = 0;

  load(view: SessionView, hasAuthorMessage: boolean) {
    const { bookId } = view.session;
    if (bookId) {
      const book = this.books.get(bookId);
      if (book) book.members++;
      else
        this.books.set(bookId, {
          members: 1,
          summaryFloor: this.version - this.retained.length,
          previewFloor: 0,
        });
    }
    this.identities.set(view.session.id, {
      generation: ++this.generation,
      hasAuthorMessage,
      historyFloor: 0,
    });
  }

  hasAuthorMessage(id: string) {
    return this.identities.get(id)?.hasAuthorMessage ?? false;
  }

  /** A previously unreadable history became available. It has no preceding incremental boundary. */
  invalidate(bookId?: string) {
    const book = bookId && this.books.get(bookId);
    if (book) {
      book.summaryFloor = ++this.version;
      // Keep the position occupied without retaining the recovered body.
      this.retained.push(undefined);
      this.prune();
    }
  }

  publish(view: SessionView, operation: RuntimeOperation, previousChapter?: string) {
    const { id: sessionId, bookId } = view.session;
    if (operation.kind === 'create') this.load(view, false);
    const identity = this.identities.get(sessionId)!;
    if (operation.kind === 'line' && operation.title) identity.hasAuthorMessage = true;
    if (operation.kind === 'remove') {
      this.identities.delete(sessionId);
      if (bookId) {
        const book = this.books.get(bookId);
        if (book && --book.members === 0) this.books.delete(bookId);
      }
      // Do not keep deleted text alive, even within the replay window.
      for (const [index, record] of this.retained.entries()) {
        if (record?.change.sessionId === sessionId) {
          this.bytes -= record.bytes;
          this.retained[index] = undefined;
        }
      }
    }
    if (!bookId) return;
    const change: RuntimeChange = {
      version: ++this.version,
      sessionId,
      generation: identity.generation,
      runId: view.run?.id,
      operation,
    };
    const bytes =
      Buffer.byteLength(JSON.stringify(change)) +
      Buffer.byteLength(bookId) +
      Buffer.byteLength(previousChapter ?? '');
    this.retained.push({ bookId, bytes, change, previousChapter });
    this.bytes += bytes;
    this.prune();
  }

  private prune() {
    while (this.retained.length > maxChanges || this.bytes > maxBytes) {
      const expired = this.retained.shift();
      if (!expired) continue;
      this.bytes -= expired.bytes;
      // A long unselected conversation must not force another conversation to resend history.
      const book = this.books.get(expired.bookId);
      if (!book) continue;
      const { operation, sessionId, version } = expired.change;
      if (operation.kind === 'preview' || operation.kind === 'splice') book.previewFloor = version;
      else if (
        operation.kind === 'stream' ||
        operation.kind === 'activity' ||
        (operation.kind === 'line' && !operation.title)
      ) {
        const origin = this.identities.get(sessionId);
        if (origin) origin.historyFloor = version;
      } else book.summaryFloor = Math.max(book.summaryFloor, version);
    }
  }

  read(query: RuntimeQuery, states: Iterable<SessionView>, cursor: number): RuntimeProjection {
    const { protocol, scope, bookId, sessionId, chapterId, base } = query;
    if (protocol !== runtimeProtocol) throw new Error('Unsupported runtime projection protocol');
    const response = { protocol, scope, bookId, sessionId, chapterId, cursor, version: this.version };
    const oldest = this.version - this.retained.length;
    const book = bookId ? this.books.get(bookId) : undefined;
    let floor = bookId ? (book?.summaryFloor ?? oldest) : 0;
    if (book && scope === 'book' && chapterId) floor = Math.max(floor, book.previewFloor);
    if (scope === 'panel' && sessionId)
      floor = Math.max(floor, this.identities.get(sessionId)?.historyFloor ?? 0);
    if (base !== undefined && Number.isSafeInteger(base) && base >= floor && base <= this.version) {
      const changes: RuntimeChange[] = [];
      for (let i = Math.max(0, base - oldest); i < this.retained.length; i++) {
        const record = this.retained[i];
        if (!record) continue;
        const change = visibleChange(record, query);
        if (change) changes.push(change);
      }
      return {
        ...response,
        base,
        changes: changes.length ? structuredClone(changes) : [],
        count: changes.length,
      };
    }
    const sessions: RuntimeRow[] = [];
    if (bookId) {
      for (const view of states) {
        if (bookId !== view.session.bookId) continue;
        const { generation, hasAuthorMessage } = this.identities.get(view.session.id)!;
        const row = scopedSession(view, query, hasAuthorMessage);
        if (row) sessions.push({ ...row, generation });
      }
    }
    return { ...response, sessions: structuredClone(sessions) };
  }
}
