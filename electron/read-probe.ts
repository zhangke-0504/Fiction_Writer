import { AsyncLocalStorage } from 'node:async_hooks';
import { Gate } from './agent/scripted.js';

/** Enabled only in an explicitly instrumented E2E process. No file or request contents. */
export class ReadProbe {
  suppressWatch = false;
  /** Opt-in, in-process differential test. Never emit raw passages or query terms. */
  observeRanking?: (fingerprint: string) => void;
  private counts: Record<string, number> = Object.create(null);
  private holds = new Map<string, Gate>();
  private waiting = new Map<string, Gate>();
  private readonly operation = new AsyncLocalStorage<string>();
  private readonly seen = new Map<string, Set<string>>();
  private target?: string;

  set(key: string, value: number) {
    this.counts[key] = value;
  }

  timer(key: string) {
    const start = performance.now();
    return () => this.add('ms:' + key, performance.now() - start);
  }

  async run<T>(scope: string, work: () => Promise<T>) {
    this.add('active');
    const finish = this.timer(scope);
    try {
      return await this.operation.run(scope, work);
    } finally {
      finish();
      this.add('active', -1);
      this.add('done:' + scope);
    }
  }

  io(kind: 'stat' | 'enumerate' | 'header' | 'headerBytes', count = 1) {
    this.add('io:' + (this.operation.getStore() ?? 'other') + ':' + kind, count);
  }

  // Only aggregate counters leave the worker. Keep unrelated reads separate even on a cache miss.
  file(key: string, bytes: number, parsed = false) {
    const scope = this.operation.getStore() ?? 'other';
    const prefix = 'io:' + scope + ':';
    const keys = this.seen.get(scope) ?? new Set<string>();
    this.seen.set(scope, keys);
    if (!keys.has(key)) {
      keys.add(key);
      this.add(prefix + 'files');
    }
    this.add(prefix + 'full');
    this.add(prefix + 'bytes', bytes);
    if (parsed) this.parsed(key);
    if (this.target && key !== this.target) this.add(prefix + 'unrelatedFull');
  }

  parsed(key: string) {
    const prefix = 'io:' + (this.operation.getStore() ?? 'other') + ':';
    this.add(prefix + 'decode');
    this.add(prefix + 'parse');
    if (this.target && key !== this.target) {
      this.add(prefix + 'unrelatedDecode');
      this.add(prefix + 'unrelatedParse');
    }
  }

  add(key: string, value = 1) {
    this.counts[key] = (this.counts[key] ?? 0) + value;
  }

  pause(point: string, signal?: AbortSignal) {
    const gate = this.holds.get(point);
    if (!gate) return;
    this.holds.delete(point);
    this.waiting.set(point, gate);
    this.add('paused:' + point);
    return gate.wait(signal ?? new AbortController().signal).finally(() => {
      this.waiting.delete(point);
    });
  }

  inspect({
    hold,
    release,
    suppressWatch,
    target,
  }: { hold?: string; release?: string; suppressWatch?: boolean; target?: string } = {}) {
    if (target !== undefined) {
      this.seen.clear();
      this.target = target;
    }
    if (suppressWatch !== undefined) this.suppressWatch = suppressWatch;
    if (hold) this.holds.set(hold, new Gate());
    if (release) {
      this.holds.delete(release);
      this.waiting.get(release)?.release();
    }
    return { ...this.counts };
  }
}
