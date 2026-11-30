import { SkillCatalog } from '../electron/agent/skills.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceService } from '../electron/workspace.js';
import { BookTaskScope } from '../electron/agent/task-scope.js';
import { savedResumeToolName } from '../electron/agent/novel-goal.js';
import { ActiveContext } from '../electron/agent/active-context.js';
import { DiagnosticFailure } from '../electron/diagnostics/trace.js';
import { object, runAgent, ToolFailure } from '../electron/agent/loop.js';
import type { RunContext } from '../electron/agent/runs.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import {
  createProvider,
  checkProvider,
  ProviderConnectionRetryDeadline,
  ProviderDeadlineError,
  ProviderOutputLimit,
  ProviderWholeBookDeadline,
} from '../electron/agent/provider.js';
import { ModelDispatchBudget, type ModelRequest } from '../electron/agent/model.js';
import { inputEstimate, planModelBudget } from '../electron/agent/context-budget.js';
import { buildWritingRequest } from '../electron/agent/writing-request.js';
import type { ModelProfile, Protocol } from '../shared/contracts.js';
const key = 'synthetic-only-secret-fixture';
async function fixture(
  t: import('node:test').TestContext,
  protocol: Protocol,
  respond: (body: any, res: ServerResponse, req: IncomingMessage) => void,
) {
  const requests: { body: any; path?: string; headers: IncomingMessage['headers'] }[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    requests.push({ body, path: req.url, headers: req.headers });
    respond(body, res, req);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const port = (server.address() as import('node:net').AddressInfo).port;
  const profile: ModelProfile = {
    id: 'a',
    name: 'fixture',
    model: protocol === 'chat' ? 'deepseek-v4-flash' : 'synthetic',
    protocol,
    baseUrl: `http://127.0.0.1:${port}/gate/v1`,
  };
  return { profile, requests };
}
function sse(res: ServerResponse, ...events: unknown[]) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const payload = Buffer.from(
    events.map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`).join('') + 'data: [DONE]\r\n\r\n',
  );
  res.write(payload.subarray(0, 21));
  res.end(payload.subarray(21));
}
const chat = (delta: object, finish_reason: string | null = null) => ({
  choices: [{ index: 0, delta, finish_reason }],
});
const chunk = (res: ServerResponse, event: unknown) => res.write(`data: ${JSON.stringify(event)}\n\n`);
function fixtureStream(...events: unknown[]) {
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
}
const ctx = (): ModelRequest => ({
  system: 'System',
  history: [{ role: 'user', text: 'Call read_file.' }],
  tools: [{ name: 'read_file', description: 'Fixture', schema: { type: 'object' } }],
  signal: AbortSignal.timeout(3000),
  onText: () => {},
});

for (const variant of [
  'headers',
  'first_payload',
  'idle',
  'total',
  'cancelled',
  'length',
  'complete',
] as const) {
  test(`control streaming distinguishes ${variant} from ordinary SSE noise`, async (t) => {
    const marker = 'PRIVATE_CONTROL_PAYLOAD';
    const cancel = new AbortController();
    const trace = collectDiagnostics();
    const { profile, requests } = await fixture(t, 'chat', (_body, res) => {
      if (variant === 'headers') return;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      chunk(res, chat({ role: 'assistant' }));
      if (variant === 'length') {
        chunk(res, chat({}, 'length'));
        res.end('data: [DONE]\n\n');
        return;
      }
      if (variant === 'idle' || variant === 'cancelled') chunk(res, chat({ content: marker }));
      let sent = 0;
      const timer = setInterval(() => {
        // Neither a transport heartbeat nor a parseable SSE metadata event advances the output.
        res.write(': heartbeat\n\n');
        chunk(res, { choices: [], usage: { completion_tokens: 0 } });
        if (variant !== 'total' && variant !== 'complete') return;
        chunk(res, chat({ reasoning_content: marker }));
        if (variant === 'complete' && ++sent === 6) {
          clearInterval(timer);
          chunk(res, chat({ content: '请指明要接着写的章节。' }));
          chunk(res, chat({}, 'stop'));
          res.end('data: [DONE]\n\n');
        }
      }, 100);
      res.once('close', () => clearInterval(timer));
    });
    const provider = createProvider(profile, key, 'high', 5_000, {
      headersMs: 300,
      firstPayloadMs: 375,
      idleMs: 315,
      totalMs: variant === 'total' ? 575 : 2_000,
    });
    const reply = provider.turn({
      ...ctx(),
      controlRecovery: true,
      budgetPurpose: 'control-recovery',
      signal: cancel.signal,
      diagnostic: trace.report,
      onText: () => {
        if (variant === 'cancelled') cancel.abort();
      },
    });
    if (variant === 'complete') assert.equal((await reply).text, '请指明要接着写的章节。');
    else if (variant === 'cancelled') await assert.rejects(reply, { name: 'AbortError' });
    else if (variant === 'length') await assert.rejects(reply, ProviderOutputLimit);
    else await assert.rejects(reply, { kind: 'timeout' });
    const terminal = trace.rows.filter(({ event }) => event === 'model.finished');
    assert.equal(terminal.length, 1);
    const [{ fields }] = terminal;
    assert.equal(
      fields.timeoutPhase,
      variant === 'complete' || variant === 'cancelled' || variant === 'length' ? undefined : variant,
    );
    assert.equal(
      fields.outcome,
      variant === 'complete'
        ? 'ok'
        : variant === 'cancelled'
          ? 'cancelled'
          : variant === 'length'
            ? 'failed'
            : 'timeout',
    );
    if (variant === 'length') assert.equal(fields.stopSource, 'chat_length');
    const budget = trace.rows.find(({ event }) => event === 'model.budget_dispatched')!;
    assert.equal(budget.fields.purpose, 'control-recovery');
    assert.equal(budget.fields.maxTokens, requests[0].body.max_tokens);
    assert.ok(requests[0].body.max_tokens < 8192);
    assert.equal(typeof budget.fields.effort, 'string');
    if (variant === 'headers' || variant === 'first_payload' || variant === 'length') {
      assert.equal(fields.payloadEvents, 0);
      assert.equal(fields.firstPayloadMs, undefined);
    } else {
      assert.ok(Number(fields.payloadEvents) > 0);
      assert.equal(typeof fields.firstPayloadMs, 'number');
      assert.ok(Number(fields.lastPayloadMs) >= Number(fields.firstPayloadMs));
    }
    if (variant === 'headers') {
      assert.equal(fields.headersMs, undefined);
      assert.equal(fields.firstEventMs, undefined);
    } else {
      assert.equal(fields.httpStatus, 200);
      assert.ok(trace.rows.some(({ event }) => event === 'model.first_event'));
      assert.equal(typeof fields.headersMs, 'number');
      assert.ok(Number(fields.firstEventMs) >= Number(fields.headersMs));
    }
    if (variant === 'total' || variant === 'complete') {
      assert.ok(Number(fields.reasoningDeltas) >= 3);
      assert.equal(fields.argumentDeltas, 0);
    }
    assert.doesNotMatch(JSON.stringify(trace.rows), new RegExp(marker));
    assert.deepEqual(trace.rejected, []);
  });
}

for (const protocol of ['chat', 'responses', 'messages'] as const) {
  test(`${protocol} counts a tool argument delta as meaningful control payload before idle timeout`, async (t) => {
    const marker = 'PRIVATE_TOOL_ARGUMENT_DELTA';
    const trace = collectDiagnostics();
    const { profile } = await fixture(t, protocol, (_body, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const start = {
        chat: chat({
          tool_calls: [{ index: 0, id: 'partial-tool', function: { name: 'read_file', arguments: '' } }],
        }),
        responses: {
          type: 'response.output_item.added',
          output_index: 0,
          item: {
            id: 'partial-tool',
            call_id: 'partial-tool',
            type: 'function_call',
            name: 'read_file',
          },
        },
        messages: {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'partial-tool', name: 'read_file', input: {} },
        },
      };
      const delta = `{"path":"${marker}`;
      const args = {
        chat: chat({ tool_calls: [{ index: 0, function: { arguments: delta } }] }),
        responses: {
          type: 'response.function_call_arguments.delta',
          item_id: 'partial-tool',
          output_index: 0,
          delta,
        },
        messages: {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: delta },
        },
      };
      chunk(res, start[protocol]);
      chunk(res, args[protocol]);
    });
    const provider = createProvider(profile, key, 'high', 5_000, {
      headersMs: 500,
      firstPayloadMs: 500,
      idleMs: 175,
      totalMs: 1_200,
    });
    await assert.rejects(
      provider.turn({
        ...ctx(),
        controlRecovery: true,
        budgetPurpose: 'control-recovery',
        diagnostic: trace.report,
      }),
      { kind: 'timeout' },
    );
    const terminal = trace.rows.find(({ event }) => event === 'model.finished')!;
    assert.equal(terminal.fields.timeoutPhase, 'idle');
    assert.equal(terminal.fields.argumentDeltas, 1);
    assert.ok(Number(terminal.fields.payloadEvents) >= 1);
    assert.doesNotMatch(JSON.stringify(trace.rows), new RegExp(marker));
    assert.deepEqual(trace.rejected, []);
  });
}

test('control requests use lower reasoning effort only where the provider profile supports it', async (t) => {
  const { profile, requests } = await fixture(t, 'responses', (_body, res) =>
    sse(
      res,
      { type: 'response.output_text.delta', delta: 'Reply' },
      { type: 'response.completed', response: { output: [] } },
    ),
  );
  const trace = collectDiagnostics();
  const known = createProvider({ ...profile, model: 'gpt-5' }, key);
  const unknown = createProvider(profile, key);
  await known.turn({ ...ctx(), diagnostic: trace.report });
  for (const provider of [known, unknown]) {
    await provider.turn({
      ...ctx(),
      controlRecovery: true,
      budgetPurpose: 'control-recovery',
      diagnostic: trace.report,
    });
  }
  assert.deepEqual(
    requests.map(({ body }) => body.reasoning?.effort),
    ['high', 'low', undefined],
  );
  assert.deepEqual(
    trace.rows
      .filter(({ event }) => event === 'model.budget_dispatched')
      .map(({ fields }) => fields.effort),
    [undefined, 'low', 'default'],
  );
  assert.deepEqual(trace.rejected, []);
});

test('long chapter drafts opt into phased stream deadlines with their original reasoning and output budget', async (t) => {
  const marker = 'PRIVATE_CHAPTER_STREAM';
  const trace = collectDiagnostics();
  const { profile, requests } = await fixture(t, 'chat', (body, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    chunk(res, chat({ role: 'assistant' }));
    if (body.messages.at(-1).content === 'Stall after starting prose.') {
      chunk(res, chat({ content: marker }));
      return;
    }
    const reasoning = setTimeout(() => chunk(res, chat({ reasoning_content: marker })), 400);
    const completion = setTimeout(() => {
      chunk(res, chat({ content: marker }));
      chunk(res, chat({}, 'stop'));
      res.end('data: [DONE]\n\n');
    }, 525);
    res.once('close', () => {
      clearTimeout(reasoning);
      clearTimeout(completion);
    });
  });
  const provider = createProvider(profile, key, 'high', 300, {
    headersMs: 600,
    firstPayloadMs: 750,
    idleMs: 350,
    totalMs: 1_600,
  });
  const request: ModelRequest = {
    ...ctx(),
    history: [{ role: 'user', text: 'Write one complete scene.' }],
    tools: [],
    budgetPurpose: 'long-writing',
    outputTarget: 4_096,
    diagnostic: trace.report,
  };
  await assert.rejects(provider.turn(request), (error: unknown) => {
    assert.equal(error instanceof ProviderDeadlineError, false);
    assert.equal((error as { kind?: string }).kind, 'timeout');
    return true;
  });
  const draft = { ...request, chapterDraftStream: true };
  assert.equal((await provider.turn(draft)).text, marker);
  await assert.rejects(
    provider.turn({ ...draft, history: [{ role: 'user', text: 'Stall after starting prose.' }] }),
    { kind: 'timeout', timeoutPhase: 'idle' },
  );
  assert.deepEqual(
    requests.map(({ body }) => [body.max_tokens, body.reasoning_effort, body.thinking.type]),
    Array.from({ length: 3 }, () => [4_096, 'high', 'enabled']),
  );
  const terminal = trace.rows.filter(({ event }) => event === 'model.finished');
  assert.deepEqual(
    terminal.map(({ fields }) => [
      fields.outcome,
      fields.timeoutPhase,
      fields.reasoningDeltas,
      fields.textDeltas,
      fields.textChars,
      fields.providerStop,
    ]),
    [
      ['timeout', undefined, undefined, undefined, undefined, undefined],
      ['ok', undefined, 1, 1, marker.length, undefined],
      ['timeout', 'idle', 0, 1, marker.length, undefined],
    ],
  );
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(JSON.stringify(trace.rows), new RegExp(marker));
});

test('Chat Completions joins fragmented calls and returns tool ID plus DeepSeek reasoning in the same run', async (t) => {
  const { profile, requests } = await fixture(t, 'chat', (body, res) => {
    if (body.messages.at(-1).role === 'tool') {
      sse(res, chat({ content: '测试通过' }), chat({}, 'stop'));
      return;
    }
    sse(
      res,
      chat({ reasoning_content: 'fixture reasoning' }),
      chat({
        tool_calls: [
          { index: 0, id: 'call_1', function: { name: 'read_file', arguments: '{"path":"' } },
        ],
      }),
      chat({ tool_calls: [{ index: 0, function: { arguments: 'a.md"}' } }] }),
      chat({}, 'tool_calls'),
    );
  });
  const provider = createProvider(profile, key, 'high');
  const trace = collectDiagnostics();
  const request = { ...ctx(), diagnostic: trace.report };
  const first = await provider.turn(request);
  assert.equal(first.calls[0].args, '{"path":"a.md"}');
  assert.equal(provider.effort, 'high');
  const chunks: string[] = [];
  const follow = await provider.turn({
    ...request,
    history: [
      ...request.history,
      first,
      { role: 'tool', id: 'call_1', result: { ok: true, value: 'data' } },
    ],
    onText: (t) => chunks.push(t),
  });
  assert.equal(follow.text, '测试通过');
  assert.deepEqual(chunks, ['测试通过']);
  assert.equal(requests[1].path, '/gate/v1/chat/completions');
  assert.equal(requests[1].headers.authorization, `Bearer ${key}`);
  assert.equal(requests[1].body.messages.at(-2).reasoning_content, 'fixture reasoning');
  assert.equal(requests[1].body.messages.at(-1).tool_call_id, 'call_1');
  assert.deepEqual(trace.rejected, []);
  const starts = trace.rows.filter((e) => e.event === 'model.started');
  assert.equal(new Set(starts.map((e) => e.fields.spanId)).size, 2);
  for (const start of starts) {
    assert.equal(start.fields.protocol, 'chat');
    assert.equal(start.fields.effort, 'high');
    assert.equal(typeof start.fields.profileRef, 'string');
    const events = trace.rows.filter((e) => e.fields.spanId === start.fields.spanId);
    assert.deepEqual(
      events.map((e) => e.event),
      ['model.started', 'model.budget_dispatched', 'model.http', 'model.first_event', 'model.finished'],
    );
    assert.equal(events.at(-1)!.fields.outcome, 'ok');
    assert.equal(events[2].fields.httpStatus, 200);
    assert.equal(typeof events[3].fields.elapsedMs, 'number');
  }
  assert.doesNotMatch(JSON.stringify(trace.rows), /fixture reasoning|call_1|a\.md/);
});

test('Responses resubmits completed native output and function_call_output by call_id', async (t) => {
  const native = {
    type: 'function_call',
    id: 'fc_1',
    call_id: 'call_1',
    name: 'read_file',
    arguments: '{"path":"a.md"}',
    status: 'completed',
  };
  const { profile, requests } = await fixture(t, 'responses', (body, res) => {
    if (body.input.at(-1).type === 'function_call_output') {
      sse(
        res,
        { type: 'response.output_text.delta', delta: '好' },
        { type: 'response.completed', response: { output: [] } },
      );
      return;
    }
    sse(
      res,
      { type: 'response.output_item.added', output_index: 0, item: { ...native, arguments: '' } },
      { type: 'response.function_call_arguments.delta', delta: '{"path":' },
      { type: 'response.function_call_arguments.delta', delta: '"a.md"}' },
      { type: 'response.output_item.done', output_index: 0, item: native },
      { type: 'response.completed', response: { output: [native] } },
    );
  });
  const provider = createProvider(profile, key);
  const request = ctx();
  const first = await provider.turn(request);
  assert.deepEqual(first.calls, [{ id: 'call_1', name: 'read_file', args: native.arguments }]);
  assert.equal(
    (
      await provider.turn({
        ...request,
        history: [...request.history, first, { role: 'tool', id: 'call_1', result: { ok: true } }],
      })
    ).text,
    '好',
  );
  const { path, body } = requests[1];
  assert.equal(path, '/gate/v1/responses');
  assert.equal(body.store, false);
  assert.deepEqual(body.input.at(-2), native);
  assert.deepEqual(body.input.at(-1), {
    type: 'function_call_output',
    call_id: 'call_1',
    output: '{"ok":true}',
  });
});

test('Messages validates fragmented tool input, repeats the original tool_use block, and uses Anthropic auth', async (t) => {
  const { profile, requests } = await fixture(t, 'messages', (body, res) => {
    if (body.messages.at(-1).content[0].type === 'tool_result') {
      sse(
        res,
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '完成' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
        { type: 'message_stop' },
      );
      return;
    }
    sse(
      res,
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: {} },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"path":' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '"a.md"}' },
      },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
      { type: 'message_stop' },
    );
  });
  const provider = createProvider(profile, key);
  const request = ctx();
  const first = await provider.turn(request);
  assert.equal(provider.effort, 'default');
  assert.equal(
    (
      await provider.turn({
        ...request,
        history: [
          ...request.history,
          first,
          { role: 'tool', id: 'toolu_1', result: { ok: false, error: 'Missing' } },
        ],
      })
    ).text,
    '完成',
  );
  const { path, headers, body } = requests[1];
  assert.equal(path, '/gate/v1/messages');
  assert.equal(headers['x-api-key'], key);
  assert.equal(headers['anthropic-version'], '2023-06-01');
  assert.deepEqual(body.messages.at(-2).content[0].input, { path: 'a.md' });
  assert.equal(body.messages.at(-1).content[0].tool_use_id, 'toolu_1');
  assert.equal(body.messages.at(-1).content[0].is_error, true);
});

test('official Zhipu Messages uses the versioned endpoint and Bearer authentication', async (t) => {
  const requests: { url: string; authorization: string | null; apiKey: string | null }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: unknown, init: RequestInit) => {
    const headers = new Headers(init.headers);
    requests.push({
      url: String(url),
      authorization: headers.get('authorization'),
      apiKey: headers.get('x-api-key'),
    });
    assert.equal(headers.get('anthropic-version'), '2023-06-01');
    assert.equal(JSON.parse(init.body as string).model, 'glm-5.4');
    const events = [
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'OK' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      { type: 'message_stop' },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const official = 'https://open.bigmodel.cn/api/anthropic';
  const gateway = 'https://open.bigmodel.cn.example.invalid/api/anthropic/v1';
  for (const baseUrl of [official, official + '/v1', gateway]) {
    const provider = createProvider(
      {
        id: 'fixture',
        name: 'GLM',
        model: 'glm-5.4',
        protocol: 'messages',
        providerId: 'zhipu',
        baseUrl,
      },
      key,
    );
    assert.equal((await provider.turn({ ...ctx(), tools: [] })).text, 'OK');
  }
  const bearer = { url: official + '/v1/messages', authorization: `Bearer ${key}`, apiKey: null };
  assert.deepEqual(requests, [
    bearer,
    bearer,
    { url: gateway + '/messages', authorization: null, apiKey: key },
  ]);
});

test('official Messages endpoints use their versioned path and provider authentication', async (t) => {
  const requests: { url: string; headers: Headers }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, headers: new Headers(init.headers) });
    return fixtureStream(
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'OK' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      { type: 'message_stop' },
    );
  });

  const endpoints = [
    { id: 'deepseek', baseUrl: 'https://api.deepseek.com/anthropic', bearer: false },
    { id: 'claude', baseUrl: 'https://api.anthropic.com', bearer: false },
    { id: 'kimi', baseUrl: 'https://api.moonshot.cn/anthropic', bearer: true },
    { id: 'qwen', baseUrl: 'https://dashscope.aliyuncs.com/apps/anthropic', bearer: true },
    { id: 'volcengine', baseUrl: 'https://ark.cn-beijing.volces.com/api/coding', bearer: true },
  ] as const;
  for (const { id, baseUrl, bearer } of endpoints) {
    const provider = createProvider(
      { id, name: id, providerId: id, model: 'synthetic', baseUrl, protocol: 'messages' },
      key,
    );
    assert.equal((await provider.turn({ ...ctx(), tools: [] })).text, 'OK');
    const { url, headers } = requests.at(-1)!;
    assert.equal(url, baseUrl + '/v1/messages');
    assert.equal(headers.get('anthropic-version'), '2023-06-01');
    assert.equal(headers.get('authorization'), bearer ? `Bearer ${key}` : null);
    assert.equal(headers.get('x-api-key'), bearer ? null : key);
  }
  assert.equal(requests.length, endpoints.length);
});

test('official OpenAI stateless Responses requests encrypted reasoning for GPT-6.1', async (t) => {
  const requests: { url: string; headers: Headers; body: unknown }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, headers: new Headers(init.headers), body: JSON.parse(init.body as string) });
    return fixtureStream(
      { type: 'response.output_text.delta', delta: 'OK' },
      { type: 'response.completed', response: { output: [] } },
    );
  });
  const provider = createProvider(
    {
      id: 'openai',
      name: 'OpenAI',
      providerId: 'openai',
      model: 'gpt-6.1-sol',
      baseUrl: 'https://api.openai.com/v1',
      protocol: 'responses',
    },
    key,
  );
  assert.equal((await provider.turn({ ...ctx(), tools: [] })).text, 'OK');
  assert.equal(requests.length, 1);
  const { url, headers, body } = requests[0];
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(headers.get('authorization'), `Bearer ${key}`);
  assert.partialDeepStrictEqual(body, { store: false, include: ['reasoning.encrypted_content'] });
});

test('keyless Ollama Chat resubmits its native reasoning with the tool result', async (t) => {
  const messages: object[][] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://localhost:11434/v1/chat/completions');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('authorization'), null);
    assert.equal(headers.get('x-api-key'), null);
    messages.push(JSON.parse(init.body as string).messages);
    if (messages.length > 1) return fixtureStream(chat({ content: 'OK' }), chat({}, 'stop'));
    return fixtureStream(
      chat({ reasoning: 'fixture ' }),
      chat({ reasoning: 'reasoning' }),
      chat({
        tool_calls: [{ index: 0, id: 'call_1', function: { name: 'read_file', arguments: '{}' } }],
      }),
      chat({}, 'tool_calls'),
    );
  });
  const provider = createProvider(
    {
      id: 'ollama',
      name: 'Ollama',
      providerId: 'ollama',
      model: 'local-model',
      baseUrl: 'http://localhost:11434/v1',
      protocol: 'chat',
    },
    undefined,
  );
  const request = ctx();
  const first = await provider.turn(request);
  assert.deepEqual(first.calls, [{ id: 'call_1', name: 'read_file', args: '{}' }]);
  const reply = await provider.turn({
    ...request,
    history: [...request.history, first, { role: 'tool', id: 'call_1', result: { ok: true } }],
  });
  assert.equal(reply.text, 'OK');
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[1].slice(-2), [
    {
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{}' } }],
      reasoning: 'fixture reasoning',
    },
    { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
  ]);
});

test('auth diagnostics never include provider response body and ordinary chat cannot pass the tool check', async (t) => {
  const auth = await fixture(t, 'chat', (_body, res) => {
    res.writeHead(401);
    res.end(`bad ${key}`);
  });
  const trace = collectDiagnostics();
  const result = await checkProvider(auth.profile, key, AbortSignal.timeout(3000), trace.report);
  assert.equal('kind' in result && result.kind, 'auth');
  assert.deepEqual(result.issueFeedback, { id: 'providerHttpAuth', params: { status: 401 } });
  assert.ok(!JSON.stringify(result).includes(key));
  assert.deepEqual(trace.rejected, []);
  assert.deepEqual(
    trace.rows.map((e) => e.event),
    ['model.started', 'model.budget_dispatched', 'model.http', 'model.finished', 'probe.finished'],
  );
  assert.equal(trace.rows[3].fields.httpStatus, 401);
  assert.equal(trace.rows[3].fields.reason, 'auth');
  assert.equal(trace.rows[3].fields.lane, 'probe');
  assert.ok(!JSON.stringify(trace.rows).includes(key));
  const chatOnly = await fixture(t, 'chat', (_body, res) =>
    sse(res, chat({ content: 'OK' }), chat({}, 'stop')),
  );
  assert.deepEqual(await checkProvider(chatOnly.profile, key, AbortSignal.timeout(3000)), {
    connection: true,
    tools: false,
    issue: '模型未正确调用测试工具',
    issueFeedback: { id: 'providerProbeToolInvalid' },
  });
});

test('missing terminal event, error events and explicit cancellation do not return a committable turn', async (t) => {
  const trace = collectDiagnostics();
  for (const protocol of ['chat', 'responses', 'messages'] as const) {
    const { profile } = await fixture(t, protocol, (_body, res) =>
      sse(
        res,
        protocol === 'chat' ? chat({ content: 'partial' }) : { type: 'error', error: { message: key } },
      ),
    );
    await assert.rejects(
      createProvider(profile, key).turn({ ...ctx(), diagnostic: trace.report }),
      (error: Error) => !error.message.includes(key),
    );
  }
  const { profile } = await fixture(t, 'chat', (_body, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify(chat({ content: 'partial' }))}\n\n`);
  });
  const abort = new AbortController();
  const chunks: string[] = [];
  await assert.rejects(
    createProvider(profile, key).turn({
      ...ctx(),
      signal: abort.signal,
      diagnostic: trace.report,
      onText: (t) => {
        chunks.push(t);
        abort.abort();
      },
    }),
    { name: 'AbortError' },
  );
  assert.deepEqual(chunks, ['partial']);
  assert.deepEqual(trace.rejected, []);
  assert.deepEqual(
    trace.rows
      .filter((e) => e.event === 'model.finished')
      .map((e) => [e.fields.outcome, e.fields.reason, e.fields.httpStatus]),
    [
      ['failed', 'incomplete_stream', 200],
      ['failed', 'provider_error', 200],
      ['failed', 'provider_error', 200],
      ['cancelled', 'cancelled', 200],
    ],
  );
  assert.equal(trace.rows.filter((e) => e.event === 'model.first_event').length, 4);
});

test('transport loss and malformed SSE reach distinct terminal diagnoses', async (t) => {
  const trace = collectDiagnostics();
  let disconnect: (() => void) | undefined;
  const dropped = await fixture(t, 'chat', (_body, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    disconnect = () => res.destroy();
    res.write(
      [
        chat({
          tool_calls: [
            {
              index: 0,
              id: 'private-native-id',
              function: { name: 'read_file', arguments: '{"path":"private-filename"}' },
            },
          ],
        }),
        chat({ content: 'partial transport' }),
      ]
        .map((e) => `data: ${JSON.stringify(e)}\n\n`)
        .join(''),
    );
  });
  await assert.rejects(
    createProvider(dropped.profile, key).turn({
      ...ctx(),
      diagnostic: trace.report,
      onText: () => disconnect?.(),
    }),
  );
  const malformed = await fixture(t, 'chat', (_body, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`data: ${key}\n\n`);
  });
  await assert.rejects(
    createProvider(malformed.profile, key).turn({ ...ctx(), diagnostic: trace.report }),
  );
  assert.deepEqual(trace.rejected, []);
  assert.deepEqual(
    trace.rows.filter((e) => e.event === 'model.finished').map((e) => e.fields.reason),
    ['incomplete_stream', 'malformed_stream'],
  );
  assert.equal(trace.rows.filter((e) => e.event === 'model.first_event').length, 2);
  assert.deepEqual(
    trace.rows
      .filter((e) => e.event.startsWith('tool.'))
      .map((e) => [e.event, e.fields.tool, e.fields.reason]),
    [
      ['tool.requested', 'read_file', undefined],
      ['tool.rejected', 'read_file', 'incomplete_stream'],
    ],
  );
  assert.doesNotMatch(JSON.stringify(trace.rows), /private-native-id|private-filename/);
  assert.ok(!JSON.stringify(trace.rows).includes(key));
});

test('Responses rejects a tool item when the provider reports a non-length incomplete turn', async (t) => {
  const trace = collectDiagnostics();
  const { profile } = await fixture(t, 'responses', (_body, res) =>
    sse(
      res,
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          type: 'function_call',
          id: 'private-item-id',
          call_id: 'private-call-id',
          name: 'read_file',
          arguments: '{"path":"private-argument-value"}',
        },
      },
      { type: 'response.output_item.added', output_index: 1, item: { type: 'function_call' } },
      { type: 'response.incomplete', response: { status: 'incomplete' } },
    ),
  );
  await assert.rejects(createProvider(profile, key).turn({ ...ctx(), diagnostic: trace.report }));
  assert.deepEqual(trace.rejected, []);
  const tools = trace.rows.filter((e) => e.event.startsWith('tool.'));
  assert.deepEqual(
    tools.map((e) => e.event),
    ['tool.requested', 'tool.rejected'],
  );
  assert.equal(tools[0].fields.tool, 'read_file');
  assert.equal(tools[0].fields.callId, tools[1].fields.callId);
  assert.equal(tools[1].fields.reason, 'provider_error');
  assert.equal(tools[1].fields.spanId, trace.rows.at(-1)?.fields.spanId);
  assert.equal(trace.rows.at(-1)?.fields.reason, 'provider_error');
  assert.equal(trace.rows.at(-1)?.fields.stopSource, 'responses_incomplete');
  assert.doesNotMatch(
    JSON.stringify(trace.rows),
    /private-item-id|private-call-id|private-argument-value/,
  );
});

test('Messages records other candidates as not executed when one block invalidates the batch', async (t) => {
  const trace = collectDiagnostics();
  const { profile } = await fixture(t, 'messages', (_body, res) =>
    sse(
      res,
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'private-call-a', name: 'read_file', input: {} },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'private-call-b', name: 'list_files', input: {} },
      },
      {
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"path":"private-malformed' },
      },
      { type: 'content_block_stop', index: 1 },
      {
        type: 'content_block_start',
        index: 2,
        content_block: { type: 'tool_use', id: 'private-call-c', name: 'read_file', input: {} },
      },
      { type: 'content_block_stop', index: 2 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
      { type: 'message_stop' },
    ),
  );
  const request = ctx();
  request.tools.push({ name: 'list_files', description: 'Fixture', schema: { type: 'object' } });
  await assert.rejects(createProvider(profile, key).turn({ ...request, diagnostic: trace.report }));
  assert.deepEqual(trace.rejected, []);
  const rows = trace.rows.filter((e) => e.event.startsWith('tool.'));
  assert.equal(rows.length, 6);
  const candidates = rows.filter((e) => e.event === 'tool.requested');
  assert.equal(new Set(candidates.map((e) => e.fields.callId)).size, 3);
  assert.deepEqual(
    candidates.map((request) => {
      const affected = rows.filter((row) => row.fields.callId === request.fields.callId);
      assert.deepEqual(
        affected.map((row) => row.event),
        ['tool.requested', 'tool.rejected'],
      );
      return [affected[1].fields.tool, affected[1].fields.reason];
    }),
    [
      ['read_file', 'batch_invalid'],
      ['list_files', 'invalid_json'],
      ['read_file', 'batch_invalid'],
    ],
  );
  assert.equal(trace.rows.at(-1)?.fields.reason, 'malformed_stream');
  assert.doesNotMatch(JSON.stringify(trace.rows), /private-call-|private-malformed/);
});

function malformedMessagesBatch(res: ServerResponse, mixed: boolean, visible = '') {
  sse(
    res,
    ...(visible
      ? [
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: visible } },
          { type: 'content_block_stop', index: 0 },
        ]
      : []),
    {
      type: 'content_block_start',
      index: 1,
      content_block: { type: 'tool_use', id: 'bad-call-private', name: 'read_file', input: {} },
    },
    {
      type: 'content_block_delta',
      index: 1,
      delta: { type: 'input_json_delta', partial_json: '{"path":' },
    },
    {
      type: 'content_block_delta',
      index: 1,
      delta: { type: 'input_json_delta', partial_json: '"private-malformed' },
    },
    { type: 'content_block_stop', index: 1 },
    ...(mixed
      ? [
          {
            type: 'content_block_start',
            index: 2,
            content_block: { type: 'tool_use', id: 'valid-sibling', name: 'read_file', input: {} },
          },
          { type: 'content_block_stop', index: 2 },
        ]
      : []),
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
    { type: 'message_stop' },
  );
}

function harnessFixture(
  trace: ReturnType<typeof collectDiagnostics>,
  overrides: Partial<RunContext> = {},
): RunContext {
  return {
    id: randomUUID(),
    session: { id: randomUUID(), label: 'fixture', cwd: '.', updated: '' },
    signal: AbortSignal.timeout(8000),
    diagnostic: trace.report,
    text() {},
    async line() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
    ...overrides,
  };
}

for (const mixed of [false, true]) {
  test(`an ended Messages batch with invalid JSON never executes (${mixed ? 'mixed' : 'one block'})`, async (t) => {
    const { profile, requests } = await fixture(t, 'messages', (_body, res) =>
      malformedMessagesBatch(res, mixed),
    );
    const trace = collectDiagnostics();
    let executions = 0;
    await assert.rejects(
      runAgent(harnessFixture(trace), createProvider(profile, key), '', [], 'fixture', [
        {
          name: 'read_file',
          description: 'fixture',
          schema: object({}, []),
          async execute() {
            executions++;
            return 'executed';
          },
        },
      ]),
      /Messages 工具参数/,
    );
    assert.equal(requests.length, 2);
    assert.equal(executions, 0);
    const batch = mixed ? ['invalid_json', 'batch_invalid'] : ['invalid_json'];
    assert.deepEqual(
      trace.rows.filter((r) => r.event === 'tool.rejected').map((r) => r.fields.reason),
      [...batch, ...batch],
    );
    assert.equal(trace.rows.filter((r) => r.event === 'loop.round.started').length, 1);
    assert.equal(trace.rows.filter((r) => r.event === 'model.arguments_retry').length, 1);
    assert.ok(
      !trace.rows.some((r) => r.event === 'tool.started' || r.event === 'workspace.document.committed'),
    );
  });
}

function messagesCall(res: ServerResponse, id: string, name: string, input: object = {}) {
  sse(
    res,
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id, name, input } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
    { type: 'message_stop' },
  );
}
const messagesText = (res: ServerResponse, text: string) =>
  sse(
    res,
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
    { type: 'message_stop' },
  );

for (const variant of [
  { protocol: 'chat', disconnects: 1 },
  { protocol: 'messages', disconnects: 5 },
  { protocol: 'responses', disconnects: 6 },
] as const) {
  test(`${variant.protocol} bounds headerless disconnects in one main-agent round`, async (t) => {
    const { protocol, disconnects } = variant;
    const trace = collectDiagnostics();
    const receipts: ToolReceipt[] = [];
    const control = {
      roundLimit: () => 200,
      budgetPurpose: () => undefined,
      controlRecoveryStage: () => 'pre_scope' as const,
    };
    const run = harnessFixture(trace, {
      signal: AbortSignal.timeout(20_000),
      async recordTool(receipt) {
        receipts.push(receipt);
      },
    });
    run.session.bookId = 'fixture-book';
    let received = 0;
    let executions = 0;
    const { profile, requests } = await fixture(t, protocol, (_body, res, req) => {
      const n = ++received;
      if (n <= disconnects) {
        req.socket.destroy();
        return;
      }
      if (protocol === 'chat') {
        if (n > disconnects + 1) return sse(res, chat({ content: 'Saved.' }, 'stop'));
        return sse(
          res,
          chat(
            {
              tool_calls: [
                { index: 0, id: 'write-1', function: { name: 'write_file', arguments: '{}' } },
              ],
            },
            'tool_calls',
          ),
        );
      }
      if (protocol === 'messages') {
        if (n > disconnects + 1) return messagesText(res, 'Saved.');
        return messagesCall(res, 'write-1', 'write_file');
      }
      return sse(res, { type: 'response.completed', response: { output: [] } });
    });
    const operation = runAgent(
      run,
      createProvider(profile, key),
      '',
      [],
      'PRIVATE_MODEL_PROMPT',
      [
        {
          name: 'write_file',
          description: 'fixture',
          schema: object({}, []),
          async execute(_args, context) {
            executions++;
            context.diagnostic?.('workspace.document.committed', {
              documentRef: 'chapter/synthetic',
              operation: 'write',
              revision: 'a'.repeat(64),
            });
            return 'saved';
          },
        },
      ],
      control,
    );

    const succeeds = disconnects < 6;
    if (succeeds) await operation;
    else await assert.rejects(operation, { diagnosticReason: 'network' });
    const roundAttempts = Math.min(disconnects + 1, 6);
    assert.equal(requests.length, roundAttempts + Number(succeeds));
    for (const request of requests.slice(0, roundAttempts))
      assert.deepEqual(request.body, requests[0].body);
    const dispatched = trace.rows.filter(
      ({ event, fields }) => event === 'model.budget_dispatched' && fields.turn === 1,
    );
    assert.equal(dispatched.length, roundAttempts);
    const spans = dispatched.map(({ fields }) => fields.spanId);
    assert.equal(new Set(spans).size, roundAttempts);
    assert.ok(dispatched.every(({ fields }) => fields.maxTokens === dispatched[0].fields.maxTokens));
    const replayed = trace.rows.filter(
      ({ event, fields }) => event === 'model.connection_retry' && fields.recovery === 'dispatched',
    );
    assert.deepEqual(
      replayed.map(({ fields }) => fields.spanId),
      spans.slice(1),
    );
    assert.ok(replayed.every(({ fields }) => fields.connectionOriginSpanId === spans[0]));
    assert.equal(
      trace.rows.filter(
        ({ event, fields }) => event === 'model.connection_retry' && fields.recovery === 'exhausted',
      ).length,
      Number(!succeeds),
    );
    assert.ok(!trace.rows.some(({ event }) => event === 'model.output_limit_recovery'));
    assert.equal(executions, Number(succeeds));
    assert.deepEqual(
      receipts.map(({ commitCount }) => commitCount),
      succeeds ? [1] : [],
    );
    assert.equal(
      trace.rows.find(({ event }) => event === 'tool.started')?.fields.spanId,
      succeeds ? spans.at(-1) : undefined,
    );
    assert.deepEqual(trace.rejected, []);
    assert.doesNotMatch(
      JSON.stringify(trace.rows),
      /PRIVATE_MODEL_PROMPT|synthetic-only-secret-fixture/,
    );
  });
}

test('connection retries and bad Messages JSON draw from the same six dispatches', async (t) => {
  const trace = collectDiagnostics();
  let received = 0;
  const { profile, requests } = await fixture(t, 'messages', (_body, res, req) => {
    if (++received === 2) return malformedMessagesBatch(res, false);
    req.socket.destroy();
  });
  await assert.rejects(
    runAgent(
      harnessFixture(trace, { signal: AbortSignal.timeout(20_000) }),
      createProvider(profile, key),
      '',
      [],
      'fixture',
      [
        {
          name: 'read_file',
          description: 'fixture',
          schema: object({}, []),
          async execute() {
            assert.fail('no response carried a valid call');
          },
        },
      ],
    ),
    { diagnosticReason: 'network' },
  );
  assert.equal(requests.length, 6);
  assert.deepEqual(trace.rejected, []);
  const malformed = trace.rows.find(({ event }) => event === 'model.messages_arguments_invalid');
  const argumentsRetry = trace.rows.filter(({ event }) => event === 'model.arguments_retry');
  assert.equal(argumentsRetry.length, 1);
  assert.equal(argumentsRetry[0].fields.originalSpanId, malformed?.fields.spanId);
  const actual = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
  assert.equal(argumentsRetry[0].fields.spanId, actual[2].fields.spanId);
  assert.deepEqual(
    actual.map(({ fields }) => fields.attempt),
    [1, 1, 2, 2, 2, 2],
  );
  assert.ok(!trace.rows.some(({ event }) => event === 'tool.started'));
});

test('a control request keeps its compact output-limit recovery when its connection is replayed', async (t) => {
  const trace = collectDiagnostics();
  let received = 0;
  const { profile, requests } = await fixture(t, 'chat', (_body, res, req) => {
    switch (++received) {
      case 1:
        req.socket.destroy();
        return;
      case 2:
        return sse(res, chat({ content: 'incomplete' }, 'length'));
      case 3:
        req.socket.destroy();
        return;
      default:
        return sse(res, chat({ content: 'Need scope.' }, 'stop'));
    }
  });
  const run = harnessFixture(trace);
  run.session.bookId = 'fixture-book';
  await runAgent(run, createProvider(profile, key), '', [], 'fixture', [], {
    roundLimit: () => 200,
    budgetPurpose: () => undefined,
    controlRecoveryStage: () => 'pre_scope',
  });
  assert.equal(requests.length, 4);
  assert.deepEqual(requests[0].body, requests[1].body);
  assert.deepEqual(requests[2].body, requests[3].body);
  assert.notDeepEqual(requests[1].body, requests[2].body);
  const actual = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
  assert.deepEqual(
    actual.map(({ fields }) => fields.purpose),
    ['standard', 'standard', 'control-recovery', 'control-recovery'],
  );
  const recovery = trace.rows.filter(
    ({ event, fields }) => event === 'model.output_limit_recovery' && fields.recovery === 'dispatched',
  );
  assert.equal(recovery.length, 1);
  assert.equal(recovery[0].fields.originalSpanId, actual[1].fields.spanId);
  assert.equal(recovery[0].fields.spanId, actual[2].fields.spanId);
  assert.deepEqual(trace.rejected, []);
});

test('replaying the first whole-book guide handoff preserves its budget and applies it once', async (t) => {
  const trace = collectDiagnostics();
  const catalog = new SkillCatalog('skills');
  const guide = await catalog.load('generate-novel');
  let applied = 0;
  let received = 0;
  const { profile, requests } = await fixture(t, 'messages', (_body, res, req) => {
    switch (++received) {
      case 1:
        return messagesCall(res, 'load-guide', 'skill_load', { name: 'generate-novel' });
      case 2:
        req.socket.destroy();
        return;
      default:
        return messagesText(res, 'Ready.');
    }
  });
  const run = harnessFixture(trace);
  run.session.bookId = 'fixture-book';
  await runAgent(
    run,
    createProvider(profile, key),
    '',
    [],
    'fixture',
    catalog.tools((name) => {
      if (name === 'generate-novel') applied++;
    }),
    {
      roundLimit: () => 200,
      qualifiesForWholeGuideBudget: () => true,
      budgetPurpose: () => (applied ? 'long-writing' : undefined),
    },
  );
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[1].body, requests[2].body);
  const sent = requests[2].body.messages
    .flatMap(({ content }: { content: any[] }) => content)
    .find(({ tool_use_id }: { tool_use_id?: string }) => tool_use_id === 'load-guide');
  assert.equal(JSON.parse(sent.content).value.instructions, guide);
  assert.equal(applied, 1);
  const guideBudgets = trace.rows.filter(
    ({ event, fields }) => event === 'model.budget_dispatched' && fields.turn === 2,
  );
  assert.equal(guideBudgets.length, 2);
  assert.ok(guideBudgets.every(({ fields }) => fields.budgetBasis === 'first-whole-skill'));
  assert.ok(guideBudgets.every(({ fields }) => fields.maxTokens === guideBudgets[0].fields.maxTokens));
  const spans = guideBudgets.map(({ fields }) => fields.spanId);
  assert.deepEqual(
    trace.rows.filter(({ event }) => event === 'skill.applied').map(({ fields }) => fields.spanId),
    spans,
  );
  assert.deepEqual(
    trace.rows.filter(({ event }) => event === 'tool.result_sent').map(({ fields }) => fields.spanId),
    spans,
  );
  assert.deepEqual(trace.rejected, []);
});

test('a Messages retry keeps the prior valid exchange and executes only its replacement, in the same round', async (t) => {
  const trace = collectDiagnostics();
  let n = 0;
  const { profile, requests } = await fixture(t, 'messages', (_body, res) => {
    switch (n++) {
      case 0:
        return messagesCall(res, 'old-call', 'write_file', { tag: 'old' });
      case 1:
        return malformedMessagesBatch(res, true, 'ABANDONED_TEMPORARY_TEXT');
      case 2:
        return messagesCall(res, 'good-call', 'write_file', { tag: 'new' });
      default:
        return messagesText(res, '只保存了两次。');
    }
  });
  const receipts: ToolReceipt[] = [],
    commits: string[] = [],
    transcript: string[] = [];
  let streaming = '';
  const ctx = harnessFixture(trace, {
    text: (delta) => {
      streaming += delta;
    },
    resetText: () => {
      streaming = '';
    },
    async line(line) {
      if (line.role === 'assistant') transcript.push(line.text);
    },
    async recordTool(receipt) {
      receipts.push(receipt);
    },
  });
  await runAgent(ctx, createProvider(profile, key), '', [], 'AUTHOR_PRIVATE_FIXTURE', [
    {
      name: 'write_file',
      description: 'fixture',
      schema: object({ tag: { type: 'string' } }),
      async execute({ tag }, context) {
        commits.push(tag);
        context.diagnostic?.('workspace.document.committed', {
          documentRef: `chapter/${tag}`,
          operation: 'write',
          revision: 'a'.repeat(64),
        });
        return { saved: true };
      },
    },
    {
      name: 'read_file',
      description: 'unused on rejection',
      schema: object({}, []),
      async execute() {
        assert.fail('bad batch must not execute');
      },
    },
  ]);
  assert.deepEqual(commits, ['old', 'new']);
  assert.equal(receipts.length, 2);
  assert.ok(receipts.every((r) => r.commitCount === 1));
  assert.deepEqual(requests[1].body, requests[2].body);
  assert.doesNotMatch(
    JSON.stringify(requests[3].body),
    /ABANDONED_TEMPORARY_TEXT|bad-call-private|valid-sibling/,
  );
  assert.deepEqual(transcript, ['只保存了两次。']);
  assert.doesNotMatch(streaming, /ABANDONED_TEMPORARY_TEXT/);
  assert.deepEqual(trace.rejected, []);
  const retry = trace.rows.find((r) => r.event === 'model.arguments_retry')!;
  const invalid = trace.rows.find((r) => r.event === 'model.messages_arguments_invalid')!;
  const block = trace.rows.find((r) => r.event === 'model.messages_argument_block')!;
  assert.equal(invalid.fields.spanId, retry.fields.originalSpanId);
  assert.notEqual(retry.fields.spanId, retry.fields.originalSpanId);
  assert.equal(retry.fields.turn, 2);
  assert.equal(retry.fields.attempt, 2);
  assert.deepEqual(
    [
      invalid.fields.messageClosed,
      invalid.fields.stopType,
      invalid.fields.invalidCount,
      invalid.fields.count,
      invalid.fields.omitted,
    ],
    [true, 'tool_use', 1, 2, 0],
  );
  assert.deepEqual(
    [block.fields.blockIndex, block.fields.fragmentCount, block.fields.bytes],
    [1, 2, Buffer.byteLength('{"path":"private-malformed')],
  );
  assert.equal(
    trace.rows.find((r) => r.event === 'tool.started' && r.fields.turn === 2)?.fields.spanId,
    retry.fields.spanId,
  );
  assert.equal(trace.rows.filter((r) => r.event === 'loop.round.started').length, 3);
  assert.doesNotMatch(
    JSON.stringify(trace.rows),
    /AUTHOR_PRIVATE_FIXTURE|private-malformed|ABANDONED_TEMPORARY_TEXT|synthetic-only-secret-fixture/,
  );
});

test('cancelling the one Messages retry prevents the replacement from executing', async (t) => {
  let requests = 0;
  const cancel = new AbortController();
  const { profile } = await fixture(t, 'messages', (_body, res) => {
    if (++requests === 1) malformedMessagesBatch(res, false);
    else {
      cancel.abort();
      messagesCall(res, 'too-late', 'read_file');
    }
  });
  const trace = collectDiagnostics();
  await assert.rejects(
    runAgent(
      harnessFixture(trace, { signal: cancel.signal }),
      createProvider(profile, key),
      '',
      [],
      'fixture',
      [
        {
          name: 'read_file',
          description: 'fixture',
          schema: object({}, []),
          async execute() {
            assert.fail('aborted');
          },
        },
      ],
    ),
    { name: 'AbortError' },
  );
  assert.equal(requests, 2);
  assert.equal(trace.rows.filter((r) => r.event === 'model.arguments_retry').length, 1);
  assert.ok(!trace.rows.some((r) => r.event === 'tool.started'));
});

for (const type of ['missing-end', 'max-tokens', 'auth', 'valid-schema-error'] as const) {
  test(`Messages does not retry ${type} as malformed arguments`, async (t) => {
    const trace = collectDiagnostics();
    const { profile, requests } = await fixture(t, 'messages', (_body, res) => {
      if (type === 'auth') {
        res.writeHead(401);
        res.end();
        return;
      }
      if (type === 'missing-end') {
        sse(res, { type: 'message_delta', delta: { stop_reason: 'tool_use' } });
        return;
      }
      if (type === 'max-tokens') {
        sse(
          res,
          { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
          { type: 'message_stop' },
        );
        return;
      }
      if (_body.messages.at(-1)?.content?.[0]?.type === 'tool_result')
        return messagesText(res, '参数需要修正');
      messagesCall(res, 'bad-schema', 'read_file', { unknown: true });
    });
    const operation = runAgent(harnessFixture(trace), createProvider(profile, key), '', [], 'fixture', [
      {
        name: 'read_file',
        description: 'fixture',
        schema: object({}, []),
        async execute() {
          assert.fail('not executable');
        },
      },
    ]);
    if (type === 'valid-schema-error') await operation;
    else await assert.rejects(operation);
    assert.equal(requests.length, type === 'valid-schema-error' ? 2 : 1);
    assert.ok(
      !trace.rows.some((r) => r.event === 'model.arguments_retry' || r.event === 'tool.started'),
    );
  });
}

test('the Messages invalid-block diagnostics are bounded and report omissions', async (t) => {
  const trace = collectDiagnostics();
  const { profile } = await fixture(t, 'messages', (_body, res) =>
    sse(
      res,
      ...Array.from({ length: 19 }, (_, index) => [
        {
          type: 'content_block_start',
          index,
          content_block: { type: 'tool_use', id: `bad-${index}`, name: 'read_file', input: {} },
        },
        {
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: '{"private-raw' },
        },
        { type: 'content_block_stop', index },
      ]).flat(),
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
      { type: 'message_stop' },
    ),
  );
  await assert.rejects(createProvider(profile, key).turn({ ...ctx(), diagnostic: trace.report }));
  assert.equal(trace.rows.filter((r) => r.event === 'model.messages_argument_block').length, 16);
  assert.equal(
    trace.rows.find((r) => r.event === 'model.messages_arguments_invalid')?.fields.omitted,
    3,
  );
  assert.doesNotMatch(JSON.stringify(trace.rows), /private-raw/);
  assert.deepEqual(trace.rejected, []);
});

test('DeepSeek uses a shared window with distinct standard, long-writing and small request targets', () => {
  const profile: ModelProfile = {
    id: 'fixture',
    name: 'fixture',
    model: 'deepseek-flash',
    protocol: 'messages',
    providerId: 'deepseek',
    baseUrl: 'https://api.deepseek.com/anthropic',
  };
  const provider = createProvider(profile, key);
  const summary = (purpose?: ModelRequest['budgetPurpose']) => {
    const { inputTokens, maxTokens } = planModelBudget(provider, purpose);
    return [inputTokens, maxTokens];
  };
  assert.deepEqual(summary(), [1_039_184, 8_192]);
  assert.deepEqual(summary('long-writing'), [981_840, 65_536]);
  assert.deepEqual(summary('compaction'), [1_045_328, 2_048]);
  assert.deepEqual(summary('readback'), [1_045_328, 2_048]);
  assert.deepEqual(summary('probe'), [1_046_352, 1_024]);
  assert.equal(planModelBudget({ ...provider, outputTokenLimit: 1600 }, 'long-writing').maxTokens, 1600);
  assert.equal(planModelBudget({ ...provider, inputTokenBudget: 8000 }).inputTokens, 8000);
  for (const patch of [{ baseUrl: 'https://example.invalid/anthropic' }, { model: 'other-model' }])
    assert.equal(
      planModelBudget(createProvider({ ...profile, ...patch }, key), 'long-writing').maxTokens,
      8_192,
    );
});

for (const protocol of ['chat', 'responses', 'messages'] as const) {
  test(`${protocol}: dispatch records the actual budget, while a blocked request never dispatches`, async (t) => {
    const trace = collectDiagnostics();
    const wires: Record<string, unknown>[] = [];
    const baseUrl = 'https://api.deepseek.com' + (protocol === 'messages' ? '/anthropic' : '');
    const profile: ModelProfile = {
      id: 'synthetic',
      name: 'fixture',
      model: 'deepseek-flash',
      baseUrl,
      protocol,
      providerId: 'deepseek',
      capabilities: {
        source: 'provider',
        contextWindow: 20_000,
        maxOutputTokens: 2_400,
        maxInputTokens: 10_000,
      },
    };
    t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
      wires.push(JSON.parse(String(init.body)));
      const events =
        protocol === 'chat'
          ? [chat({ content: 'OK' }, 'stop')]
          : protocol === 'responses'
            ? [{ type: 'response.completed', response: { output: [] } }]
            : [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' }];
      return eventResponse(events);
    });
    const marker = 'MUST_NOT_LOG_PROMPT_NEAR_BUDGET';
    const request: ModelRequest = {
      ...ctx(),
      system: marker,
      diagnostic: trace.report,
      budgetPurpose: 'long-writing',
    };
    const provider = createProvider(profile, key);
    await provider.turn(request);
    assert.equal(planModelBudget(provider, 'long-writing').inputTokens, 10_000);
    await assert.rejects(
      provider.turn({ ...request, system: marker.repeat(1_000) }),
      /超过模型输入预算/,
    );
    assert.equal(wires.length, 1);
    assert.equal(wires[0][protocol === 'responses' ? 'max_output_tokens' : 'max_tokens'], 2_400);
    const actual = trace.rows.filter((row) => row.event === 'model.budget_dispatched');
    assert.equal(actual.length, 1);
    assert.deepEqual(trace.rejected, []);
    assert.equal(actual[0].fields.contextWindow, 20_000);
    assert.equal(actual[0].fields.maxOutputTokens, 2_400);
    assert.equal(actual[0].fields.maxTokens, 2_400);
    assert.equal(actual[0].fields.capabilitySource, 'provider');
    assert.equal(actual[0].fields.purpose, 'long-writing');
    assert.equal(trace.rows.at(-1)?.fields.reason, 'context_limit');
    const rows = JSON.stringify(trace.rows);
    assert.ok(![key, baseUrl, marker].some((secret) => rows.includes(secret)));
  });
}

function eventResponse(events: unknown[]) {
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
}

for (const variant of [
  'first-delivery',
  'read-pressure',
  'clamped',
  'ineligible',
  'late-scope',
  'candidates',
  'failed-load',
  'blocked',
  'cancelled',
] as const) {
  test(`whole-book budget follows actual Skill dispatch (${variant})`, async (t) => {
    const trace = collectDiagnostics();
    const bodies: { messages: unknown[]; max_tokens: number }[] = [];
    const catalog = new SkillCatalog('skills');
    const guide = await catalog.load('generate-novel');
    const cancel = new AbortController();
    t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      const name =
        bodies.length === 1
          ? variant === 'candidates'
            ? 'skill_search'
            : 'skill_load'
          : bodies.length === 2
            ? 'fixture_step'
            : undefined;
      const input =
        variant === 'candidates'
          ? { query: '整书' }
          : variant === 'failed-load'
            ? { name: 'not-a-skill' }
            : { name: 'generate-novel' };
      return eventResponse(
        name
          ? [
              {
                type: 'content_block_start',
                index: 0,
                content_block: {
                  type: 'tool_use',
                  id: `call_${name}`,
                  name,
                  input: name === 'fixture_step' ? {} : input,
                },
              },
              { type: 'content_block_stop', index: 0 },
              ...(variant === 'read-pressure' && name === 'skill_load'
                ? Array.from({ length: 4 }, (_, i) => [
                    {
                      type: 'content_block_start',
                      index: i + 1,
                      content_block: { type: 'tool_use', id: 'read-' + i, name: 'read_file', input: {} },
                    },
                    { type: 'content_block_stop', index: i + 1 },
                  ]).flat()
                : []),
              { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
              { type: 'message_stop' },
            ]
          : [
              { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'OK' } },
              { type: 'content_block_stop', index: 0 },
              { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
              { type: 'message_stop' },
            ],
      );
    });
    const provider = createProvider(
      {
        id: 'fixture',
        name: 'fixture',
        providerId: 'deepseek',
        model: 'deepseek-flash',
        baseUrl: 'https://api.deepseek.com/anthropic',
        protocol: 'messages',
      },
      key,
    );
    if (variant === 'clamped') provider.outputTokenLimit = 12_000;
    if (variant === 'blocked') {
      provider.inputTokenBudget = 9_000;
      t.mock.method(catalog, 'load', async () => 'REQUIRED_WHOLE_SKILL '.repeat(900));
    }
    let applied = false;
    let eligible = variant !== 'ineligible' && variant !== 'late-scope';
    const result = runAgent(
      harnessFixture(trace, {
        signal: cancel.signal,
        diagnostic(event, fields) {
          trace.report(event, fields);
          if (variant === 'cancelled' && event === 'tool.result_ready') cancel.abort();
        },
      }),
      provider,
      '',
      [],
      'fixture',
      [
        ...catalog.tools((name) => {
          if (name === 'generate-novel') applied = true;
        }),
        ...(variant === 'read-pressure'
          ? [
              {
                name: 'read_file',
                description: 'long read',
                schema: object({}, []),
                execute: async () => '潮'.repeat(6000),
              },
            ]
          : []),
        {
          name: 'fixture_step',
          description: 'fixture',
          schema: object({}, []),
          execute: async () => {
            if (variant === 'late-scope') eligible = true;
            return 'OK';
          },
        },
      ],
      {
        roundLimit: () => 200,
        qualifiesForWholeGuideBudget: () => eligible,
        budgetPurpose: () => (applied && eligible ? 'long-writing' : undefined),
      },
    );
    if (variant === 'blocked' || variant === 'cancelled') {
      await assert.rejects(result);
      assert.deepEqual(
        bodies.map((row) => row.max_tokens),
        [8_192],
      );
      assert.ok(!applied);
      assert.ok(
        !trace.rows.some((row) => row.event === 'skill.applied' || row.event === 'tool.result_sent'),
      );
      assert.ok(trace.rows.some((row) => row.event === 'tool.result_omitted'));
      if (variant === 'blocked')
        assert.ok(trace.rows.some((row) => row.fields.reason === 'context_limit'));
      return;
    }
    await result;
    const wantsLong =
      variant === 'first-delivery' || variant === 'read-pressure' || variant === 'clamped';
    const long = variant === 'clamped' ? 12_000 : 65_536;
    assert.deepEqual(
      bodies.map((row) => row.max_tokens),
      wantsLong ? [8_192, long, long] : [8_192, 8_192, variant === 'late-scope' ? long : 8_192],
    );
    const regularDelivery = variant === 'ineligible' || variant === 'late-scope';
    assert.equal(applied, wantsLong || regularDelivery);
    if (regularDelivery) {
      const budgets = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
      const skills = trace.rows.filter(({ event }) => event === 'skill.applied');
      assert.equal(skills.length, 1);
      assert.equal(skills[0].fields.spanId, budgets[1].fields.spanId);
      assert.equal(budgets[1].fields.budgetBasis, undefined);
      assert.equal(
        budgets[2].fields.budgetBasis,
        variant === 'late-scope' ? 'active-whole-skill' : undefined,
      );
    }
    if (wantsLong) {
      const match = trace.rows.filter((row) => row.event === 'skill.applied');
      assert.equal(match.length, 1);
      const budget = trace.rows.filter((row) => row.event === 'model.budget_dispatched')[1];
      assert.equal(budget.fields.spanId, match[0].fields.spanId);
      assert.equal(budget.fields.maxTokens, long);
      assert.equal(budget.fields.budgetBasis, 'first-whole-skill');
      const results = (
        bodies[1].messages as { content: { type: string; content: string; tool_use_id: string }[] }[]
      )
        .flatMap((row) => row.content)
        .filter((block) => block.type === 'tool_result');
      assert.equal(results[0].tool_use_id, 'call_skill_load');
      if (variant === 'read-pressure') {
        assert.equal(results.length, 5);
        assert.equal(
          trace.rows.filter(
            ({ event, fields }) => event === 'tool.result_sent' && fields.delivery === 'projected',
          ).length,
          4,
        );
      }
      assert.deepEqual(JSON.parse(results[0].content).value, {
        name: 'generate-novel',
        instructions: guide,
      });
    }
  });
}

const chatRecoveryCall = (name: string, args: object, index = 0) => ({
  index,
  id: `control-call-${index}`,
  function: { name, arguments: JSON.stringify(args) },
});

for (const variant of [
  'register',
  'clarification',
  'saved-clarification',
  'repeat-limit',
  'outside',
  'multi',
  'duplicate-search',
  'invalid-arguments',
  'denied',
  'cancelled',
  'dropped',
  'first-timeout',
  'recovery-stalled',
  'ordinary-directory',
] as const) {
  test(`Chat has one bounded control recovery (${variant})`, async (t) => {
    const marker = 'TRUNCATED_CHAT_CONTROL_PRIVATE';
    const authorDirection = 'Use first-person narration and preserve the existing text.';
    const previousPlan = 'THE_SELECTED_PLAN_IS_TO_FOLLOW_THE_LIGHTHOUSE';
    const oldReceiptTarget = 'UNNEEDED_OLD_RECEIPT_TARGET';
    const clarification = variant === 'clarification' || variant === 'saved-clarification';
    const savedGoal =
      variant === 'register' || variant === 'saved-clarification' || variant === 'duplicate-search';
    const prompt = clarification ? '说说应该如何继续' : '继续';
    const scopeName = 'book_task_scope';
    const writeName = 'book_apply_changes';
    const control = chatRecoveryCall(scopeName, { items: [{ operation: 'novel.resume', id: 'book' }] });
    const outOfScope = chatRecoveryCall(writeName, { body: 'unaccepted' });
    let networkRequests = 0;
    const { profile, requests } = await fixture(t, 'chat', (_body, res) => {
      networkRequests++;
      if (networkRequests === 1 && variant === 'first-timeout') return;
      if (networkRequests === 1 || variant === 'repeat-limit') {
        return sse(
          res,
          chat({ content: marker, tool_calls: [outOfScope] }),
          ...(variant === 'dropped' ? [] : [chat({}, 'length')]),
        );
      }
      if (networkRequests === 2) {
        if (variant === 'recovery-stalled') {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          chunk(res, chat({ role: 'assistant' }));
          return;
        }
        if (clarification) return sse(res, chat({ content: '你想继续哪一章？' }), chat({}, 'stop'));
        if (variant === 'duplicate-search')
          return sse(
            res,
            chat({
              tool_calls: [
                chatRecoveryCall('tool_search', { query: scopeName }),
                chatRecoveryCall('tool_search', { query: 'book_get_context' }, 1),
              ],
            }),
            chat({}, 'tool_calls'),
          );
        const calls =
          variant === 'outside'
            ? [outOfScope]
            : variant === 'multi'
              ? [control, chatRecoveryCall(writeName, { body: 'unaccepted' }, 1)]
              : variant === 'invalid-arguments'
                ? [chatRecoveryCall(scopeName, { notAnItem: true })]
                : [control];
        return sse(res, chat({ tool_calls: calls }), chat({}, 'tool_calls'));
      }
      if (networkRequests === 3 && (variant === 'register' || variant === 'first-timeout'))
        return sse(
          res,
          chat({
            tool_calls: [{ ...chatRecoveryCall(writeName, { body: 'accepted' }), id: 'final-write' }],
          }),
          chat({}, 'tool_calls'),
        );
      sse(res, chat({ content: '已处理。' }), chat({}, 'stop'));
    });
    let registered = false;
    let scopeCalls = 0;
    let writes = 0;
    const saved: string[] = [];
    const trace = collectDiagnostics();
    const cancel = new AbortController();
    const ctx = harnessFixture(trace, {
      signal: cancel.signal,
      session: {
        id: randomUUID(),
        ...(variant !== 'ordinary-directory' && { bookId: 'book' }),
        cwd: '.',
        label: 'fixture',
        updated: '',
      },
      async line(line) {
        saved.push(line.text);
      },
      ...(savedGoal && {
        continuation: {
          originalDirection: authorDirection,
          task: {
            chapterIds: ['chapter-one'],
            expectedChapters: 600,
            knownCatalog: ['chapter-one'],
            originalLine: 0,
            pendingReferences: [],
          },
        },
        history: {
          lines: [
            { role: 'user', text: authorDirection },
            { role: 'user', text: 'Which route did we choose?' },
            { role: 'assistant', text: previousPlan },
          ],
          checkpoint: { through: 1, source: 'model', summary: 'Retain the selected route.' },
          receipts: [
            {
              runId: randomUUID(),
              round: 1,
              callRef: 'previous-call',
              tool: 'book_apply_changes',
              outcome: 'ok',
              commitCount: 1,
              commits: [{ type: 'chapter', id: oldReceiptTarget, operation: 'write' }],
            },
          ],
          async save() {},
        },
      }),
      diagnostic(event, fields) {
        trace.report(event, fields);
        if (
          variant === 'cancelled' &&
          event === 'model.output_limit_recovery' &&
          fields?.recovery === 'evaluated'
        )
          cancel.abort();
      },
    });
    const run = runAgent(
      ctx,
      createProvider(profile, key, 'high', variant === 'first-timeout' ? 350 : 120_000, {
        headersMs: 1_000,
        firstPayloadMs: 400,
        idleMs: 400,
        totalMs: 2_000,
      }),
      '当前写作会话',
      [],
      prompt,
      [
        ...new SkillCatalog('skills').tools(),
        {
          name: scopeName,
          description: 'Fixture scope registration',
          schema: object({
            items: {
              type: 'array',
              items: object({ operation: { type: 'string' }, id: { type: 'string' } }),
            },
          }),
          async execute() {
            scopeCalls++;
            if (variant === 'denied') throw new DiagnosticFailure('invalid_options', '范围核对未通过');
            registered = true;
            return { targets: [{ operation: 'novel.resume', id: 'book' }] };
          },
        },
        {
          name: writeName,
          description: 'Fixture manuscript change',
          schema: object({ body: { type: 'string' } }),
          async execute(args) {
            writes++;
            assert.equal(registered, true);
            assert.equal(args.body, 'accepted');
            return { saved: true };
          },
        },
      ],
      {
        roundLimit: () => 10,
        budgetPurpose: () => 'standard',
        controlRecoveryStage: () => (registered ? undefined : 'pre_scope'),
      },
      { bootstrap: [writeName] },
    );
    const registeredAndWrote = variant === 'register' || variant === 'first-timeout';
    if (registeredAndWrote || clarification) await run;
    else if (variant === 'recovery-stalled') await assert.rejects(run, { diagnosticReason: 'timeout' });
    else if (variant === 'denied')
      await assert.rejects(run, {
        diagnosticReason: 'invalid_options',
        feedback: {
          id: 'runNarrowStopped',
          params: { reason: 'scopeRegistrationRefused', status: { text: '范围核对未通过' } },
        },
      });
    else await assert.rejects(run);
    const single = ['cancelled', 'dropped', 'ordinary-directory'].includes(variant);
    assert.equal(requests.length, single ? 1 : registeredAndWrote ? 4 : 2);
    assert.equal(scopeCalls, registeredAndWrote || variant === 'denied' ? 1 : 0);
    assert.equal(writes, registeredAndWrote ? 1 : 0);
    assert.deepEqual(trace.rejected, []);
    assert.doesNotMatch(JSON.stringify([requests, saved, trace.rows]), new RegExp(marker));
    const events = trace.rows.filter(({ event }) => event === 'model.output_limit_recovery');
    if (!single) {
      assert.deepEqual(
        requests[1].body.tools.map((tool: any) => tool.function.name).sort(),
        savedGoal ? [scopeName] : [scopeName, 'skill_load', 'skill_search', 'tool_search'],
      );
      assert.ok(requests[0].body.tools.some((tool: any) => tool.function.name === 'tool_search'));
      assert.ok(JSON.stringify(requests[1].body.messages).includes(prompt));
      if (variant === 'register') {
        const original = JSON.stringify(requests[0].body.messages);
        const retry = JSON.stringify(requests[1].body.messages);
        assert.ok(original.includes(oldReceiptTarget));
        assert.ok(!retry.includes(oldReceiptTarget));
        assert.ok(retry.includes(authorDirection));
        assert.ok(retry.includes(previousPlan));
        assert.ok(retry.includes('600'));
        assert.ok(requests[1].body.messages.at(-1).content.endsWith(prompt));
      }
      assert.ok(requests[1].body.max_tokens < requests[0].body.max_tokens);
      assert.equal(requests[1].body.model, requests[0].body.model);
      const retry = events.filter(({ fields }) => fields.recovery === 'dispatched');
      const dispatched = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
      assert.equal(retry.length, 1);
      assert.equal(retry[0].fields.recoveryStage, 'pre_scope');
      assert.equal(retry[0].fields.turn, dispatched[0].fields.turn);
      assert.equal(retry[0].fields.originalSpanId, dispatched[0].fields.spanId);
      assert.equal(retry[0].fields.spanId, dispatched[1].fields.spanId);
      assert.equal(dispatched[0].fields.purpose, 'standard');
      assert.equal(dispatched[1].fields.purpose, 'control-recovery');
      assert.equal(dispatched[1].fields.maxTokens, 2048);
      assert.equal(retry[0].fields.maxTokens, requests[1].body.max_tokens);
      assert.equal(retry[0].fields.originalMaxTokens, requests[0].body.max_tokens);
      if (variant === 'duplicate-search') {
        assert.ok(events.some(({ fields }) => fields.recovery === 'invalid_step'));
        assert.ok(!trace.rows.some(({ event }) => event === 'tool.started'));
      }
      if (variant === 'first-timeout') {
        const span = trace.rows.filter(({ fields }) => fields.spanId === retry[0].fields.originalSpanId);
        assert.ok(!span.some(({ event }) => event === 'model.http'));
        assert.equal(span.find(({ event }) => event === 'model.finished')?.fields.reason, 'timeout');
        assert.equal(retry[0].fields.reason, 'timeout');
      }
      if (variant === 'recovery-stalled') {
        const span = trace.rows.filter(({ fields }) => fields.spanId === retry[0].fields.spanId);
        assert.deepEqual(
          span.filter(({ event }) => event === 'model.http').map(({ fields }) => fields.httpStatus),
          [200],
        );
        assert.ok(span.some(({ event }) => event === 'model.first_event'));
        const terminal = span.find(({ event }) => event === 'model.finished')!.fields;
        assert.equal(terminal.reason, 'timeout');
        assert.equal(terminal.timeoutPhase, 'first_payload');
        assert.equal(terminal.payloadEvents, 0);
        assert.ok(!trace.rows.some(({ event }) => event === 'tool.started'));
      }
    } else {
      assert.ok(events.every(({ fields }) => fields.recovery !== 'dispatched'));
    }
    if (clarification) assert.deepEqual(saved, ['你想继续哪一章？']);
  });
}

const messagesEnd = (reason: string) => [
  { type: 'message_delta', delta: { stop_reason: reason } },
  { type: 'message_stop' },
];

test('a pre-scope continuation leaves the old outline reads out and explains an undeclared call', async (t) => {
  const marker = 'UNRELATED_OUTLINE_PAGE';
  let requestsSeen = 0;
  const { profile, requests } = await fixture(t, 'chat', (_body, res) => {
    const n = ++requestsSeen;
    if (n === 3) return sse(res, chat({}, 'length'));
    const candidate = chatRecoveryCall('book_get_context', { offset: n });
    return sse(res, chat({ tool_calls: [{ ...candidate, id: `read-${n}` }] }, 'tool_calls'));
  });
  const trace = collectDiagnostics();
  const run = harnessFixture(trace, {
    continuation: {
      originalDirection: 'Finish the whole outline and three chapters',
      task: {
        chapterIds: ['one', 'two', 'three'],
        originalLine: 0,
        knownCatalog: [],
        pendingReferences: [],
      },
    },
  });
  run.session.bookId = 'fixture-book';
  let reads = 0;
  let registrations = 0;
  await assert.rejects(
    runAgent(
      run,
      createProvider(profile, key),
      '',
      [],
      '继续',
      [
        {
          name: 'book_get_context',
          description: 'Read the saved outline',
          schema: object({ offset: { type: 'number' } }),
          async execute() {
            reads++;
            return {
              document: {
                type: 'outline',
                id: 'outline',
                revision: 'a'.repeat(64),
                body: marker,
                bodyLength: marker.length,
              },
              range: [0, marker.length],
              nextOffset: null,
              pageState: 'complete',
            };
          },
        },
        {
          name: 'book_task_scope',
          description: 'Register a candidate',
          schema: object({}),
          async execute() {
            registrations++;
            return {};
          },
        },
      ],
      { roundLimit: () => 10, budgetPurpose: () => undefined, controlRecoveryStage: () => 'pre_scope' },
    ),
    {
      diagnosticReason: 'output_limit',
      feedback: {
        id: 'runNarrowStopped',
        params: { reason: 'scopeReadBeforeRegistration', status: undefined },
      },
    },
  );
  assert.equal(requests.length, 4);
  assert.equal(reads, 2);
  assert.equal(registrations, 0);
  assert.deepEqual(
    requests[3].body.tools.map((row: any) => row.function.name),
    ['book_task_scope'],
  );
  assert.match(JSON.stringify(requests[2].body.messages), new RegExp(marker));
  assert.doesNotMatch(JSON.stringify(requests[3].body.messages), new RegExp(marker + '|read-[12]'));
  const dispatched = trace.rows.find(
    ({ event, fields }) => event === 'model.budget_dispatched' && fields.purpose === 'control-recovery',
  );
  const projected = trace.rows.find(
    ({ event, fields }) => event === 'context.projected' && fields.spanId === dispatched?.fields.spanId,
  );
  assert.equal(projected?.fields.preScopeCyclesOmitted, 2);
  assert.ok(
    trace.rows.some(
      ({ event, fields }) => event === 'tool.rejected' && fields.controlRejection === 'undeclared_read',
    ),
  );
  assert.doesNotMatch(JSON.stringify(trace.rows), new RegExp(marker));
  assert.deepEqual(trace.rejected, []);
  assert.ok(
    trace.rows.some(
      ({ event, fields }) => event === 'model.finished' && fields.stopSource === 'chat_length',
    ),
  );
  assert.ok(
    trace.rows.some(
      ({ event, fields }) =>
        event === 'model.output_limit_recovery' && fields.recovery === 'invalid_step',
    ),
  );
  assert.ok(
    !trace.rows.some(
      ({ event }) => event === 'workspace.document.committed' || event === 'writing.task_scope_result',
    ),
  );
});

for (const mode of [
  'legacy-shape',
  'nested-null-quote',
  'nested-verified-quote',
  'nested-unmatched-quote',
  'legacy-size',
  'selector',
  'denied',
  'invalid-json',
  'not-object',
  'other-goal',
  'explicit-reference',
] as const) {
  test(`saved whole-book recovery handles the scope candidate in the same round (${mode})`, async (t) => {
    const bookId = 'fixture-book';
    const privateMarker = 'SCOPE_ARGUMENT_MUST_STAY_PRIVATE';
    const item = { operation: 'novel.resume' as const, id: bookId, purpose: 'Continue the saved goal' };
    const originalDirection = 'Complete a long synthetic novel';
    const recovered = [
      'legacy-shape',
      'legacy-size',
      'selector',
      'nested-null-quote',
      'nested-verified-quote',
    ].includes(mode);
    const nested = mode.startsWith('nested-');
    const quote = '先前已经核对原有目标';
    const verificationReached = recovered || mode === 'denied';
    const selector = mode === 'selector' || mode === 'denied';
    const answerName = selector ? savedResumeToolName : 'book_task_scope';
    const argument =
      mode === 'selector'
        ? JSON.stringify({ redundant: privateMarker.repeat(30) })
        : mode === 'denied'
          ? '{}'
          : mode === 'legacy-shape'
            ? JSON.stringify({ item: { operation: item.operation, id: bookId } })
            : mode === 'legacy-size'
              ? JSON.stringify({ items: [{ ...item, purpose: privateMarker.repeat(30) }] })
              : nested
                ? JSON.stringify({
                    items: [
                      {
                        ...item,
                        sourceQuote:
                          mode === 'nested-null-quote'
                            ? null
                            : mode === 'nested-verified-quote'
                              ? quote
                              : '无对应的历史引用',
                      },
                    ],
                  })
                : mode === 'invalid-json'
                  ? '{"items":['
                  : mode === 'not-object'
                    ? '[]'
                    : mode === 'explicit-reference'
                      ? JSON.stringify({ sourceQuote: privateMarker.repeat(30), items: [item] })
                      : JSON.stringify({ item: { ...item, id: 'other-book' } });
    let requestCount = 0;
    const { profile, requests } = await fixture(t, 'chat', (_body, res) => {
      const n = ++requestCount;
      if (n === 1) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        chunk(res, chat({ reasoning_content: 'synthetic stream progress' }));
        return;
      }
      if (n === 2) {
        return sse(
          res,
          chat(
            {
              tool_calls: [
                { index: 0, id: 'resume-choice', function: { name: answerName, arguments: argument } },
              ],
            },
            'tool_calls',
          ),
        );
      }
      if (n === 3) {
        return sse(
          res,
          chat(
            {
              tool_calls: [
                {
                  ...chatRecoveryCall('check_book_scope', { allowed: mode !== 'denied' }),
                  id: 'verdict',
                },
              ],
            },
            'tool_calls',
          ),
        );
      }
      sse(res, chat({ content: 'Scope registered.' }, 'stop'));
    });
    const trace = collectDiagnostics();
    const run = harnessFixture(trace, {
      authorLine: 2,
      continuation: {
        originalDirection,
        task: {
          chapterIds: ['one'],
          expectedChapters: 600,
          originalLine: 0,
          knownCatalog: ['one'],
          pendingReferences: [],
        },
      },
      history: {
        lines: [
          { role: 'user', text: originalDirection },
          { role: 'assistant', text: quote },
        ],
        receipts: [],
        async save() {},
      },
    });
    run.session.bookId = bookId;
    const provider = createProvider(profile, key, 'high', 350, {
      headersMs: 1_000,
      firstPayloadMs: 1_000,
      idleMs: 1_000,
      totalMs: 2_000,
    });
    const scope = new BookTaskScope(run, '继续', provider);
    const result = runAgent(
      run,
      provider,
      '',
      [],
      '继续',
      [scope.tool(async () => [])],
      {
        roundLimit: () => 10,
        budgetPurpose: () => 'standard',
        controlRecoveryStage: () => (scope.whole ? 'before_guide' : 'pre_scope'),
      },
      {
        savedResume: { item, total: 600, registered: 1, done: 0, competingLocalWork: false },
      },
    );
    if (recovered) await result;
    else
      await assert.rejects(result, {
        diagnosticReason:
          mode === 'denied' || mode === 'nested-unmatched-quote' ? 'invalid_options' : 'timeout',
      });
    assert.equal(requests.length, recovered ? 4 : mode === 'denied' ? 3 : 2);
    assert.deepEqual(
      requests[1].body.tools.map((tool: any) => tool.function.name),
      ['book_task_scope', savedResumeToolName],
    );
    assert.equal(scope.whole?.operation, recovered ? 'novel.resume' : undefined);
    assert.equal(scope.whole?.purpose, recovered ? item.purpose : undefined);
    const events = trace.rows.map(({ event, fields }) => ({ event, ...fields }));
    const terminals = events.filter(({ event }) => event === 'model.finished');
    assert.equal(terminals[0].reason, 'timeout');
    assert.equal(terminals[0].failureStage, 'stream');
    assert.equal(terminals[1].outcome, 'ok');
    const scopeResult = events.find(({ event }) => event === 'writing.task_scope_result');
    assert.equal(
      scopeResult?.decision,
      recovered
        ? 'registered'
        : mode === 'denied'
          ? 'verifier_denied'
          : mode === 'nested-unmatched-quote'
            ? 'quote_no_match'
            : undefined,
    );
    if (verificationReached) {
      const verification = JSON.parse(requests[2].body.messages.at(-1).content);
      assert.equal(verification.savedWholeGoal.chapterCount, 600);
      assert.equal(verification.candidates[0].purpose, item.purpose);
      if (mode === 'nested-verified-quote') assert.equal(verification.referencedAssistant, quote);
    }
    if (recovered) {
      const messages = requests[3].body.messages;
      assert.ok(messages.some((entry: any) => entry.tool_calls?.[0]?.id === 'resume-choice'));
      assert.ok(messages.some((entry: any) => entry.tool_call_id === 'resume-choice'));
    }
    const cause = {
      'legacy-shape': 'argument_schema',
      'nested-null-quote': 'argument_schema',
      'nested-verified-quote': 'argument_schema',
      'nested-unmatched-quote': 'argument_schema',
      'legacy-size': 'argument_budget',
      'invalid-json': 'invalid_json',
      'not-object': 'not_object',
      'other-goal': 'argument_schema',
      'explicit-reference': 'argument_budget',
      selector: undefined,
      denied: undefined,
    }[mode];
    const decision = events.find(
      ({ event }) => event === (recovered || nested ? 'tool.arguments_repaired' : 'tool.rejected'),
    );
    assert.equal(decision?.controlRejection, cause);
    if (nested) assert.equal(decision?.repairKind, 'source_quote_location');
    if (decision)
      assert.equal(decision.argumentTokenEstimate, Math.ceil(Buffer.byteLength(argument) / 2));
    assert.doesNotMatch(JSON.stringify(events), new RegExp(privateMarker));
    assert.deepEqual(trace.rejected, []);
  });
}

test('repeating a known discovery during control recovery does not advance the Run', async (t) => {
  let requests = 0;
  const { profile, requests: wire } = await fixture(t, 'chat', (_body, res) => {
    const n = ++requests;
    if (n === 2) return sse(res, chat({}, 'length'));
    return sse(
      res,
      chat({ tool_calls: [chatRecoveryCall('skill_search', { query: 'generate-novel' })] }),
      chat({}, 'tool_calls'),
    );
  });
  const trace = collectDiagnostics();
  await assert.rejects(
    runAgent(
      harnessFixture(trace, {
        session: { id: randomUUID(), bookId: 'book', cwd: '.', label: 'fixture', updated: '' },
      }),
      createProvider(profile, key),
      '当前写作会话',
      [],
      '继续',
      new SkillCatalog('skills').tools(),
      {
        roundLimit: () => 10,
        budgetPurpose: () => 'standard',
        controlRecoveryStage: () => 'pre_scope',
      },
    ),
    { diagnosticReason: 'output_limit' },
  );
  assert.equal(wire.length, 3);
  const recovery = trace.rows.filter(({ event }) => event === 'model.output_limit_recovery');
  assert.deepEqual(
    recovery.map(({ fields }) => fields.recovery),
    ['evaluated', 'dispatched', 'no_progress'],
  );
  assert.ok(recovery.every(({ fields }) => fields.recoveryStage === 'pre_scope'));
  assert.deepEqual(trace.rejected, []);
});
const messagesTool = (index: number, name: string, input: unknown) => [
  {
    type: 'content_block_start',
    index,
    content_block: { type: 'tool_use', id: 'call-' + index, name, input },
  },
  { type: 'content_block_stop', index },
];
const recoveryText = (text: string) => [
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  { type: 'content_block_stop', index: 0 },
];

for (const variant of [
  'missing-guide',
  'pending-guide',
  'already-dispatched',
  'timeout-after-dispatch',
] as const) {
  test(`guide recovery preserves the full first whole-book handoff (${variant})`, async (t) => {
    const trace = collectDiagnostics();
    const catalog = new SkillCatalog('skills');
    const guide = await catalog.load('generate-novel');
    const marker = 'TRUNCATED_GUIDE_PRIVATE';
    let applied = false;
    let activated = false;
    let requests = 0;
    const { profile, requests: wire } = await fixture(t, 'messages', (_body, res) => {
      requests++;
      if (variant === 'timeout-after-dispatch' && requests === 2) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const value of recoveryText(marker)) chunk(res, value);
        return;
      }
      const length =
        (variant === 'missing-guide' && requests === 1) ||
        (variant === 'already-dispatched' && requests === 2);
      if (length)
        return sse(
          res,
          ...recoveryText(marker),
          ...messagesTool(1, 'book_get_context', { novelGoal: { action: 'resume' } }),
          ...messagesEnd('max_tokens'),
        );
      const load = variant === 'missing-guide' ? requests === 2 : requests === 1;
      if (load)
        return sse(
          res,
          ...messagesTool(0, 'skill_load', { name: 'generate-novel' }),
          ...messagesEnd('tool_use'),
        );
      if (requests === 3)
        return sse(
          res,
          ...messagesTool(1, 'book_get_context', { novelGoal: { action: 'resume' } }),
          ...messagesEnd('tool_use'),
        );
      sse(res, ...recoveryText('已核对。'), ...messagesEnd('end_turn'));
    });
    const provider = createProvider(
      profile,
      key,
      'high',
      variant === 'timeout-after-dispatch' ? 750 : undefined,
    );
    provider.capabilities = { contextWindow: 1_048_576, maxOutputTokens: 80_000, source: 'provider' };
    const providerTurn = provider.turn.bind(provider);
    let pendingFixture = variant === 'pending-guide';
    let pendingRequest: ModelRequest | undefined;
    t.mock.method(provider, 'turn', async (request: ModelRequest) => {
      if (pendingFixture && request.budgetBasis === 'first-whole-skill') {
        pendingFixture = false;
        pendingRequest = request;
        assert.equal(applied, false);
        throw new ProviderOutputLimit();
      }
      return providerTurn(request);
    });
    await runAgent(
      harnessFixture(trace, {
        session: { id: randomUUID(), bookId: 'book', cwd: '.', label: 'fixture', updated: '' },
      }),
      provider,
      '当前写作会话',
      [],
      '继续',
      [
        ...catalog.tools((name) => {
          if (name === 'generate-novel') applied = true;
        }),
        {
          name: 'book_get_context',
          description: 'Fixture activation',
          schema: object({ novelGoal: object({ action: { type: 'string' } }) }),
          async execute() {
            assert.ok(applied);
            activated = true;
            return { chapterIds: ['two'], total: 1, complete: true };
          },
        },
      ],
      {
        roundLimit: () => 10,
        qualifiesForWholeGuideBudget: () => true,
        budgetPurpose: () => (applied ? 'long-writing' : 'standard'),
        controlRecoveryStage: () => (applied ? undefined : 'before_guide'),
        canRecoverWholeBookTimeout: () => applied,
        async narrowedWritingStep() {
          if (!applied) return undefined;
          return {
            complete: activated,
            canAdvance: !activated,
            instructions: '核对原整书目标',
            status: '待核对',
            toolNames: activated ? [] : ['book_get_context'],
            accepts: (name) => name === 'book_get_context',
          };
        },
      },
      { bootstrap: ['book_get_context'] },
    );
    assert.equal(applied, true);
    assert.equal(activated, true);
    assert.equal(requests, 4);
    const recovery = trace.rows.filter(
      ({ event, fields }) =>
        event ===
          (variant === 'timeout-after-dispatch'
            ? 'model.whole_book_timeout_recovery'
            : 'model.output_limit_recovery') && fields.recovery === 'dispatched',
    );
    assert.equal(recovery.length, 1);
    assert.equal(
      recovery[0].fields.recoveryStage,
      variant === 'timeout-after-dispatch'
        ? undefined
        : variant === 'already-dispatched'
          ? 'scoped_step'
          : 'before_guide',
    );
    if (variant === 'missing-guide') {
      assert.deepEqual(wire[1].body.tools.map((tool: any) => tool.name).sort(), [
        'skill_load',
        'skill_search',
      ]);
      assert.ok(wire[1].body.max_tokens < wire[0].body.max_tokens);
    }
    const delivery = trace.rows.filter(({ event }) => event === 'skill.applied');
    const budget = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
    const first = budget.findIndex(({ fields }) => fields.budgetBasis === 'first-whole-skill');
    assert.equal(delivery.length, 1);
    assert.ok(first >= 0);
    assert.equal(delivery[0].fields.spanId, budget[first].fields.spanId);
    assert.equal(wire[first].body.max_tokens, 65_536);
    const skillTurn = wire[first].body.messages.flatMap((message: any) => message.content);
    assert.ok(skillTurn.some((item: any) => item.type === 'tool_use' && item.name === 'skill_load'));
    const result = skillTurn.find((item: any) => item.type === 'tool_result');
    assert.ok(result);
    assert.deepEqual(JSON.parse(result.content).value, {
      name: 'generate-novel',
      instructions: guide,
    });
    if (variant === 'already-dispatched' || variant === 'timeout-after-dispatch') {
      assert.equal(
        wire[first + 1].body.max_tokens,
        variant === 'timeout-after-dispatch' ? 4_096 : 65_536,
      );
      const retryMessages = wire[first + 1].body.messages.flatMap((message: any) => message.content);
      assert.deepEqual(
        retryMessages.find((item: any) => item.type === 'tool_result'),
        result,
      );
    }
    if (variant === 'pending-guide') {
      assert.ok(pendingRequest);
      assert.equal(recovery[0].fields.originalSpanId, pendingRequest.spanId);
      assert.equal(recovery[0].fields.spanId, delivery[0].fields.spanId);
    }
    assert.doesNotMatch(JSON.stringify([wire, trace.rows]), new RegExp(marker));
    assert.deepEqual(trace.rejected, []);
  });
}

for (const first of ['invalid-json', 'length'] as const) {
  test(`bootstrapping shares the single Messages allowance with ${first}`, async (t) => {
    let count = 0;
    const { profile, requests } = await fixture(t, 'messages', (_body, res) => {
      const invalid = ++count === 1 ? first === 'invalid-json' : first === 'length';
      return invalid ? malformedMessagesBatch(res, false) : sse(res, ...messagesEnd('max_tokens'));
    });
    const trace = collectDiagnostics();
    let calls = 0;
    await assert.rejects(
      runAgent(
        harnessFixture(trace, {
          session: { id: randomUUID(), bookId: 'book', cwd: '.', label: 'fixture', updated: '' },
        }),
        createProvider(profile, key),
        '当前写作会话',
        [],
        '继续',
        [
          {
            name: 'book_task_scope',
            description: 'Fixture scope',
            schema: object({}, []),
            async execute() {
              calls++;
              return {};
            },
          },
        ],
        {
          roundLimit: () => 10,
          budgetPurpose: () => undefined,
          controlRecoveryStage: () => 'pre_scope',
        },
      ),
    );
    assert.equal(requests.length, 2);
    assert.equal(calls, 0);
    assert.deepEqual(trace.rejected, []);
  });
}

for (const variant of [
  'success',
  'second-limit',
  'later-limit',
  'complete-summary-limit',
  'no-safe-step',
  'input-blocked',
  'cancelled',
  'late-cancel',
  'json-then-limit',
  'limit-then-json',
  'large-argument',
  'multi-action',
  'outside-plan',
  'no-progress',
] as const) {
  test('a Messages output limit has bounded and safe recovery (' + variant + ')', async (t) => {
    const trace = collectDiagnostics();
    const bodies: { system: string; messages: unknown[]; max_tokens: number }[] = [];
    const cancel = new AbortController();
    const provider = createProvider(
      {
        id: 'fixture',
        name: 'fixture',
        protocol: 'messages',
        model: 'fixture',
        baseUrl: 'http://127.0.0.1:1',
      },
      key,
    );
    const sensitive = 'SENSITIVE_PARTIAL_RESPONSE';
    const name = variant === 'no-progress' ? 'book_apply_changes' : 'book_get_context';
    const limit = () =>
      eventResponse([
        ...recoveryText(sensitive),
        ...messagesTool(1, name, { target: sensitive }),
        ...messagesEnd('max_tokens'),
      ]);
    const bad = () =>
      eventResponse([
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'bad-call', name, input: {} },
        },
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: '{"target":' },
        },
        { type: 'content_block_stop', index: 0 },
        ...messagesEnd('tool_use'),
      ]);
    t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      if (bodies.length === 1) return variant === 'json-then-limit' ? bad() : limit();
      if (bodies.length === 2) {
        if (variant === 'limit-then-json') return bad();
        if (variant === 'second-limit' || variant === 'json-then-limit') return limit();
        const target =
          variant === 'large-argument' ? 'ok'.repeat(1300) : variant === 'outside-plan' ? 'wrong' : 'ok';
        return eventResponse([
          ...messagesTool(0, name, { target }),
          ...(variant === 'multi-action' ? messagesTool(1, name, { target: 'ok' }) : []),
          ...messagesEnd('tool_use'),
        ]);
      }
      return variant === 'later-limit' || variant === 'complete-summary-limit'
        ? limit()
        : eventResponse([...recoveryText('已核对证据。'), ...messagesEnd('end_turn')]);
    });
    let executions = 0;
    let resets = 0;
    const saved: string[] = [];
    const system = 'fixture system';
    const prompt = 'fixture prompt';
    const tool = {
      name,
      description: 'fixture',
      schema: object({ target: { type: 'string' } }),
      execute: async () => {
        executions++;
        return { revision: 'fixture-v1' };
      },
    };
    if (variant === 'input-blocked')
      provider.inputTokenBudget = inputEstimate(system, [{ role: 'user', text: prompt }], [tool]) + 10;
    const ctx = harnessFixture(trace, {
      signal: cancel.signal,
      session: { id: randomUUID(), bookId: 'book', cwd: '.', label: 'fixture', updated: '' },
      async line(line) {
        saved.push(line.text);
      },
      resetText() {
        resets++;
      },
      diagnostic(event, fields) {
        trace.report(event, fields);
        if (
          variant === 'late-cancel' &&
          event === 'model.output_limit_recovery' &&
          fields?.recovery === 'dispatched'
        )
          cancel.abort();
      },
    });
    const operation = runAgent(ctx, provider, system, [], prompt, [tool], {
      roundLimit: () => 200,
      budgetPurpose: () => undefined,
      async narrowedWritingStep() {
        if (variant === 'cancelled') cancel.abort();
        return {
          canAdvance: variant !== 'no-safe-step',
          complete: (variant === 'success' || variant === 'complete-summary-limit') && executions === 1,
          instructions: '核对指定资料',
          status: '尚留指定动作',
          accepts: (toolName, a) =>
            toolName === name && (a.target === 'ok' || variant === 'large-argument'),
        };
      },
    });
    if (variant === 'success' || variant === 'complete-summary-limit') {
      const history = await operation;
      if (variant === 'complete-summary-limit') {
        assert.equal(history.at(-1)?.role, 'tool');
        assert.ok(
          trace.rows.some(
            ({ event, fields }) =>
              event === 'model.output_limit_recovery' &&
              fields.recovery === 'completed' &&
              fields.reason === 'output_limit',
          ),
        );
        assert.deepEqual(saved, ['运行 book_get_context', 'book_get_context · 已完成']);
      }
    } else await assert.rejects(operation);
    const onlyFirst = ['no-safe-step', 'input-blocked', 'cancelled'].includes(variant);
    assert.equal(
      bodies.length,
      onlyFirst
        ? 1
        : variant === 'later-limit'
          ? 4
          : ['success', 'complete-summary-limit'].includes(variant)
            ? 3
            : 2,
    );
    assert.equal(
      executions,
      ['success', 'later-limit', 'complete-summary-limit', 'no-progress'].includes(variant) ? 1 : 0,
    );
    assert.ok(resets >= 1);
    assert.doesNotMatch(JSON.stringify([bodies, saved, trace.rows]), /SENSITIVE_PARTIAL_RESPONSE/);
    assert.ok(bodies.every((b) => b.max_tokens === 8_192));
    assert.deepEqual(trace.rejected, []);
    const events = trace.rows.filter((row) => row.event === 'model.output_limit_recovery');
    const replanned = !onlyFirst && variant !== 'json-then-limit';
    assert.equal(
      events.filter((row) => row.fields.recovery === 'dispatched').length,
      !replanned ? 0 : variant === 'later-limit' ? 2 : 1,
    );
    if (variant === 'later-limit') {
      assert.match(bodies[3].system, /只输出该动作必需的工具参数/);
      assert.notEqual(bodies[3].system, bodies[2].system);
    }
    if (replanned) {
      assert.match(bodies[1].system, /逐项续接/);
      const start = trace.rows.filter((row) => row.event === 'model.budget_dispatched');
      const retry = events.find((e) => e.fields.recovery === 'dispatched')!;
      assert.equal(retry.fields.spanId, start[1].fields.spanId);
      assert.equal(retry.fields.originalSpanId, start[0].fields.spanId);
      assert.equal(start[1].fields.turn, start[0].fields.turn);
    }
  });
}

for (const protocol of ['chat', 'messages', 'responses'] as const) {
  test(`${protocol} recovers a smaller step and a later output stop in the same Run`, async (t) => {
    const name = 'book_get_context';
    const marker = 'TRUNCATED_TOOL_PRIVATE_MARKER';
    const executed: string[] = [];
    const saved: string[] = [];
    let request = 0;
    const { profile, requests } = await fixture(t, protocol, (_body, res) => {
      const n = ++request;
      const limited = n === 1 || n === 2 || n === 4;
      const done = n === 6;
      const target = limited ? marker : n === 3 ? 'first' : 'second';
      const args = { target };
      if (protocol === 'chat') {
        const outcome = done
          ? chat({ content: '核对完成。' })
          : chat({
              ...(limited && { content: marker }),
              tool_calls: [
                { index: 0, id: 'fixture-' + n, function: { name, arguments: JSON.stringify(args) } },
              ],
            });
        return sse(res, outcome, chat({}, limited ? 'length' : done ? 'stop' : 'tool_calls'));
      }
      if (protocol === 'messages') {
        const outcome = done ? recoveryText('核对完成。') : messagesTool(n, name, args);
        return sse(
          res,
          ...outcome,
          ...messagesEnd(limited ? 'max_tokens' : done ? 'end_turn' : 'tool_use'),
        );
      }
      const item = {
        type: 'function_call',
        call_id: 'fixture-' + n,
        name,
        arguments: JSON.stringify(args),
      };
      if (limited)
        return sse(
          res,
          { type: 'response.output_item.done', output_index: 0, item },
          {
            type: 'response.incomplete',
            response: { incomplete_details: { reason: 'max_output_tokens' } },
          },
        );
      return sse(res, ...(done ? [{ type: 'response.output_text.delta', delta: '核对完成。' }] : []), {
        type: 'response.completed',
        response: { output: done ? [] : [item] },
      });
    });
    const trace = collectDiagnostics();
    const run = harnessFixture(trace, {
      async line(line) {
        saved.push(line.text);
      },
    });
    run.session.bookId = 'fixture-book';
    await runAgent(
      run,
      createProvider(profile, key),
      '',
      [],
      '检查目前范围内的两项资料。',
      [
        {
          name,
          description: 'fixture',
          schema: object({ target: { type: 'string' } }),
          async execute({ target }) {
            executed.push(target);
            return { revision: 'revision-' + target };
          },
        },
      ],
      {
        roundLimit: () => 200,
        budgetPurpose: () => undefined,
        async narrowedWritingStep() {
          const complete = executed.length === 2;
          const target = executed.length ? 'second' : 'first';
          return {
            complete,
            canAdvance: !complete,
            status: '核对当前资料',
            instructions: '核对当前资料或索引。',
            accepts: (tool, args) => tool === name && [target, 'index'].includes(String(args.target)),
            narrower: () => ({
              complete: false,
              canAdvance: true,
              status: '核对当前资料',
              instructions: '只读取指定的 ' + target,
              accepts: (tool, args) => tool === name && args.target === target,
            }),
          };
        },
      },
    );
    assert.equal(requests.length, 6);
    assert.deepEqual(executed, ['first', 'second']);
    assert.doesNotMatch(JSON.stringify([requests, saved, trace.rows]), new RegExp(marker));
    assert.deepEqual(trace.rejected, []);
    const dispatched = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
    assert.deepEqual(
      dispatched.map(({ fields }) => fields.turn),
      [1, 1, 2, 3, 3, 4],
    );
    const stopSource = {
      chat: 'chat_length',
      messages: 'messages_max_tokens',
      responses: 'responses_max_output_tokens',
    }[protocol];
    assert.deepEqual(
      trace.rows
        .filter(({ event, fields }) => event === 'model.finished' && fields.providerStop)
        .map(({ fields }) => [fields.protocol, fields.stopSource]),
      Array.from({ length: 3 }, () => [protocol, stopSource]),
    );
    const recovery = trace.rows.filter(
      ({ event, fields }) => event === 'model.output_limit_recovery' && fields.recovery === 'dispatched',
    );
    assert.deepEqual(
      recovery.map(({ fields }) => [fields.originalSpanId, fields.spanId]),
      [0, 1, 3].map((start) => [dispatched[start].fields.spanId, dispatched[start + 1].fields.spanId]),
    );
  });
}

const timeoutProfile: ModelProfile = {
  id: 'timeout-profile',
  name: 'fixture',
  protocol: 'chat',
  model: 'fixture',
  baseUrl: 'https://fixture.invalid/v1',
};

for (const mode of ['late-success', 'total-timeout', 'cancelled', 'connection-chain'] as const) {
  test(`a regular whole-book request has one 600-second absolute deadline (${mode})`, async (t) => {
    let now = 0;
    t.mock.method(performance, 'now', () => now);
    const total = new AbortController();
    const deadlines: number[] = [];
    t.mock.method(AbortSignal, 'timeout', (ms: number) => {
      deadlines.push(ms);
      return total.signal;
    });
    const opened = Promise.withResolvers<void>();
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    let sink!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        sink = controller;
      },
    });
    const push = (text: string) => sink.enqueue(new TextEncoder().encode(text));
    const event = (value: unknown) => push(`data: ${JSON.stringify(value)}\n\n`);
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
      if (++calls === 1 && mode === 'connection-chain') {
        now = 100_000;
        throw new TypeError('fixture disconnect', { cause: { code: 'UND_ERR_SOCKET' } });
      }
      opened.resolve();
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    });
    const cancel = new AbortController();
    const trace = collectDiagnostics();
    const request = createProvider(timeoutProfile, key).turn({
      system: '',
      history: [{ role: 'user', text: 'fixture' }],
      tools: [],
      budgetPurpose: 'long-writing',
      wholeBookTurn: true,
      signal: cancel.signal,
      diagnostic: trace.report,
      dispatchBudget: new ModelDispatchBudget(),
      beforeConnectionRetry() {
        now = 500_000;
      },
      onText(text) {
        if (text === 'one') first.resolve();
        if (text === 'two') second.resolve();
      },
    });
    // Attach both terminal handlers before opening the controlled response.
    const settled = request.then(
      (answer) => ({ answer }),
      (error: unknown) => ({ error }),
    );
    await opened.promise;
    now = mode === 'connection-chain' ? 500_010 : 120_001;
    event(chat({ content: 'one' }));
    await first.promise;
    now = 599_999;
    push(': heartbeat\n\n');
    event(chat({ content: 'two' }));
    await second.promise;
    assert.deepEqual(deadlines, [600_000]);
    if (mode === 'cancelled') {
      cancel.abort();
      assert.deepEqual(await settled, { error: cancel.signal.reason });
    } else if (mode === 'late-success') {
      event(chat({}, 'stop'));
      push('data: [DONE]\n\n');
      sink.close();
      assert.equal((await request).text, 'onetwo');
    } else {
      now = 600_000;
      if (mode === 'total-timeout') total.abort();
      // In the replay case also check the absolute clock when the scheduler has not fired yet.
      else {
        event(chat({}, 'stop'));
        push('data: [DONE]\n\n');
        sink.close();
      }
      const outcome = await settled;
      assert.ok('error' in outcome);
      assert.ok(
        outcome.error instanceof
          (mode === 'total-timeout' ? ProviderWholeBookDeadline : ProviderConnectionRetryDeadline),
      );
      if (outcome.error instanceof ProviderWholeBookDeadline)
        assert.equal(outcome.error.successfulSse, true);
    }
    const budgets = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
    assert.deepEqual(
      budgets.map(({ fields }) => [fields.purpose, fields.totalTimeoutMs]),
      Array.from({ length: calls }, () => ['long-writing', 600_000]),
    );
    const terminal = trace.rows.filter(({ event }) => event === 'model.finished').at(-1)?.fields;
    assert.equal(terminal?.spanId, budgets.at(-1)?.fields.spanId);
    assert.equal(
      terminal?.reason,
      mode === 'late-success' ? undefined : mode === 'cancelled' ? 'cancelled' : 'timeout',
    );
    assert.equal(
      terminal?.timeoutPhase,
      mode === 'total-timeout' || mode === 'connection-chain' ? 'total' : undefined,
    );
    assert.deepEqual(trace.rejected, []);
  });
}

test('the whole-book total does not replace other model deadline policies', async (t) => {
  const { profile } = await fixture(t, 'chat', (_body, res) => sse(res, chat({}, 'stop')));
  const trace = collectDiagnostics();
  const provider = createProvider(profile, key);
  for (const flags of [
    { budgetPurpose: 'standard' },
    { budgetPurpose: 'long-writing' },
    { budgetPurpose: 'scope-verification' },
    { budgetPurpose: 'long-writing', chapterDraftStream: true },
    { budgetPurpose: 'control-recovery', controlRecovery: true },
    { budgetPurpose: 'scoped-recovery', controlRecovery: true },
    { budgetPurpose: 'long-writing', wholeBookTurn: true, budgetBasis: 'first-whole-skill' },
  ] satisfies Partial<ModelRequest>[]) {
    await provider.turn({ ...ctx(), tools: [], diagnostic: trace.report, ...flags });
  }
  assert.deepEqual(
    trace.rows
      .filter(({ event }) => event === 'model.budget_dispatched')
      .map(({ fields }) => fields.totalTimeoutMs),
    [120_000, 120_000, 120_000, 300_000, 240_000, 240_000, 600_000],
  );
});

test('a regular whole-book SSE round reaches the local total timeout after a saved batch', async (t) => {
  let sent = 0;
  const { profile, requests } = await fixture(t, 'chat', (_body, res) => {
    if (++sent === 1) return sse(res, chat({ tool_calls: savedBookBatch }, 'tool_calls'));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    chunk(res, chat({ tool_calls: [partialBookCall] }));
  });
  const trace = collectDiagnostics();
  const run = harnessFixture(trace);
  run.session.bookId = 'fixture-book';
  const committed: string[] = [];
  await assert.rejects(
    runAgent(
      run,
      createProvider({ ...profile, model: 'fixture' }, key, 'high', 400),
      '',
      [],
      'fixture',
      [bookBatchTool(committed)],
    ),
    { diagnosticReason: 'timeout' },
  );
  assert.deepEqual(committed, ['outline', 'chapter-one']);
  assert.equal(requests.length, 2);
  const terminal = trace.rows.find(
    ({ event, fields }) => event === 'model.finished' && fields.reason === 'timeout',
  );
  assert.equal(terminal?.fields.httpStatus, 200);
  assert.equal(terminal?.fields.failureStage, 'stream');
});

const savedBookBatch = [
  { index: 0, id: 'save-book-batch', function: { name: 'book_apply_changes', arguments: '{}' } },
];
const partialBookCall = {
  index: 0,
  id: 'discard-book-batch',
  function: { name: 'book_apply_changes', arguments: '{"unfinished":' },
};
const bookBatchTool = (committed: string[]) => ({
  name: 'book_apply_changes',
  description: 'Fixture outline and catalog commit',
  schema: object({}),
  async execute() {
    assert.deepEqual(committed, []);
    committed.push('outline', 'chapter-one');
    return { committed: committed.slice() };
  },
});

for (const mode of [
  'advance',
  'already-done',
  'inactive',
  'no-scope',
  'no-guide',
  'conflict',
  'stalled',
  'no-progress',
  'cancel',
  'spent',
] as const) {
  test(`a locally timed-out whole-book round resumes only when eligible (${mode})`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'fw-whole-timeout-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const workspace = new WorkspaceService({ libraryRoot: root });
    await workspace.init();
    const { id: bookId } = await workspace.createBook({
      title: 'Timeout fixture',
      summary: 'A lighthouse',
      style: 'Plain',
    });
    const outline = await workspace.readDocument(bookId, { type: 'outline', id: 'outline' });
    const readCall = {
      index: 0,
      id: 'ready-next',
      function: {
        name: 'book_get_context',
        arguments: mode === 'inactive' ? '{"activate":true}' : '{}',
      },
    };
    const cancel = new AbortController();
    let sent = 0;
    const { profile, requests } = await fixture(t, 'chat', (_body, res) => {
      const round = ++sent;
      if (round === 1) return sse(res, chat({ tool_calls: savedBookBatch }, 'tool_calls'));
      if (round === 2 || (round === 3 && mode === 'stalled')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        chunk(res, chat({ content: 'Discard this unfinished preview', tool_calls: [partialBookCall] }));
        return;
      }
      if (round === 3) return sse(res, chat({ tool_calls: [readCall] }, 'tool_calls'));
      return sse(res, chat({ content: 'Done' }, 'stop'));
    });
    const trace = collectDiagnostics();
    let reset = 0;
    const run = harnessFixture(trace, {
      signal: cancel.signal,
      resetText() {
        reset++;
      },
    });
    run.session.bookId = bookId;
    const provider = createProvider({ ...profile, model: 'fixture' }, key, 'high', 750, {
      headersMs: 1_100,
      firstPayloadMs: 1_100,
      idleMs: 120,
      totalMs: 1_500,
    });
    let planned = 0;
    let executions = 0;
    let saved = 0;
    if (mode === 'spent') {
      const send = provider.turn.bind(provider);
      provider.turn = (request) => {
        if (sent === 1) for (let i = 0; i < 5; i++) request.dispatchBudget?.recordDispatch();
        return send(request);
      };
    }
    const result = runAgent(
      run,
      provider,
      '',
      [],
      'fixture',
      [
        {
          ...bookBatchTool([]),
          async execute(_args, context) {
            assert.equal(++saved, 1);
            const wrote = await workspace.writeChanges(
              bookId,
              [
                { ...outline, expect: outline.revision, body: 'Saved outline' },
                {
                  type: 'chapter',
                  id: 'one',
                  expect: null,
                  fields: { title: 'First', order: 1 },
                  body: '',
                },
              ],
              context.signal,
              [],
              context.diagnostic,
            );
            assert.equal(wrote.error, undefined);
            return wrote;
          },
        },
        {
          name: 'book_get_context',
          description: 'Verify the next independent step',
          schema: object({ activate: { type: 'boolean' } }, []),
          async execute(args) {
            assert.equal(args.activate, mode === 'inactive' ? true : undefined);
            executions++;
            return mode === 'no-progress' ? {} : { next: 'two' };
          },
        },
      ],
      {
        roundLimit: () => 10,
        budgetPurpose: () => (mode === 'no-guide' ? 'standard' : 'long-writing'),
        qualifiesForWholeGuideBudget: () => true,
        canRecoverWholeBookTimeout: () => mode !== 'no-guide' && mode !== 'no-scope',
        async narrowedWritingStep() {
          planned++;
          const view = await workspace.readAll(bookId);
          assert.equal(
            view.documents.find((doc) => doc.type === 'outline')?.body.trim(),
            'Saved outline',
          );
          assert.equal(view.documents.find((doc) => doc.type === 'chapter')?.body.trim(), '');
          if (mode === 'cancel') cancel.abort();
          if (mode === 'conflict') return undefined;
          const complete = mode === 'already-done' || executions > 0;
          return {
            status: 'Known fixture state',
            instructions: 'Only check the next step',
            complete,
            canAdvance: !complete,
            toolNames: complete ? [] : ['book_get_context'],
            accepts: (name, args) =>
              name === 'book_get_context' && args.activate === (mode === 'inactive' ? true : undefined),
          };
        },
      },
    );
    const advanced = mode === 'advance' || mode === 'inactive';
    if (advanced || mode === 'already-done') await result;
    else if (mode === 'cancel') await assert.rejects(result, { name: 'AbortError' });
    else await assert.rejects(result, { diagnosticReason: 'timeout' });
    assert.equal(executions, advanced || mode === 'no-progress' ? 1 : 0);
    assert.equal(requests.length, advanced ? 4 : mode === 'stalled' || mode === 'no-progress' ? 3 : 2);
    assert.equal(saved, 1);
    assert.equal(planned > 0, mode !== 'no-guide' && mode !== 'no-scope');
    const terminal = trace.rows.find(
      ({ event, fields }) =>
        event === 'model.finished' && fields.turn === 2 && fields.reason === 'timeout',
    );
    assert.equal(terminal?.fields.successfulSse, mode === 'no-guide' ? undefined : true);
    assert.equal(terminal?.fields.timeoutPhase, mode === 'no-guide' ? undefined : 'total');
    const events = trace.rows.filter(({ event }) => event === 'model.whole_book_timeout_recovery');
    const recovery = events.find(({ fields }) => fields.recovery === 'dispatched');
    if (requests.length > 2) {
      assert.equal(recovery?.fields.originalSpanId, terminal?.fields.spanId);
      assert.equal(recovery?.fields.turn, 2);
      const budget = trace.rows.find(
        ({ event, fields }) =>
          event === 'model.budget_dispatched' && fields.spanId === recovery?.fields.spanId,
      );
      assert.equal(budget?.fields.purpose, 'scoped-recovery');
      assert.equal(budget?.fields.dispatchCount, 2);
      assert.deepEqual(
        requests[2].body.tools.map((tool: any) => tool.function.name),
        ['book_get_context'],
      );
      assert.doesNotMatch(
        JSON.stringify(requests[2].body),
        /discard-book-batch|Discard this unfinished preview/,
      );
    } else assert.equal(recovery, undefined);
    assert.equal(trace.rows.filter(({ event }) => event === 'workspace.document.committed').length, 2);
    if (mode !== 'no-guide') assert.ok(reset > 0);
    assert.deepEqual(trace.rejected, []);
  });
}

for (const mode of ['complete', 'stalled'] as const) {
  test(`scoped recovery sends only the planned tools and a smaller budget (${mode})`, async (t) => {
    const priorTool = 'book_generate_chapter';
    const nextTool = 'book_get_context';
    const chapterId = 'chapter-21';
    const marker = 'TRUNCATED_SCOPED_CANDIDATE';
    const native = 'RECOVERED_CHAT_REASONING';
    const schema = object({ chapterId: { type: 'string' } });
    const calls = (id: string, name: string, target: string) => [
      { index: 0, id, function: { name, arguments: JSON.stringify({ chapterId: target }) } },
    ];
    const priorCalls = ['prior-one', 'prior-two', 'prior-three', 'prior-four', 'prior-five'];
    const cutoffTurn = priorCalls.length + 1;
    let requestCount = 0;
    const { profile, requests } = await fixture(t, 'chat', (_body, res) => {
      const number = ++requestCount;
      const prior = priorCalls[number - 1];
      if (prior) return sse(res, chat({ tool_calls: calls(prior, priorTool, chapterId) }, 'tool_calls'));
      switch (number) {
        case cutoffTurn:
          return sse(res, chat({ tool_calls: calls('cut-off-write', priorTool, marker) }, 'length'));
        case cutoffTurn + 1:
          if (mode === 'stalled') {
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            chunk(res, chat({ tool_calls: calls('unclosed-read', nextTool, chapterId) }));
            return;
          }
          return sse(
            res,
            chat({ reasoning_content: native, tool_calls: calls('next-read', nextTool, chapterId) }),
            chat({}, 'tool_calls'),
          );
        default:
          return sse(res, chat({ content: '已核对章节资料。' }, 'stop'));
      }
    });
    const trace = collectDiagnostics();
    const receipts: ToolReceipt[] = [];
    const run = harnessFixture(trace, {
      async recordTool(receipt) {
        receipts.push(receipt);
      },
    });
    run.session.bookId = 'fixture-book';
    const evidence = { chapterId, revision: 'fixture-chapter-r1' };
    const task = runAgent(
      run,
      createProvider({ ...profile, model: 'fixture' }, key, 'high', 5_000, {
        headersMs: 1_000,
        firstPayloadMs: 1_000,
        idleMs: 225,
        totalMs: 2_000,
      }),
      'Scoped writing fixture',
      [],
      '继续当前章节。',
      [
        {
          name: priorTool,
          description: 'Fixture draft',
          schema,
          async execute() {
            throw new ToolFailure('output_limit', '未完成的章节草稿');
          },
        },
        {
          name: nextTool,
          description: 'Fixture evidence',
          schema,
          async execute(args) {
            assert.equal(args.chapterId, chapterId);
            return evidence;
          },
        },
      ],
      {
        roundLimit: () => 10,
        budgetPurpose: () => 'standard',
        async narrowedWritingStep(_ctx, prospective) {
          const complete = prospective?.some(({ ok }) => ok) ?? false;
          return {
            complete,
            canAdvance: !complete,
            instructions: '核对该章的已有资料。',
            status: '核对章节资料',
            toolNames: complete ? [] : [nextTool],
            accepts: (name, args) => name === nextTool && args.chapterId === chapterId,
          };
        },
      },
      { bootstrap: [priorTool] },
    );
    if (mode === 'stalled') await assert.rejects(task, { diagnosticReason: 'timeout' });
    else await task;
    assert.deepEqual(
      requests.map(({ body }) => body.tools?.map((tool: any) => tool.function.name) ?? []),
      [
        ...Array.from({ length: cutoffTurn }, () => ['tool_search', priorTool]),
        [nextTool],
        ...(mode === 'complete' ? [[]] : []),
      ],
    );
    const budgets = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
    assert.deepEqual(
      budgets.map(({ fields }) => [fields.turn, fields.purpose, fields.maxTokens]),
      [
        ...Array.from({ length: cutoffTurn }, (_, index) => [index + 1, 'standard', 8192]),
        [cutoffTurn, 'scoped-recovery', 4096],
        ...(mode === 'complete' ? [[cutoffTurn + 1, 'scoped-recovery', 4096]] : []),
      ],
    );
    assert.deepEqual(
      requests.map(({ body }) => body.max_tokens),
      budgets.map(({ fields }) => fields.maxTokens),
    );
    const [originalBudget, retryBudget] = budgets.slice(cutoffTurn - 1, cutoffTurn + 1);
    assert.equal(retryBudget.fields.effort, 'default');
    const retry = trace.rows.filter(
      ({ event, fields }) => event === 'model.output_limit_recovery' && fields.recovery === 'dispatched',
    );
    assert.equal(retry.length, 1);
    assert.deepEqual(
      [
        retry[0].fields.recoveryStage,
        retry[0].fields.originalSpanId,
        retry[0].fields.spanId,
        retry[0].fields.originalMaxTokens,
        retry[0].fields.maxTokens,
      ],
      ['scoped_step', originalBudget.fields.spanId, retryBudget.fields.spanId, 8192, 4096],
    );
    const originalTurn = requests[cutoffTurn - 1].body;
    const retryTurn = requests[cutoffTurn].body;
    const pairedIds = (
      messages: { role: string; tool_call_id?: string; tool_calls?: { id: string }[] }[],
    ) => ({
      assistant: messages.flatMap(({ tool_calls }) => tool_calls?.map(({ id }) => id) ?? []),
      tool: messages.filter(({ role }) => role === 'tool').map(({ tool_call_id }) => tool_call_id),
    });
    assert.deepEqual(pairedIds(originalTurn.messages), { assistant: priorCalls, tool: priorCalls });
    assert.deepEqual(pairedIds(retryTurn.messages), {
      assistant: priorCalls.slice(1),
      tool: priorCalls.slice(1),
    });
    assert.deepEqual(retryTurn.tools[0].function.parameters, schema);
    assert.doesNotMatch(JSON.stringify([requests, trace.rows]), new RegExp(marker));
    assert.deepEqual(trace.rejected, []);
    if (mode === 'stalled') {
      const finish = trace.rows.find(
        ({ event, fields }) => event === 'model.finished' && fields.spanId === retry[0].fields.spanId,
      );
      assert.equal(finish?.fields.timeoutPhase, 'idle');
      assert.equal(finish?.fields.payloadEvents, 1);
      assert.deepEqual(
        receipts.map(({ tool, outcome }) => [tool, outcome]),
        priorCalls.map(() => [priorTool, 'failed']),
      );
      return;
    }
    const [assistant, result] = requests[cutoffTurn + 1].body.messages.slice(-2);
    assert.equal(assistant.role, 'assistant');
    assert.equal(assistant.reasoning_content, native);
    assert.deepEqual(
      assistant.tool_calls.map(({ id }: { id: string }) => id),
      ['next-read'],
    );
    assert.deepEqual(
      [result.role, result.tool_call_id, JSON.parse(result.content)],
      ['tool', 'next-read', { ok: true, value: evidence }],
    );
    assert.deepEqual(
      receipts.map(({ tool, outcome, reason }) => [tool, outcome, reason]),
      [...priorCalls.map(() => [priorTool, 'failed', 'output_limit']), [nextTool, 'ok', undefined]],
    );
    assert.equal(
      trace.rows.some(({ fields }) => ['invalid_call', 'unknown_tool'].includes(String(fields.reason))),
      false,
    );
  });
}

for (const mode of ['advance', 'no-progress', 'stop'] as const) {
  test(`writer execution window respects verified progress and stop (${mode})`, async (t) => {
    const cancel = new AbortController();
    const trace = collectDiagnostics();
    const run = harnessFixture(trace, { signal: cancel.signal });
    run.session.bookId = 'fixture-book';
    let checked = 0;
    let request = 0;
    const { profile, requests } = await fixture(t, 'messages', (_body, res) => {
      const n = ++request;
      if (n === 5) return sse(res, ...recoveryText('核对完成。'), ...messagesEnd('end_turn'));
      return sse(
        res,
        ...messagesTool(n, 'book_get_context', { index: 'chapters' }),
        ...messagesEnd('tool_use'),
      );
    });
    const operation = runAgent(
      run,
      createProvider(profile, key),
      '',
      [],
      '核对长篇目标。',
      [
        {
          name: 'book_get_context',
          description: 'fixture',
          schema: object({ index: { type: 'string' } }),
          async execute() {
            checked++;
            return { registeredChapters: mode === 'no-progress' ? 1 : checked };
          },
        },
      ],
      {
        roundLimit: () => 2,
        budgetPurpose: () => 'standard',
        async executionWindowProgress() {
          if (mode === 'stop') cancel.abort();
          return 'verified-work-pending';
        },
      },
    );
    if (mode === 'advance') await operation;
    else
      await assert.rejects(
        operation,
        mode === 'no-progress' ? { diagnosticReason: 'iteration_limit' } : { name: 'AbortError' },
      );
    assert.equal(requests.length, mode === 'advance' ? 5 : mode === 'no-progress' ? 4 : 2);
    assert.deepEqual(trace.rejected, []);
    const windows = trace.rows.filter(({ event }) => event === 'loop.window.finished');
    assert.ok(windows.every(({ fields }) => fields.runId === run.id && Number(fields.count) <= 2));
    assert.deepEqual(
      windows.map(({ fields }) => [fields.window, fields.reason]),
      mode === 'advance'
        ? [
            [1, 'continue_tools'],
            [2, 'continue_tools'],
            [3, 'complete'],
          ]
        : mode === 'no-progress'
          ? [
              [1, 'continue_tools'],
              [2, 'iteration_limit'],
            ]
          : [[1, 'cancelled']],
    );
    if (mode !== 'stop') {
      const afterBoundary = requests[2].body.messages.at(-1);
      assert.equal(afterBoundary.role, 'user');
      assert.equal(afterBoundary.content[0].tool_use_id, 'call-2');
      assert.equal(afterBoundary.content[0].type, 'tool_result');
    }
  });
}

test('a renewed window bounds old commit refs and shows the latest checked goal page', () => {
  const context = new ActiveContext('fixture', '', [], '继续原任务', []);
  const runId = randomUUID();
  const goal = {
    chapterIds: ['old-target'],
    total: 1000,
    firstUnwritten: 'old-target',
    originalDirection: '保留作者方向',
  };
  context.append(
    { role: 'assistant', text: '', calls: [{ id: 'goal', name: 'book_get_context', args: '{}' }] },
    [{ role: 'tool', id: 'goal', result: { ok: true, value: goal } }],
    [],
  );
  for (let turn = 0; turn < 9; turn++) {
    const id = `batch-${turn}`;
    const revision = String(turn).repeat(64);
    const commits: ToolReceipt['commits'] = Array.from({ length: 24 }, (_, i) => ({
      id: i === 23 ? 'revised-chapter' : `chapter-${turn}-${i}`,
      type: 'chapter',
      operation: 'write',
      revision,
    }));
    context.append(
      { role: 'assistant', text: '', calls: [{ id, name: 'book_apply_changes', args: '{}' }] },
      [{ role: 'tool', id, result: { ok: true } }],
      [
        {
          runId,
          round: turn + 1,
          callRef: id,
          tool: 'book_apply_changes',
          outcome: 'ok',
          commits,
          commitCount: commits.length,
        },
      ],
    );
  }
  context.renewWindow({
    chapterIds: ['checked-target'],
    firstUnwritten: 'checked-target',
    registeredChapters: 1000,
  });
  const { system } = context.fit(16_000);
  const recent = JSON.parse(/最近的已执行回执：([^\n]+)/u.exec(system)![1]);
  assert.equal(recent.length, 12);
  assert.equal(recent[0].id, 'revised-chapter');
  assert.equal(recent[0].revision, '4'.repeat(64));
  assert.match(system, /104 个近期文档回执未列出/u);
  assert.match(system, /书目标.*保留作者方向/u);
  assert.match(system, /"firstUnwritten":"checked-target"/u);
  assert.doesNotMatch(system, /old-target/u);
});

test('a structured provider input limit is distinct from output stops', async (t) => {
  const trace = collectDiagnostics();
  const { profile } = await fixture(t, 'chat', (_body, res) => {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { code: 'context_length_exceeded', message: 'PRIVATE INPUT' } }));
  });
  await assert.rejects(createProvider(profile, key).turn({ ...ctx(), diagnostic: trace.report }), {
    detail: 'context_limit',
  });
  assert.equal(trace.rows.at(-1)?.fields.stopSource, 'provider_context_limit');
  assert.equal(trace.rows.at(-1)?.fields.providerStop, undefined);
  assert.doesNotMatch(JSON.stringify(trace.rows), /PRIVATE INPUT/);
  assert.deepEqual(trace.rejected, []);
});

test('a local Writer output size guard reaches model diagnostics without a provider stop', async (t) => {
  const trace = collectDiagnostics();
  const failure = new DiagnosticFailure('writing_size_limit', 'PRIVATE LOCAL GUARD');
  const { profile } = await fixture(t, 'chat', (_body, res) =>
    sse(res, chat({ content: 'SYNTHETIC PARTIAL PROSE' }), chat({}, 'stop')),
  );
  await assert.rejects(
    createProvider(profile, key).turn({
      ...ctx(),
      diagnostic: trace.report,
      onText() {
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  assert.equal(trace.rows.at(-1)?.fields.reason, 'writing_size_limit');
  assert.equal(trace.rows.at(-1)?.fields.providerStop, undefined);
  assert.doesNotMatch(JSON.stringify(trace.rows), /PRIVATE LOCAL GUARD|SYNTHETIC PARTIAL PROSE/);
  assert.deepEqual(trace.rejected, []);
});

test('official DeepSeek uses direct output only for eligible prose and bounded result requests', async (t) => {
  const requests: { thinking?: { type: string } }[] = [];
  t.mock.method(globalThis, 'fetch', async (_input: unknown, init: RequestInit) => {
    assert.equal(new URL(String(_input)).origin, 'https://api.deepseek.com');
    requests.push(JSON.parse(init.body as string));
    const events = [
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '完整文本。' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      { type: 'message_stop' },
    ];
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const provider = createProvider(
    {
      id: 'fixture',
      name: 'fixture',
      model: 'deepseek-flash',
      protocol: 'messages',
      baseUrl: 'https://api.deepseek.com/anthropic',
    },
    key,
  );
  await provider.turn(ctx());
  await provider.turn({ ...ctx(), directProse: true });
  await provider.turn({ ...ctx(), directProse: true, tools: [] });
  const one = ctx();
  assert.equal(one.tools.length, 1);
  await provider.turn({ ...one, directToolResult: true });
  await provider.turn({
    ...one,
    tools: [...one.tools, { ...one.tools[0], name: 'another' }],
    directToolResult: true,
  });
  assert.deepEqual(
    requests.map((request) => request.thinking),
    [undefined, undefined, { type: 'disabled' }, { type: 'disabled' }, undefined],
  );
});

test('Messages distinguishes an open stream from a closed max_tokens result', async (t) => {
  const trace = collectDiagnostics();
  let closed = false;
  const { profile } = await fixture(t, 'messages', (_body, res) =>
    sse(
      res,
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: 'private-partial-prose' },
      },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
      ...(closed ? [{ type: 'message_stop' }] : []),
    ),
  );
  const provider = createProvider(profile, key);
  for (const reason of ['incomplete_stream', 'output_limit']) {
    await assert.rejects(provider.turn({ ...ctx(), tools: [], diagnostic: trace.report }), {
      detail: reason,
    });
    closed = true;
  }
  assert.deepEqual(
    trace.rows.filter((row) => row.event === 'model.finished').map((row) => row.fields.reason),
    ['incomplete_stream', 'output_limit'],
  );
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(JSON.stringify(trace.rows), /private-partial-prose/);
});

test('Messages distinguishes closed tool blocks from unfinished blocks on early EOF', async (t) => {
  const trace = collectDiagnostics();
  const { profile } = await fixture(t, 'messages', (_body, res) =>
    sse(
      res,
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'closed', name: 'read_file', input: {} },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'open', name: 'read_file', input: {} },
      },
    ),
  );
  await assert.rejects(createProvider(profile, key).turn({ ...ctx(), diagnostic: trace.report }));
  assert.deepEqual(trace.rejected, []);
  const rows = trace.rows.filter((e) => e.event.startsWith('tool.'));
  assert.deepEqual(
    rows.map((e) => e.event),
    ['tool.requested', 'tool.rejected'],
  );
  assert.equal(rows[1].fields.reason, 'incomplete_stream');
});

for (const protocol of ['chat', 'responses', 'messages'] as const) {
  test(`${protocol} preserves the latest native cycle when the real request history is compacted`, async (t) => {
    const rounds = 9;
    const name = (n: number) => (n === 0 ? 'skill_load' : 'read_file');
    const callId = (n: number) => `bounded-call-${n}`;
    const native = (n: number) => `ORIGINAL_NATIVE_STATE_${n}_${'r'.repeat(720)}`;
    let step = 0;
    const { profile, requests } = await fixture(t, protocol, (_, res) => {
      const n = step++;
      if (n === rounds) {
        if (protocol === 'chat') return sse(res, chat({ content: '任务结束。' }), chat({}, 'stop'));
        if (protocol === 'responses')
          return sse(
            res,
            { type: 'response.output_text.delta', delta: '任务结束。' },
            { type: 'response.completed', response: { output: [] } },
          );
        return sse(
          res,
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '任务结束。' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
          { type: 'message_stop' },
        );
      }
      if (protocol === 'chat')
        return sse(
          res,
          chat({ reasoning_content: native(n) }),
          chat({
            tool_calls: [{ index: 0, id: callId(n), function: { name: name(n), arguments: '{}' } }],
          }),
          chat({}, 'tool_calls'),
        );
      if (protocol === 'responses') {
        const reasoning = {
          type: 'reasoning',
          id: `rs_${n}`,
          summary: [],
          encrypted_content: native(n),
        };
        const tool = {
          type: 'function_call',
          id: `fc_${n}`,
          call_id: callId(n),
          name: name(n),
          arguments: '{}',
          status: 'completed',
        };
        return sse(
          res,
          { type: 'response.output_item.done', output_index: 0, item: reasoning },
          { type: 'response.output_item.done', output_index: 1, item: tool },
          { type: 'response.completed', response: { output: [reasoning, tool] } },
        );
      }
      return sse(
        res,
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: native(n), signature: `signature_${n}` },
        },
        { type: 'content_block_stop', index: 0 },
        {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'tool_use', id: callId(n), name: name(n), input: {} },
        },
        { type: 'content_block_stop', index: 1 },
        { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
        { type: 'message_stop' },
      );
    });
    const provider = Object.assign(createProvider(profile, key), { inputTokenBudget: 3300 });
    const trace = collectDiagnostics();
    const receipts: ToolReceipt[] = [];
    const context: RunContext = {
      id: randomUUID(),
      session: { id: randomUUID(), label: 'fixture', cwd: '.', updated: '' },
      signal: AbortSignal.timeout(5000),
      diagnostic: trace.report,
      text() {},
      async line() {},
      preview() {},
      progress() {},
      async saveNovelTask() {},
      async recordTool(receipt) {
        receipts.push(receipt);
      },
    };
    const prompt = '必须保持本轮作者指令 CURRENT_AUTHOR_DIRECTION';
    const instruction = 'ACTIVE_SKILL_STAYS: keep named settings and write no unrelated file.';
    await runAgent(context, provider, 'fixture harness', [], prompt, [
      {
        name: 'skill_load',
        description: 'fixture skill',
        schema: object({}, []),
        execute: async () => ({ name: 'write-chapter', instructions: instruction }),
      },
      {
        name: 'read_file',
        description: 'fixture reread',
        schema: object({}, []),
        execute: async () => `LONG_REREADABLE_RESULT_${'中'.repeat(660)}`,
      },
    ]);
    assert.equal(requests.length, rounds + 1);
    assert.equal(receipts.length, rounds);
    // The latest reply carries its exact native state and a matched result on every protocol's wire.
    for (let i = 1; i <= rounds; i++) {
      const { body } = requests[i];
      const wire = JSON.stringify(body);
      assert.ok(wire.includes(native(i - 1)), `round ${i}: preserve native state`);
      assert.match(wire, /CURRENT_AUTHOR_DIRECTION/);
      let calls: string[], results: string[];
      if (protocol === 'chat') {
        calls = body.messages.flatMap((row: any) => (row.tool_calls ?? []).map((c: any) => c.id));
        results = body.messages
          .filter((row: any) => row.role === 'tool')
          .map((row: any) => row.tool_call_id);
      } else if (protocol === 'responses') {
        calls = body.input
          .filter((row: any) => row.type === 'function_call')
          .map((row: any) => row.call_id);
        results = body.input
          .filter((row: any) => row.type === 'function_call_output')
          .map((row: any) => row.call_id);
      } else {
        const blocks = body.messages.flatMap((row: any) => row.content);
        calls = blocks.filter((row: any) => row.type === 'tool_use').map((row: any) => row.id);
        results = blocks
          .filter((row: any) => row.type === 'tool_result')
          .map((row: any) => row.tool_use_id);
        assert.match(wire, new RegExp(`signature_${i - 1}`));
      }
      assert.deepEqual(results, calls);
      assert.equal(calls.at(-1), callId(i - 1));
      if (i === rounds) assert.ok(!calls.includes(callId(0)), 'an old complete cycle was compacted');
    }
    assert.match(JSON.stringify(requests.at(-1)?.body), /ACTIVE_SKILL_STAYS/);
    assert.ok(
      trace.rows.some((row) => row.event === 'context.compacted' && Number(row.fields.omittedCount) > 0),
    );
    assert.ok(
      trace.rows.some((row) => row.event === 'context.compacted' && Number(row.fields.count) > 0),
    );
    assert.doesNotMatch(
      JSON.stringify(receipts),
      /ORIGINAL_NATIVE_STATE|LONG_REREADABLE_RESULT|bounded-call/,
    );
    assert.deepEqual(trace.rejected, []);
  });
}

for (const protocol of ['chat', 'responses', 'messages'] as const)
  test(`isolated asset candidates use the existing ${protocol} tool result protocol`, async (t) => {
    const items = [{ id: 'bell', body: '## 稳定设定\n裂开的铜铃。' }];
    const args = JSON.stringify({ items });
    const fn = 'submit_story_descriptions';
    const { profile, requests } = await fixture(t, protocol, (_body, res) => {
      if (protocol === 'chat')
        sse(
          res,
          chat({
            tool_calls: [{ index: 0, id: 'call_asset', function: { name: fn, arguments: args } }],
          }),
          chat({}, 'tool_calls'),
        );
      else if (protocol === 'responses') {
        const item = {
          type: 'function_call',
          id: 'fc_asset',
          call_id: 'call_asset',
          name: fn,
          arguments: args,
          status: 'completed',
        };
        sse(
          res,
          { type: 'response.output_item.done', output_index: 0, item },
          { type: 'response.completed', response: { output: [item] } },
        );
      } else
        sse(
          res,
          {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'tool_use', id: 'call_asset', name: fn, input: {} },
          },
          {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'input_json_delta', partial_json: args },
          },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
          { type: 'message_stop' },
        );
    });
    const provider = createProvider(profile, key);
    const compiled = buildWritingRequest(
      provider,
      { kind: 'subject', action: 'fill' },
      { author: '补铜铃的说明' },
      [],
    );
    const reply = await provider.turn({
      ...compiled.request,
      signal: AbortSignal.timeout(3000),
      onText() {},
    });
    assert.deepEqual(reply.calls, [{ id: 'call_asset', name: fn, args }]);
    const body = requests[0].body;
    assert.equal(body.tools.length, 1);
    assert.equal(body.tools[0].name ?? body.tools[0].function.name, fn);
    assert.match(body.system ?? body.instructions ?? body.messages[0].content, /生成主体说明/);
    assert.match(JSON.stringify(body.input ?? body.messages), /补铜铃的说明/);
    assert.doesNotMatch(JSON.stringify(body), /book_apply_changes|book_get_context/);
  });

for (const stop of ['length', 'dropped', 'timeout', 'cancelled'] as const) {
  test(`Chat distinguishes ${stop} without executing or retrying a partial tool call`, async (t) => {
    const marker = 'CHAT_STOP_PRIVATE_FIXTURE';
    const cancel = new AbortController();
    const { profile, requests } = await fixture(t, 'chat', (_body, res) => {
      const blocks = [
        chat({ content: marker }),
        chat({
          tool_calls: [
            {
              index: 0,
              id: 'hidden-call',
              function: { name: 'read_file', arguments: `{"fixture":"${marker}` },
            },
          ],
        }),
      ];
      if (stop === 'length' || stop === 'dropped')
        return sse(res, ...blocks, ...(stop === 'length' ? [chat({}, 'length')] : []));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(blocks.map((block) => `data: ${JSON.stringify(block)}\n\n`).join(''));
    });
    const trace = collectDiagnostics();
    let executions = 0,
      stepChecks = 0;
    const context = harnessFixture(trace, {
      signal: cancel.signal,
      text() {
        if (stop === 'cancelled') cancel.abort();
      },
    });
    context.session.bookId = 'fixture-book';
    await assert.rejects(
      runAgent(
        context,
        createProvider(profile, key, 'high', 1_000),
        '',
        [],
        'test',
        [
          {
            name: 'read_file',
            description: 'fixture',
            schema: object({}, []),
            async execute() {
              executions++;
            },
          },
        ],
        {
          roundLimit: () => 10,
          budgetPurpose: () => 'standard',
          async narrowedWritingStep() {
            stepChecks++;
            return undefined;
          },
        },
      ),
    );
    assert.equal(executions, 0);
    assert.equal(stepChecks, stop === 'length' ? 1 : 0);
    assert.equal(requests.length, 1);
    assert.ok(
      !trace.rows.some(
        ({ event, fields }) =>
          event === 'tool.started' ||
          (event === 'model.output_limit_recovery' && fields.recovery === 'dispatched'),
      ),
    );
    const result = trace.rows.find(({ event }) => event === 'model.finished')!.fields;
    assert.equal(
      result.reason,
      stop === 'length' ? 'output_limit' : stop === 'dropped' ? 'incomplete_stream' : stop,
    );
    assert.equal(result.providerStop, stop === 'length' ? 'output_limit' : undefined);
    assert.doesNotMatch(JSON.stringify(trace.rows), /CHAT_STOP_PRIVATE_FIXTURE|hidden-call/);
    assert.deepEqual(trace.rejected, []);
  });
}

for (const protocol of ['chat', 'responses', 'messages'] as const) {
  test(`${protocol} compacts settled whole-book cycles under a wide request budget`, async (t) => {
    const marker = 'ELIGIBLE_OLD_HISTORY';
    const evidence = 'PRESERVED_MANUSCRIPT_EVIDENCE';
    const guide = 'GUIDE_CONTENT';
    const prompt = 'ORIGINAL_AUTHOR_DIRECTION';
    const large = (marker + 'abcdef '.repeat(60)).repeat(30);
    const steps = [
      ['skill_load', { target: 'generate-novel' }],
      ['book_task_scope', { target: 'fixture-book' }],
      ['book_get_context', { target: 'outline' }],
      ['book_get_context', { target: 'register', payload: large }],
      ['web_search', { target: 'search', payload: large }],
      ['book_apply_changes', { target: 'save', payload: large }],
      ...Array.from({ length: 4 }, (_, i) => ['book_get_context', { target: `next-${i}` }]),
    ] as [string, { target: string; payload?: string }][];
    const calls = async (eligible: boolean) => {
      let sent = 0;
      const { profile, requests } = await fixture(t, protocol, (_body, res) => {
        const n = ++sent;
        const step = steps[n - 1];
        if (!step) {
          if (protocol === 'chat') return sse(res, chat({}, 'stop'));
          if (protocol === 'responses')
            return sse(res, { type: 'response.completed', response: { output: [] } });
          return sse(res, ...messagesEnd('end_turn'));
        }
        const [name, args] = step;
        const id = `fixture-${n}`;
        if (protocol === 'chat')
          return sse(
            res,
            chat(
              { tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] },
              'tool_calls',
            ),
          );
        if (protocol === 'responses')
          return sse(res, {
            type: 'response.completed',
            response: {
              output: [{ type: 'function_call', call_id: id, name, arguments: JSON.stringify(args) }],
            },
          });
        return sse(res, ...messagesTool(n, name, args), ...messagesEnd('tool_use'));
      });
      const trace = collectDiagnostics();
      const run = harnessFixture(trace);
      run.session.bookId = 'fixture-book';
      const receipt = 'a'.repeat(64);
      const delivered: string[] = [];
      const schema = object({ target: { type: 'string' }, payload: { type: 'string' } }, ['target']);
      const tools = [...new Set(steps.map(([name]) => name))].map((name) => ({
        name,
        description: 'Fixture',
        schema,
        async execute({ target }: Record<string, unknown>, ctx: RunContext) {
          if (name === 'skill_load') return { name: 'generate-novel', instructions: guide };
          if (name === 'book_task_scope')
            return { targets: [{ operation: 'novel.register', id: 'fixture-book', count: 600 }] };
          if (name === 'web_search')
            return { results: [{ url: 'https://example.invalid/source', snippet: large }] };
          if (name === 'book_apply_changes') {
            ctx.diagnostic?.('workspace.document.committed', {
              docType: 'chapter',
              operation: 'write',
              documentRef: 'chapter/one',
              revision: receipt,
            });
            return { committed: ['one'] };
          }
          if (target === 'outline') {
            ctx.onToolResultDispatch?.((_report, result) => {
              const value = result.value as { document?: { body?: string } };
              if (value.document?.body) delivered.push(value.document.body);
            });
            return {
              document: {
                type: 'outline',
                id: 'outline',
                body: evidence,
                bodyLength: evidence.length,
                revision: receipt,
              },
              range: [0, evidence.length],
              nextOffset: null,
              pageState: 'complete',
            };
          }
          if (target === 'register')
            return {
              chapterIds: ['one', 'two'],
              total: 600,
              nextRegistrationOffset: 2,
              originalDirection: 'RETAINED_GOAL_DIRECTION',
            };
          return { remaining: target };
        },
      }));
      await runAgent(
        run,
        Object.assign(createProvider({ ...profile, model: 'fixture' }, key), {
          inputTokenBudget: 100_000,
        }),
        '',
        [],
        prompt,
        tools,
        {
          roundLimit: () => 20,
          budgetPurpose: () => 'long-writing',
          qualifiesForWholeGuideBudget: () => eligible,
        },
      );
      const budget = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
      const projection = trace.rows.filter(({ event }) => event === 'context.projected');
      assert.equal(budget.length, steps.length + 1);
      assert.deepEqual(delivered, [evidence]);
      assert.deepEqual(trace.rejected, []);
      assert.doesNotMatch(
        JSON.stringify(trace.rows),
        new RegExp([marker, evidence, guide, prompt].join('|')),
      );
      const body = requests.at(-1)!.body;
      const wire = body.messages ?? body.input;
      const native =
        protocol === 'messages'
          ? wire.flatMap(({ content }: any) => (Array.isArray(content) ? content : []))
          : wire;
      const ids =
        protocol === 'chat'
          ? native.flatMap(({ tool_calls }: any) => tool_calls?.map(({ id }: any) => id) ?? [])
          : native
              .filter(
                ({ type }: any) => type === (protocol === 'messages' ? 'tool_use' : 'function_call'),
              )
              .map((row: any) => row.id ?? row.call_id);
      const pairs =
        protocol === 'chat'
          ? native
              .filter(({ role }: any) => role === 'tool')
              .map(({ tool_call_id }: any) => tool_call_id)
          : native
              .filter(
                ({ type }: any) =>
                  type === (protocol === 'messages' ? 'tool_result' : 'function_call_output'),
              )
              .map((row: any) => row.tool_use_id ?? row.call_id);
      assert.deepEqual(ids, pairs);
      assert.equal(ids.at(-1), `${protocol === 'messages' ? 'call' : 'fixture'}-${steps.length}`);
      return {
        estimated: Number(budget.at(-1)?.fields.estimatedInput),
        removed: projection.at(-1)?.fields.settledCyclesRemoved,
        body: JSON.stringify(body),
      };
    };
    const short = await calls(true);
    const long = await calls(false);
    assert.equal(short.removed, 3);
    assert.equal(long.removed, undefined);
    assert.ok(short.estimated < long.estimated / 2);
    for (const retained of [
      evidence,
      guide,
      prompt,
      'RETAINED_GOAL_DIRECTION',
      'nextRegistrationOffset',
      'next-3',
      'https://example.invalid/source',
    ])
      assert.ok(short.body.includes(retained), retained);
    assert.ok(long.body.includes(marker));
    assert.ok(!short.body.includes(marker));
  });
}

for (const protocol of ['chat', 'responses', 'messages'] as const) {
  test(`${protocol} bounds new read batches and old read history under a large input limit`, async (t) => {
    const trace = collectDiagnostics();
    let round = 0;
    const batches = 4;
    const readMarker = 'READ_PAYLOAD_MUST_NOT_BE_LOGGED';
    const { profile, requests } = await fixture(t, protocol, (_body, res) => {
      const n = round++;
      const ids = Array.from({ length: 4 }, (_, i) => `batch-${n}-${i}`);
      if (n === batches) {
        if (protocol === 'chat') return sse(res, chat({}, 'stop'));
        if (protocol === 'responses')
          return sse(res, { type: 'response.completed', response: { output: [] } });
        return sse(
          res,
          { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
          { type: 'message_stop' },
        );
      }
      if (protocol === 'chat')
        return sse(
          res,
          chat(
            {
              reasoning_content: `native-${n}`,
              tool_calls: ids.map((id, index) => ({
                id,
                index,
                function: { name: 'read_file', arguments: '{}' },
              })),
            },
            'tool_calls',
          ),
        );
      if (protocol === 'responses')
        return sse(res, {
          type: 'response.completed',
          response: {
            output: [
              { type: 'reasoning', id: `rs-${n}`, encrypted_content: `native-${n}` },
              ...ids.map((id) => ({
                type: 'function_call',
                call_id: id,
                name: 'read_file',
                arguments: '{}',
              })),
            ],
          },
        });
      return sse(
        res,
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: `native-${n}`, signature: `sig-${n}` },
        },
        { type: 'content_block_stop', index: 0 },
        ...ids.flatMap((id, i) => [
          {
            type: 'content_block_start',
            index: i + 1,
            content_block: { type: 'tool_use', id, name: 'read_file', input: {} },
          },
          { type: 'content_block_stop', index: i + 1 },
        ]),
        { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
        { type: 'message_stop' },
      );
    });
    let counter = 0;
    const provider = Object.assign(createProvider(profile, key), { inputTokenBudget: 80_000 });
    await runAgent(harnessFixture(trace), provider, '', [], 'tool batch fixture', [
      {
        name: 'read_file',
        description: 'fixture',
        schema: object({}, []),
        async execute() {
          return { start: 1, total: 6, text: `${readMarker}${counter++}${'潮'.repeat(4000)}` };
        },
      },
    ]);
    assert.equal(counter, 4 * batches);
    const estimates = trace.rows.filter(({ event }) => event === 'context.projected');
    assert.equal(estimates.length, batches + 1);
    assert.ok(
      estimates.every(
        ({ fields }) =>
          Number(fields.newReadEstimate) <= 6144 && Number(fields.historicalReadEstimate) <= 8192,
      ),
    );
    assert.ok(
      estimates.some(
        ({ fields }) => Number(fields.newReadEstimate) > 0 && Number(fields.projectedResults) >= 4,
      ),
    );
    assert.ok(estimates.some(({ fields }) => Number(fields.historicalReadEstimate) > 0));
    assert.ok(
      trace.rows.some(
        ({ event, fields }) => event === 'tool.result_sent' && fields.delivery === 'projected',
      ),
    );
    assert.ok(
      !trace.rows.some(({ event }) => event === 'context.compacted') ||
        trace.rows
          .filter(({ event }) => event === 'context.compacted')
          .every(({ fields }) => fields.count === 0),
    );
    requests.slice(1).forEach(({ body }, i) => {
      assert.match(JSON.stringify(body), new RegExp(`native-${i}`));
      let calls: string[], results: string[];
      if (protocol === 'chat') {
        calls = body.messages.flatMap((row: any) => (row.tool_calls ?? []).map((call: any) => call.id));
        results = body.messages
          .filter((row: any) => row.role === 'tool')
          .map((row: any) => row.tool_call_id);
      } else {
        const rows =
          protocol === 'responses' ? body.input : body.messages.flatMap((row: any) => row.content);
        calls = rows
          .filter((row: any) => row.type === (protocol === 'responses' ? 'function_call' : 'tool_use'))
          .map((row: any) => row.call_id ?? row.id);
        results = rows
          .filter(
            (row: any) =>
              row.type === (protocol === 'responses' ? 'function_call_output' : 'tool_result'),
          )
          .map((row: any) => row.call_id ?? row.tool_use_id);
      }
      assert.deepEqual(results, calls);
      assert.equal(calls.length, 4 * (i + 1));
    });
    assert.doesNotMatch(JSON.stringify(trace.rows), /READ_PAYLOAD_MUST_NOT_BE_LOGGED|native-0|batch-0/);
    assert.deepEqual(trace.rejected, []);
  });
}
