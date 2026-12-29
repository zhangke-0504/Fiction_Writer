import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { ModelDispatchBudget, type ModelProvider, type ModelRequest } from '../electron/agent/model.js';
import { createHarnessProvider } from '../electron/agent/provider.js';
import type { ModelProfile } from '../shared/contracts.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const profile: ModelProfile = {
  id: 'fixture',
  name: 'fixture',
  protocol: 'genai',
  providerId: 'custom',
  providerGroupId: 'antigravity',
  model: 'gemini-4-neon',
  baseUrl: 'http://127.0.0.1:1/v1beta',
};
const production = () => createHarnessProvider(profile, undefined, 'xhigh');
const baseline = () => createHarnessProvider(profile, undefined, 'xhigh', { policy: 'baseline' });
const candidate = () => createHarnessProvider(profile, undefined, 'xhigh', { policy: 'first_payload' });
const prose = (stop = true) => ({
  candidates: [{ content: { parts: [{ text: 'chapter' }] }, ...(stop && { finishReason: 'STOP' }) }],
});
const thought = { candidates: [{ content: { parts: [{ text: 'thinking', thought: true }] } }] };
const heartbeat = { usageMetadata: {} };

// No wall-clock sleeps: move the monotonic clock on each read, never before the parser asks for it.
function controlledStream(t: TestContext) {
  let now = 0;
  let respond: () => Response;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => respond());
  return async (
    model: ModelProvider,
    frames: [number, object][],
    options: {
      headers?: number;
      request?: Partial<ModelRequest>;
      cancelAt?: number;
      retry?: boolean;
    } = {},
  ) => {
    const trace = collectDiagnostics();
    const user = new AbortController();
    const start = now;
    const previews: number[] = [];
    let attempt = 0;
    respond = () => {
      if (++attempt === 1 && options.retry) {
        now += 20_000;
        throw Object.assign(new Error('fixture'), { code: 'ECONNRESET' });
      }
      now += options.headers ?? 8000;
      const headers = now;
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            const frame = frames.shift();
            if (!frame) return controller.close();
            now = headers + frame[0] * 1000;
            controller.enqueue(Buffer.from(`data: ${JSON.stringify(frame[1])}\n\n`));
            if (frame[0] === options.cancelAt) user.abort();
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    };
    const turn = model.turn({
      system: 'Fixture',
      history: [{ role: 'user', text: 'Write.' }],
      tools: [],
      signal: user.signal,
      chapterDraftStream: true,
      budgetPurpose: 'chapter-writing',
      onText: () => previews.push(now - start),
      diagnostic: trace.report,
      dispatchBudget: new ModelDispatchBudget(),
      ...options.request,
    });
    const result = await turn.catch((error: unknown) => {
      assert.ok(error instanceof Error);
      return undefined;
    });
    assert.deepEqual(trace.rejected, []);
    const finished = trace.rows.filter((e) => e.event === 'model.finished').map((e) => e.fields);
    const last = finished.at(-1)!;
    assert.equal(last.outcome === 'ok', !!result);
    const budgets = trace.rows
      .filter((e) => e.event === 'model.budget_dispatched')
      .map((e) => e.fields.totalTimeoutMs);
    return { last, budgets, previews, finished };
  };
}

test('GenAI drafts time the first payload from headers, not the request or first SSE event', async (t) => {
  const run = controlledStream(t);
  for (const [model, deadline] of [
    [baseline(), 60],
    [candidate(), 120],
  ] as const) {
    for (const second of [59, 61, 90, 119, 121]) {
      const { last, budgets, previews } = await run(model, [
        [0, heartbeat],
        [second, prose()],
      ]);
      assert.deepEqual(budgets, [300_000]);
      assert.equal(last.headersMs, 8000);
      assert.equal(last.firstEventMs, 8000);
      const ok = second < deadline;
      assert.equal(last.outcome, ok ? 'ok' : 'timeout');
      assert.equal(last.timeoutPhase, ok ? undefined : 'first_payload');
      assert.equal(last.firstPayloadMs, ok ? 8000 + second * 1000 : undefined);
      assert.deepEqual(previews, ok ? [last.firstPayloadMs] : []);
    }
  }
});

test('alternating chapter policies do not leak into other instances, planning or control turns', async (t) => {
  const run = controlledStream(t);
  const a = baseline(),
    b = candidate();
  for (const model of [b, a, b, production()]) {
    const draft = await run(model, [[61, prose()]]);
    assert.equal(draft.last.outcome, model === b ? 'ok' : 'timeout');
    for (const purpose of ['readback', 'standard'] as const) {
      const ordinary = await run(model, [[125, prose()]], {
        request: { chapterDraftStream: false, budgetPurpose: purpose },
      });
      assert.deepEqual(ordinary.budgets, [1_200_000]);
      assert.equal(ordinary.last.outcome, 'ok');
    }
    const control = await run(model, [[46, prose()]], {
      request: { chapterDraftStream: false, controlRecovery: true, budgetPurpose: 'control-recovery' },
    });
    assert.deepEqual(control.budgets, [240_000]);
    assert.equal(control.last.timeoutPhase, 'first_payload');
  }
});

test('GenAI drafts do not reset deadlines for heartbeats, or confuse reasoning with previews', async (t) => {
  const run = controlledStream(t);
  for (const model of [baseline(), candidate()]) {
    const { last, previews } = await run(model, [
      [0, heartbeat],
      [20, thought],
      [70, prose()],
    ]);
    assert.equal(last.firstPayloadMs, 28_000);
    assert.equal(last.reasoningDeltas, 1);
    assert.deepEqual(previews, [78_000]);
    const silent = await run(model, [
      [10, heartbeat],
      [55, heartbeat],
      [100, heartbeat],
      [121, heartbeat],
    ]);
    assert.equal(silent.last.timeoutPhase, 'first_payload');
    assert.equal(silent.last.payloadEvents, 0);
    assert.equal(silent.last.firstPayloadMs, undefined);
    const idle = await run(model, [
      [0, prose(false)],
      [55, heartbeat],
      [60, prose()],
    ]);
    assert.equal(idle.last.timeoutPhase, 'idle');
    assert.equal(idle.last.firstPayloadMs, 8000);
    assert.deepEqual(idle.previews, [8000]);
    assert.equal((await run(model, [], { headers: 30_000 })).last.timeoutPhase, 'headers');
    const total = await run(model, [
      [0, thought],
      [55, thought],
      [110, thought],
      [165, thought],
      [220, thought],
      [275, thought],
      [292, prose()],
    ]);
    assert.equal(total.last.timeoutPhase, 'total');
    assert.equal(total.last.elapsedMs, 300_000);
    const cancelled = await run(
      model,
      [
        [10, heartbeat],
        [20, prose()],
      ],
      { cancelAt: 10 },
    );
    assert.equal(cancelled.last.outcome, 'cancelled');
    assert.equal(cancelled.last.timeoutPhase, undefined);
    assert.deepEqual(cancelled.previews, []);
  }
});

test('chapter connection retries inherit the original absolute deadline', async (t) => {
  const run = controlledStream(t);
  const { last, budgets, finished } = await run(
    candidate(),
    [
      [0, thought],
      [55, thought],
      [110, thought],
      [165, thought],
      [220, thought],
      [272, prose()],
    ],
    { retry: true },
  );
  // Both transport attempts carry the configured allowance; the shared deadline cuts the retry short.
  assert.equal(budgets.length, 2);
  assert.equal(finished[0].elapsedMs, 20_000);
  assert.equal(finished[0].reason, 'network');
  assert.equal(last.timeoutPhase, 'total');
  assert.equal(last.elapsedMs, 280_000);
});

test('the chapter timer cancels a silent reader without waiting for a new event', async (t) => {
  let now = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => now);
  for (const [model, wait] of [
    [baseline(), 60_000],
    [candidate(), 120_000],
  ] as const) {
    let cancelled = false;
    let onRead!: () => void;
    const reading = new Promise<void>((resolve) => {
      onRead = resolve;
    });
    const mock = t.mock.method(
      globalThis,
      'fetch',
      async () =>
        new Response(
          new ReadableStream(
            {
              pull() {
                onRead();
              },
              cancel() {
                cancelled = true;
              },
            },
            { highWaterMark: 0 },
          ),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    );
    const turn = model.turn({
      system: 'Fixture',
      history: [{ role: 'user', text: 'Write.' }],
      tools: [],
      signal: new AbortController().signal,
      chapterDraftStream: true,
      onText: () => assert.fail('unexpected preview'),
    });
    await reading;
    now += wait - 1;
    t.mock.timers.tick(wait - 1);
    assert.equal(cancelled, false);
    now++;
    t.mock.timers.tick(1);
    await assert.rejects(turn, { timeoutPhase: 'first_payload' });
    assert.equal(cancelled, true);
    mock.mock.restore();
  }
});

test('production chapter streams allow 60s for headers and a separate 60s for first payload', async (t) => {
  const run = controlledStream(t);
  const model = production();
  const slow = await run(model, [[59, prose()]], { headers: 59_999 });
  assert.equal(slow.last.outcome, 'ok');
  assert.equal(slow.last.headersMs, 59_999);
  assert.equal(slow.last.firstPayloadMs, 118_999);
  assert.deepEqual(slow.budgets, [300_000]);

  const late = await run(model, [[0, prose()]], { headers: 60_000 });
  assert.equal(late.last.timeoutPhase, 'headers');
  assert.deepEqual(late.previews, []);
  const stalled = await run(model, [[60, prose()]], { headers: 45_000 });
  assert.equal(stalled.last.timeoutPhase, 'first_payload');
  const control = await run(model, [[0, prose()]], {
    headers: 30_000,
    request: { chapterDraftStream: false, controlRecovery: true, budgetPurpose: 'control-recovery' },
  });
  assert.equal(control.last.timeoutPhase, 'headers');
});

const longerHeaders = () => createHarnessProvider(profile, undefined, 'xhigh', { policy: 'headers' });

test('the 30/60 second header comparison changes only the header phase of chapter streams', async (t) => {
  const run = controlledStream(t);
  const b = longerHeaders();
  for (const model of [b, baseline(), candidate()]) {
    for (const seconds of [29, 30, 31, 45, 59, 60, 61]) {
      const { last, previews, budgets } = await run(model, [[0, prose()]], { headers: seconds * 1000 });
      const ok = seconds < (model === b ? 60 : 30);
      assert.deepEqual(budgets, [300_000]);
      assert.equal(last.outcome, ok ? 'ok' : 'timeout');
      assert.equal(last.timeoutPhase, ok ? undefined : 'headers');
      assert.equal(last.headersMs, ok ? seconds * 1000 : undefined);
      assert.equal(previews.length, ok ? 1 : 0);
    }
  }
  const stalled = await run(
    b,
    [
      [0, heartbeat],
      [61, prose()],
    ],
    { headers: 45_000 },
  );
  assert.equal(stalled.last.timeoutPhase, 'first_payload');
  assert.equal(stalled.last.headersMs, 45_000);
  assert.equal(
    (
      await run(
        b,
        [
          [1, thought],
          [61, prose()],
        ],
        { headers: 45_000 },
      )
    ).last.timeoutPhase,
    'idle',
  );
  const control = await run(b, [], {
    headers: 45_000,
    request: { chapterDraftStream: false, controlRecovery: true, budgetPurpose: 'control-recovery' },
  });
  assert.equal(control.last.timeoutPhase, 'headers');
  const planning = await run(b, [[0, prose()]], {
    headers: 70_000,
    request: { chapterDraftStream: false, budgetPurpose: 'readback' },
  });
  assert.equal(planning.last.outcome, 'ok');
  assert.deepEqual(planning.budgets, [1_200_000]);
});

test('silent transport aborts at each header deadline or earlier on author cancellation', async (t) => {
  let now = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => now);
  for (const [model, wait, cancel] of [
    [baseline(), 30_000, false],
    [longerHeaders(), 60_000, false],
    [production(), 60_000, false],
    [production(), 35_000, true],
  ] as const) {
    const user = new AbortController();
    let aborted = false;
    const mock = t.mock.method(
      globalThis,
      'fetch',
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal!.addEventListener(
            'abort',
            () => {
              aborted = true;
              reject(init.signal!.reason);
            },
            { once: true },
          );
        }),
    );
    const turn = model.turn({
      system: 'test',
      history: [{ role: 'user', text: 'Write.' }],
      tools: [],
      signal: user.signal,
      chapterDraftStream: true,
      onText: () => assert.fail('no preview'),
    });
    now += wait - 1;
    t.mock.timers.tick(wait - 1);
    assert.equal(aborted, false);
    now++;
    if (cancel) user.abort();
    else t.mock.timers.tick(1);
    await assert.rejects(turn, cancel ? { name: 'AbortError' } : { timeoutPhase: 'headers' });
    assert.equal(aborted, true);
    assert.equal(mock.mock.callCount(), 1);
    mock.mock.restore();
  }
});
