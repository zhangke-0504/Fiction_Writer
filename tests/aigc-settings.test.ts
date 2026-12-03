import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { AigcSettings } from '../electron/agent/aigc-settings.js';
import { AigcLocalModel } from '../electron/agent/aigc-local.js';
import { validateDiagnostic } from '../electron/diagnostics/contract.js';
import { FeedbackError } from '../electron/feedback.js';
import type { ReportDiagnostic } from '../shared/diagnostics.js';

async function stateRoot(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-aigc-settings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function waitFor(predicate: () => Promise<boolean>) {
  const signal = AbortSignal.timeout(2_000);
  while (!(await predicate())) await setTimeout(10, undefined, { signal });
}

test('local mode activates after readiness and survives a restart', async (t) => {
  const root = await stateRoot(t);
  const ready = Promise.withResolvers<void>();
  let preparations = 0;
  const settings = new AigcSettings(root, async (progress) => {
    preparations++;
    progress({ kind: 'progress', receivedBytes: 50, totalBytes: 100 });
    await ready.promise;
  });
  assert.deepEqual(await settings.get(), { mode: 'api' });
  await settings.choose('local');
  assert.deepEqual(await settings.get(), {
    mode: 'api',
    download: { phase: 'transferring', receivedBytes: 50, totalBytes: 100 },
  });
  ready.resolve();
  await waitFor(async () => (await settings.get()).mode === 'local');
  assert.deepEqual(await settings.choose('api'), { mode: 'api' });
  await settings.choose('local');
  await waitFor(async () => (await settings.get()).mode === 'local');

  const reopened = new AigcSettings(root, async () => {
    preparations++;
  });
  assert.deepEqual(await reopened.get(), { mode: 'local' });
  assert.deepEqual(await reopened.choose('local'), { mode: 'local' });
  assert.equal(preparations, 2);
  assert.deepEqual(await reopened.choose('api'), { mode: 'api' });
  assert.deepEqual(await new AigcSettings(root, async () => {}).get(), { mode: 'api' });
});

test('failed local preparation leaves the API active and permits another attempt', async (t) => {
  let attempts = 0;
  const settings = new AigcSettings(await stateRoot(t), async () => {
    if (++attempts === 1)
      throw new FeedbackError('fixture model download failed', {
        id: 'aigcModelDownloadHttp',
        params: { status: 503 },
      });
  });
  await settings.choose('local');
  await waitFor(async () => !!(await settings.get()).error);
  const failed = await settings.get();
  assert.equal(failed.mode, 'api');
  assert.ok(failed.error?.diagnosticId);
  assert.deepEqual(failed.error.feedback, { id: 'aigcModelDownloadHttp', params: { status: 503 } });
  await settings.choose('local');
  await waitFor(async () => (await settings.get()).mode === 'local');
  assert.deepEqual(await settings.get(), { mode: 'local' });
});

test('switching back to the API cancels preparation and discards late results', async (t) => {
  const ready = Promise.withResolvers<void>();
  const started = Promise.withResolvers<AbortSignal>();
  const settings = new AigcSettings(await stateRoot(t), async (progress, signal) => {
    started.resolve(signal);
    await ready.promise;
    progress({ kind: 'progress', receivedBytes: 100, totalBytes: 100 });
  });
  await settings.choose('local');
  const signal = await started.promise;
  assert.deepEqual(await settings.choose('api'), { mode: 'api' });
  assert.equal(signal.aborted, true);
  ready.resolve();
  await settings.stop();
  assert.deepEqual(await settings.get(), { mode: 'api' });
});

function diagnostics() {
  const records: NonNullable<ReturnType<typeof validateDiagnostic>>[] = [];
  const report: ReportDiagnostic = (event, fields) => {
    const record = validateDiagnostic('worker', { event, fields }, Buffer.alloc(32));
    if (record) records.push(record);
  };
  return { records, report };
}

test('cancels during backoff on API choice or shutdown without duplicate requests or a failed outcome', async (t) => {
  for (const action of ['api', 'stop'] as const) {
    const root = await stateRoot(t);
    const { report, records } = diagnostics();
    const waiting = Promise.withResolvers<void>();
    let attempts = 0;
    const local = new AigcLocalModel(
      join(root, 'model'),
      root,
      async () => {
        attempts++;
        throw new Error('net::ERR_CONNECTION_TIMED_OUT');
      },
      {
        waitForRetry: async (_ms, signal) => {
          waiting.resolve();
          await setTimeout(30_000, undefined, { signal });
        },
      },
    );
    const settings = new AigcSettings(root, (update, signal) => local.prepare(update, signal), report);
    await settings.choose('local');
    await waiting.promise;
    assert.deepEqual(await settings.choose('local'), {
      mode: 'api',
      download: { phase: 'retrying', nextAttempt: 2 },
    });
    if (action === 'api') await settings.choose('api');
    await settings.stop();
    assert.equal(attempts, 1);
    assert.deepEqual(await settings.get(), { mode: 'api' });
    assert.deepEqual(
      records.map(({ event }) => event),
      [
        'aigc.local_prepare.started',
        'aigc.local_download.attempt_started',
        'aigc.local_download.retry_scheduled',
        'aigc.local_prepare.finished',
      ],
    );
    assert.equal(records.at(-1)?.fields?.outcome, 'cancelled');
  }
});

test('correlates the settings failure with sanitized diagnostic records', async (t) => {
  const root = await stateRoot(t);
  const { records, report } = diagnostics();
  const local = new AigcLocalModel(
    join(root, 'model'),
    root,
    async () => {
      throw new Error('net::ERR_CONNECTION_TIMED_OUT: https://fixture.invalid/?signature=private');
    },
    { waitForRetry: async () => {} },
  );
  const settings = new AigcSettings(root, (update, signal) => local.prepare(update, signal), report);
  await settings.choose('local');
  await waitFor(async () => !!(await settings.get()).error);
  const view = await settings.get();
  assert.equal(view.mode, 'api');
  assert.deepEqual(view.error?.feedback, { id: 'aigcModelConnectionTimeout' });
  assert.equal(records.length, 7);
  for (const event of records) assert.equal(event.fields?.downloadId, view.error?.diagnosticId);
  assert.deepEqual(
    records
      .filter(({ event }) => event.endsWith('attempt_started'))
      .map(({ fields }) => fields?.attempt),
    [1, 2, 3],
  );
  const summary = records.at(-1)?.fields;
  assert.equal(summary?.outcome, 'failed');
  assert.equal(summary?.phase, 'headers');
  assert.equal(summary?.reason, 'connection_timeout');
  assert.equal(typeof summary?.durationMs, 'number');
  assert.ok(!Object.hasOwn(summary!, 'status'));
  assert.ok(!Object.hasOwn(summary!, 'receivedBytes'));
  assert.doesNotMatch(JSON.stringify({ view, records }), /signature|fixture.invalid|private/);
});

test('a received body that fails version verification records status and bytes without activating', async (t) => {
  const root = await stateRoot(t);
  const { records, report } = diagnostics();
  const local = new AigcLocalModel(join(root, 'model'), root, async () => new Response('bad'));
  const settings = new AigcSettings(root, (update, signal) => local.prepare(update, signal), report);
  await settings.choose('local');
  await waitFor(async () => !!(await settings.get()).error);
  assert.ok(
    records.some(
      ({ event, fields }) => event === 'aigc.local_download.headers_received' && fields?.status === 200,
    ),
  );
  const summary = records.at(-1)?.fields;
  assert.equal(summary?.status, 200);
  assert.equal(summary?.receivedBytes, 3);
  assert.equal(summary?.phase, 'verify');
  assert.equal(summary?.outcome, 'failed');
  assert.equal((await settings.get()).mode, 'api');
});
