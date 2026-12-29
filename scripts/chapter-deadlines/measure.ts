import type { DiagnosticFields } from '../../shared/diagnostics.js';
import type { Sample } from './conditions.js';
import { chapterId, toolName, type Observation } from './unit.js';

const only = <T>(values: T[]) => (values.length === 1 ? values[0] : undefined);
const metric = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const delta = (end: unknown, start: unknown) =>
  typeof end === 'number' && typeof start === 'number' ? metric(end - start) : null;

function outcome(f?: DiagnosticFields) {
  if (!f || f.protocol !== 'genai') return 'unknown';
  if (f.outcome === 'ok') return f.genaiTerminal === 'stop' ? 'ok' : 'unknown';
  if (f.outcome === 'cancelled') return 'cancelled';
  if (f.outcome === 'timeout') {
    switch (f.timeoutPhase) {
      case 'headers':
      case 'first_payload':
      case 'idle':
      case 'total':
        return f.timeoutPhase;
      default:
        return 'unknown';
    }
  }
  if (f.outcome !== 'failed') return 'unknown';
  switch (f.reason) {
    case 'incomplete_stream':
    case 'output_limit':
    case 'network':
    case 'provider_error':
    case 'http_error':
      return f.reason;
    default:
      return 'failed';
  }
}

// A collector is scoped to a single worker lifetime. Never join on a bare span across samples.
export function observe({ attempts, evidence, unit }: Sample) {
  const run = evidence?.events.filter((e) => e.fields.runId === evidence.runId) ?? [];
  const start = only(
    run.filter(
      (e) =>
        e.event === 'chapter.generation.started' &&
        e.fields.action === 'draft' &&
        e.fields.documentRef === `chapter/${chapterId}`,
    ),
  );
  const call = start?.fields.callId;
  const rows = call ? run.filter((e) => e.fields.callId === call) : [];
  const spans = attempts.map((a) => a.spanId);
  const dispatches = rows.filter((e) => e.event === 'model.budget_dispatched');
  const requests = attempts.map(({ spanId, policy, usage }, i) => {
    const sent = only(dispatches.filter((e) => e.fields.spanId === spanId));
    const finish = only(rows.filter((e) => e.event === 'model.finished' && e.fields.spanId === spanId));
    const lane = policy ? 'draft' : 'readback';
    const paired = sent?.fields.lane === lane && finish?.fields.lane === lane && finish.at >= sent.at;
    const f = paired ? finish.fields : undefined;
    const wait = delta(f?.firstPayloadMs, f?.headersMs);
    const headers = metric(f?.headersMs);
    const result =
      policy && f?.outcome === 'ok' && (wait === null || !f.textChars) ? 'unknown' : outcome(f);
    const lowerBound =
      result === 'first_payload' && f && f.firstPayloadMs === undefined
        ? delta(f.elapsedMs, f.headersMs)
        : null;
    const recovery = rows.find(
      (e) =>
        (e.event === 'chapter.timeout_recovery' || e.event === 'model.output_limit_recovery') &&
        e.fields.recovery === 'dispatched' &&
        e.fields.spanId === spanId,
    );
    const origin = recovery?.fields.originalSpanId ?? sent?.fields.connectionOriginSpanId;
    const from = typeof origin === 'string' ? spans.indexOf(origin) : -1;
    return {
      index: i + 1,
      lane,
      from: from >= 0 && from < i ? from + 1 : null,
      result,
      httpStatus: metric(f?.httpStatus),
      headersMs: headers,
      headersLowerBoundMs: result === 'headers' && headers === null ? metric(f?.elapsedMs) : null,
      firstEventMs: metric(f?.firstEventMs),
      firstPayloadMs: metric(f?.firstPayloadMs),
      waitMs: wait,
      waitLowerBoundMs: lowerBound,
      atBoundary:
        unit.phase === 'headers'
          ? headers === 30_000 || headers === 60_000
          : wait === 60_000 || wait === 120_000,
      elapsedMs: metric(f?.elapsedMs),
      payloadEvents: metric(f?.payloadEvents),
      textChars: metric(f?.textChars),
      estimatedInput: metric(sent?.fields.estimatedInput),
      maxTokens: metric(sent?.fields.maxTokens),
      usageTokens: metric(usage),
      policy: policy
        ? {
            headersMs: policy.headersMs,
            firstPayloadMs: policy.firstPayloadMs,
            idleMs: policy.idleMs,
            totalMs: policy.totalMs,
          }
        : null,
    };
  });
  const first = dispatches[0];
  const linked =
    first &&
    first.fields.lane === 'draft' &&
    first.fields.purpose === 'chapter-writing' &&
    first.fields.spanId === start?.fields.spanId &&
    first.fields.spanId === spans[0] &&
    !!attempts[0]?.policy;
  const original = linked ? requests[0] : undefined;
  const time = (row?: Observation) => (linked ? delta(row?.at, first.at) : null);
  const preview = rows.find((e) => e.event === 'chapter.preview' && e.fields.outcome === 'started');
  const clear = rows.find((e) => e.event === 'chapter.preview' && e.fields.outcome === 'cleared');
  const splits = rows.filter(
    (e) =>
      (e.event === 'chapter.timeout_recovery' || e.event === 'model.output_limit_recovery') &&
      e.fields.recovery === 'split',
  );
  return {
    rows,
    requests,
    original,
    time,
    previewMs: time(preview),
    clearedMs: time(clear),
    splits: splits.length,
  };
}

export function measure(sample: Sample) {
  const { unit, evidence, matched } = sample;
  const { rows, requests, original, time, previewMs, clearedMs, splits } = observe(sample);
  const commits = rows.filter(
    (e) => e.event === 'workspace.document.committed' && e.fields.docType === 'chapter',
  );
  const commit = only(commits);
  const receipt = only(evidence?.receipts ?? []);
  const entry = only(receipt?.commits ?? []);
  const published = only(
    rows.filter((e) => e.event === 'writing.checkpoint' && e.fields.action === 'published'),
  );
  const end = only(rows.filter((e) => e.event === 'chapter.generation.finished'));
  const tool = only(rows.filter((e) => e.event === 'tool.finished' && e.fields.tool === toolName));
  const revision = evidence?.revision;
  const confirmed = !!(
    revision &&
    evidence.chars > 0 &&
    commit?.fields.operation === 'write' &&
    commit.fields.documentRef === `chapter/${chapterId}` &&
    commit.fields.revision === revision &&
    published?.fields.revision === revision &&
    end?.fields.outcome === 'ok' &&
    end.fields.revision === revision &&
    tool?.fields.outcome === 'ok' &&
    receipt?.runId === evidence.runId &&
    receipt.tool === toolName &&
    receipt.outcome === 'ok' &&
    receipt.commitCount === 1 &&
    entry?.type === 'chapter' &&
    entry.id === chapterId &&
    entry.operation === 'write' &&
    entry.revision === revision
  );
  const commitMs = confirmed ? time(commit) : null;
  const headersMs = original?.headersMs ?? null;
  const originalB = matched && unit.arm === 'B' && !!original && !original.atBoundary;
  const headerTrial = unit.phase === 'headers';
  const lateHeaders =
    originalB &&
    headerTrial &&
    original?.policy?.headersMs === 60_000 &&
    headersMs !== null &&
    headersMs > 30_000 &&
    headersMs < 60_000;
  const wait = original?.waitMs ?? null;
  const lateProgress =
    originalB &&
    wait !== null &&
    !!original?.payloadEvents &&
    (headerTrial
      ? lateHeaders
      : original?.policy?.firstPayloadMs === 120_000 && wait > 60_000 && wait < 120_000);
  // Observed time in B's additional header window, not an estimate of end-to-end savings.
  const observed = headersMs ?? original?.headersLowerBoundMs;
  const extraHeaderWaitMs =
    headerTrial && unit.arm === 'B' && observed != null
      ? Math.max(0, Math.min(observed, 60_000) - 30_000)
      : null;
  const lateDelivery =
    lateProgress &&
    original?.result === 'ok' &&
    original.httpStatus === 200 &&
    !!original.payloadEvents &&
    !!original.textChars &&
    confirmed &&
    commitMs !== null &&
    requests.length === 1 &&
    rows.filter((e) => e.event === 'model.budget_dispatched').length === 1 &&
    !splits &&
    !rows.some((e) => e.event === 'chapter.retry');
  const terminal = tool?.fields.outcome;
  const delivery = confirmed
    ? 'confirmed'
    : commits.length > 1
      ? 'duplicate'
      : commits.length || evidence?.chars
        ? 'unverified'
        : terminal === 'cancelled'
          ? 'cancelled'
          : terminal === 'failed'
            ? 'failed'
            : 'unknown';
  return {
    pair: unit.pair,
    round: unit.round,
    topic: unit.topic,
    arm: unit.arm,
    matched,
    requests,
    original: original?.result ?? 'unknown',
    headersMs,
    extraHeaderWaitMs,
    lateHeaders,
    waitMs: wait,
    atBoundary: original?.atBoundary ?? false,
    lateProgress,
    lateDelivery,
    previewMs,
    clearedBeforeCommit: clearedMs !== null && (!commit || clearedMs < (time(commit) ?? 0)),
    commitMs,
    delivery,
    commits: commits.length,
    splits,
    chars: evidence?.chars ?? null,
    within300s: commitMs === null ? null : commitMs <= 300_000,
  };
}
