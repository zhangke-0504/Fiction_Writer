// Manual B6 acceptance only. Serve one scripted Chat route, never a real model or an application RPC.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { chapterFile, hash, passage, seedBook } from '../../tests/optimization/fixtures.js';

const short = '夜潮靠岸。\n\n铜铃响了。\n\n船帆拂过灯影。';
const source = 'Harbor fixture: the east lock opens at sunrise.';
const read = { type: 'chapter', documentId: 'ch-1', offset: 0, length: 16 };
const patch = {
  chapterId: 'ch-1',
  revision: hash(chapterFile(1, short)),
  blocks: [{ from: 2, to: 2, replacement: '银铃响了。' }],
};

type Wire = {
  tools?: { function: { name: string } }[];
  messages: { role: string; content: string; tool_call_id?: string }[];
};

export async function startInstalledFixture(route: string, destination: string) {
  assert(['direct', 'investigate', 'research', 'detector'].includes(route));
  await mkdir(destination); // New, empty staging directory only; never seed a live installation.
  const seed = await seedBook(join(destination, 'library'), 2, (i) =>
    i === 1 ? short : passage(i, 3000),
  );
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/harbor') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<main><p>${source}</p></main>`);
        return;
      }
      assert(req.method === 'POST' && req.url === '/v1/chat/completions');
      let data = '';
      req.setEncoding('utf8');
      for await (const chunk of req) data += chunk;
      const { messages, tools }: Wire = JSON.parse(data);
      // Reopening a book can also send a tool-free Dreams consolidation request.
      // Answer only that background request; a missing foreground schema must still fail.
      const send = (delta: object, finish_reason: 'stop' | 'tool_calls') => {
        const frame = { choices: [{ index: 0, delta, finish_reason }] };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(`data: ${JSON.stringify(frame)}\n\ndata: [DONE]\n\n`);
      };
      if (
        !tools?.length &&
        messages[0]?.role === 'system' &&
        messages[0].content.startsWith('你在整理同一本书的长期写作笔记')
      ) {
        send({ content: 'null' }, 'stop');
        return;
      }
      assert(tools?.length);
      const names = tools.map((t) => t.function.name);
      const child = names.includes('task_report');
      const last = messages.findLast((m) => m.role === 'tool');
      const result = last && JSON.parse(last.content);
      if (last) assert.equal(result.ok, true);
      const url = `${origin}/harbor`;
      const calls: [string, object][] = child
        ? [
            ['web_fetch', { url }],
            [
              'task_report',
              {
                status: 'completed',
                summary: source,
                references: [],
                unresolved: [],
                webSources: [url],
              },
            ],
          ]
        : route === 'research'
          ? [
              ['skill_load', { name: 'generate-novel' }],
              ['tool_search', { query: 'wait_tasks' }],
              ['start_task', { brief: `核对 ${url} 的开放时间`, deliverable: '报告开放时间和网址' }],
              ['wait_tasks', { taskIds: [result?.value?.taskId], until: 'settled', waitMs: 30_000 }],
            ]
          : route === 'detector'
            ? [
                ['tool_search', { query: 'aigc_text_detector' }],
                ['aigc_text_detector', { scope: 'wholeBook' }],
              ]
            : route === 'direct'
              ? [['book_patch_chapter', patch]]
              : [
                  ['book_get_context', read],
                  ['book_search_text', { queries: ['铜铃', '潮汐'] }],
                  ['book_get_context', read],
                  ['book_get_context', { ...read, length: 160 }],
                  ['book_patch_chapter', patch],
                ];
      const id = (index: number) => `fixture-${child ? 'child' : 'parent'}-${index}`;
      const index = last ? calls.findIndex((_, i) => id(i) === last.tool_call_id) + 1 : 0;
      assert(!last || index > 0);
      const previous = calls[index - 1]?.[0];
      if (previous === 'web_fetch') assert(last?.content.includes(source));
      if (previous === 'skill_load') assert(result.value.instructions);
      if (previous === 'wait_tasks')
        assert(result.value.tasks[0].status === 'completed' && data.includes(source));
      if (previous === 'book_patch_chapter') assert.equal(result.value.status, 'committed');
      if (previous === 'aigc_text_detector') {
        assert.equal(result.value.mode, 'local');
        assert.equal(result.value.scores.length, 2);
        if (import.meta.main) console.log({ scores: hash(JSON.stringify(result.value.scores)) });
      }
      const next = calls[index];
      if (next) assert(names.includes(next[0]));
      if (import.meta.main)
        console.log({ route, child, index, tools: hash(JSON.stringify(names)), complete: !next });
      const delta = next
        ? {
            tool_calls: [
              {
                index: 0,
                id: id(index),
                type: 'function',
                function: { name: next[0], arguments: JSON.stringify(next[1]) },
              },
            ],
          }
        : { content: 'B6 fixture complete' };
      send(delta, next ? 'tool_calls' : 'stop');
    } catch {
      if (import.meta.main) console.error('B6 fixture mismatch');
      res.writeHead(400).end();
    }
  });
  await new Promise<void>((ready, reject) => server.once('error', reject).listen(0, '127.0.0.1', ready));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  return { server, seed, endpoint: `${origin}/v1` };
}

if (import.meta.main) {
  const [route, destination] = process.argv.slice(2);
  startInstalledFixture(route, destination)
    .then(({ seed, endpoint }) => console.log({ route, seed, endpoint }))
    .catch(() => {
      console.error('B6 fixture unavailable');
      process.exitCode = 1;
    });
}
