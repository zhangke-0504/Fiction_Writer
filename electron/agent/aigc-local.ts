import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { InferenceSession } from 'onnxruntime-node';
import { FeedbackError } from '../feedback.js';
import type { AigcChunkScorer } from './aigc-scoring.js';

const pinnedWeights = {
  url: 'https://huggingface.co/yuchuantian/AIGC_detector_zhv3/resolve/f8d1e1ecc87f37449968bd1d8ea3d17a5615a887/model.safetensors',
  length: 409_104_432,
  sha256: 'babf51f45f0110215629bbaf34d439dc5ab6a5070c95dd0ab43e5adf045ec631',
};
const weightsFile = 'model.safetensors';
const graphFile = 'zhv3-f8d1e1ec.onnx';
const retryDelays = [1_000, 3_000] as const;

type RetryReason = 'connection_timeout' | 'connection_interrupted';
export type AigcLocalUpdate =
  | { kind: 'attempt'; attempt: number }
  | { kind: 'headers'; status: number }
  | { kind: 'retry'; nextAttempt: number; delayMs: number; reason: RetryReason }
  | { kind: 'progress'; receivedBytes: number; totalBytes: number }
  | { kind: 'phase'; phase: 'verify' | 'write' | 'load' };

export class AigcRequestError extends Error {
  constructor(readonly reason: RetryReason | 'request_failed') {
    super(reason);
  }
}

function retryReason(error: unknown): RetryReason | undefined {
  if (!(error instanceof Error)) return;
  const code = (error as NodeJS.ErrnoException).code;
  const known = (value: unknown) => {
    if (typeof value !== 'string') return;
    switch (value.replace(/^net::/, '')) {
      case 'ERR_CONNECTION_TIMED_OUT':
      case 'ERR_TIMED_OUT':
        return 'connection_timeout';
      case 'ERR_CONNECTION_RESET':
      case 'ERR_CONNECTION_CLOSED':
      case 'ERR_NETWORK_CHANGED':
        return 'connection_interrupted';
    }
  };
  return known(code) ?? known(/^(?:net::)?(ERR_[A-Z_]+)(?=$|[\s:])/.exec(error.message)?.[1]);
}

type DownloadOptions = {
  weights?: typeof pinnedWeights;
  waitForRetry?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export class AigcLocalModel {
  private session?: Promise<InferenceSession>;

  constructor(
    private modelDirectory: string,
    private assetDirectory: string,
    private fetcher: typeof fetch,
    private options: DownloadOptions = {},
  ) {}

  private async request(url: string, update: (event: AigcLocalUpdate) => void, signal: AbortSignal) {
    const wait = this.options.waitForRetry ?? ((ms, signal) => delay(ms, undefined, { signal }));
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted();
      update({ kind: 'attempt', attempt });
      try {
        return await this.fetcher(url, { signal });
      } catch (error) {
        signal.throwIfAborted();
        const reason = retryReason(error);
        const delayMs = retryDelays[attempt - 1];
        if (!reason || delayMs === undefined) throw new AigcRequestError(reason ?? 'request_failed');
        update({ kind: 'retry', nextAttempt: attempt + 1, delayMs, reason });
        await wait(delayMs, signal);
      }
    }
  }

  async prepare(update: (event: AigcLocalUpdate) => void, signal: AbortSignal) {
    const weights = this.options.weights ?? pinnedWeights;
    const path = join(this.modelDirectory, weightsFile);
    const size = (await stat(path, { throwIfNoEntry: false }))?.size;
    signal.throwIfAborted();
    if (size !== weights.length) {
      await mkdir(this.modelDirectory, { recursive: true });
      const temp = path + '.part';
      const response = await this.request(weights.url, update, signal);
      update({ kind: 'headers', status: response.status });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new FeedbackError('Model download HTTP failure', {
          id: 'aigcModelDownloadHttp',
          params: { status: response.status },
        });
      }
      if (!response.body) throw new Error('Missing model download body');
      const hash = createHash('sha256');
      let received = 0;
      update({ kind: 'progress', receivedBytes: received, totalBytes: weights.length });
      try {
        await pipeline(
          Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
          new Transform({
            transform(chunk: Buffer, _encoding, next) {
              received += chunk.length;
              hash.update(chunk);
              update({ kind: 'progress', receivedBytes: received, totalBytes: weights.length });
              next(null, chunk);
            },
          }),
          createWriteStream(temp),
          { signal },
        );
        signal.throwIfAborted();
        update({ kind: 'phase', phase: 'verify' });
        if (received !== weights.length || hash.digest('hex') !== weights.sha256)
          throw new FeedbackError('Model version mismatch', { id: 'aigcModelMismatch' });
        update({ kind: 'phase', phase: 'write' });
        await rename(temp, path);
      } finally {
        await rm(temp, { force: true });
      }
    }
    signal.throwIfAborted();
    update({ kind: 'phase', phase: 'load' });
    await this.load();
    signal.throwIfAborted();
  }

  private load() {
    this.session ??= this.open().catch((error: unknown) => {
      this.session = undefined;
      throw error;
    });
    return this.session;
  }

  private async open() {
    const { InferenceSession } = await import('onnxruntime-node');
    const graph = join(this.modelDirectory, graphFile);
    await copyFile(join(this.assetDirectory, graphFile), graph);
    return InferenceSession.create(graph, {
      executionProviders: ['cpu'],
      intraOpNumThreads: 4,
    });
  }

  score: AigcChunkScorer = async (chunk, signal) => {
    signal.throwIfAborted();
    const { Tensor } = await import('onnxruntime-node');
    const session = await this.load();
    signal.throwIfAborted();
    const dimensions = [1, chunk.inputIds.length];
    const tensor = (data: number[]) => new Tensor('int64', BigInt64Array.from(data, BigInt), dimensions);
    const { logits } = await session.run({
      input_ids: tensor(chunk.inputIds),
      token_type_ids: tensor(chunk.tokenTypeIds),
      attention_mask: tensor(chunk.attentionMask),
    });
    signal.throwIfAborted();
    const [human, ai] = logits.data as Float32Array;
    return 1 / (1 + Math.exp(human - ai));
  };
}
