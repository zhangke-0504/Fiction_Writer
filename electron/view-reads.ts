import type { ViewRead } from '../shared/rpc.js';
import { DiagnosticFailure } from './diagnostics/trace.js';

/** Leave an independent operation (initialization or a queued write) running on cancellation. */
export async function waitForRead<T>(task: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return task;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

interface PendingRead {
  demand: ViewRead;
  controller: AbortController;
  startSeq?: number;
}

export interface ViewReadContext {
  signal: AbortSignal;
  /** Called after any pending writes, just before the first access to this resource. */
  begin: () => ViewRead;
}

/** A read can be strengthened until its first data access, even while the worker is starting. */
export class ViewReads {
  private readonly pending = new Map<string, PendingRead>();

  constructor(
    private readonly ready: Promise<void>,
    private readonly cursor: () => number,
    private readonly location: (bookId: string) => number,
  ) {}

  extend(read: ViewRead) {
    const entry = this.pending.get(read.id);
    if (!entry || entry.controller.signal.aborted) return false;
    if (entry.startSeq !== undefined) return { ...entry.demand, startSeq: entry.startSeq };
    entry.demand.generation = Math.max(entry.demand.generation, read.generation);
    if (read.reconcile) entry.demand.reconcile = true;
    return true;
  }

  cancel(id: string) {
    const entry = this.pending.get(id);
    if (!entry || entry.controller.signal.aborted) return false;
    entry.controller.abort();
    return true;
  }

  async run(
    demand: ViewRead,
    bookId: string | undefined,
    operation: (read: ViewReadContext) => Promise<unknown>,
    ready: Promise<unknown> = this.ready,
  ) {
    if (!demand.id || this.pending.has(demand.id))
      throw new DiagnosticFailure('invalid_request', '无效的读取请求');
    const entry: PendingRead = { demand: { ...demand }, controller: new AbortController() };
    const { signal } = entry.controller;
    const epoch = bookId === undefined ? undefined : this.location(bookId);
    const check = () => {
      signal.throwIfAborted();
      if (bookId !== undefined && this.location(bookId) !== epoch)
        throw new DiagnosticFailure('unavailable', '作品已移动', {
          feedback: { id: 'bookDirectoryUnavailable' },
        });
    };
    this.pending.set(demand.id, entry);
    try {
      await waitForRead(ready, signal);
      check();
      const result = await operation({
        signal,
        begin: () => {
          check();
          entry.startSeq ??= this.cursor();
          return entry.demand;
        },
      }).catch((error) => {
        // A location change can itself make the underlying file read fail.
        check();
        throw error;
      });
      check();
      if (entry.startSeq === undefined) throw new Error('Missing read coverage');
      return { ...(result as object), coverage: { ...entry.demand, startSeq: entry.startSeq } };
    } finally {
      this.pending.delete(demand.id);
    }
  }
}
