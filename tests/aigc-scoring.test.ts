import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  AigcDetectionError,
  createAigcApiScorer,
  loadAigcTokenizer,
  scoreAigcChapter,
  splitAigcChapter,
} from '../electron/agent/aigc-scoring.js';

const tokenizer = await loadAigcTokenizer(fileURLToPath(new URL('../resources/aigc/', import.meta.url)));
const signal = () => new AbortController().signal;

test('encodes fixed Chinese V3 WordPiece tokens and leaves inputs untruncated', () => {
  const text = 'Hello 世界！';
  assert.deepEqual(tokenizer.encode(text), {
    text,
    inputIds: [101, 8701, 686, 4518, 8013, 102],
    attentionMask: [1, 1, 1, 1, 1, 1],
    tokenTypeIds: [0, 0, 0, 0, 0, 0],
  });
  assert.deepEqual(tokenizer.encode('思路 Café 🐈').inputIds, [101, 2590, 6662, 8377, 100, 102]);

  const atLimit = '海'.repeat(510);
  assert.deepEqual(
    [...splitAigcChapter(atLimit, tokenizer)].map((chunk) => chunk.inputIds.length),
    [512],
  );
  assert.equal(tokenizer.encode(atLimit + '海').inputIds.length, 513);
});

test('splits long Markdown without dropping body text or breaking surrogate pairs', () => {
  const continuous = `${'海'.repeat(512)}🐈${'桥'.repeat(513)}`;
  const body = `## 试章\n\n醒来时，门开着。\n\n${continuous}\n\n  **完。**\r\n`;
  const chunks = [...splitAigcChapter(body, tokenizer)];
  assert.ok(chunks.length >= 3);
  assert.equal(chunks.map(({ text }) => text).join(''), body);
  for (const { text, inputIds, tokenTypeIds, attentionMask } of chunks) {
    assert.equal(text.isWellFormed(), true);
    assert.ok(inputIds.length <= 512);
    assert.equal(tokenTypeIds.length, inputIds.length);
    assert.equal(attentionMask.length, inputIds.length);
  }
});

test('weights a chapter by content tokens and withholds its score on a segment failure', async () => {
  const first = `${'雨'.repeat(500)}。`;
  const second = `${'灯'.repeat(22)}。`;
  const body = first + second;
  const scored: string[] = [];
  assert.equal(
    await scoreAigcChapter(
      body,
      tokenizer,
      async ({ text }) => {
        scored.push(text);
        return text === first ? 0.25 : 0.75;
      },
      signal(),
    ),
    27.2,
  );
  assert.deepEqual(scored, [first, second]);

  const failure = new AigcDetectionError('network', 'fixture interrupted');
  await assert.rejects(
    scoreAigcChapter(
      body,
      tokenizer,
      async ({ text }) => {
        if (text === second) throw failure;
        return 0.25;
      },
      signal(),
    ),
    (error) => error === failure,
  );
});

test('streams the Gradio result and takes the complement for a human label', async () => {
  const chunk = tokenizer.encode('雨滴落在台阶上。');
  const calls: string[] = [];
  const score = createAigcApiScorer(async (url, init) => {
    calls.push(String(url));
    if (init?.method === 'POST') {
      assert.deepEqual(JSON.parse(String(init.body)), { data: [chunk.text] });
      return Response.json({ event_id: 'fixture-id' });
    }
    return new Response(
      'event: heartbeat\r\ndata: null\r\n\r\nevent: complete\r\ndata: ["人类", "0.72"]\r\n\r\n',
    );
  });
  assert.equal(await score(chunk, signal()), 1 - 0.72);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].endsWith('/gradio_api/call/predict_zh'));
  assert.equal(calls[1], `${calls[0]}/fixture-id`);
});

test('retries a lost Gradio stream and uses the successful result', async () => {
  let requests = 0;
  const score = createAigcApiScorer(async (_url, init) => {
    if (init?.method === 'POST') {
      requests++;
      return Response.json({ event_id: `fixture-id-${requests}` });
    }
    return new Response(
      requests === 1 ? 'event: heartbeat\ndata: null\n\n' : 'event: complete\ndata: ["AI", "0.8"]\n\n',
    );
  });
  assert.equal(await score(tokenizer.encode('海风吹了过来。'), signal()), 0.8);
  assert.equal(requests, 2);
});

test('presents an actionable network reason after one attempt and three retries', async () => {
  let attempts = 0;
  const score = createAigcApiScorer(async () => {
    attempts++;
    throw new TypeError('fixture connection lost');
  });
  await assert.rejects(score(tokenizer.encode('院子里空无一人。'), signal()), (error) => {
    assert.ok(error instanceof AigcDetectionError);
    assert.equal(error.reason, 'network');
    assert.match(error.message, /网络原因不可用，已重试三次/);
    return true;
  });
  assert.equal(attempts, 4);
});

test('reports API rate limits without labeling them as connectivity failures', async () => {
  let attempts = 0;
  const score = createAigcApiScorer(async () => {
    attempts++;
    return new Response(null, { status: 429 });
  });
  await assert.rejects(score(tokenizer.encode('她走进了院子。'), signal()), (error) => {
    assert.ok(error instanceof AigcDetectionError);
    assert.equal(error.reason, 'service');
    assert.match(error.message, /限流/);
    return true;
  });
  assert.equal(attempts, 1);
});

test('aborts the in-flight API request without starting another attempt', async () => {
  const controller = new AbortController();
  let attempts = 0;
  const score = createAigcApiScorer(async (_url, init) => {
    attempts++;
    const attemptSignal = init!.signal!;
    return await new Promise<Response>((_resolve, reject) => {
      attemptSignal.addEventListener('abort', () => reject(attemptSignal.reason), { once: true });
    });
  });
  const pending = score(tokenizer.encode('外面的雨声停了。'), controller.signal);
  const reason = new Error('test stopped');
  controller.abort(reason);
  await assert.rejects(pending, (error) => error === reason);
  assert.equal(attempts, 1);
});
