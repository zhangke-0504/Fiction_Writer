import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { AigcLocalModel } from '../electron/agent/aigc-local.js';
import { loadAigcTokenizer } from '../electron/agent/aigc-scoring.js';

const assets = resolve('resources/aigc');

test('an incomplete download reports progress and leaves no model or partial file', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fw-aigc-local-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const download: typeof fetch = async () => new Response(Uint8Array.of(1, 2, 3));
  const model = new AigcLocalModel(directory, assets, download);
  const received: number[] = [];
  await assert.rejects(
    model.prepare((bytes) => received.push(bytes), new AbortController().signal),
    /模型与指定版本不一致/,
  );
  assert.deepEqual(received, [0, 3]);
  assert.deepEqual(await readdir(directory), []);
});

test('cancelling an in-flight download removes the partial file', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fw-aigc-local-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const download: typeof fetch = async () =>
    new Response(
      new ReadableStream({
        start(stream) {
          stream.enqueue(Uint8Array.of(1));
        },
      }),
    );
  const model = new AigcLocalModel(directory, assets, download);
  await assert.rejects(
    model.prepare((bytes) => {
      if (bytes > 0) controller.abort();
    }, controller.signal),
    { name: 'AbortError' },
  );
  assert.deepEqual(await readdir(directory), []);
});

const pinnedModelDirectory = process.env.FW_AIGC_REAL_MODEL;
test(
  'the pinned local checkpoint agrees with the public Space on a synthetic input',
  {
    skip: !pinnedModelDirectory,
  },
  async () => {
    const noNetwork: typeof fetch = async () =>
      assert.fail('existing local weights should load offline');
    const model = new AigcLocalModel(pinnedModelDirectory!, assets, noNetwork);
    const signal = new AbortController().signal;
    await model.prepare(() => undefined, signal);
    const tokenizer = await loadAigcTokenizer(assets);
    const score = await model.score(
      tokenizer.encode('今天我从图书馆借了一本书，准备在周末读完。'),
      signal,
    );
    assert.ok(Math.abs(score - 0.7950668334960938) < 0.001, `Space and ONNX differ at ${score}`);
  },
);
