import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelDispatchBudget, type ModelRequest } from '../electron/agent/model.js';
import {
  createProvider,
  EmptyGenaiStreamError,
  ProviderConnectionError,
  ProviderConnectionRetryDeadline,
  ProviderError,
} from '../electron/agent/provider.js';
import { feedbackOf } from '../electron/feedback.js';
import { feedbackEn } from '../src/i18n/feedback.js';
import type { ModelProfile } from '../shared/contracts.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const secret = 'SYNTHETIC_PRIVATE_TRANSPORT_MARKER';
const profile: ModelProfile = {
  id: 'transport',
  name: 'Transport fixture',
  model: 'fixture',
  protocol: 'chat',
  baseUrl: `http://127.0.0.1/${secret}`,
};

function request(signal = new AbortController().signal): ModelRequest {
  return {
    system: secret,
    history: [{ role: 'user', text: secret }],
    tools: [],
    signal,
    onText: () => {},
    dispatchBudget: new ModelDispatchBudget(),
  };
}

const coded = (code: string) => Object.assign(new Error(secret), { code });
const socketError = () => new TypeError(secret, { cause: coded('UND_ERR_SOCKET') });

test('terminal connection categories close out the dispatched attempt with safe feedback', async (t) => {
  let rejection: unknown;
  t.mock.method(globalThis, 'fetch', async () => {
    throw rejection;
  });
  for (const [cause, category, feedbackId] of [
    [coded('ERR_TLS_CERT_ALTNAME_INVALID'), 'certificate', 'providerCertificateFailed'],
    [coded('ENOTFOUND'), 'dns_permanent', 'providerDnsFailed'],
    [new Error(secret), 'unknown', 'providerConnectionFailed'],
    [
      new AggregateError([socketError(), coded('CERT_HAS_EXPIRED')]),
      'certificate',
      'providerCertificateFailed',
    ],
  ] as const) {
    rejection = new TypeError(secret, { cause });
    const outbound = request();
    const trace = collectDiagnostics();
    await assert.rejects(
      createProvider(profile, secret).turn({ ...outbound, diagnostic: trace.report }),
      (failure) => {
        assert.ok(failure instanceof ProviderConnectionError);
        assert.equal(failure.connectionFailure, category);
        assert.equal(feedbackOf(failure)?.id, feedbackId);
        assert.ok(
          !JSON.stringify([
            failure.message,
            failure.stack,
            feedbackOf(failure),
            feedbackEn[feedbackId],
          ]).includes(secret),
        );
        return true;
      },
    );
    assert.equal(outbound.dispatchBudget?.count, 1);
    assert.deepEqual(trace.rejected, []);
    assert.deepEqual(
      trace.rows.map(({ event }) => event),
      ['model.started', 'model.budget_dispatched', 'model.finished'],
    );
    assert.equal(trace.rows.at(-1)?.fields.failureStage, 'before_headers');
    assert.equal(trace.rows.at(-1)?.fields.connectionFailure, category);
    assert.ok(!JSON.stringify(trace.rows).includes(secret));
  }
});

test('a throwing dispatch callback aborts the started fetch and reports an internal failure', async (t) => {
  let stopped = false;
  t.mock.method(globalThis, 'fetch', (_url: string, { signal }: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener(
        'abort',
        () => {
          stopped = true;
          reject(socketError());
        },
        { once: true },
      );
    });
  });
  const outbound = request();
  const trace = collectDiagnostics();
  await assert.rejects(
    createProvider(profile, secret).turn({
      ...outbound,
      diagnostic: trace.report,
      onDispatch() {
        throw new Error(secret);
      },
    }),
    (failure) => {
      assert.ok(failure instanceof ProviderConnectionError);
      assert.equal(feedbackOf(failure)?.id, 'providerDispatchFailed');
      assert.ok(!JSON.stringify([failure.message, failure.stack, feedbackOf(failure)]).includes(secret));
      return true;
    },
  );
  assert.equal(stopped, true);
  assert.equal(outbound.dispatchBudget?.count, 1);
  assert.deepEqual(trace.rejected, []);
  assert.equal(trace.rows.at(-1)?.fields.reason, 'provider_error');
  assert.equal(trace.rows.at(-1)?.fields.connectionFailure, 'dispatch_callback');
  assert.equal(trace.rows.at(-1)?.fields.failureStage, 'dispatch_callback');
  assert.ok(!JSON.stringify(trace.rows).includes(secret));
});

for (const stop of ['cancelled', 'deadline'] as const) {
  test(`connection backoff records ${stop} without a dispatch record for the next attempt`, async (t) => {
    t.mock.method(globalThis, 'fetch', async () => {
      throw socketError();
    });
    const controller = new AbortController();
    const outbound = request(controller.signal);
    const trace = collectDiagnostics();
    const provider = createProvider(profile, secret, 'high', stop === 'deadline' ? 100 : 120_000);
    await assert.rejects(
      provider.turn({
        ...outbound,
        diagnostic(event, fields) {
          trace.report(event, fields);
          if (
            stop === 'cancelled' &&
            event === 'model.connection_retry' &&
            fields?.recovery === 'scheduled'
          )
            queueMicrotask(() => controller.abort());
        },
        beforeConnectionRetry() {
          assert.fail('cancelled or expired backoff reached the pre-dispatch callback');
        },
      }),
      stop === 'deadline' ? ProviderConnectionRetryDeadline : { name: 'AbortError' },
    );
    assert.equal(outbound.dispatchBudget?.count, 1);
    assert.deepEqual(trace.rejected, []);
    assert.deepEqual(
      trace.rows
        .filter(({ event }) => event === 'model.connection_retry')
        .map(({ fields }) => [fields.recovery, fields.connectionAttempt, fields.dispatchCount]),
      [
        ['scheduled', 2, 1],
        [stop, 2, 1],
      ],
    );
    assert.equal(trace.rows.filter(({ event }) => event === 'model.budget_dispatched').length, 1);
    assert.equal(trace.rows.filter(({ event }) => event === 'model.finished').length, 1);
  });
}

test('connection retries opt in by sharing a dispatch budget', async (t) => {
  let sent = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    ++sent;
    throw socketError();
  });
  const trace = collectDiagnostics();
  await assert.rejects(
    createProvider(profile, secret).turn({
      ...request(),
      dispatchBudget: undefined,
      diagnostic: trace.report,
    }),
    ProviderConnectionError,
  );
  assert.equal(sent, 1);
  assert.deepEqual(trace.rejected, []);
  assert.equal(trace.rows.at(-1)?.fields.connectionFailure, 'socket');
  assert.ok(!trace.rows.some(({ event }) => event === 'model.connection_retry'));
});

test('HTTP failures and an incomplete response stream keep their own terminal reasons', async (t) => {
  let response: Response;
  t.mock.method(globalThis, 'fetch', async () => response);
  for (const [status, reason, stage] of [
    [401, 'auth', 'http'],
    [429, 'http_error', 'http'],
    [503, 'http_error', 'http'],
    [200, 'incomplete_stream', 'before_payload'],
  ] as const) {
    response = new Response(status === 200 ? '' : secret, {
      status,
      headers: { 'content-type': 'text/event-stream' },
    });
    const outbound = request();
    const trace = collectDiagnostics();
    await assert.rejects(
      createProvider(profile, secret).turn({ ...outbound, diagnostic: trace.report }),
    );
    assert.equal(outbound.dispatchBudget?.count, 1);
    assert.deepEqual(trace.rejected, []);
    assert.ok(!trace.rows.some(({ event }) => event === 'model.connection_retry'));
    assert.equal(trace.rows.at(-1)?.fields.httpStatus, status);
    assert.equal(trace.rows.at(-1)?.fields.reason, reason);
    assert.equal(trace.rows.at(-1)?.fields.failureStage, stage);
    assert.ok(!JSON.stringify(trace.rows).includes(secret));
  }
});

const genaiProfile = { ...profile, protocol: 'genai' } as const;
const genaiSse = (body: BodyInit, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/event-stream' } });
const frame = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
const metadata = frame({ usageMetadata: { promptTokenCount: 10 } });
const done = 'data: [DONE]\n\n';
const candidate = (parts: object[], finishReason?: string) =>
  frame({ candidates: [{ index: 0, content: { role: 'model', parts }, finishReason }] });

test('GenAI empty stream errors preserve the end method and request deadline', async (t) => {
  for (const [label, body, streamEnd, hadFrame] of [
    ['without frames', '', 'eof', false],
    ['metadata then EOF', metadata, 'eof', true],
    ['only DONE', done, 'done', true],
    ['metadata then DONE', metadata + done, 'done', true],
  ] as const)
    await t.test(label, async (t) => {
      t.mock.method(globalThis, 'fetch', async () => genaiSse(body));
      const trace = collectDiagnostics();
      const started = performance.now();
      await assert.rejects(
        createProvider(genaiProfile, secret).turn({
          ...request(),
          mainAgentTurn: true,
          diagnostic: trace.report,
        }),
        (error) => {
          assert.ok(error instanceof EmptyGenaiStreamError);
          assert.ok(error.absoluteDeadline >= started + 1_200_000);
          assert.equal(feedbackOf(error)?.id, 'providerStreamInterrupted');
          return true;
        },
      );
      assert.equal(
        trace.rows.some(({ event }) => event === 'model.first_event'),
        hadFrame,
      );
      assert.deepEqual(trace.rejected, []);
      const finished = trace.rows.at(-1)?.fields;
      assert.deepEqual(
        [finished?.streamEnd, finished?.genaiTerminal, finished?.genaiOutput, finished?.reason],
        [streamEnd, 'missing', 'none', 'incomplete_stream'],
      );
    });
});

test('GenAI records normal STOP independently of SSE DONE', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    genaiSse(candidate([{ text: 'complete' }], 'STOP') + done),
  );
  const trace = collectDiagnostics();
  const reply = await createProvider(genaiProfile, secret).turn({
    ...request(),
    diagnostic: trace.report,
  });
  assert.equal(reply.text, 'complete');
  assert.deepEqual(trace.rejected, []);
  const finished = trace.rows.at(-1)?.fields;
  assert.deepEqual(
    [finished?.streamEnd, finished?.genaiTerminal, finished?.genaiOutput, finished?.outcome],
    ['done', 'stop', 'started', 'ok'],
  );
});

test('GenAI partial output and other failures never qualify as empty EOF or DONE', async (t) => {
  const readFailure = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(new Error(secret));
    },
  });
  for (const [label, body, status, reason, streamEnd, terminal, output] of [
    ['text', candidate([{ text: secret }]), 200, 'incomplete_stream', 'eof', 'missing', 'started'],
    [
      'thought',
      candidate([{ text: secret, thought: true }]) + done,
      200,
      'incomplete_stream',
      'done',
      'missing',
      'started',
    ],
    [
      'call',
      candidate([{ functionCall: { name: 'read_file' } }]),
      200,
      'incomplete_stream',
      'eof',
      'missing',
      'started',
    ],
    [
      'signature',
      candidate([{ thoughtSignature: secret }]) + done,
      200,
      'incomplete_stream',
      'done',
      'missing',
      'started',
    ],
    [
      'unknown envelope',
      frame({ unexpected: secret }),
      200,
      'incomplete_stream',
      'eof',
      'missing',
      'unknown',
    ],
    [
      'unknown SSE event',
      `event: output.delta\n${metadata}`,
      200,
      'incomplete_stream',
      'eof',
      'missing',
      'unknown',
    ],
    [
      'unknown SSE event with DONE',
      `event: output.delta\n${done}`,
      200,
      'incomplete_stream',
      'done',
      'missing',
      'unknown',
    ],
    [
      'unknown content',
      frame({ candidates: [{ index: 0, content: { parts: secret } }] }) + done,
      200,
      'incomplete_stream',
      'done',
      'missing',
      'unknown',
    ],
    [
      'unknown terminal',
      frame({ candidates: [{ index: 0, finishReason: 1 }] }),
      200,
      'incomplete_stream',
      'eof',
      'missing',
      'unknown',
    ],
    ['read failure', readFailure, 200, 'incomplete_stream', 'read_error', 'missing', 'none'],
    ['invalid JSON', 'data: invalid\n\n', 200, 'malformed_stream', undefined, 'missing', 'unknown'],
    [
      'output limit',
      candidate([], 'MAX_TOKENS'),
      200,
      'output_limit',
      undefined,
      'output_limit',
      'none',
    ],
    [
      'candidate rejected',
      candidate([], 'SAFETY'),
      200,
      'provider_error',
      undefined,
      'rejected',
      'none',
    ],
    [
      'prompt rejected',
      frame({ promptFeedback: { blockReason: 'SAFETY' } }),
      200,
      'provider_error',
      undefined,
      'rejected',
      'none',
    ],
    [
      'error frame',
      frame({ error: { message: secret } }),
      200,
      'provider_error',
      undefined,
      'rejected',
      'none',
    ],
    ['unauthorized', secret, 401, 'auth', undefined, undefined, undefined],
    ['HTTP failure', secret, 503, 'http_error', undefined, undefined, undefined],
  ] as const)
    await t.test(label, async (t) => {
      t.mock.method(globalThis, 'fetch', async () => genaiSse(body, status));
      const trace = collectDiagnostics();
      await assert.rejects(
        createProvider(genaiProfile, secret).turn({ ...request(), diagnostic: trace.report }),
        (error) => {
          assert.ok(error instanceof ProviderError);
          assert.ok(!(error instanceof EmptyGenaiStreamError));
          if (label === 'read failure') assert.equal(feedbackOf(error)?.id, 'providerStreamReadFailed');
          return true;
        },
      );
      assert.deepEqual(trace.rejected, []);
      const finished = trace.rows.at(-1)?.fields;
      assert.deepEqual(
        [finished?.reason, finished?.streamEnd, finished?.genaiTerminal, finished?.genaiOutput],
        [reason, streamEnd, terminal, output],
      );
      assert.ok(!JSON.stringify(trace.rows).includes(secret));
    });
});
