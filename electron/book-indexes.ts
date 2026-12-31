import { promises as fs } from 'node:fs';
import type { DocRef } from '../shared/contracts.js';
import { BookIndex, type IndexBudgets } from './book-index.js';
import { docKey } from './documents.js';
import type { ReadProbe } from './read-probe.js';

const pendingKey = (ref: DocRef) =>
  process.platform === 'win32' ? docKey(ref).toLowerCase() : docKey(ref);

export async function directoryIdentity(root: string, probe?: ReadProbe) {
  probe?.add('index.identity');
  const info = await fs.lstat(root, { bigint: true });
  if (!info.isDirectory()) throw new Error('Invalid book directory');
  return [info.dev, info.ino, info.birthtimeNs].join('/');
}

/** One owner per location. Scan callbacks keep this object, never reacquire by a stale book id. */
export class IndexedBook {
  generation = 0;
  diagnostics = 0;
  readonly index: BookIndex;
  private readonly pending = new Map<string, symbol>();
  retired = false;

  constructor(
    readonly identity: string,
    private readonly probe?: ReadProbe,
    limits?: Partial<IndexBudgets>,
  ) {
    this.index = new BookIndex(probe, limits);
  }

  // Completing an older read must not republish data invalidated by a commit or watcher.
  async reading<T>(ref: DocRef, read: (publish: (update: () => void) => void) => Promise<T>) {
    const key = pendingKey(ref);
    const token = Symbol();
    this.pending.set(key, token);
    try {
      return await read((update) => {
        if (!this.retired && this.pending.get(key) === token) this.use(update);
      });
    } catch (error) {
      // A failed strong read makes the previous success unusable, even at the same stamp.
      if (this.pending.get(key) === token && (error as Error)?.name !== 'AbortError')
        this.use(() => this.index.invalidate(ref));
      throw error;
    } finally {
      if (this.pending.get(key) === token) this.pending.delete(key);
    }
  }

  use<T>(work: () => T) {
    const finish = this.probe?.timer('index');
    try {
      return work();
    } catch {
      // A failed derived update cannot turn a completed disk write into an uncommitted one.
      this.probe?.add('index.failed');
      this.retired = true;
      this.pending.clear();
    } finally {
      finish?.();
    }
  }

  invalidate(ref?: DocRef) {
    this.generation++;
    if (ref) this.pending.delete(pendingKey(ref));
    else this.pending.clear();
    this.use(() => this.index.invalidate(ref));
  }

  recheck() {
    this.generation++;
    this.pending.clear();
  }
}

/** Two independently byte-limited books give a fixed upper bound across the worker. */
export class BookIndexes {
  private readonly books = new Map<string, IndexedBook>();

  constructor(
    private readonly probe?: ReadProbe,
    private readonly limits?: Partial<IndexBudgets>,
  ) {}

  get(key: string) {
    const book = this.books.get(key);
    return book?.retired ? undefined : book;
  }

  open(key: string, identity: string) {
    let book = this.get(key);
    if (!book || book.identity !== identity) {
      this.drop(key);
      book = new IndexedBook(identity, this.probe, this.limits);
    }
    this.books.delete(key);
    this.books.set(key, book);
    if (this.books.size > 2) this.drop(this.books.keys().next().value!);
    return book;
  }

  drop(key: string) {
    const book = this.books.get(key);
    if (book) {
      this.books.delete(key);
      book.retired = true;
      book.invalidate();
    }
  }

  clear() {
    for (const key of this.books.keys()) this.drop(key);
  }

  clearBodies() {
    for (const book of this.books.values()) book.index.clearBodies();
  }
}
