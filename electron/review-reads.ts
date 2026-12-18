import type { DocRef } from '../shared/contracts.js';
import { docKey } from './documents.js';
import type { ReadProbe } from './read-probe.js';

interface Batch {
  bookId: string;
  keys: Set<string>;
  priority?: string;
  start(key: string): Promise<void>;
}

/** A single limit for every open review. Rotate requests, keeping only active I/O in promises. */
export class ReviewReads {
  private readonly waiting = new Set<Batch>();
  private active = 0;
  private peak = 0;

  constructor(
    private readonly probe?: ReadProbe,
    readonly width = 8,
  ) {}

  prioritize(bookId: string, doc: DocRef) {
    if (!this.waiting.size) return;
    const key = docKey(doc);
    for (const batch of this.waiting) if (batch.bookId === bookId) batch.priority = key;
  }

  async run(
    bookId: string,
    documents: Iterable<string>,
    read: (key: string) => Promise<void>,
    signal?: AbortSignal,
    current?: DocRef,
  ) {
    signal?.throwIfAborted();
    const keys = new Set(documents);
    if (!keys.size) return;
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const result = new Promise<void>((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
    let active = 0;
    let failure: unknown;
    const stop = () => {
      this.waiting.delete(batch);
      keys.clear();
      if (!active) reject(failure ?? signal?.reason);
    };
    const batch: Batch = {
      bookId,
      keys,
      priority: current && docKey(current),
      start: async (key) => {
        active++;
        try {
          await read(key);
        } catch (error) {
          failure = error;
          stop();
        } finally {
          active--;
          if (!active && !keys.size) {
            if (failure || signal?.aborted) reject(failure ?? signal?.reason);
            else resolve();
          }
        }
      },
    };
    signal?.addEventListener('abort', stop, { once: true });
    this.waiting.add(batch);
    this.pump();
    try {
      await result;
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  }

  private pump() {
    while (this.active < this.width && this.waiting.size) {
      let selected: Batch | undefined;
      for (const batch of this.waiting) {
        selected ??= batch;
        if (batch.priority && batch.keys.has(batch.priority)) {
          selected = batch;
          break;
        }
      }
      const batch = selected!;
      const key =
        batch.priority && batch.keys.has(batch.priority)
          ? batch.priority
          : batch.keys.values().next().value!;
      batch.keys.delete(key);
      this.waiting.delete(batch);
      if (batch.keys.size) this.waiting.add(batch);
      this.active++;
      this.probe?.add('review:reads');
      if (this.probe && this.active > this.peak)
        this.probe.set('review:peak', (this.peak = this.active));
      void batch.start(key).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }
}
