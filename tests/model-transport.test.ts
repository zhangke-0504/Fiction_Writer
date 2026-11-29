import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelDispatchBudget, type ModelRequest } from '../electron/agent/model.js';
import {
  createProvider,
  ProviderConnectionError,
  ProviderConnectionRetryDeadline,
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
