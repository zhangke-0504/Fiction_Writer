import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { InferenceSession } from 'onnxruntime-node';
import { FeedbackError } from '../feedback.js';
import type { AigcChunkScorer } from './aigc-scoring.js';

const weightsUrl =
  'https://huggingface.co/yuchuantian/AIGC_detector_zhv3/resolve/f8d1e1ecc87f37449968bd1d8ea3d17a5615a887/model.safetensors';
const weightsLength = 409_104_432;
const weightsHash = 'babf51f45f0110215629bbaf34d439dc5ab6a5070c95dd0ab43e5adf045ec631';
const weightsFile = 'model.safetensors';
const graphFile = 'zhv3-f8d1e1ec.onnx';

export class AigcLocalModel {
  private session?: Promise<InferenceSession>;

  constructor(
    private modelDirectory: string,
    private assetDirectory: string,
    private fetcher: typeof fetch,
  ) {}

  async prepare(onProgress: (receivedBytes: number, totalBytes?: number) => void, signal: AbortSignal) {
    const path = join(this.modelDirectory, weightsFile);
    const size = (await stat(path, { throwIfNoEntry: false }))?.size;
    signal.throwIfAborted();
    if (size !== weightsLength) {
      await mkdir(this.modelDirectory, { recursive: true });
      const temp = path + '.part';
      const response = await this.fetcher(weightsUrl, { signal });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new FeedbackError(`下载模型失败（HTTP ${response.status}）`, {
          id: 'aigcModelDownloadHttp',
          params: { status: response.status },
        });
      }
      const hash = createHash('sha256');
      let received = 0;
      onProgress(received, weightsLength);
      try {
        await pipeline(
          Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
          new Transform({
            transform(chunk: Buffer, _encoding, next) {
              received += chunk.length;
              hash.update(chunk);
              onProgress(received, weightsLength);
              next(null, chunk);
            },
          }),
          createWriteStream(temp),
          { signal },
        );
        if (received !== weightsLength || hash.digest('hex') !== weightsHash)
          throw new FeedbackError('下载的模型与指定版本不一致', { id: 'aigcModelMismatch' });
        await rename(temp, path);
      } finally {
        await rm(temp, { force: true });
      }
    }
    signal.throwIfAborted();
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
