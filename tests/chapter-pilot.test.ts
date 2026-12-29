import assert from 'node:assert/strict';
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BatchBudget, runBatch } from '../scripts/chapter-deadlines/batch.js';
import { conditions, savedTarget, type Sample } from '../scripts/chapter-deadlines/conditions.js';
import { measure, observe } from '../scripts/chapter-deadlines/measure.js';
import {
  cases,
  fixtureProfile,
  fixtureResponse,
  limits,
  mode,
  plan,
  planFor,
  options,
  expectedPolicy,
} from '../scripts/chapter-deadlines/plan.js';
import { report } from '../scripts/chapter-deadlines/report.js';
import { runUnit } from '../scripts/chapter-deadlines/unit.js';

test('the chapter pilot is offline by default and pairs each topic in alternating order', async (t) => {
  const send = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'));
  assert.equal(mode([]), 'plan');
  assert.equal(mode(['--offline']), 'offline');
  assert.throws(() => mode(['--offline', '--live']));
  assert.equal(plan.length, limits.originals);
  assert.equal(cases.length, 4);
  for (const round of [1, 2, 3]) {
    const group = plan.filter((u) => u.round === round);
    assert.equal(group.length, 8);
    for (const [index, u] of group.entries()) {
      assert.equal(u.topic, Math.floor(index / 2));
      assert.equal(u.arm, (round + u.topic + index) % 2 ? 'A' : 'B');
      assert.equal(u.pair, 4 * (round - 1) + u.topic + 1);
    }
  }
  assert.match(await fixtureResponse().text(), /"finishReason":"STOP"/);
  assert.equal(send.mock.callCount(), 0);
});

test('the headers selector never enables live traffic or stacks both extended phases', () => {
  assert.deepEqual(options(['--headers']), { mode: 'plan', phase: 'headers' });
  assert.deepEqual(options(['--headers', '--offline']), { mode: 'offline', phase: 'headers' });
  assert.deepEqual(options(['--headers', '--live']), { mode: 'live', phase: 'headers' });
  assert.deepEqual(options(['--live']), { mode: 'live', phase: 'first_payload' });
  for (const args of [
    ['--live', '--headers', '--headers'],
    ['--live', '--header'],
    ['--headers', '--offline', '--live'],
  ])
    assert.throws(() => options(args));
  assert.deepEqual(
    planFor('headers'),
    plan.map((u) => ({ ...u, phase: 'headers' })),
  );
  assert.deepEqual(expectedPolicy('headers', 'A'), expectedPolicy('first_payload', 'A'));
  assert.deepEqual(expectedPolicy('headers', 'B'), {
    headersMs: 60000,
    firstPayloadMs: 60000,
    idleMs: 60000,
    totalMs: 300000,
  });
  assert.deepEqual(expectedPolicy('first_payload', 'B'), {
    headersMs: 30000,
    firstPayloadMs: 120000,
    idleMs: 60000,
    totalMs: 300000,
  });
});

test('scripted dispatch writes one isolated chapter through the real Harness per arm', async (t) => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-unit-'));
  const outside = t.mock.method(globalThis, 'fetch', () => assert.fail('network'));
  const bodies: string[] = [];
  const sessions = new Set();
  for (const u of plan.slice(0, 2)) {
    const evidence = await runUnit(
      tmp.path,
      u,
      { profile: fixtureProfile },
      {
        send: async (_url, init) => {
          bodies.push(String(init.body));
          return fixtureResponse();
        },
      },
      new AbortController().signal,
    );
    const { events, receipts } = evidence;
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].outcome, 'ok');
    assert.equal(receipts[0].commits.length, 1);
    assert.equal(receipts[0].commits[0].revision, evidence.revision);
    assert.ok(evidence.chars > 0);
    assert.equal(events.filter((r) => r.event === 'tool.started').length, 1);
    const sends = events.filter((r) => r.event === 'model.budget_dispatched');
    assert.deepEqual(
      sends.map((r) => [r.fields.lane, r.fields.maxTokens]),
      [['draft', 8320]],
    );
    sessions.add(sends[0].fields.sessionRef);
    assert.equal(
      events.filter((r) => r.event === 'writing.guide' && r.fields.status === 'dispatched').length,
      5,
    );
  }
  assert.equal(sessions.size, 2);
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0] === bodies[1]);
  assert.equal(outside.mock.callCount(), 0);
});

test('live selection resolves only a single saved, eligible row without editing the catalog', async (t) => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-catalog-'));
  const file = join(tmp.path, 'profiles.json');
  const { model, manualLimits, ...connection } = fixtureProfile;
  const row = { id: 'row', model, manualLimits };
  const entry = { ...connection, name: 'gemini_for_test', cipher: 'dummy', models: [row] };
  const unlock = t.mock.fn(async () => 'fixture-only');
  for (const profiles of [
    [],
    [entry, { ...entry, id: 'another' }],
    [{ ...entry, models: [row, { ...row, id: 'other', model: 'other' }] }],
    [{ ...entry, models: [{ ...row, thinkingOptions: ['low'] }] }],
    [{ ...entry, protocol: 'chat' }],
  ]) {
    await writeFile(file, JSON.stringify({ version: 2, activeProfileId: null, profiles }));
    await assert.rejects(savedTarget(tmp.path, unlock));
  }
  assert.equal(unlock.mock.callCount(), 0);
  const original = JSON.stringify({ version: 2, activeProfileId: null, profiles: [entry] });
  await writeFile(file, original);
  await assert.rejects(
    savedTarget(tmp.path, async () => {
      throw new Error('unavailable');
    }),
  );
  const ready = await savedTarget(tmp.path, unlock);
  assert.equal(ready.profile.model, model);
  assert.equal(await readFile(file, 'utf8'), original);
  assert.ok(await ready.unchanged());
  await writeFile(file, original + '\n');
  assert.equal(await ready.unchanged(), false);
});

test('the pilot detects drift in the actual route, effort, inputs, guide dispatch and policy', async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-conditions-'));
  const target = { profile: fixtureProfile };
  const frozen = await conditions(target);
  const u = plan[0];
  const checked: boolean[] = [];
  const evidence = await runUnit(
    tmp.path,
    u,
    target,
    {
      send: async (url, init, _, policy) => {
        const body = String(init.body);
        checked.push(
          frozen.wire(u, true, url, init, policy),
          frozen.wire(u, true, url + 'x', init, policy),
          frozen.wire(u, true, url, init, { ...policy!, firstPayloadMs: 120_000 }),
          frozen.wire(u, true, url, { ...init, body: body.replace('XHIGH', 'LOW') }, policy),
          frozen.wire(u, true, url, { ...init, body: body.replace('8320', '8000') }, policy),
          frozen.wire(u, true, url, { ...init, body: body + ' ' }, policy),
        );
        return fixtureResponse();
      },
    },
    new AbortController().signal,
  );
  assert.deepEqual(checked, [true, false, false, false, false, false]);
  const guide = evidence.events.findIndex((e) => e.event === 'writing.guide');
  evidence.events.splice(guide, 1);
  const spanId = String(
    evidence.events.find((e) => e.event === 'chapter.generation.started')!.fields.spanId,
  );
  assert.equal(
    frozen.verify({
      unit: u,
      matched: false,
      evidence,
      attempts: [
        {
          spanId,
          policy: { headersMs: 30_000, firstPayloadMs: 60_000, idleMs: 60_000, totalMs: 300_000 },
        },
      ],
    }),
    false,
  );
  const cut = await runBatch(
    tmp.path,
    { ...target, unchanged: async () => false },
    async () => assert.fail('changed'),
    new AbortController().signal,
  );
  assert.equal(cut.cut, 'mismatch');
  assert.equal(cut.sends, 0);
});

test('the shared batch allows recovery after the last original but never sends request 97', async (t) => {
  const budget = new BatchBudget();
  const send = t.mock.fn(async () => new Response());
  assert.throws(() =>
    budget.dispatch(true, () => {
      throw new Error('before handoff');
    }),
  );
  assert.equal(budget.sends, 0);
  for (let i = 0; i < 24; i++) await budget.dispatch(true, send);
  assert.equal(budget.originals, 24);
  for (let i = 24; i < 96; i++) await budget.dispatch(false, send);
  assert.equal(budget.reason, undefined);
  assert.throws(() => budget.dispatch(false, send));
  assert.equal(budget.reason, 'sends');
  assert.equal(send.mock.callCount(), 96);
  const full = new BatchBudget();
  for (let i = 0; i < 24; i++) await full.dispatch(true, send);
  assert.throws(() => full.dispatch(true, send));
  assert.equal(full.sends, 24);
  assert.equal(full.reason, 'originals');
});

function sse(parts: object[], finishReason?: string) {
  return new Response(
    `data: ${JSON.stringify({ candidates: [{ content: { parts }, finishReason }] })}\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );
}
const beats = () =>
  sse(
    [{ functionCall: { name: 'submit_chapter_beats', args: { first: '取信', second: '读信' } } }],
    'STOP',
  );

test('one ledger counts connection and stream retries, a split plan and both fragments', async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-retry-'));
  let attempt = 0;
  const stop = new AbortController();
  const result = await runBatch(
    tmp.path,
    {
      profile: fixtureProfile,
      unchanged: async () => {
        if (attempt === 6) stop.abort();
        return true;
      },
    },
    async () => {
      switch (++attempt) {
        case 1:
          throw Object.assign(new Error('network'), { code: 'ECONNRESET' });
        case 2:
          return sse([{ text: 'truncated' }]);
        case 3:
          return sse([], 'MAX_TOKENS');
        case 4:
          return beats();
        default:
          return fixtureResponse();
      }
    },
    stop.signal,
  );
  assert.equal(result.cut, 'cancelled');
  assert.equal(result.samples.length, 1);
  assert.equal(result.originals, 1);
  assert.equal(result.sends, 6);
  const sample = result.samples[0];
  assert.equal(sample.matched, true);
  assert.deepEqual(
    sample.attempts.map((w) => w.policy?.firstPayloadMs),
    [60_000, 60_000, 60_000, undefined, 60_000, 60_000],
  );
  assert.equal(sample.evidence?.receipts[0].commitCount, 1);
});

for (const reason of ['time', 'cancelled'] as const) {
  test(`batch ${reason} aborts in flight and prevents late writes or another unit`, async (t) => {
    await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-cut-'));
    const stop = new AbortController();
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let aborted = false;
    const result = await runBatch(
      tmp.path,
      { profile: fixtureProfile },
      async (_url, init) => {
        if (reason === 'time') t.mock.timers.tick(limits.wallMs);
        else stop.abort();
        aborted = !!init.signal?.aborted;
        return fixtureResponse();
      },
      stop.signal,
    );
    assert.equal(aborted, true);
    assert.equal(result.cut, reason);
    assert.equal(result.sends, 1);
    assert.equal(result.samples.length, 1);
    const evidence = result.samples[0].evidence!;
    assert.equal(evidence.chars, 0);
    assert.ok(!evidence.events.some((e) => e.event === 'workspace.document.committed'));
  });
}

async function recorded(root: string) {
  const unit = plan[1];
  const sample: Sample = { unit, attempts: [], matched: true };
  sample.evidence = await runUnit(
    root,
    unit,
    { profile: fixtureProfile },
    {
      send: async (_url, _init, spanId, policy) => {
        sample.attempts.push({ spanId, policy });
        return fixtureResponse();
      },
    },
    new AbortController().signal,
  );
  return sample;
}

test('only the matched original span measures a zero wait, a censored wait or an unknown', async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-clock-'));
  const sample = await recorded(tmp.path);
  const events = sample.evidence!.events;
  const finish = events.find((e) => e.event === 'model.finished')!;
  const sent = events.find((e) => e.event === 'model.budget_dispatched')!;
  events.find((e) => e.event === 'chapter.preview')!.at = sent.at + 35_539;
  finish.fields = { ...finish.fields, headersMs: 8801, firstEventMs: 8801, firstPayloadMs: 8801 };
  assert.equal(observe(sample).original?.waitMs, 0);
  assert.equal(observe(sample).previewMs, 35_539);
  for (const wait of [60_000, 120_000]) {
    finish.fields = { ...finish.fields, firstPayloadMs: 8801 + wait };
    assert.equal(observe(sample).original?.atBoundary, true);
  }
  for (const id of ['runId', 'callId', 'spanId'])
    events.push({ ...finish, fields: { ...finish.fields, [id]: 'different' } });
  finish.fields = {
    ...finish.fields,
    outcome: 'timeout',
    timeoutPhase: 'first_payload',
    firstPayloadMs: undefined,
    elapsedMs: 128813,
  };
  assert.equal(observe(sample).original?.waitMs, null);
  assert.equal(observe(sample).original?.waitLowerBoundMs, 120012);
  events.splice(events.indexOf(finish), 1);
  assert.equal(observe(sample).original?.result, 'unknown');
  assert.equal(observe(sample).original?.waitLowerBoundMs, null);
  sent.fields = { ...sent.fields, spanId: 'replacement' };
  assert.equal(observe(sample).original, undefined);
});

test('only late original GenAI prose with one verified revision counts as delivery in the new interval', async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-proof-'));
  const sample = await recorded(tmp.path);
  const evidence = sample.evidence!;
  const finish = evidence.events.find((e) => e.event === 'model.finished')!;
  const sent = evidence.events.find((e) => e.event === 'model.budget_dispatched')!;
  const save = evidence.events.find((e) => e.event === 'workspace.document.committed')!;
  const preview = evidence.events.find((e) => e.event === 'chapter.preview')!;
  preview.at = sent.at + 95_000;
  finish.at = sent.at + 100_000;
  save.at = sent.at + 101_000;
  finish.fields = { ...finish.fields, elapsedMs: 100_000, headersMs: 1000, firstPayloadMs: 91_000 };
  assert.equal(measure(sample).lateDelivery, true);
  assert.equal(measure(sample).commitMs, 101_000);
  assert.equal(measure({ ...sample, matched: false }).lateDelivery, false);
  assert.equal(measure({ ...sample, unit: plan[0] }).lateDelivery, false);
  const complete = finish.fields;
  for (const invalid of [
    { textChars: 0, reasoningDeltas: 1 },
    { genaiTerminal: 'missing' },
    { outcome: 'failed', reason: 'incomplete_stream' },
    { firstPayloadMs: 61_000 },
    { firstPayloadMs: 121_000 },
  ]) {
    finish.fields = { ...complete, ...invalid };
    assert.equal(measure(sample).lateDelivery, false);
  }
  finish.fields = complete;
  const extra = { ...sample.attempts[0], spanId: 'replacement' };
  assert.equal(measure({ ...sample, attempts: [...sample.attempts, extra] }).lateDelivery, false);
  for (const invalid of [
    { chars: 0 },
    { revision: 'different' },
    { receipts: [] },
    { events: [...evidence.events, save] },
  ]) {
    const row = measure({ ...sample, evidence: { ...evidence, ...invalid } });
    assert.notEqual(row.delivery, 'confirmed');
    assert.equal(row.lateDelivery, false);
    assert.equal(row.commitMs, null);
  }
  finish.fields = { ...complete, outcome: 'failed', reason: 'incomplete_stream' };
  evidence.events.push({
    ...finish,
    event: 'chapter.timeout_recovery',
    fields: { ...finish.fields, recovery: 'split', originalSpanId: finish.fields.spanId },
  });
  const recovered = measure(sample);
  assert.equal(recovered.delivery, 'confirmed');
  assert.equal(recovered.lateProgress, true);
  assert.equal(recovered.lateDelivery, false);
  assert.equal(recovered.splits, 1);
});

test('report keeps partial pairs, non-delivery denominators and unknown usage without raw traces', async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-summary-'));
  const base = await recorded(tmp.path);
  const samples = plan.slice(0, 5).map((unit, i) => {
    const sample = structuredClone(base);
    sample.unit = unit;
    const { events, runId } = sample.evidence!;
    const at = events.find((e) => e.event === 'model.budget_dispatched')!.at;
    const finish = events.find((e) => e.event === 'model.finished')!;
    finish.fields = {
      ...finish.fields,
      firstPayloadMs: 2000,
      headersMs: 1000,
      privateField: 'NEVER_PUBLISH',
    };
    const preview = events.find((e) => e.event === 'chapter.preview' && e.fields.outcome === 'started')!;
    preview.at = at + [100, 120, 50, 80, 150][i];
    const commit = events.find((e) => e.event === 'workspace.document.committed')!;
    commit.at = at + [350, 500, 300_001, 400, 180][i];
    if (i === 4) {
      finish.fields = {
        ...finish.fields,
        outcome: 'timeout',
        timeoutPhase: 'first_payload',
        elapsedMs: 61000,
        firstPayloadMs: undefined,
      };
      sample.evidence!.events = events.filter(
        (e) => !['workspace.document.committed', 'chapter.preview'].includes(e.event),
      );
      sample.evidence!.chars = 0;
    } else sample.attempts[0].usage = 20;
    assert.ok(runId);
    return sample;
  });
  const summary = report(
    {
      phase: 'first_payload',
      build: 'fixture',
      samples,
      sends: 5,
      originals: 5,
      elapsedMs: 42,
      cut: 'time',
    },
    'live',
  );
  assert.deepEqual(summary.A.previewMs, { n: 2, median: 90, p90: 100, max: 100 });
  assert.deepEqual(summary.B.commitMs, { n: 2, median: 150250.5, p90: 300001, max: 300001 });
  assert.equal(summary.A.confirmedRate, 2 / 3);
  assert.equal(summary.A.confirmedWithin300sRate, 2 / 3);
  assert.equal(summary.B.confirmedWithin300sRate, 0.5);
  assert.equal(summary.A.usageTokens, null);
  assert.equal(summary.A.missingUsage, 1);
  assert.equal(summary.B.usageTokens, 40);
  assert.equal(summary.pairs[2].status, 'partial');
  assert.equal(summary.pairs[3].status, 'unstarted');
  assert.equal(summary.validPairs, 2);
  assert.equal(summary.pairedPreviewDeltaMs.median, -5);
  assert.equal(summary.A.originalResults.first_payload, 1);
  assert.equal(summary.conclusion, 'insufficient_evidence');
  const encoded = JSON.stringify(summary);
  for (const marker of [
    'NEVER_PUBLISH',
    base.evidence!.runId,
    base.evidence!.revision,
    base.attempts[0].spanId,
    fixtureProfile.baseUrl,
    cases[0].title,
  ])
    assert.ok(!encoded.includes(marker));
});

test('all twelve offline pairs run through the local protocol without any external requests', async (t) => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-all-'));
  const outside = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'));
  const batch = await runBatch(
    tmp.path,
    { profile: fixtureProfile },
    async () => fixtureResponse(),
    new AbortController().signal,
  );
  assert.equal(batch.cut, undefined);
  assert.equal(batch.sends, 24);
  assert.equal(batch.originals, 24);
  assert.equal(outside.mock.callCount(), 0);
  const summary = report(batch, 'offline');
  assert.equal(summary.validPairs, 12);
  assert.equal(summary.conclusion, 'fixture_only');
  assert.equal(new Set(batch.samples.map((s) => s.evidence?.runId)).size, 24);
  for (const group of [summary.A, summary.B]) {
    assert.equal(group.confirmedRate, 1);
    assert.equal(group.originalResults.ok, 12);
    assert.equal(group.commitMs.n, 12);
    assert.equal(group.usageTokens, 240);
  }
  assert.ok(
    summary.rows.every(
      (r) =>
        r.matched &&
        r.commits === 1 &&
        r.requests[0].policy?.firstPayloadMs === (r.arm === 'A' ? 60_000 : 120_000),
    ),
  );
  assert.equal(report(batch, 'live').conclusion, 'insufficient_evidence');
});

test('a rejected model route ends the batch and preserves the actual dispatch', async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-pilot-unavailable-'));
  const batch = await runBatch(
    tmp.path,
    { profile: fixtureProfile },
    async () => new Response('private gateway response', { status: 401 }),
    new AbortController().signal,
  );
  assert.equal(batch.cut, 'unavailable');
  assert.equal(batch.sends, 1);
  assert.equal(batch.samples.length, 1);
  const summary = report(batch, 'offline');
  assert.equal(summary.rows[0].requests[0].httpStatus, 401);
  assert.ok(!JSON.stringify(summary).includes('private gateway response'));
});

test('a header trial counts only the original late response with a confirmed chapter', async (t) => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-late-headers-'));
  const now = performance.now.bind(performance);
  let delay = 0;
  t.mock.method(performance, 'now', () => now() + delay);
  const batch = await runBatch(
    tmp.path,
    { profile: fixtureProfile },
    async () => {
      // 45 seconds before the headers, not 45 seconds after them.
      delay += 45_000;
      return fixtureResponse();
    },
    new AbortController().signal,
    'headers',
  );
  assert.equal(batch.cut, undefined);
  const result = report(batch, 'offline');
  assert.equal(result.phase, 'headers');
  assert.equal(result.validPairs, 12);
  assert.equal(result.pairedDeliveries.onlyB, 12);
  assert.equal(result.A.originalResults.headers, 12);
  assert.equal(result.A.headersMs.n, 0);
  assert.equal(result.A.headerTimeoutRate, 1);
  assert.equal(result.B.headersMs.n, 12);
  assert.equal(result.B.lateHeaders, 12);
  assert.equal(result.B.lateDelivery, 12);
  assert.equal(result.pairedCommitDeltaMs.n, 0);
  assert.equal(result.pairedHeadersDeltaMs.n, 0);
  assert.equal(result.conclusion, 'fixture_only');
  assert.ok(
    result.rows.every((r) =>
      r.arm === 'A'
        ? r.requests[0].headersLowerBoundMs! >= 30000 && r.chars === 0
        : r.headersMs! > 30000 && r.waitMs! < 30000 && r.extraHeaderWaitMs! >= 15000,
    ),
  );
  const sample = batch.samples.find((s) => s.unit.arm === 'B')!;
  const end = sample.evidence!.events.find((e) => e.event === 'model.finished')!;
  const original = end.fields;
  for (const error of [
    { httpStatus: 503, outcome: 'failed', reason: 'http_error', firstPayloadMs: undefined },
    { outcome: 'timeout', timeoutPhase: 'first_payload', firstPayloadMs: undefined, payloadEvents: 0 },
    { outcome: 'failed', reason: 'incomplete_stream' },
    { headersMs: 30_000 },
    { headersMs: 60_000 },
    { headersMs: undefined },
  ]) {
    end.fields = { ...original, ...error };
    assert.equal(measure(sample).lateDelivery, false);
  }
  end.fields = original;
  assert.equal(
    measure({ ...sample, attempts: [...sample.attempts, { spanId: 'replacement' }] }).lateDelivery,
    false,
  );
  assert.throws(() => report({ ...batch, phase: 'first_payload' }, 'live'));
});
