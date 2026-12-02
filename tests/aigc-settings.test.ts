import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { AigcSettings } from '../electron/agent/aigc-settings.js';
import { FeedbackError } from '../electron/feedback.js';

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
    progress(50, 100);
    await ready.promise;
  });
  assert.deepEqual(await settings.get(), { mode: 'api' });
  await settings.choose('local');
  assert.deepEqual(await settings.get(), {
    mode: 'api',
    download: { receivedBytes: 50, totalBytes: 100 },
  });
  ready.resolve();
  await waitFor(async () => (await settings.get()).mode === 'local');
  assert.deepEqual(await settings.choose('api'), { mode: 'api' });
  assert.deepEqual(await settings.choose('local'), { mode: 'local' });

  const reopened = new AigcSettings(root, async () => {
    preparations++;
  });
  assert.deepEqual(await reopened.get(), { mode: 'local' });
  assert.deepEqual(await reopened.choose('local'), { mode: 'local' });
  assert.equal(preparations, 1);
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
  assert.deepEqual(await settings.get(), {
    mode: 'api',
    error: {
      text: 'fixture model download failed',
      feedback: { id: 'aigcModelDownloadHttp', params: { status: 503 } },
    },
  });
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
    progress(100, 100);
  });
  await settings.choose('local');
  const signal = await started.promise;
  assert.deepEqual(await settings.choose('api'), { mode: 'api' });
  assert.equal(signal.aborted, true);
  ready.resolve();
  await settings.stop();
  assert.deepEqual(await settings.get(), { mode: 'api' });
});
