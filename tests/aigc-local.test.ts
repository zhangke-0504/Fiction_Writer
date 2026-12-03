import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { AigcLocalModel, AigcRequestError, type AigcLocalUpdate } from '../electron/agent/aigc-local.js';
import { loadAigcTokenizer } from '../electron/agent/aigc-scoring.js';

const assets = resolve('resources/aigc');

test('an incomplete download reports progress and leaves no model or partial file', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fw-aigc-local-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const download: typeof fetch = async () => new Response(Uint8Array.of(1, 2, 3));
  const model = new AigcLocalModel(directory, assets, download);
  const received: number[] = [];
  await assert.rejects(
    model.prepare((event) => {
      if (event.kind === 'progress') received.push(event.receivedBytes);
    }, new AbortController().signal),
    { feedback: { id: 'aigcModelMismatch' } },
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
    model.prepare((event) => {
      if (event.kind === 'progress' && event.receivedBytes > 0) controller.abort();
    }, controller.signal),
    { name: 'AbortError' },
  );
  assert.deepEqual(await readdir(directory), []);
});

async function modelDirectory(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'fw-aigc-local-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

const fixtureWeights = Uint8Array.of(1, 2, 3);
const fixtureManifest = {
  url: 'https://fixture.invalid/weights',
  length: fixtureWeights.length,
  sha256: createHash('sha256').update(fixtureWeights).digest('hex'),
};

// A one-element float Identity ONNX graph; independent of the shipped detector weights.
async function identityGraph(directory: string) {
  const bytes = (field: number, data: string | number[]) => {
    const payload = typeof data === 'string' ? [...Buffer.from(data)] : data;
    return [field * 8 + 2, payload.length, ...payload];
  };
  const shape = bytes(1, [8, 1]);
  const type = bytes(1, [8, 1, ...bytes(2, shape)]);
  const tensor = (name: string) => [...bytes(1, name), ...bytes(2, type)];
  const node = [...bytes(1, 'in'), ...bytes(2, 'out'), ...bytes(4, 'Identity')];
  const graph = [
    ...bytes(1, node),
    ...bytes(2, 'fixture'),
    ...bytes(11, tensor('in')),
    ...bytes(12, tensor('out')),
  ];
  await writeFile(
    join(directory, 'zhv3-f8d1e1ec.onnx'),
    Uint8Array.from([8, 8, ...bytes(7, graph), ...bytes(8, [16, 13])]),
  );
}

const timeout = () => new Error('net::ERR_CONNECTION_TIMED_OUT');

test('recovers before headers, verifies the file, loads the model, and then reuses the cache offline', async (t) => {
  const directory = await modelDirectory(t);
  const fixtures = await modelDirectory(t);
  await identityGraph(fixtures);
  let attempts = 0;
  const waits: number[] = [];
  const signal = new AbortController().signal;
  const model = new AigcLocalModel(
    directory,
    fixtures,
    async (_url, init) => {
      assert.equal(init?.signal, signal);
      if (++attempts === 1) throw timeout();
      return new Response(fixtureWeights);
    },
    {
      weights: fixtureManifest,
      waitForRetry: async (ms, receivedSignal) => {
        assert.equal(receivedSignal, signal);
        waits.push(ms);
      },
    },
  );
  const events: AigcLocalUpdate[] = [];
  await model.prepare((event) => events.push(event), signal);
  assert.equal(attempts, 2);
  assert.deepEqual(waits, [1_000]);
  assert.deepEqual(events.slice(0, 4), [
    { kind: 'attempt', attempt: 1 },
    { kind: 'retry', nextAttempt: 2, delayMs: 1_000, reason: 'connection_timeout' },
    { kind: 'attempt', attempt: 2 },
    { kind: 'headers', status: 200 },
  ]);
  assert.deepEqual(events.at(-1), { kind: 'phase', phase: 'load' });
  assert.deepEqual(await readFile(join(directory, 'model.safetensors')), Buffer.from(fixtureWeights));
  const reopened = new AigcLocalModel(directory, fixtures, async () => assert.fail('unexpected HTTP'), {
    weights: fixtureManifest,
  });
  const cached: AigcLocalUpdate[] = [];
  await reopened.prepare((event) => cached.push(event), signal);
  assert.deepEqual(cached, [{ kind: 'phase', phase: 'load' }]);
});

test('exhausts two retries and discards raw network exception details', async (t) => {
  const directory = await modelDirectory(t);
  const waits: number[] = [];
  let requests = 0;
  const model = new AigcLocalModel(
    directory,
    assets,
    async () => {
      requests++;
      throw Object.assign(new Error('signed address and secret'), { code: 'ERR_CONNECTION_TIMED_OUT' });
    },
    {
      waitForRetry: async (ms) => {
        waits.push(ms);
      },
    },
  );
  await assert.rejects(
    model.prepare(() => {}, new AbortController().signal),
    (error) => {
      assert.ok(error instanceof AigcRequestError);
      assert.equal(error.reason, 'connection_timeout');
      assert.equal(error.message, 'connection_timeout');
      return true;
    },
  );
  assert.equal(requests, 3);
  assert.deepEqual(waits, [1_000, 3_000]);
  assert.deepEqual(await readdir(directory), []);
});

test('does not retry an unknown error or failures after receiving headers', async (t) => {
  const signal = new AbortController().signal;
  const scenarios = [
    {
      end: 'attempt',
      files: [],
      fetch: () => {
        throw new Error('unknown net::ERR_CONNECTION_TIMED_OUT text');
      },
    },
    { end: 'headers', files: [], fetch: () => new Response('unavailable', { status: 503 }) },
    {
      end: 'headers',
      files: [],
      fetch: () =>
        new Response(
          new ReadableStream({
            start(stream) {
              stream.error(timeout());
            },
          }),
        ),
    },
    { end: 'verify', files: [], fetch: () => new Response(Uint8Array.of(1, 2, 4)) },
    { end: 'load', files: ['model.safetensors'], fetch: () => new Response(fixtureWeights) },
  ];
  for (const item of scenarios) {
    const directory = await modelDirectory(t);
    const noGraph = await modelDirectory(t);
    let requests = 0;
    const model = new AigcLocalModel(
      directory,
      noGraph,
      async () => {
        requests++;
        return item.fetch();
      },
      { weights: fixtureManifest, waitForRetry: async () => assert.fail('unexpected retry') },
    );
    const events: AigcLocalUpdate[] = [];
    await assert.rejects(model.prepare((event) => events.push(event), signal));
    const phases = events.flatMap((event) =>
      event.kind === 'progress' ? [] : [event.kind === 'phase' ? event.phase : event.kind],
    );
    assert.equal(phases.at(-1), item.end);
    assert.equal(requests, 1);
    assert.deepEqual(await readdir(directory), item.files);
  }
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
