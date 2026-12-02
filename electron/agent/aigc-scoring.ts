import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Tokenizer } from '@huggingface/tokenizers';
import { sse } from './sse.js';

const modelInputLimit = 512;
const specialTokenCount = 2;
const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });
const space = 'https://yuchuantian-aigc-text-detector.hf.space/gradio_api/call/predict_zh';

export interface AigcChunk {
  text: string;
  inputIds: number[];
  tokenTypeIds: number[];
  attentionMask: number[];
}

export interface AigcTokenizer {
  encode(text: string): AigcChunk;
}

export type AigcChunkScorer = (chunk: AigcChunk, signal: AbortSignal) => Promise<number>;

export class AigcDetectionError extends Error {
  constructor(
    readonly reason: 'network' | 'service',
    message: string,
  ) {
    super(message);
  }
}

export async function loadAigcTokenizer(assetDirectory: string): Promise<AigcTokenizer> {
  const [model, config] = await Promise.all(
    ['tokenizer.json', 'tokenizer_config.json'].map((file) =>
      readFile(join(assetDirectory, file), 'utf8'),
    ),
  );
  const tokenizer = new Tokenizer(JSON.parse(model), JSON.parse(config));
  return {
    encode(text) {
      const encoded = tokenizer.encode(text, { add_special_tokens: true, return_token_type_ids: true });
      return {
        text,
        inputIds: encoded.ids,
        tokenTypeIds: encoded.token_type_ids,
        attentionMask: encoded.attention_mask,
      };
    },
  };
}

function* splitLongSegment(segment: string, tokenizer: AigcTokenizer): Generator<AigcChunk> {
  const chunk = tokenizer.encode(segment);
  if (chunk.inputIds.length <= modelInputLimit) {
    yield chunk;
    return;
  }
  let midpoint = Math.floor(segment.length / 2);
  const before = segment.charCodeAt(midpoint - 1);
  const after = segment.charCodeAt(midpoint);
  if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) midpoint++;
  yield* splitLongSegment(segment.slice(0, midpoint), tokenizer);
  yield* splitLongSegment(segment.slice(midpoint), tokenizer);
}

export function* splitAigcChapter(body: string, tokenizer: AigcTokenizer): Generator<AigcChunk> {
  let pending: AigcChunk | undefined;
  for (const { segment } of sentences.segment(body)) {
    const combined = tokenizer.encode((pending?.text ?? '') + segment);
    if (combined.inputIds.length <= modelInputLimit) {
      pending = combined;
      continue;
    }
    if (pending) yield pending;
    pending = undefined;
    for (const chunk of splitLongSegment(segment, tokenizer)) {
      if (pending) yield pending;
      pending = chunk;
    }
  }
  if (pending) yield pending;
}

export async function scoreAigcChapter(
  body: string,
  tokenizer: AigcTokenizer,
  score: AigcChunkScorer,
  signal: AbortSignal,
): Promise<number> {
  signal.throwIfAborted();
  let totalTokens = 0;
  let weightedScore = 0;
  for (const chunk of splitAigcChapter(body, tokenizer)) {
    signal.throwIfAborted();
    const tokens = chunk.inputIds.length - specialTokenCount;
    const probability = await score(chunk, signal);
    weightedScore += probability * tokens;
    totalTokens += tokens;
  }
  signal.throwIfAborted();
  if (!totalTokens) throw new Error('该章正文没有可评分的词元。');
  return Math.round((weightedScore / totalTokens) * 1_000) / 10;
}

function checkHttp(response: Response) {
  if (response.ok) return;
  const detail =
    response.status === 429
      ? '请求受到限流'
      : response.status === 401 || response.status === 403
        ? '请求被拒绝'
        : '服务暂不可用';
  throw new AigcDetectionError(
    'service',
    `Hugging Face 检测 API ${detail}（HTTP ${response.status}）。`,
  );
}

function readAiProbability(data: string) {
  const value: unknown = JSON.parse(data);
  if (Array.isArray(value)) {
    const [label, rawScore] = value;
    const score = typeof rawScore === 'string' && rawScore.trim() ? Number(rawScore) : rawScore;
    if (typeof score === 'number' && score >= 0 && score <= 1) {
      if (label === 'AI') return score;
      if (label === '人类') return 1 - score;
    }
  }
  throw new AigcDetectionError('service', 'Hugging Face 检测 API 返回的分数格式无效。');
}

async function scoreViaSpace(fetcher: typeof fetch, text: string, signal: AbortSignal) {
  const request = await fetcher(space, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: [text] }),
    signal,
  });
  checkHttp(request);
  const result: unknown = await request.json();
  const id = result && typeof result === 'object' && 'event_id' in result && result.event_id;
  if (typeof id !== 'string' || !id) {
    throw new AigcDetectionError('service', 'Hugging Face 检测 API 未返回任务 ID。');
  }
  const stream = await fetcher(`${space}/${encodeURIComponent(id)}`, { signal });
  checkHttp(stream);
  if (stream.body) {
    for await (const { type, data } of sse(stream.body, signal)) {
      if (type === 'complete') return readAiProbability(data);
      if (type === 'error')
        throw new AigcDetectionError('service', 'Hugging Face 检测 API 未能完成推理。');
    }
  }
  throw new AigcDetectionError('network', 'Hugging Face 检测 API 的响应连接中断。');
}

export function createAigcApiScorer(fetcher: typeof fetch): AigcChunkScorer {
  return async ({ text }, signal) => {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const attemptSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
      try {
        return await scoreViaSpace(fetcher, text, attemptSignal);
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof AigcDetectionError && error.reason === 'service') throw error;
        if (error instanceof SyntaxError) {
          throw new AigcDetectionError('service', 'Hugging Face 检测 API 返回了无效响应。');
        }
        if (attempt === 3) {
          throw new AigcDetectionError(
            'network',
            'Hugging Face 检测 API 因网络原因不可用，已重试三次。',
          );
        }
        await delay(250 * 2 ** attempt, undefined, { signal });
      }
    }
  };
}
