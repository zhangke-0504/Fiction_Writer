import { setImmediate as yieldToIo } from 'node:timers/promises';
import type { ReadProbe } from './read-probe.js';

export type BatchKind = 'search' | 'memory' | 'diagnostics';
type CacheEntry<T> = { value: T; bytes: number };

// One byte budget per kind per workspace, including keys. Never retain a Manuscript or body slice.
export class DerivedCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private bytes = 0;
  constructor(
    private readonly budget: number,
    private readonly name: BatchKind,
    private readonly probe?: ReadProbe,
  ) {}

  get(key: string, counter: 'hits' | 'passageHits' = 'hits') {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.probe?.add('batch.' + this.name + '.' + counter);
    return entry.value;
  }

  put(key: string, value: T, payload: number) {
    const bytes = 128 + key.length * 2 + payload;
    if (bytes > this.budget || this.entries.has(key)) return;
    while (this.bytes + bytes > this.budget) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= this.entries.get(oldest)!.bytes;
      this.entries.delete(oldest);
      this.probe?.add('batch.' + this.name + '.evictions');
    }
    this.entries.set(key, { value, bytes });
    this.bytes += bytes;
    this.probe?.set('batch.' + this.name + '.cacheBytes', this.bytes);
  }
}

export interface BatchOptions {
  concurrency?: number;
  searchBytes?: number;
  memoryBytes?: number;
}

type Waiter = { resume: () => void };

// Only bulk file access enters this FIFO. Model streams, foreground reads, commits and
// cancellation do not queue behind a scan. Release a slot before processing a returned batch.
export class BatchWork {
  cacheOwner: object = {};
  readonly width: number;
  readonly searchBytes: number;
  readonly memoryBytes: number;
  private active = 0;
  private peak = 0;
  private readonly waiting = new Set<Waiter>();
  private readonly limits = new Map<string, number>();
  private readonly retained = new Map<string, number>();
  constructor(
    readonly probe?: ReadProbe,
    options: BatchOptions = {},
    direct = false,
  ) {
    this.width = Math.max(1, Math.min(12, Math.trunc(options.concurrency ?? 4) || 4));
    this.searchBytes = direct ? 0 : (options.searchBytes ?? 4 * 1024 * 1024);
    this.memoryBytes = direct ? 0 : (options.memoryBytes ?? 24 * 1024 * 1024);
  }

  get busy() {
    return this.active > 0;
  }

  private async acquire(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.active < this.width) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        this.waiting.delete(waiter);
        reject(signal!.reason);
      };
      const waiter = {
        resume() {
          signal?.removeEventListener('abort', cancel);
          resolve();
        },
      };
      this.waiting.add(waiter);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  async read<T>(kind: BatchKind, signal: AbortSignal | undefined, read: () => Promise<T>) {
    const queued = this.probe?.timer('batch.' + kind + '.queue');
    await this.acquire(signal);
    queued?.();
    const done = this.probe?.timer('batch.' + kind + '.read');
    if (this.probe && this.active > this.peak) {
      this.peak = this.active;
      this.probe.set('batch.readers.peak', this.peak);
    }
    try {
      signal?.throwIfAborted();
      return await read();
    } finally {
      done?.();
      const next = this.waiting.values().next().value;
      if (next) {
        this.waiting.delete(next);
        next.resume();
      } else this.active--;
    }
  }

  async checkpoint(kind: BatchKind, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.probe) {
      this.probe.add('batch.' + kind + '.turns');
      await this.probe.pause('batch.' + kind, signal);
    }
    await yieldToIo(undefined, { signal });
  }

  // Test-only high-water marks for live scan bodies, separate from the byte-limited index.
  track(body: string) {
    if (!this.probe) return;
    const done = this.probe.timer('batch.search.process');
    const bytes = body.length * 2;
    const count = (name: string, delta: number) => {
      const value = (this.retained.get(name) ?? 0) + delta;
      this.retained.set(name, value);
      if (value > (this.limits.get(name) ?? 0)) {
        this.limits.set(name, value);
        this.probe!.set('batch.search.' + name + '.peak', value);
      }
    };
    count('bodies', 1);
    count('bodyBytes', bytes);
    return () => {
      done();
      count('bodies', -1);
      count('bodyBytes', -bytes);
    };
  }
}
