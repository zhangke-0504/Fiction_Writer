import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModelRequest } from '../electron/agent/model.js';
import { createProvider, ProviderError, ProviderOutputLimit } from '../electron/agent/provider.js';
import type { ModelProfile } from '../shared/contracts.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const profile: ModelProfile = {
  id: 'zhipu-control-fixture',
  name: 'Zhipu fixture',
  providerId: 'zhipu',
  model: 'glm-5.3',
  protocol: 'chat',
  baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
};

function chatStream(
  delta: object,
  finishReason: string | null = 'stop',
  precedingDeltas: object[] = [],
) {
  const event = (delta: object, stop: string | null) =>
    `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: stop }] })}\n\n`;
  const stream =
    precedingDeltas.map((earlier) => event(earlier, null)).join('') + event(delta, finishReason);
  return new Response(`${stream}data: [DONE]\n\n`, {
    headers: { 'content-type': 'text/event-stream' },
  });
}

test('compact control requests, scope verification, and chapter readback use supported low reasoning', async (t) => {
  const trace = collectDiagnostics();
  const base: ModelRequest = {
    system: 'Control fixture',
    history: [{ role: 'user', text: 'Clarify the next step.' }],
    tools: [],
    signal: AbortSignal.timeout(5_000),
    diagnostic: trace.report,
    onText() {},
  };
  const bodies: {
    model: string;
    thinking?: { type: string };
    reasoning_effort?: string;
    max_tokens?: number;
  }[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return chatStream({ content: 'A short reply.' });
  });
  const zhipu = createProvider(profile, undefined);
  const compact = { ...base, budgetPurpose: 'control-recovery' as const, controlRecovery: true };
  const verify = { ...base, budgetPurpose: 'scope-verification' as const, directToolResult: true };
  const readback = { ...base, budgetPurpose: 'readback' as const, chapterReadback: true };
  await zhipu.turn({ ...base, budgetPurpose: 'readback' });
  await zhipu.turn(readback);
  await zhipu.turn({ ...readback, budgetPurpose: 'long-writing', directProse: true });
  await zhipu.turn({
    ...base,
    budgetPurpose: 'long-writing',
    budgetBasis: 'first-whole-skill',
    controlRecovery: true,
  });
  await zhipu.turn(compact);
  await createProvider({ ...profile, model: 'glm-5.3-flash' }, undefined).turn(compact);
  await createProvider({ ...profile, baseUrl: 'https://fixture.invalid/v1' }, undefined).turn(compact);
  await zhipu.turn(verify);
  await createProvider({ ...profile, baseUrl: 'https://fixture.invalid/v1' }, undefined).turn(verify);
  await createProvider({ ...profile, baseUrl: 'https://fixture.invalid/v1' }, undefined).turn(readback);
  await createProvider(
    { ...profile, providerId: 'openai', model: 'gpt-5-mini', baseUrl: 'https://api.openai.com/v1' },
    undefined,
  ).turn(verify);
  assert.deepEqual(
    bodies.map(({ model, thinking, reasoning_effort }) => [model, thinking?.type, reasoning_effort]),
    [
      ['glm-5.3', undefined, undefined],
      ['glm-5.3', 'enabled', 'low'],
      ['glm-5.3', undefined, undefined],
      ['glm-5.3', undefined, undefined],
      ['glm-5.3', 'enabled', 'low'],
      ['glm-5.3-flash', 'enabled', 'low'],
      ['glm-5.3', undefined, undefined],
      ['glm-5.3', 'enabled', 'low'],
      ['glm-5.3', undefined, undefined],
      ['glm-5.3', undefined, undefined],
      ['gpt-5-mini', undefined, 'low'],
    ],
  );
  assert.deepEqual(
    trace.rows
      .filter(({ event }) => event === 'model.budget_dispatched')
      .map(({ fields }) => fields.effort),
    [
      undefined,
      'low',
      undefined,
      'default',
      'low',
      'low',
      'default',
      'low',
      'default',
      'default',
      'low',
    ],
  );
  assert.deepEqual(
    bodies.slice(0, 2).map(({ max_tokens }) => max_tokens),
    [2_048, 2_048],
  );
  assert.deepEqual(trace.rejected, []);
});

test('scoped recovery uses the compact budget and supported low reasoning', async (t) => {
  const trace = collectDiagnostics();
  const sent: {
    max_tokens: number;
    reasoning_effort?: string;
    thinking?: { type: string };
  }[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options: RequestInit) => {
    sent.push(JSON.parse(String(options.body)));
    return chatStream({ content: 'A concise fixture response.' });
  });
  const provider = createProvider(profile, undefined);
  const base: ModelRequest = {
    system: 'Scoped recovery fixture',
    history: [{ role: 'user', text: 'Read the current chapter evidence.' }],
    tools: [],
    budgetPurpose: 'long-writing',
    signal: AbortSignal.timeout(5_000),
    diagnostic: trace.report,
    onText() {},
  };
  const scoped = { ...base, budgetPurpose: 'scoped-recovery' as const, controlRecovery: true };
  await provider.turn({ ...base, budgetPurpose: 'standard' });
  await provider.turn(base);
  await provider.turn({ ...base, budgetBasis: 'first-whole-skill', controlRecovery: true });
  await provider.turn(scoped);
  await provider.turn({ ...scoped, controlRecovery: false });
  await createProvider({ ...profile, baseUrl: 'https://fixture.invalid/v1' }, undefined).turn(scoped);
  assert.deepEqual(
    sent.map((body) => [body.max_tokens, body.reasoning_effort, body.thinking?.type]),
    [
      [8_192, undefined, undefined],
      [65_536, undefined, undefined],
      [65_536, undefined, undefined],
      [4_096, 'low', 'enabled'],
      [4_096, undefined, undefined],
      [4_096, undefined, undefined],
    ],
  );
  assert.deepEqual(
    trace.rows
      .filter(({ event }) => event === 'model.budget_dispatched')
      .map(({ fields }) => [fields.purpose, fields.maxTokens, fields.effort]),
    [
      ['standard', 8_192, undefined],
      ['long-writing', 65_536, undefined],
      ['long-writing', 65_536, 'default'],
      ['scoped-recovery', 4_096, 'low'],
      ['scoped-recovery', 4_096, undefined],
      ['scoped-recovery', 4_096, 'default'],
    ],
  );
  assert.deepEqual(trace.rejected, []);
});

const draftCases: {
  label: string;
  profile?: Partial<ModelProfile>;
  firstRequest?: Partial<ModelRequest>;
  text?: string;
  textChars?: number;
  reasoningDeltas?: number;
  stop?: 'stop' | 'missing';
  useLow?: boolean;
}[] = [
  { label: 'official GLM-5.3', useLow: true },
  { label: 'official GLM-5.3-Flash', profile: { model: 'glm-5.3-flash' }, useLow: true },
  { label: 'GLM gateway', profile: { baseUrl: 'https://fixture.invalid/v1' } },
  { label: 'different official model', profile: { model: 'glm-4.7' } },
  { label: 'tiny prose with little reasoning', text: '客栈', textChars: 2, reasoningDeltas: 127 },
  {
    label: 'tiny prose after substantial reasoning',
    text: ' \n' + '客'.repeat(32) + '\t',
    textChars: 32,
    reasoningDeltas: 128,
    useLow: true,
  },
  { label: '33 characters in one event', text: '客'.repeat(33), textChars: 33, reasoningDeltas: 128 },
  {
    label: 'long prose in one event',
    text: '客'.repeat(70_000),
    textChars: 65_535,
    reasoningDeltas: 128,
  },
  { label: 'cap without deltas', reasoningDeltas: 0 },
  { label: 'no length terminal', stop: 'missing' },
  { label: 'successful response', stop: 'stop' },
  { label: 'ordinary chapter', firstRequest: { budgetPurpose: 'chapter-writing' } },
  { label: 'whole-book control call', firstRequest: { chapterDraftStream: false } },
];

for (const row of draftCases) {
  test(`chapter reasoning uses the visible text count at a length stop (${row.label})`, async (t) => {
    const trace = collectDiagnostics();
    const activeProfile = { ...profile, ...row.profile };
    const draft: ModelRequest = {
      system: 'Chapter fixture',
      history: [{ role: 'user', text: 'Write a scene.' }],
      tools: [],
      budgetPurpose: 'long-writing',
      outputTarget: 4_096,
      chapterDraftStream: true,
      directProse: true,
      signal: AbortSignal.timeout(5_000),
      diagnostic: trace.report,
      onText() {},
    };
    const bodies: {
      model: string;
      thinking?: { type: string };
      reasoning_effort?: string;
      max_tokens: number;
    }[] = [];
    t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      if (bodies.length === 2 && row.useLow) return chatStream({ reasoning_content: 'Plan' }, 'length');
      return bodies.length === 1
        ? chatStream(
            { content: row.text },
            row.stop === 'missing' ? null : (row.stop ?? 'length'),
            Array.from({ length: row.reasoningDeltas ?? 1 }, () => ({ reasoning_content: 'Plan' })),
          )
        : chatStream({ content: 'A complete scene.' });
    });
    const provider = createProvider(activeProfile, undefined);
    const first = provider.turn({ ...draft, ...row.firstRequest });
    if (row.stop === 'stop') assert.equal((await first).text, '');
    else if (row.stop === 'missing') await assert.rejects(first, { detail: 'incomplete_stream' });
    else
      await assert.rejects(first, (cause: unknown) => {
        assert.ok(cause instanceof ProviderOutputLimit);
        assert.equal(cause.proseReasoningAdapted, row.useLow ?? false);
        assert.equal(cause.stopSource, 'chat_length');
        assert.equal(cause.feedback?.id, 'chatOutputLimit');
        return true;
      });
    if (row.useLow)
      await assert.rejects(provider.turn(draft), {
        proseReasoningAdapted: false,
        stopSource: 'chat_length',
      });
    assert.equal((await provider.turn(draft)).text, 'A complete scene.');
    if (row.useLow) {
      await provider.turn({ ...draft, chapterDraftStream: false, budgetPurpose: 'chapter-writing' });
      await provider.turn({ ...draft, chapterDraftStream: false });
      await createProvider(activeProfile, undefined).turn(draft);
    }
    assert.ok(bodies.every((body) => body.model === activeProfile.model && body.max_tokens === 4_096));
    assert.deepEqual(
      bodies.map(({ thinking, reasoning_effort }) => [thinking?.type, reasoning_effort]),
      row.useLow
        ? [
            [undefined, undefined],
            ['enabled', 'low'],
            ['enabled', 'low'],
            [undefined, undefined],
            [undefined, undefined],
            [undefined, undefined],
          ]
        : [
            [undefined, undefined],
            [undefined, undefined],
          ],
    );
    const budgets = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
    assert.equal(budgets[1]?.fields.effort, row.useLow ? 'low' : 'default');
    const terminal = trace.rows.find(({ event }) => event === 'model.finished')?.fields;
    assert.equal(terminal?.textChars, row.firstRequest ? undefined : (row.textChars ?? 0));
    if (row.useLow) {
      assert.equal(terminal?.providerStop, 'output_limit');
      assert.equal(terminal?.reasoningDeltas, row.reasoningDeltas ?? 1);
      assert.equal(terminal?.spanId, budgets[0]?.fields.spanId);
      assert.equal(budgets.at(-1)?.fields.effort, 'default');
    }
    if (row.text) assert.equal(terminal?.textDeltas, 1);
    assert.deepEqual(trace.rejected, []);
  });
}

test('only the official Zhipu balance response is classified as quota exhausted', async (t) => {
  const marker = 'PRIVATE_UPSTREAM_QUOTA_MESSAGE';
  const trace = collectDiagnostics();
  const cases = [
    { status: 429, code: '1113', expected: 'quota_exhausted' },
    { status: 429, code: 1113, expected: 'quota_exhausted' },
    { status: 429, code: '1302', expected: 'http_error' },
    { status: 429, code: '1308', expected: 'http_error' },
    { status: 429, expected: 'http_error' },
    { status: 429, code: '1113', gateway: true, expected: 'http_error' },
    { status: 401, code: '1113', expected: 'auth' },
    { status: 400, code: '1113', expected: 'http_error' },
  ] as const;
  let index = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    const row = cases[index++];
    return Response.json(
      { error: { code: 'code' in row ? row.code : undefined, message: marker } },
      { status: row.status },
    );
  });
  for (const row of cases) {
    const provider = createProvider(
      'gateway' in row ? { ...profile, baseUrl: 'https://fixture.invalid/v1' } : profile,
      undefined,
    );
    await assert.rejects(
      provider.turn({
        system: 'Balance fixture',
        history: [{ role: 'user', text: 'Check connection.' }],
        tools: [],
        signal: AbortSignal.timeout(5_000),
        diagnostic: trace.report,
        onText() {},
      }),
      (error: unknown) => {
        assert.ok(error instanceof ProviderError);
        assert.equal(error.detail ?? error.kind, row.expected);
        assert.doesNotMatch(error.message, new RegExp(marker));
        return true;
      },
    );
    const terminal = trace.rows.at(-1);
    assert.equal(terminal?.event, 'model.finished');
    assert.equal(terminal?.fields.reason, row.expected);
    assert.equal(terminal?.fields.httpStatus, row.status);
    assert.equal(terminal?.fields.outcome, 'failed');
  }
  assert.doesNotMatch(JSON.stringify(trace.rows), new RegExp(marker));
  assert.deepEqual(trace.rejected, []);
});
