import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  sessionProbeFile,
  sendLimitFor,
  type SessionTarget,
} from '../../electron/chapter-session-probe.js';
import { readReceipt } from '../../electron/agent/tool-receipts.js';
import type { StreamDeadlines } from '../../electron/agent/provider.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { readDiagnostics } from '../../tests/e2e/diagnostic-files.js';
import { expectedPolicy, type Unit } from './plan.js';

export type Arm = Unit['arm'];
export type SessionIds = { bookId: string; sessionId: string; runId: string };
interface Handoff {
  spanId?: string;
  policy?: StreamDeadlines | null;
  usage?: number;
  reason?: string;
  callId?: string;
  callRef?: string;
  order?: number;
}
const readLines = async (path: string) =>
  (await readFile(path, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
const seconds = (ms: number) => Math.round(ms) / 1000;

// The two authors' instructions are identical. Generated plans and tool arguments need not be.
export async function sessionReport(root: string, arm: Arm, ids: SessionIds, target: SessionTarget = 1) {
  const { bookId, sessionId, runId } = ids;
  const state = join(root, 'state');
  const history = await readLines(join(state, 'sessions', sessionId + '.jsonl'));
  const receipts = history
    .map((h) => readReceipt(h.toolReceipt))
    .filter((r) => r?.runId === runId && r.tool === 'book_generate_chapter');
  const { documents, diagnostics } = await new WorkspaceService({
    libraryRoot: join(root, 'library'),
  }).readAll(bookId);
  const chapters = documents.filter((d) => d.type === 'chapter');
  const written = chapters
    .filter((d) => d.body.trim())
    .sort((a, b) => Number(a.fields.order) - Number(b.fields.order));
  const targetOnly = written.length === target && written.every((d, i) => d.fields.order === i + 1);
  const sizes = written.map((d) => ({
    order: d.fields.order,
    chars: d.body.replace(/\s/gu, '').length,
  }));
  const checks: Handoff[] = await readLines(join(state, sessionProbeFile));
  const wire = checks.filter((w) => w.policy !== undefined);
  const rows = (await readDiagnostics(root, 'backend')).filter(
    (e) => e.source === 'worker' && e.fields.runId === runId,
  );
  const find = (event: string) => rows.filter((e) => e.event === event);
  const started = find('run.started')[0];
  if (
    !started?.fields.workerId ||
    !rows.every((r) => r.bootId === started.bootId && r.fields.workerId === started.fields.workerId)
  )
    throw new Error('Ambiguous run');
  const at = (entry?: typeof started) =>
    entry ? Date.parse((entry as typeof started & { time: string }).time) : NaN;
  const since = (a?: typeof started, b?: typeof started) =>
    Number.isFinite(at(a) - at(b)) ? seconds(at(a) - at(b)) : null;
  const dispatches = find('model.budget_dispatched');
  const ends = find('model.finished');
  const stop = find('run.stop_requested')[0];
  const terminal = find('run.finished')[0];
  const policy = expectedPolicy('headers', arm);
  const starts = find('chapter.generation.started');
  const bindings = checks.filter((c) => c.order != null && c.callId && c.callRef);
  const orders = new Map(
    starts
      .map(
        (s) =>
          [s.fields.documentRef, bindings.find((c) => c.callId === s.fields.callId)?.order] as const,
      )
      .filter(([, n]) => n !== undefined),
  );
  const attempted = new Set<string>();
  const usage = new Map(checks.filter((w) => w.usage != null).map((w) => [w.spanId, w.usage!]));
  const drafts = starts.map((start) => {
    const events = rows.filter((r) => r.fields.callId === start.fields.callId);
    const sends = events.filter((e) => e.event === 'model.budget_dispatched');
    const original = sends.find(
      (e) =>
        e.fields.spanId === start.fields.spanId &&
        e.fields.lane === 'draft' &&
        e.fields.purpose === 'chapter-writing',
    );
    const preview = events.find((e) => e.event === 'chapter.preview' && e.fields.outcome === 'started');
    const commits = events.filter(
      (e) =>
        e.event === 'workspace.document.committed' &&
        e.fields.docType === 'chapter' &&
        e.fields.operation === 'write',
    );
    const commit = commits[0];
    const emitted = events.filter(
      (e) =>
        e.event === 'writing.guide' &&
        e.fields.spanId === original?.fields.spanId &&
        e.fields.status === 'dispatched' &&
        e.fields.source === 'default',
    );
    const published =
      commits.length === 1 &&
      !!commit.fields.revision &&
      commit.fields.documentRef === start.fields.documentRef &&
      events.some(
        (e) =>
          e.event === 'writing.checkpoint' &&
          e.fields.action === 'published' &&
          e.fields.revision === commit.fields.revision,
      ) &&
      events.some(
        (e) =>
          e.event === 'chapter.generation.finished' &&
          e.fields.outcome === 'ok' &&
          e.fields.revision === commit.fields.revision,
      ) &&
      events.some(
        (e) =>
          e.event === 'tool.finished' &&
          e.fields.tool === 'book_generate_chapter' &&
          e.fields.outcome === 'ok',
      );
    const binding = bindings.find((c) => c.callId === start.fields.callId);
    const order = orders.get(start.fields.documentRef);
    const chapter = written.find((d) => d.fields.order === order);
    const receiptMatch = !!(
      binding &&
      chapter &&
      binding.order === order &&
      receipts.some(
        (r) =>
          r?.callRef === binding.callRef &&
          r?.outcome === 'ok' &&
          r.commitCount === 1 &&
          r.commits.some(
            (c) =>
              c.type === 'chapter' &&
              c.operation === 'write' &&
              c.id === chapter.id &&
              c.revision === chapter.revision,
          ),
      )
    );
    const firstAttempt =
      !!original &&
      start.fields.action === 'draft' &&
      !!start.fields.documentRef &&
      !attempted.has(start.fields.documentRef);
    if (firstAttempt) attempted.add(start.fields.documentRef);
    const requests = sends.map(({ fields: b }) => {
      const f = events.find((e) => e.event === 'model.finished' && e.fields.spanId === b.spanId)?.fields;
      const actual = wire.find((w) => w.spanId === b.spanId)?.policy;
      return {
        original: b.spanId === original?.fields.spanId,
        lane: b.lane,
        policy: actual,
        estimatedInput: b.estimatedInput,
        maxTokens: b.maxTokens,
        usageTokens: usage.get(b.spanId) ?? null,
        httpStatus: f?.httpStatus ?? null,
        headersMs: f?.headersMs ?? null,
        headerTimeoutLowerBoundMs: f?.timeoutPhase === 'headers' ? f.elapsedMs : null,
        firstPayloadMs: f?.firstPayloadMs ?? null,
        postHeaderMs:
          f?.firstPayloadMs != null && f.headersMs != null ? f.firstPayloadMs - f.headersMs : null,
        elapsedMs: f?.elapsedMs ?? null,
        result: f?.timeoutPhase ?? f?.reason ?? f?.outcome ?? 'unknown',
        protocolStop: f?.genaiTerminal ?? null,
        payloadEvents: f?.payloadEvents ?? null,
      };
    });
    const initial = requests.find((r) => r.original);
    const lateHeaders =
      arm === 'B' &&
      firstAttempt &&
      !!initial &&
      initial.headersMs > 30_000 &&
      initial.headersMs < 60_000;
    const originalDelivery = !!(
      firstAttempt &&
      published &&
      receiptMatch &&
      requests.length === 1 &&
      initial?.httpStatus === 200 &&
      initial.result === 'ok' &&
      initial.protocolStop === 'stop' &&
      initial.payloadEvents > 0 &&
      isDeepStrictEqual(initial.policy, policy)
    );
    return {
      order: order ?? null,
      firstAttempt,
      receiptMatch,
      lateHeaders,
      originalDelivery,
      lateDelivery: lateHeaders && originalDelivery,
      action: start.fields.action,
      turn: start.fields.turn,
      requests,
      defaultGuides: emitted.length,
      guideInput: emitted.reduce((n, e) => n + e.fields.estimatedInput, 0),
      split: events.some((e) => e.event === 'chapter.timeout_recovery' && e.fields.recovery === 'split'),
      commitCount: commits.length,
      published,
      fromRunToDraftS: since(original, started),
      previewS: since(preview, original),
      commitS: since(commit, original),
      fromRunToCommitS: since(commit, started),
      stopAfterCommitS: since(stop, commit),
    };
  });
  const handoffsMatch =
    wire.length === dispatches.length &&
    wire.length <= sendLimitFor(target) &&
    dispatches.every((e) => {
      const seen = wire.filter((w) => w.spanId === e.fields.spanId);
      return (
        seen.length === 1 &&
        e.fields.dispatchedThinkingOption === 'xhigh' &&
        (e.fields.lane !== 'draft' || isDeepStrictEqual(seen[0].policy, policy))
      );
    });
  const published = drafts.filter((d) => d.published);
  const matching = published.filter((d) => d.receiptMatch);
  const lastCommit = find('workspace.document.committed')
    .filter((e) => e.fields.lane === 'draft' && e.fields.docType === 'chapter')
    .at(-1);
  const dispatchesAfterCommit = lastCommit
    ? dispatches.filter((e) => e.logSeq > lastCommit.logSeq).length
    : null;
  const verified =
    handoffsMatch &&
    targetOnly &&
    !diagnostics.length &&
    matching.length === target &&
    new Set(matching.map((d) => d.order)).size === target &&
    published.length === target &&
    drafts.at(-1)?.published === true &&
    checks.some((w) => w.reason === 'chapter') &&
    stop?.fields.reason === 'user' &&
    terminal?.fields.outcome === 'cancelled' &&
    dispatchesAfterCommit === 0 &&
    !!lastCommit &&
    stop.logSeq > lastCommit.logSeq;
  const firstAttempts = drafts.filter((d) => d.firstAttempt);
  const lateCount = firstAttempts.filter((d) => d.lateHeaders).length;
  const lateDelivered = firstAttempts.filter((d) => d.lateDelivery).length;
  return {
    arm,
    runId,
    target,
    verified,
    lateHeaders: lateCount > 0,
    lateDelivery: lateDelivered > 0,
    lateCount,
    lateDelivered,
    initialDrafts: firstAttempts.length,
    initialDeliveries: firstAttempts.filter((d) => d.originalDelivery).length,
    policy,
    handoffsMatch,
    stop: checks.find((w) => w.reason)?.reason ?? null,
    terminal: terminal?.fields.outcome ?? null,
    totalS: since(terminal, started),
    sends: wire.length,
    observedEnds: ends.length,
    dispatchesAfterCommit,
    lanes: Object.fromEntries(
      [...new Set(dispatches.map((r) => r.fields.lane))].map((lane) => [
        lane,
        dispatches.filter((r) => r.fields.lane === lane).length,
      ]),
    ),
    tasks: find('task.accepted').length,
    webSearch: find('tool.started').filter((r) => r.fields.tool === 'web_search').length,
    webFetch: find('tool.started').filter((r) => r.fields.tool === 'web_fetch').length,
    estimatedInput: dispatches.reduce((n, e) => n + e.fields.estimatedInput, 0),
    observedUsage: [...usage.values()].reduce((a, b) => a + b, 0),
    missingUsage: wire.length - usage.size,
    catalog: chapters.length,
    nonempty: written.length,
    firstOnly: written.length === 1 && written[0].fields.order === 1,
    targetOnly,
    sizes,
    chars: sizes.reduce((n, s) => n + s.chars, 0),
    receiptMatches: matching.length,
    subjects: documents.filter((d) => d.type === 'subject').length,
    clues: documents.filter((d) => d.type === 'clue').length,
    outline: documents.some((d) => d.type === 'outline' && d.body.trim()),
    drafts,
  };
}
