import type { Batch } from './batch.js';
import { measure } from './measure.js';
import { limits, plan, type Unit } from './plan.js';

type Row = ReturnType<typeof measure>;
const sum = (values: (number | null)[]) =>
  values.length > 0 && values.every((n) => n !== null)
    ? values.reduce((total, n) => total + n, 0)
    : null;
const rate = (count: number, n: number) => (n ? count / n : null);
function distribution(values: (number | null)[]) {
  const sorted = values.filter((v) => v !== null).sort((a, b) => a - b);
  const n = sorted.length;
  return {
    n,
    median: n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2 : null,
    p90: sorted[Math.ceil(n * 0.9) - 1] ?? null,
    max: sorted.at(-1) ?? null,
  };
}
function counts(values: string[]) {
  const tally: Record<string, number> = {};
  for (const v of values) tally[v] = (tally[v] ?? 0) + 1;
  return tally;
}
function group(rows: Row[], arm: Unit['arm'], phase: Unit['phase']) {
  const started = rows.filter((r) => r.arm === arm && r.requests.length);
  const n = started.length;
  const requests = started.flatMap((r) => r.requests);
  const drafts = requests.filter((r) => r.lane === 'draft');
  const published = started.filter((r) => r.delivery === 'confirmed');
  return {
    started: n,
    unstarted: limits.originals / 2 - n,
    unmatched: started.filter((r) => !r.matched).length,
    originalResults: counts(started.map((r) => r.original)),
    chapterResults: counts(started.map((r) => r.delivery)),
    subsequentDraftResults: counts(drafts.filter((r) => r.index > 1).map((r) => r.result)),
    headersMs: distribution(started.map((r) => r.headersMs)),
    headerTimeoutRate: rate(started.filter((r) => r.original === 'headers').length, n),
    lateHeaders: started.filter((r) => r.lateHeaders).length,
    extraHeaderWaitMs: sum(started.map((r) => r.extraHeaderWaitMs)),
    lateProgress: started.filter((r) => r.lateProgress).length,
    lateDelivery: started.filter((r) => r.lateDelivery).length,
    waitMs: distribution(started.map((r) => r.waitMs)),
    previewMs: distribution(started.map((r) => r.previewMs)),
    commitMs: distribution(started.map((r) => r.commitMs)),
    confirmedRate: rate(published.length, n),
    confirmedWithin300sRate: rate(published.filter((r) => r.within300s).length, n),
    splitRate: rate(started.filter((r) => r.splits > 0).length, n),
    sends: requests.length,
    sendsPerStarted: rate(requests.length, n),
    estimatedInput: sum(requests.map((r) => r.estimatedInput)),
    usageTokens: sum(requests.map((r) => r.usageTokens)),
    missingUsage: requests.filter((r) => r.usageTokens === null).length,
    slowOrBoundaryPairs: started
      .filter(
        (r) =>
          r.original === phase ||
          (phase === 'headers' ? (r.headersMs ?? 0) >= 30_000 : (r.waitMs ?? 0) >= 60_000),
      )
      .map((r) => r.pair),
  };
}

const difference = (a: number | null, b: number | null) => (a === null || b === null ? null : b - a);
export function report(batch: Batch, mode: 'offline' | 'live') {
  const rows = batch.samples.map((sample) => {
    if (sample.unit.phase !== batch.phase) throw new Error('Mixed deadline trials');
    const row = measure(sample);
    return {
      ...row,
      estimatedInput: sum(row.requests.map((r) => r.estimatedInput)),
      usageTokens: sum(row.requests.map((r) => r.usageTokens)),
      review:
        row.delivery === 'confirmed'
          ? { repeatedOpening: null, repeatedJoin: null, omission: null, unfinished: null }
          : null,
    };
  });
  const pairs = plan
    .filter((u) => u.arm === 'A')
    .map(({ pair }) => {
      const group = rows.filter((r) => r.pair === pair && r.requests.length);
      const a = group.find((r) => r.arm === 'A'),
        b = group.find((r) => r.arm === 'B');
      if (!a || !b) return { pair, status: group.length ? 'partial' : 'unstarted' };
      if (!a.matched || !b.matched) return { pair, status: 'mismatch' };
      if (
        [a, b].some(
          (r) =>
            r.original === 'unknown' || r.atBoundary || !['confirmed', 'failed'].includes(r.delivery),
        )
      )
        return { pair, status: 'unknown' };
      return {
        pair,
        status: 'paired',
        delivered:
          a.delivery === 'confirmed'
            ? b.delivery === 'confirmed'
              ? 'both'
              : 'onlyA'
            : b.delivery === 'confirmed'
              ? 'onlyB'
              : 'neither',
        deltaBminusA: {
          headersMs: difference(a.headersMs, b.headersMs),
          previewMs: difference(a.previewMs, b.previewMs),
          commitMs: difference(a.commitMs, b.commitMs),
          sends: b.requests.length - a.requests.length,
          estimatedInput: difference(a.estimatedInput, b.estimatedInput),
          usageTokens: difference(a.usageTokens, b.usageTokens),
          splits: b.splits - a.splits,
        },
      };
    });
  const A = group(rows, 'A', batch.phase),
    B = group(rows, 'B', batch.phase);
  const paired = pairs.filter((p) => p.status === 'paired');
  return {
    mode,
    phase: batch.phase,
    build: batch.build,
    limits,
    cut: batch.cut ?? null,
    elapsedMs: batch.elapsedMs,
    originals: batch.originals,
    sends: batch.sends,
    A,
    B,
    validPairs: paired.length,
    pairedDeliveries: counts(paired.map((p) => p.delivered!)),
    pairedHeadersDeltaMs: distribution(paired.map((p) => p.deltaBminusA?.headersMs ?? null)),
    pairedPreviewDeltaMs: distribution(paired.map((p) => p.deltaBminusA?.previewMs ?? null)),
    pairedCommitDeltaMs: distribution(paired.map((p) => p.deltaBminusA?.commitMs ?? null)),
    conclusion:
      mode === 'offline'
        ? 'fixture_only'
        : batch.cut || !B.lateDelivery || paired.length !== plan.length / 2
          ? 'insufficient_evidence'
          : 'late_delivery_observed_review_required',
    pairs,
    rows,
  };
}
