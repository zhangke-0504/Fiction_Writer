import { isDeepStrictEqual } from 'node:util';
import { phases, policy } from '../../tests/optimization/fixtures.js';
import type { Metrics } from '../../tests/optimization/observations.js';

export type Outcome = 'ok' | 'failed' | 'cancelled' | 'timeout' | 'incomparable';
export interface Sample {
  arm: 'A' | 'B';
  pair: number;
  outcome: Outcome;
  metrics: Metrics;
}
export function compareConditions(a: object, b: object) {
  return isDeepStrictEqual(a, b) ? 'ok' : 'incomparable';
}
export function quantiles(values: number[]): {
  n: number;
  values?: number[];
  min?: number;
  p50?: number;
  p95?: number;
  max?: number;
} {
  const sorted = values.slice().sort((a, b) => a - b),
    n = sorted.length;
  if (n < policy.screen) return { n, values };
  const median = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2;
  return {
    n,
    min: sorted[0],
    p50: median,
    max: sorted[n - 1],
    ...(n >= policy.measure ? { p95: sorted[Math.ceil(0.95 * n) - 1] } : {}),
  };
}
// Fixed labels, never arbitrary probe keys, task names, exceptions or text.
const fields = new Set([
  'ms',
  'cpuMs',
  'peakRss',
  'rss',
  'eventLoopMax',
  'main',
  'draft',
  'dispatch',
  'calls',
  'receipts',
  'writes',
  'windows',
  'rounds',
  'previewMs',
  'commitMs',
  'headersMs',
  'payloadMs',
  'fit',
  'measure',
  'clips',
  'merges',
  'trials',
  'scored',
  'fitCpuMs',
  'fitMs',
  'assemblyMs',
  'assemblyCpuMs',
  'bytes',
  'serializations',
  'dispatchMs',
  'ok',
  'files',
  'bookCount',
  'runs',
  'reopens',
  'handoffs',
  'compactions',
  'uploads',
  'retries',
  'readBytes',
  'armed',
  'candidates',
  'retained',
  'results',
]);
const groups = new Set([
  ...phases,
  'budget',
  'writing',
  'evidence',
  'task',
  'total',
  'direct',
  'investigate',
  'payoff',
  'material',
  'normal',
  'resume',
  'rewrite',
  'external',
  'reopen',
  'review',
  'worker',
]);
const ioFields = new Set([
  'stat',
  'enumerate',
  'header',
  'headerBytes',
  'files',
  'full',
  'bytes',
  'decode',
  'parse',
  'diagnostics',
  'dependencies',
  'evictions',
  'hits',
  'extracts',
  'scored',
  'sidecarBytes',
  'sidecarMs',
  'extractMs',
  'indexMs',
  'queueMs',
  'cacheBytes',
  'bodyBytes',
  'memoryEvictions',
  'turns',
  'matchHits',
  'memoryHits',
  'searchEvictions',
  'sidecarWrites',
  'parseMs',
  'snapshotMs',
  'nextMs',
  'nextFull',
  'nextParse',
  'nextRescanBytes',
  'rootChecks',
  'matchBytes',
  'rescanBytes',
  'identities',
  'revisions',
  'digestMs',
  'prepareMs',
  'visibilityMs',
  'scoreMs',
  'excerptMs',
  'prepareFactsMs',
  'sidecarWaitReadMs',
]);
export function project(metrics: Metrics): Metrics {
  return Object.fromEntries(
    Object.entries(metrics).filter(([key, value]) => {
      const parts = key.split('.');
      return (
        Number.isFinite(value) &&
        (parts.length === 1
          ? fields.has(key)
          : parts.length === 2 &&
            (groups.has(parts[0]) || /^(fit|task|writing)[1-9]\d*$/.test(parts[0])) &&
            (fields.has(parts[1]) || ioFields.has(parts[1])))
      );
    }),
  );
}
export function aggregate(samples: Sample[], calibration: boolean) {
  const counts = { ok: 0, failed: 0, cancelled: 0, timeout: 0, incomparable: 0 };
  for (const row of samples) counts[row.outcome]++;
  const pairs = new Map<number, Partial<Record<'A' | 'B', Metrics>>>();
  for (const s of samples)
    if (s.outcome === 'ok') pairs.set(s.pair, { ...pairs.get(s.pair), [s.arm]: project(s.metrics) });
  const keys = new Set(
    [...pairs.values()].flatMap(({ A, B }) => [...Object.keys(A ?? {}), ...Object.keys(B ?? {})]),
  );
  const statistics = Object.fromEntries(
    [...keys].map((key) => {
      const a: number[] = [],
        b: number[] = [],
        delta: number[] = [];
      for (const { A, B } of pairs.values()) {
        if (A?.[key] === undefined || B?.[key] === undefined) continue;
        a.push(A[key]);
        b.push(B[key]);
        delta.push(B[key] - A[key]);
      }
      return [
        key,
        {
          A: quantiles(a),
          B: quantiles(b),
          delta: quantiles(delta),
          ...(calibration && delta.length >= policy.screen
            ? { noise: Math.max(...delta.map(Math.abs)) }
            : {}),
        },
      ];
    }),
  );
  return { counts, statistics };
}
