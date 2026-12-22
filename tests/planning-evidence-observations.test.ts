import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { validateDiagnostic } from '../electron/diagnostics/contract.js';
import type { Log } from './e2e/diagnostic-files.js';
import { planningEvidenceObservations } from './e2e/planning-evidence-observations.js';

function fixture() {
  const rows: Log[] = [];
  const runId = randomUUID(),
    taskId = randomUUID(),
    bootId = randomUUID();
  const salt = new Uint8Array(32).fill(4);
  const push = (event: string, fields: Record<string, unknown> = {}) => {
    const log = validateDiagnostic(
      'worker',
      { event, fields: { runId, taskId, callId: randomUUID(), spanId: randomUUID(), ...fields } },
      salt,
    );
    assert.ok(log, event);
    const row = {
      ...log,
      bootId,
      source: 'worker',
      logSeq: rows.length,
      time: new Date(10000 + rows.length * 10).toISOString(),
    };
    rows.push(row);
    return row;
  };
  push('task.accepted', { planningResearch: true, activeCount: 1 });
  const finish = (findingCount: number, taskStatus = 'cancelled') => {
    push('task.finished', {
      taskStatus,
      findingCount,
      reason: taskStatus === 'cancelled' ? 'cancelled' : undefined,
    });
    push('run.finished', { outcome: 'ok', reason: 'complete' });
    return planningEvidenceObservations(rows)[0];
  };
  return { rows, push, finish };
}

const attempted = { tool: 'task_report', fieldCount: 2, unknownFieldCount: 0 };
const progress = { taskStatus: 'running', answeredCount: 0, pendingCount: 1, unverifiedCount: 0 };
const findingId = randomUUID();

test('first evidence metrics use a real excerpt dispatch, not a search, an index or an unrelated finding', () => {
  const { rows, push, finish } = fixture();
  push('loop.round.started');
  push('tool.started', { tool: 'web_search' });
  push('tool.finished', { tool: 'web_search', outcome: 'failed', reason: 'http_error' });
  push('tool.started', { tool: 'web_fetch' });
  const page = push('web.source_dispatched', { fingerprint: 'a'.repeat(64) });
  push('tool.started', { tool: 'web_fetch' });
  push('web.source_dispatched', { fingerprint: 'a'.repeat(64) });
  push('tool.started', { tool: 'read_task_source' });
  push('task.source_recall', { delivery: 'index' });
  push('tool.started', { tool: 'read_task_source' });
  push('task.source_recall', { delivery: 'text' });
  const attempt = push('tool.requested', attempted);
  push('task.research_report', { ...progress, unmatchedCount: 1, newFindingCount: 2 });
  const first = push('task.finding_ready', { findingId });
  const another = randomUUID();
  push('task.finding_ready', { findingId: another });
  push('task.finding_index', { source: 'wait', count: 2 });
  const initialDelivery = push('task.finding_dispatch', { source: 'read', findingId: another });
  const dispatch = push('task.finding_dispatch', { source: 'notice', findingId });
  push('task.finding_dispatch', { source: 'read', findingId });
  push('task.research_report', { ...progress, duplicateCount: 1, newFindingCount: 0 });
  const result = finish(2, 'completed');
  assert.equal(result.outcome, 'dispatched');
  assert.equal(result.firstSourceMs, page.logSeq * 10);
  assert.equal(result.firstAttemptMs, attempt.logSeq * 10);
  assert.equal(result.firstReadyMs, first.logSeq * 10);
  assert.equal(result.firstAnyItemDispatchedMs, initialDelivery.logSeq * 10);
  assert.equal(result.firstItemDispatchedMs, dispatch.logSeq * 10);
  assert.equal(result.firstDispatchedWhileRunning, true);
  assert.deepEqual(result.beforeFirstFinding, {
    rounds: 1,
    searches: 1,
    fetches: 2,
    failedNetwork: 1,
    distinctSources: 1,
    repeatSourceReads: 1,
    localCalls: 2,
    localText: 1,
  });
  assert.equal(result.unmatched, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(result.indexOnly, 1);
  assert.equal(result.dispatched, 2);
  assert.equal(planningEvidenceObservations(rows.filter((r) => r !== first))[0].outcome, 'unknown');
  assert.equal(JSON.stringify(rows).includes(findingId), false);
  assert.equal(JSON.stringify(result).includes(String(page.fields.fingerprint)), false);
});

test('missing first delivery stays null; no attempt, no valid evidence and no parent handoff differ', () => {
  assert.deepEqual(planningEvidenceObservations([]), []);
  const cancelled = fixture();
  const absent = cancelled.finish(0);
  assert.equal(absent.outcome, 'no_report_attempt');
  assert.equal(absent.terminal, 'cancelled');
  assert.equal(absent.firstReadyMs, null);
  assert.equal(absent.firstAttemptMs, null);
  const invalid = fixture();
  invalid.push('tool.requested', attempted);
  invalid.push('task.research_report', { ...progress, unmatchedCount: 1, newFindingCount: 0 });
  assert.equal(invalid.finish(0).outcome, 'no_valid_finding');
  const unsent = fixture();
  unsent.push('web.source_dispatched', { fingerprint: 'b'.repeat(64) });
  unsent.push('tool.requested', attempted);
  unsent.push('task.research_report', { ...progress, newFindingCount: 1 });
  unsent.push('task.finding_ready', { findingId });
  unsent.push('task.finding_index', { source: 'notice', count: 1 });
  assert.equal(planningEvidenceObservations(unsent.rows)[0].outcome, 'unknown');
  const pending = unsent.finish(1);
  assert.equal(pending.firstItemDispatchedMs, null);
  assert.equal(pending.outcome, 'first_item_not_dispatched');
});

test('planning telemetry declines private fields', () => {
  for (const key of ['url', 'sourceId', 'paragraph', 'excerpt', 'claim', 'gap', 'investigation']) {
    const fields = { runId: randomUUID(), taskId: randomUUID(), ...progress, [key]: 'private' };
    assert.equal(
      validateDiagnostic('worker', { event: 'task.research_report', fields }, new Uint8Array(32)),
      undefined,
    );
  }
});

test('qualified delivery follows the same ID across an active request, index, budget and an unsent assembly', () => {
  const { push, finish, rows } = fixture();
  const parent = randomUUID(),
    lead = randomUUID();
  push('web.source_dispatched', { fingerprint: 'a'.repeat(64) });
  push('task.research_read', { kind: 'secondary' });
  push('tool.requested', attempted);
  push('task.research_report', { ...progress, newFindingCount: 2, qualifiedCount: 1, gapCount: 1 });
  const first = push('task.finding_ready', {
    findingId: lead,
    qualified: false,
    sourceKind: 'secondary',
    applicability: 'direct',
  });
  push('model.budget_dispatched', { lane: 'agent', spanId: parent });
  const offer = (stage: string, delivery: string, assemblyId = randomUUID()) =>
    push('task.finding_offer', { findingId, stage, delivery, assemblyId });
  offer('assembled', 'budget'); // Assembled before this item was ready, not a missed opportunity.
  const ready = push('task.finding_ready', {
    findingId,
    qualified: true,
    sourceKind: 'target',
    applicability: 'direct',
  });
  offer('dispatched', 'budget');
  const end = push('model.finished', { lane: 'agent', spanId: parent, outcome: 'ok' });
  const index = randomUUID(),
    budget = randomUUID();
  const opportunity = offer('assembled', 'index', index);
  offer('dispatched', 'index', index);
  offer('assembled', 'budget', budget);
  offer('dispatched', 'budget', budget);
  offer('assembled', 'excerpt');
  const sent = randomUUID();
  offer('assembled', 'excerpt', sent);
  offer('dispatched', 'excerpt', sent);
  const dispatch = push('task.finding_dispatch', { source: 'read', findingId });
  const result = finish(2);
  assert.equal(result.firstReadyMs, first.logSeq * 10);
  assert.equal(result.firstQualifiedReadyMs, ready.logSeq * 10);
  assert.equal(result.firstQualifiedSentMs, dispatch.logSeq * 10);
  assert.equal(result.firstOpportunityMs, opportunity.logSeq * 10);
  assert.equal(result.inFlightMs, (end.logSeq - ready.logSeq) * 10);
  assert.equal(result.otherUntilAssemblyMs, 10);
  assert.equal(result.afterAssemblyMs, (dispatch.logSeq - opportunity.logSeq) * 10);
  assert.equal(result.unsentAssemblies, 1);
  assert.equal(result.budgetDeferrals, 1);
  assert.equal(result.indexDeferrals, 1);
  assert.equal(result.qualifiedDispatched, 1);
  assert.equal(planningEvidenceObservations(rows.filter((r) => r !== end))[0].inFlightMs, null);
  assert.equal(
    planningEvidenceObservations(rows.filter((r) => r.event !== 'task.finished'))[0]
      .firstQualifiedOutcome,
    'unknown',
  );
});

test('no next request, no eligible evidence and child generation cancellation are separate', () => {
  for (const qualified of [true, false]) {
    const { push, finish } = fixture();
    push('web.source_dispatched', { fingerprint: 'a'.repeat(64) });
    push('tool.requested', attempted);
    push('task.research_report', { ...progress, newFindingCount: 1, qualifiedCount: Number(qualified) });
    push('task.finding_ready', { findingId, qualified });
    push('model.finished', { lane: 'task', elapsedMs: 20000, outcome: 'cancelled' });
    const result = finish(1);
    assert.equal(result.firstQualifiedOutcome, qualified ? 'no_next_request' : 'no_qualified_evidence');
    assert.equal(result.cancelledRequestMs, 20000);
    assert.equal(result.firstQualifiedSentMs, null);
    assert.equal(result.inFlightMs, null);
  }
  for (const event of ['task.research_read', 'task.finding_ready', 'task.finding_offer']) {
    const fields = {
      runId: randomUUID(),
      taskId: randomUUID(),
      callId: randomUUID(),
      spanId: randomUUID(),
      findingId,
      officialHosts: 'SECRET',
      version: 'SECRET',
      gap: 'SECRET',
    };
    assert.equal(validateDiagnostic('worker', { event, fields }, new Uint8Array(32)), undefined);
  }
});
