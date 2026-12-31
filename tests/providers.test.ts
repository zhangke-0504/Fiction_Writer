import { SkillCatalog } from '../electron/agent/skills.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { getGlobalDispatcher } from 'undici';
import { appendFile, mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceService } from '../electron/workspace.js';
import { DiagnosticFailure } from '../electron/diagnostics/trace.js';
import { object, runAgent, runTaskAgent, ToolFailure } from '../electron/agent/loop.js';
import type { RunContext } from '../electron/agent/runs.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import {
  createProvider,
  createHarnessProvider,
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
// Protocol fixtures model a real action and its independent diagnostic observation.
function fixtureCommit(ctx: RunContext, id: string, revision: string) {
  const changeId = randomUUID();
  const batch = ctx.execution!.beginWrite();
  batch.commits.push({
    changeId,
    bookId: ctx.session.bookId ?? 'fixture-book',
    sequence: 0,
    document: { type: 'chapter', id },
    previousRevision: null,
    operation: 'write',
    revision,
  });
  ctx.diagnostic?.('workspace.document.committed', {
    documentRef: `chapter/${id}`,
    operation: 'write',
    revision,
    changeId,
  });
}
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

const genai = (parts: object[], finishReason?: string) => ({
  candidates: [{ index: 0, content: { role: 'model', parts }, finishReason }],
});

test('Session defaults keep known reasoning on through Responses tool continuation and recovery', async (t) => {
  const call = {
    type: 'function_call',
    id: 'item-1',
    call_id: 'call-1',
    name: 'read_file',
    arguments: '{}',
  };
  const { profile, requests } = await fixture(t, 'responses', (body, res) => {
    const continued = body.input.at(-1).type === 'function_call_output';
    sse(
      res,
      continued
        ? { type: 'response.output_text.delta', delta: 'done' }
        : { type: 'response.output_item.done', output_index: 0, item: call },
      { type: 'response.completed', response: { output: continued ? [] : [call] } },
    );
  });
  const target: ModelProfile = {
    ...profile,
    model: 'gpt-6.1-sol',
    providerId: 'custom',
    providerGroupId: 'codex',
  };
  assert.throws(() => createHarnessProvider(target, key, 'off'));
  const provider = createHarnessProvider(target, key, 'default');
  const request = { ...ctx(), mainAgentTurn: true, outputTarget: 256 };
  const first = await provider.turn(request);
  const second = await provider.turn({
    ...request,
    compactRecovery: true,
    history: [...request.history, first, { role: 'tool', id: 'call-1', result: { ok: true } }],
  });
  assert.equal(second.text, 'done');
  assert.deepEqual(
    requests.map(({ body }) => [body.model, body.reasoning]),
    Array(2).fill(['gpt-6.1-sol', { effort: 'medium' }]),
  );
});

test('Session keeps native enabled defaults and leaves unconfirmed mappings off the wire', async (t) => {
  const { profile, requests } = await fixture(t, 'genai', (_body, res) =>
    sse(res, genai([{ text: 'done' }], 'STOP')),
  );
  const target: ModelProfile = {
    ...profile,
    model: 'gemini-4-neon',
    providerId: 'custom',
    providerGroupId: 'antigravity',
  };
  await createHarnessProvider(target, key, 'default').turn(ctx());
  await createHarnessProvider({ ...target, model: 'unknown' }, key, 'default').turn(ctx());
  assert.deepEqual(
    requests.map(({ body }) => body.generationConfig.thinkingConfig),
    [{ thinkingLevel: 'HIGH' }, undefined],
  );
});

test('GenAI streams visible text and replays exact signed parts with parallel tool results', async (t) => {
  const schema = {
    type: 'object',
    properties: { names: { type: 'array', items: { type: 'string' } } },
    required: ['names'],
    additionalProperties: false,
  };
  const signed = { thoughtSignature: 'signature-on-empty-text', text: '' };
  const first = {
    functionCall: { id: 'remote-call', name: 'read_file', args: { names: ['a'] } },
    thoughtSignature: 'signature-on-call',
  };
  const second = { functionCall: { name: 'read_file', args: { names: ['b'] } } };
  const parts = [{ text: '一' }, { thought: true, text: 'private reasoning' }, signed, first, second];
  const { profile, requests } = await fixture(t, 'genai', (body, res) => {
    if (body.contents.at(-1)?.parts.some((part: any) => part.functionResponse))
      return sse(res, genai([{ text: '完成' }]), genai([], 'STOP'), { usageMetadata: {} });
    sse(res, genai(parts.slice(0, 2)), genai([signed]), genai([first]), genai([second], 'STOP'));
  });
  const provider = createProvider(
    { ...profile, model: 'models/gemini-fixture', providerId: 'gemini' },
    key,
  );
  const visible: string[] = [];
  const trace = collectDiagnostics();
  const request = {
    ...ctx(),
    diagnostic: trace.report,
    mainAgentTurn: true,
    outputTarget: 256,
    tools: [{ name: 'read_file', description: 'Read names', schema }],
    onText: (text: string) => visible.push(text),
  };
  const assistant = await provider.turn(request);
  assert.deepEqual(visible, ['一']);
  assert.equal(assistant.text, '一');
  assert.deepEqual(
    assistant.calls.map(({ args }) => JSON.parse(args)),
    [{ names: ['a'] }, { names: ['b'] }],
  );
  const [a, b] = assistant.calls;
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.id, 'remote-call');
  const next = await provider.turn({
    ...request,
    tools: [
      ...request.tools,
      { name: 'book_patch_chapter', description: 'Patch a fixture chapter', schema },
    ],
    history: [
      ...request.history,
      assistant,
      { role: 'tool', id: b.id, result: { ok: false, error: 'b missing' } },
      { role: 'tool', id: a.id, result: { ok: true, value: ['found a'] } },
    ],
  });
  assert.equal(next.text, '完成');
  assert.deepEqual(visible, ['一', '完成']);
  const dispatches = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
  assert.deepEqual(
    dispatches.map(({ fields }) => [fields.toolCount, fields.toolNames]),
    requests.map(({ body }) => {
      const names = body.tools[0].functionDeclarations.map(({ name }: { name: string }) => name);
      return [names.length, names.join(',')];
    }),
  );
  assert.deepEqual(trace.rejected, []);
  for (const wire of requests) {
    assert.equal(wire.path, '/gate/v1/models/gemini-fixture:streamGenerateContent?alt=sse');
    assert.equal(wire.headers['x-goog-api-key'], key);
    assert.equal(wire.headers.authorization, undefined);
    assert.equal(JSON.stringify(wire.body).includes(key), false);
  }
  assert.deepEqual(requests[0].body, {
    systemInstruction: { parts: [{ text: request.system }] },
    contents: [{ role: 'user', parts: [{ text: 'Call read_file.' }] }],
    generationConfig: { maxOutputTokens: 256 },
    tools: [
      {
        functionDeclarations: [
          { name: 'read_file', description: 'Read names', parametersJsonSchema: schema },
        ],
      },
    ],
  });
  assert.deepEqual(requests[1].body.contents.slice(1), [
    { role: 'model', parts },
    {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'read_file',
            id: 'remote-call',
            response: { ok: true, value: ['found a'] },
          },
        },
        { functionResponse: { name: 'read_file', response: { ok: false, error: 'b missing' } } },
      ],
    },
  ]);
});

const customThinkingCases = [
  {
    providerGroupId: 'codex',
    protocol: 'responses',
    model: 'gpt-6.2-sol',
    options: ['default', 'low', 'medium', 'high', 'xhigh', 'max'],
    invalid: 'off',
  },
  {
    providerGroupId: 'antigravity',
    protocol: 'genai',
    model: 'gemini-4-neon',
    options: ['default', 'low', 'medium', 'high', 'xhigh'],
    invalid: 'max',
  },
] as const;

for (const { providerGroupId, protocol, model, options, invalid } of customThinkingCases) {
  test(`grouped custom ${protocol} sends each distinct choice on initial and tool continuation requests`, async (t) => {
    const responseCall = {
      id: 'response-item',
      call_id: 'response-call',
      type: 'function_call',
      name: 'read_file',
      arguments: '{}',
      status: 'completed',
    };
    const genaiCall = {
      functionCall: { id: 'genai-call', name: 'read_file', args: {} },
      thoughtSignature: 'opaque-signature',
    };
    const { profile, requests } = await fixture(t, protocol, (body, res) => {
      if (protocol === 'genai')
        return sse(
          res,
          body.contents.at(-1).parts[0].functionResponse
            ? genai([{ text: 'done' }], 'STOP')
            : genai([genaiCall], 'STOP'),
        );
      if (body.input.at(-1).type === 'function_call_output')
        return sse(
          res,
          { type: 'response.output_text.delta', delta: 'done' },
          { type: 'response.completed', response: { output: [] } },
        );
      return sse(
        res,
        { type: 'response.output_item.done', output_index: 0, item: responseCall },
        { type: 'response.completed', response: { output: [responseCall] } },
      );
    });
    const grouped = {
      ...profile,
      providerId: 'custom',
      providerGroupId,
      model,
      manualLimits: { maxOutputTokens: 512 },
    } as const;
    assert.throws(
      () => createProvider(grouped, key, invalid),
      (error) => error instanceof DiagnosticFailure && error.diagnosticReason === 'invalid_options',
    );
    assert.equal(requests.length, 0);
    for (const [index, option] of options.entries()) {
      const provider = createProvider(grouped, key, option);
      const request = { ...ctx(), outputTarget: 256 };
      const first = await provider.turn(request);
      const next = await provider.turn({
        ...request,
        history: [
          ...request.history,
          first,
          { role: 'tool', id: first.calls[0].id, result: { ok: true } },
        ],
      });
      assert.equal(next.text, 'done');
      const [initial, continuation] = requests.slice(index * 2, index * 2 + 2);
      for (const { body, path, headers } of [initial, continuation]) {
        if (protocol === 'genai') {
          assert.equal(path, '/gate/v1/models/gemini-4-neon:streamGenerateContent?alt=sse');
          assert.equal(headers['x-goog-api-key'], key);
          assert.equal(headers.authorization, undefined);
          assert.deepEqual(
            body.generationConfig,
            option === 'default'
              ? { maxOutputTokens: 256 }
              : {
                  maxOutputTokens: 256,
                  thinkingConfig: { thinkingLevel: option.toUpperCase() },
                },
          );
          assert.ok(!('reasoning_effort' in body) && !('reasoning' in body));
        } else {
          assert.equal(path, '/gate/v1/responses');
          assert.equal(headers.authorization, `Bearer ${key}`);
          assert.equal(body.model, model);
          assert.equal(body.store, false);
          assert.ok(!('include' in body));
          if (option === 'default') assert.ok(!('reasoning' in body));
          else assert.deepEqual(body.reasoning, { effort: option });
        }
      }
      if (protocol === 'genai') {
        assert.deepEqual(continuation.body.contents.at(-2).parts, [genaiCall]);
        assert.deepEqual(continuation.body.contents.at(-1).parts, [
          {
            functionResponse: {
              id: 'genai-call',
              name: 'read_file',
              response: { ok: true },
            },
          },
        ]);
      } else {
        assert.deepEqual(continuation.body.input.at(-2), responseCall);
        assert.equal(continuation.body.input.at(-1).call_id, 'response-call');
      }
    }
    assert.equal(requests.length, options.length * 2);
  });

  test(`grouped custom ${protocol} repeats the same body for an eligible connection retry but not after effort rejection`, async (t) => {
    let attempts = 0;
    let rejectEffort = false;
    const { profile, requests } = await fixture(t, protocol, (_body, res, req) => {
      if (++attempts === 1) return void req.socket.destroy();
      if (rejectEffort) return void res.writeHead(400, { 'content-type': 'application/json' }).end('{}');
      if (protocol === 'genai') return sse(res, genai([{ text: 'done' }], 'STOP'));
      sse(
        res,
        { type: 'response.output_text.delta', delta: 'done' },
        { type: 'response.completed', response: { output: [] } },
      );
    });
    const provider = createProvider(
      { ...profile, providerId: 'custom', providerGroupId, model },
      key,
      'xhigh',
    );
    const request = () => ({
      ...ctx(),
      controlRecovery: true,
      budgetPurpose: 'control-recovery' as const,
      dispatchBudget: new ModelDispatchBudget(),
    });
    assert.equal((await provider.turn(request())).text, 'done');
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].body, requests[0].body);
    if (protocol === 'genai')
      assert.equal(requests[0].body.generationConfig.thinkingConfig.thinkingLevel, 'XHIGH');
    else assert.equal(requests[0].body.reasoning.effort, 'xhigh');
    rejectEffort = true;
    await assert.rejects(provider.turn(request()));
    assert.equal(requests.length, 3);
    assert.deepEqual(requests[2].body, requests[0].body);
  });
}

test('GenAI separates successful text from a broken tool return and refuses redirected credentials', async (t) => {
  const { profile, requests } = await fixture(t, 'genai', (body, res, req) => {
    if (req.url?.startsWith('/other')) return sse(res, genai([{ text: 'never' }], 'STOP'));
    if (body.contents.at(-1)?.parts.some((part: any) => part.functionResponse))
      return void res.writeHead(307, { location: '/other' }).end();
    if (body.tools)
      return sse(
        res,
        genai([{ functionCall: { name: 'fixture_value' }, thoughtSignature: 'signed' }], 'STOP'),
      );
    sse(res, genai([{ text: 'FW_OK' }], 'STOP'));
  });
  const trace = collectDiagnostics();
  const result = await checkProvider(profile, key, AbortSignal.timeout(3000), trace.report);
  assert.equal(result.connection, true);
  assert.equal(result.tools, false);
  assert.equal(result.issueFeedback?.id, 'providerRedirectRefused');
  assert.deepEqual(trace.rejected, []);
  assert.deepEqual(
    trace.rows
      .filter(({ event }) => event === 'model.budget_dispatched')
      .map(({ fields }) => fields.totalTimeoutMs),
    [18_000, 18_000, 36_000],
  );
  assert.deepEqual(
    requests.map(({ path }) => path),
    Array(3).fill('/gate/v1/models/synthetic:streamGenerateContent?alt=sse'),
  );
});

test('GenAI distinguishes output limits, blocked and unfinished tool streams', async (t) => {
  const events = [
    genai([], 'MAX_TOKENS'),
    genai([], 'SAFETY'),
    genai([{ functionCall: { name: 'read_file', args: {} } }]),
    genai([{ functionCall: { name: 'read_file', args: 'not an object' } }], 'STOP'),
  ];
  const { profile } = await fixture(t, 'genai', (_body, res) => sse(res, events.shift()));
  const provider = createProvider(profile, key);
  const { report, rows, rejected } = collectDiagnostics();
  await assert.rejects(provider.turn({ ...ctx(), diagnostic: report }), ProviderOutputLimit);
  assert.deepEqual(rejected, []);
  assert.ok(
    rows.some(
      ({ event, fields }) => event === 'model.finished' && fields.stopSource === 'genai_max_tokens',
    ),
  );
  await assert.rejects(provider.turn(ctx()), { detail: 'provider_error' });
  await assert.rejects(provider.turn(ctx()), { detail: 'incomplete_stream' });
  await assert.rejects(provider.turn(ctx()), { detail: 'malformed_stream' });
});

test('ordinary model requests dispatch a 20-minute budget without changing shorter deadlines', async (t) => {
  const { profile } = await fixture(t, 'responses', (_body, res, req) => {
    if (req.url?.endsWith('/messages')) return messagesText(res, 'OK');
    if (req.url?.endsWith('/chat/completions'))
      return sse(res, chat({ content: 'OK' }), chat({}, 'stop'));
    sse(
      res,
      { type: 'response.output_text.delta', delta: 'OK' },
      { type: 'response.completed', response: { output: [] } },
    );
  });
  const active = getGlobalDispatcher();
  const dispatch = t.mock.method(active, 'dispatch');
  const trace = collectDiagnostics();
  const request = { ...ctx(), diagnostic: trace.report };
  for (const protocol of ['chat', 'responses', 'messages'] as const) {
    const reply = await createProvider({ ...profile, protocol }, key).turn({
      ...request,
      mainAgentTurn: protocol === 'responses',
    });
    assert.equal(reply.text, 'OK');
  }
  const provider = createProvider(profile, key);
  await provider.turn({ ...request, controlRecovery: true });
  await provider.turn({ ...request, chapterDraftStream: true });
  await createProvider(profile, key, 'low', 5_000).turn({
    ...request,
    budgetPurpose: 'inline-completion',
  });

  assert.deepEqual(trace.rejected, []);
  const budgets = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
  assert.deepEqual(
    budgets.map(({ fields }) => fields.totalTimeoutMs),
    [1_200_000, 1_200_000, 1_200_000, 240_000, 300_000, 5_000],
  );
  assert.equal(getGlobalDispatcher(), active);
  assert.equal(dispatch.mock.callCount(), budgets.length);
  const options = dispatch.mock.calls.map(({ arguments: [opts] }) => opts);
  for (const { headersTimeout, bodyTimeout } of options.slice(0, 3)) {
    assert.equal(headersTimeout, 1_200_000);
    assert.equal(bodyTimeout, 1_200_000);
  }
  for (const { headersTimeout, bodyTimeout } of options.slice(3)) {
    assert.ok((headersTimeout ?? 0) <= 300_000);
    assert.ok((bodyTimeout ?? 0) <= 300_000);
  }
});

for (const stop of ['total', 'cancelled'] as const) {
  test(`ordinary main-agent requests distinguish ${stop} before upstream headers`, async (t) => {
    const total = new AbortController();
    const author = new AbortController();
    const realTimeout = AbortSignal.timeout;
    t.mock.method(AbortSignal, 'timeout', (ms: number) =>
      ms === 1_200_000 ? total.signal : realTimeout(ms),
    );
    const { profile, requests } = await fixture(t, 'responses', () => {
      // A deterministic stop while waiting on headers, without a real twenty-minute wait.
      (stop === 'total' ? total : author).abort();
    });
    const trace = collectDiagnostics();
    const reply = createProvider(profile, key).turn({
      ...ctx(),
      mainAgentTurn: true,
      signal: AbortSignal.any([author.signal, AbortSignal.timeout(3_000)]),
      diagnostic: trace.report,
      dispatchBudget: new ModelDispatchBudget(),
    });
    if (stop === 'total') {
      await assert.rejects(
        reply,
        (error) =>
          error instanceof ProviderWholeBookDeadline && !error.reachedHeaders && !error.successfulSse,
      );
    } else {
      await assert.rejects(reply, { name: 'AbortError' });
    }
    assert.equal(requests.length, 1);
    assert.deepEqual(trace.rejected, []);
    const finished = trace.rows.at(-1)!;
    assert.equal(finished.event, 'model.finished');
    assert.equal(finished.fields.reason, stop === 'total' ? 'timeout' : 'cancelled');
    assert.equal(finished.fields.timeoutPhase, stop === 'total' ? 'total' : undefined);
    assert.equal(finished.fields.failureStage, 'before_headers');
    assert.equal(finished.fields.httpStatus, undefined);
  });
}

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
  assert.equal(trace.rows[1].fields.totalTimeoutMs, 18_000);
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
            fixtureCommit(context, 'synthetic', 'a'.repeat(64));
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
        fixtureCommit(context, tag, 'a'.repeat(64));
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
  assert.deepEqual(summary(), [1_014_608, 32_768]);
  assert.deepEqual(summary('output-limit-recovery'), [981_840, 65_536]);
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

const messagesEnd = (reason: string) => [
  { type: 'message_delta', delta: { stop_reason: reason } },
  { type: 'message_stop' },
];

const messagesTool = (index: number, name: string, input: unknown, id = 'call-' + index) => [
  {
    type: 'content_block_start',
    index,
    content_block: { type: 'tool_use', id, name, input },
  },
  { type: 'content_block_stop', index },
];
const recoveryText = (text: string) => [
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  { type: 'content_block_stop', index: 0 },
];

for (const [lane, count] of [
  ['agent', 16],
  ['agent', 17],
  ['agent', 30],
  ['agent', 33],
  ['task', 30],
] as const) {
  test(`a complete Messages tool batch executes in order (${lane}, ${count} calls)`, async (t) => {
    const indices = Array.from({ length: count }, (_, index) => index);
    let dispatched = 0;
    const { profile, requests } = await fixture(t, 'messages', (_body, res) => {
      if (++dispatched > 1) return messagesText(res, 'Finished.');
      sse(
        res,
        ...indices.flatMap((index) => messagesTool(index, 'book_get_context', { index })),
        ...messagesEnd('tool_use'),
      );
    });
    const trace = collectDiagnostics();
    const run = harnessFixture(trace);
    run.session.bookId = 'fixture-book';
    const provider = createProvider(profile, key);
    const system = 'Read the requested synthetic records.';
    const prompt = 'Inspect the fixture records.';
    const executed: number[] = [];
    const tools = [
      {
        name: 'book_get_context',
        description: 'Read one synthetic record',
        schema: object({ index: { type: 'integer' } }),
        async execute({ index }: Record<string, number>) {
          executed.push(index);
          return { index };
        },
      },
    ];
    if (lane === 'agent') await runAgent(run, provider, system, [], prompt, tools);
    else
      await runTaskAgent(
        run,
        run.id,
        provider,
        system,
        prompt,
        tools,
        {
          beforeRequest() {},
          finished: () => false,
        },
        ['book_get_context'],
      );

    assert.deepEqual(executed, indices);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].body.system, system);
    assert.equal(requests[1].body.system, system);
    const [calls, results] = requests[1].body.messages.slice(-2);
    assert.equal(calls.role, 'assistant');
    assert.deepEqual(
      calls.content,
      indices.map((index) => ({
        type: 'tool_use',
        id: `call-${index}`,
        name: 'book_get_context',
        input: { index },
      })),
    );
    assert.equal(results.role, 'user');
    assert.deepEqual(
      results.content,
      indices.map((index) => ({
        type: 'tool_result',
        tool_use_id: `call-${index}`,
        content: JSON.stringify({ ok: true, value: { index } }),
        is_error: false,
      })),
    );
    assert.deepEqual(
      trace.rows
        .filter(({ event }) => event === 'model.budget_dispatched')
        .map(({ fields }) => [fields.lane, fields.turn, fields.attempt]),
      [
        [lane, 1, 1],
        [lane, 2, 1],
      ],
    );
  });
}

for (const mode of ['duplicate IDs', 'cancelled'] as const) {
  test(`a Messages tool batch preserves completed writes (${mode})`, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'writer-tool-batch-'));
    const path = join(dir, 'chapter.md');
    t.after(async () => {
      await rm(path, { force: true });
      await rmdir(dir);
    });
    const cancel = new AbortController();
    const trace = collectDiagnostics();
    const receipts: ToolReceipt[] = [];
    const executed: string[] = [];
    const run = harnessFixture(trace, {
      signal: cancel.signal,
      async recordTool(receipt) {
        receipts.push(receipt);
        if (mode === 'cancelled' && receipts.length === 2) cancel.abort();
      },
    });
    run.session.bookId = 'fixture-book';
    let dispatched = 0;
    const { profile, requests } = await fixture(t, 'messages', (_body, res) => {
      switch (++dispatched) {
        case 1:
          return messagesCall(res, 'first-write', 'book_apply_changes', { text: 'first' });
        case 2:
          return sse(
            res,
            ...Array.from({ length: mode === 'duplicate IDs' ? 2 : 30 }, (_, index) =>
              messagesTool(
                index,
                'book_apply_changes',
                { text: `batch-${index}` },
                mode === 'duplicate IDs' ? 'duplicate' : `call-${index}`,
              ),
            ).flat(),
            ...messagesEnd('tool_use'),
          );
        default:
          return messagesText(res, 'Finished.');
      }
    });
    const operation = runAgent(run, createProvider(profile, key), '', [], 'Write the fixture.', [
      {
        name: 'book_apply_changes',
        description: 'Write the synthetic chapter',
        schema: object({ text: { type: 'string' } }),
        async execute({ text }, context) {
          executed.push(text);
          await appendFile(path, `${text}\n`, 'utf8');
          fixtureCommit(context, 'synthetic', text === 'first' ? 'a'.repeat(64) : 'b'.repeat(64));
          return { saved: true };
        },
      },
    ]);
    if (mode === 'duplicate IDs') {
      await assert.rejects(operation, {
        diagnosticReason: 'invalid_call',
        feedback: { id: 'runToolBatchDuplicateId' },
      });
      const rejected = trace.rows.filter(
        ({ event, fields }) => event === 'tool.rejected' && fields.turn === 2,
      );
      assert.deepEqual(
        rejected.map(({ fields }) => fields.reason),
        ['invalid_call', 'invalid_call'],
      );
    } else await assert.rejects(operation, { name: 'AbortError' });

    const expected = mode === 'duplicate IDs' ? ['first'] : ['first', 'batch-0'];
    assert.equal(requests.length, 2);
    assert.deepEqual(executed, expected);
    assert.equal(await readFile(path, 'utf8'), `${expected.join('\n')}\n`);
    assert.deepEqual(
      receipts.map(({ commitCount }) => commitCount),
      expected.map(() => 1),
    );
    for (const name of ['tool.started', 'workspace.document.committed']) {
      assert.equal(trace.rows.filter(({ event }) => event === name).length, expected.length);
    }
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
            if (mode === 'stop' && checked === 2) cancel.abort();
            return { found: mode === 'no-progress' ? 1 : checked };
          },
        },
      ],
      2,
      { bootstrap: ['book_get_context'], continueWindows: true },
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
    assert.ok(
      windows.every(({ fields }) => fields.runId === run.id && Number(fields.count) <= 2),
      JSON.stringify(windows),
    );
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

for (const stop of ['dropped', 'cancelled'] as const) {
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

test('length recovery expands output budget, reduces research payload, and completes normal tools on DeepSeek Messages maximum effort', async (t) => {
  const trace = collectDiagnostics();
  const requestBodies: {
    thinking?: { type: string };
    max_tokens: number;
    system: string;
    messages: {
      role: string;
      content: { type: string; id?: string; tool_use_id?: string; content?: string }[];
    }[];
    tools: { name: string }[];
  }[] = [];
  const readText = (marker: string) => marker.repeat(1300);
  const oldUrl = 'https://fixture.invalid/earlier';
  const newUrl = 'https://fixture.invalid/current';
  const steps = [
    [...messagesTool(1, 'web_fetch', { url: oldUrl }), ...messagesEnd('tool_use')],
    [...messagesTool(2, 'web_fetch', { url: newUrl }), ...messagesEnd('tool_use')],
    [
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'PRIVATE_INCOMPLETE_THINKING' },
      },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'truncated', name: 'book_apply_changes', input: {} },
      },
      {
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"PRIVATE_INCOMPLETE_ARGUMENT"' },
      },
      ...messagesEnd('max_tokens'),
    ],
    [
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'thinking', thinking: '' },
      },
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'PRIVATE_RECOVERY_THINKING' },
      },
      { type: 'content_block_stop', index: 0 },
      ...messagesTool(1, 'book_apply_changes', { id: 'first' }),
      ...messagesTool(2, 'book_apply_changes', { id: 'second' }),
      ...messagesEnd('tool_use'),
    ],
    [...recoveryText('First two notes saved.'), ...messagesEnd('end_turn')],
  ];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const index = requestBodies.push(JSON.parse(init.body as string)) - 1;
    assert.ok(steps[index]);
    return fixtureStream(...steps[index]);
  });
  const model = createProvider(
    {
      id: 'fixture',
      name: 'fixture',
      providerId: 'deepseek',
      model: 'deepseek-flash',
      protocol: 'messages',
      baseUrl: 'https://api.deepseek.com/anthropic',
    },
    key,
    'max',
  );
  const run = harnessFixture(trace);
  run.session.bookId = 'fixture-book';
  const writes: string[] = [];
  await runAgent(
    run,
    model,
    'Save an independent result after a sourced read.',
    [],
    'AUTHOR_GOAL: prepare, no prose.',
    [
      {
        name: 'web_fetch',
        description: 'Read a research source',
        schema: object({ url: { type: 'string' } }),
        async execute({ url }) {
          return {
            title: 'Reference',
            url,
            text: readText(url === oldUrl ? 'EARLIER_EVIDENCE ' : 'CURRENT_EVIDENCE '),
          };
        },
      },
      {
        name: 'book_apply_changes',
        description: 'Save a note',
        schema: object({ id: { type: 'string' } }),
        async execute({ id }) {
          writes.push(id);
          return { committed: [id] };
        },
      },
    ],
  );
  assert.deepEqual(writes, ['first', 'second']);
  assert.equal(requestBodies.length, 5);
  const [, , before, after, next] = requestBodies;
  for (const body of requestBodies) {
    assert.deepEqual(body.thinking, { type: 'enabled' });
    assert.deepEqual(body.output_config, { effort: 'max' });
  }
  assert.match(JSON.stringify(next.messages), /PRIVATE_RECOVERY_THINKING/);
  assert.equal(before.max_tokens, 32_768);
  assert.equal(after.max_tokens, 65_536);
  assert.equal(next.max_tokens, 32_768);
  assert.deepEqual(after.tools, before.tools);
  assert.match(after.system, /一份短小完整的资料/);
  assert.match(JSON.stringify(after.messages), /AUTHOR_GOAL/);
  assert.ok(JSON.stringify(after.messages).includes(oldUrl));
  assert.match(JSON.stringify(after.messages), /CURRENT_EVIDENCE/);
  assert.doesNotMatch(JSON.stringify(after.messages), /EARLIER_EVIDENCE|PRIVATE_INCOMPLETE/);
  for (const entry of [before, after]) {
    const calls = entry.messages
      .flatMap(({ content }) => (typeof content === 'string' ? [] : content))
      .filter(({ type }) => type === 'tool_use');
    const results = entry.messages
      .flatMap(({ content }) => (typeof content === 'string' ? [] : content))
      .filter(({ type }) => type === 'tool_result');
    assert.deepEqual(
      calls.map(({ id }) => id),
      results.map(({ tool_use_id }) => tool_use_id),
    );
  }
  const [original, recovery] = trace.rows.filter(
    ({ event, fields }) => event === 'model.budget_dispatched' && fields.turn === 3,
  );
  assert.ok(Number(recovery.fields.estimatedInput) < Number(original.fields.estimatedInput));
  assert.equal(recovery.fields.purpose, 'output-limit-recovery');
  assert.equal(recovery.fields.maxTokens, 65_536);
  assert.equal(recovery.fields.dispatchedThinkingOption, 'max');
  const recoveryEvent = trace.rows.find(
    ({ event, fields }) => event === 'model.output_limit_recovery' && fields.recovery === 'dispatched',
  );
  assert.equal(recoveryEvent?.fields.maxTokens, 65_536);
  const nextDispatch = trace.rows.find(
    ({ event, fields }) => event === 'model.budget_dispatched' && fields.turn === 4,
  );
  assert.equal(nextDispatch?.fields.dispatchedThinkingOption, 'max');
  const stop = trace.rows.find(
    ({ event, fields }) => event === 'model.finished' && fields.spanId === original.fields.spanId,
  )!;
  assert.equal(stop.fields.stopSource, 'messages_max_tokens');
  assert.equal(stop.fields.reasoningDeltas, 1);
  assert.equal(stop.fields.argumentDeltas, 1);
  assert.doesNotMatch(
    JSON.stringify(trace.rows),
    /PRIVATE_(?:INCOMPLETE|RECOVERY_THINKING)|fixture\.invalid/,
  );
  assert.deepEqual(trace.rejected, []);
});
