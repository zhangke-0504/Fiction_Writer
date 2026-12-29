import { buildId, conditions, type Sample, type Send } from './conditions.js';
import { limits, planFor, type Phase } from './plan.js';
import { runUnit, type Target } from './unit.js';

type Cut = 'time' | 'cancelled' | 'originals' | 'sends' | 'mismatch' | 'unavailable' | 'error';

// One ledger per batch, not per arm. Reserve synchronously *before* the underlying fetch.
export class BatchBudget {
  readonly controller = new AbortController();
  readonly started = performance.now();
  sends = 0;
  originals = 0;
  reason?: Cut;
  stop(reason: Cut) {
    this.reason ??= reason;
    this.controller.abort();
  }
  check(first: boolean) {
    if (performance.now() - this.started >= limits.wallMs) this.stop('time');
    if (this.sends >= limits.sends) this.stop('sends');
    if (first && this.originals >= limits.originals) this.stop('originals');
    return !this.controller.signal.aborted;
  }
  dispatch(first: boolean, send: () => Promise<Response>) {
    if (!this.check(first)) throw new Error('Batch stopped');
    this.sends++;
    if (first) this.originals++;
    try {
      return send();
    } catch (error) {
      // A synchronous throw has no transport handoff. A rejected promise still counts.
      this.sends--;
      if (first) this.originals--;
      throw error;
    }
  }
}

export type Batch = {
  phase: Phase;
  build: string;
  samples: Sample[];
  originals: number;
  sends: number;
  elapsedMs: number;
  cut?: Cut;
};
export async function runBatch(
  root: string,
  target: Target & { unchanged?: () => Promise<boolean> },
  send: Send,
  signal: AbortSignal,
  phase: Phase = 'first_payload',
): Promise<Batch> {
  const budget = new BatchBudget();
  const cancel = () => budget.stop('cancelled');
  const timer = setTimeout(() => budget.stop('time'), limits.wallMs);
  signal.addEventListener('abort', cancel, { once: true });
  const samples: Sample[] = [];
  let build = '';
  try {
    if (signal.aborted) cancel();
    build = await buildId();
    const freeze = await conditions(target);
    if (target.unchanged && !(await target.unchanged())) budget.stop('mismatch');
    for (const unit of planFor(phase)) {
      if (!budget.check(true)) break;
      const sample: Sample = { unit, attempts: [], matched: false };
      samples.push(sample);
      const { attempts } = sample;
      sample.evidence = await runUnit(
        root,
        unit,
        target,
        {
          send(url, init, spanId, policy) {
            const first = attempts.length === 0;
            if (!freeze.wire(unit, first, url, init, policy)) {
              budget.stop('mismatch');
              throw new Error('Request mismatch');
            }
            init.signal?.throwIfAborted();
            const pending = budget.dispatch(first, () => send(url, init));
            attempts.push({ spanId, policy });
            return pending;
          },
          onUsage(spanId, total) {
            const record = attempts.find((r) => r.spanId === spanId);
            if (record) record.usage = total;
          },
        },
        budget.controller.signal,
      );
      sample.matched = budget.reason !== 'mismatch' && freeze.verify(sample);
      if (target.unchanged && (!(await target.unchanged()) || build !== (await buildId())))
        sample.matched = false;
      if (!sample.matched) budget.stop('mismatch');
      if (
        sample.evidence.events.some(
          ({ event, fields }) =>
            event === 'model.finished' && [401, 403, 404, 429].includes(Number(fields.httpStatus)),
        )
      )
        budget.stop('unavailable');
    }
    if (build !== (await buildId())) budget.stop('mismatch');
  } catch {
    budget.stop('error');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
  return {
    phase,
    build,
    samples,
    originals: budget.originals,
    sends: budget.sends,
    elapsedMs: Math.round(performance.now() - budget.started),
    cut: budget.reason,
  };
}
