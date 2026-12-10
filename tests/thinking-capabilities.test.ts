import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createProvider } from '../electron/agent/provider.js';
import { discoverCapabilities, savedCapabilities } from '../electron/agent/provider-capabilities.js';
import { validateDiagnostic } from '../electron/diagnostics/contract.js';
import type { ModelRequest } from '../electron/agent/model.js';
import type { ModelProfile, ThinkingOptionId } from '../shared/contracts.js';
import { providerPresets } from '../shared/model-providers.js';
import { mapThinking, resolveThinkingCapabilities } from '../shared/thinking-capabilities.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const key = 'FIXTURE_KEY_NOT_REAL';
const deepSeek: ModelProfile = {
  id: 'fixture',
  name: 'Fixture',
  providerId: 'deepseek',
  model: 'deepseek-flash',
  protocol: 'messages',
  baseUrl: 'https://api.deepseek.com/anthropic',
};

function request(): ModelRequest {
  return {
    system: 'PRIVATE_SYSTEM',
    history: [{ role: 'user', text: 'PRIVATE_INPUT' }],
    tools: [],
    signal: AbortSignal.timeout(5_000),
    onText() {},
  };
}

function reply(protocol: ModelProfile['protocol']) {
  const events =
    protocol === 'messages'
      ? [
          {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: 'PRIVATE_REPLY' },
          },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
          { type: 'message_stop' },
        ]
      : protocol === 'responses'
        ? [
            { type: 'response.output_text.delta', delta: 'PRIVATE_REPLY' },
            { type: 'response.completed', response: { output: [] } },
          ]
        : [{ choices: [{ index: 0, delta: { content: 'PRIVATE_REPLY' }, finish_reason: 'stop' }] }];
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
}

const fields = [
  'thinking',
  'reasoning_effort',
  'reasoning',
  'output_config',
  'enable_thinking',
  'think',
];
const wireFields = (body: Record<string, unknown>) =>
  Object.fromEntries(
    fields.filter((name) => Object.hasOwn(body, name)).map((name) => [name, body[name]]),
  );
const levels = ['low', 'high', 'max'] as const;
const choice = (id: ThinkingOptionId) => (id === 'off' ? 'none' : id);
const chat = (id: ThinkingOptionId) => ({ reasoning_effort: choice(id) });
const responses = (id: ThinkingOptionId) => ({ reasoning: { effort: choice(id) } });
const messages = (id: ThinkingOptionId) => ({ output_config: { effort: id } });
const toggle = (id: ThinkingOptionId) => ({ thinking: { type: id === 'off' ? 'disabled' : 'enabled' } });
const messagesThinking = (id: ThinkingOptionId) => ({
  ...toggle(id),
  ...(id === 'off' ? {} : messages(id)),
});
const chatThinking = (id: ThinkingOptionId) => ({
  ...toggle(id),
  ...(id === 'off' || id === 'on' ? {} : chat(id)),
});
const adaptive = (id: ThinkingOptionId) =>
  id === 'off' ? toggle(id) : { thinking: { type: 'adaptive' }, ...messages(id) };

test('DeepSeek accepts only the matched safe effort declaration independently of output limits', async () => {
  const lookup = async (profile: ModelProfile, effort: unknown, output = 393_216) => {
    const capabilities = await discoverCapabilities(profile, key, async () =>
      Response.json({
        data: [
          {
            id: 'other',
            context_window: 1_000_000,
            max_output_tokens: 4_096,
            effort: { supported_levels: ['low'], default_level: 'low' },
          },
          { id: 'deepseek-flash', context_window: 1_048_576, max_output_tokens: output, effort },
        ],
      }),
    );
    return { ...profile, capabilities: savedCapabilities({ ...profile, capabilities }) };
  };
  const alias = await lookup(
    { ...deepSeek, model: 'claude-sonnet-4-6' },
    {
      supported_levels: ['minimal', 'low', 'medium', 'high', 'ultra', 'PRIVATE_VALUE'],
      default_level: 'medium',
    },
  );
  assert.deepEqual(resolveThinkingCapabilities(alias), {
    options: ['off', 'low', 'high', 'max'],
    defaultOption: 'high',
    mode: 'effort',
    source: 'provider',
  });
  const independent = await lookup(
    deepSeek,
    { supported_levels: ['low', 'max'], default_level: 'low' },
    0,
  );
  assert.equal(independent.capabilities.issue, 'invalid');
  assert.deepEqual(resolveThinkingCapabilities(independent).options, ['off', 'low', 'max']);
  assert.equal(resolveThinkingCapabilities(independent).defaultOption, 'low');
  const omittedDefault = await lookup(deepSeek, { supported_levels: ['high'] });
  assert.deepEqual(resolveThinkingCapabilities(omittedDefault).options, ['default', 'off', 'high']);
  const malformed = await lookup(deepSeek, { supported_levels: { key }, default_level: key });
  assert.equal(malformed.capabilities.source, 'provider');
  assert.equal(malformed.capabilities.thinking, undefined);
  assert.equal(resolveThinkingCapabilities(malformed).source, 'provider-fallback');
  for (const patch of [
    { baseUrl: 'https://api.deepseek.com.invalid/anthropic' },
    { protocol: 'chat' as const },
    { providerId: 'qwen' as const },
  ]) {
    assert.deepEqual(resolveThinkingCapabilities({ ...alias, ...patch }).options, ['default']);
  }
  assert.deepEqual(resolveThinkingCapabilities({ ...deepSeek, model: 'unknown' }).options, ['default']);
});

const cases: {
  providerId: NonNullable<ModelProfile['providerId']>;
  model: string;
  protocol?: ModelProfile['protocol'];
  baseUrl?: string;
  choices: ThinkingOptionId[];
  start: ThinkingOptionId;
  wire: (option: ThinkingOptionId) => Record<string, unknown>;
}[] = [
  {
    providerId: 'deepseek',
    model: 'deepseek-flash',
    choices: ['off', ...levels],
    start: 'high',
    wire: messagesThinking,
  },
  {
    providerId: 'deepseek',
    model: 'deepseek-v4-pro',
    protocol: 'chat',
    baseUrl: 'https://api.deepseek.com',
    choices: ['off', ...levels],
    start: 'high',
    wire: chatThinking,
  },
  {
    providerId: 'deepseek',
    model: 'deepseek-v4-pro',
    protocol: 'responses',
    baseUrl: 'https://api.deepseek.com',
    choices: ['off', ...levels],
    start: 'high',
    wire: responses,
  },
  {
    providerId: 'openai',
    model: 'gpt-6.1-sol',
    choices: ['low', 'medium', 'high', 'xhigh', 'max'],
    start: 'medium',
    wire: responses,
  },
  {
    providerId: 'openai',
    model: 'gpt-5.2',
    protocol: 'chat',
    choices: ['off', 'low', 'medium', 'high', 'xhigh'],
    start: 'off',
    wire: chat,
  },
  {
    providerId: 'claude',
    model: 'claude-opus-4-8',
    choices: ['default', 'off', 'low', 'medium', 'high', 'xhigh', 'max'],
    start: 'default',
    wire: adaptive,
  },
  {
    providerId: 'claude',
    model: 'claude-sonnet-4-6',
    choices: ['default', 'off', 'low', 'medium', 'high', 'max'],
    start: 'default',
    wire: adaptive,
  },
  { providerId: 'zhipu', model: 'glm-5.3', choices: [...levels], start: 'max', wire: chatThinking },
  {
    providerId: 'zhipu',
    model: 'glm-5.2',
    choices: ['off', 'high', 'max'],
    start: 'max',
    wire: chatThinking,
  },
  { providerId: 'kimi', model: 'kimi-k3.1-pro', choices: [...levels], start: 'max', wire: chat },
  {
    providerId: 'kimi',
    model: 'kimi-k3.1-pro',
    protocol: 'messages',
    baseUrl: 'https://api.moonshot.cn/anthropic',
    choices: [...levels],
    start: 'max',
    wire: messages,
  },
  {
    providerId: 'kimi',
    model: 'kimi-k3',
    protocol: 'responses',
    choices: [...levels],
    start: 'max',
    wire: responses,
  },
  {
    providerId: 'qwen',
    model: 'qwen4-max',
    choices: ['off', 'on'],
    start: 'on',
    wire: (id) => ({ enable_thinking: id === 'on' }),
  },
  {
    providerId: 'qwen',
    model: 'qwen3.7-max-preview',
    choices: ['default'],
    start: 'default',
    wire: () => ({}),
  },
  {
    providerId: 'volcengine',
    model: 'doubao-seed-2-1-pro-260915',
    choices: ['off', 'low', 'medium', 'high'],
    start: 'high',
    wire: (id) => ({ reasoning_effort: id === 'off' ? 'minimal' : id }),
  },
  {
    providerId: 'volcengine',
    model: 'doubao-seed-2-0-pro-260215',
    protocol: 'responses',
    choices: ['off', 'low', 'medium', 'high'],
    start: 'medium',
    wire: (id) => ({ reasoning: { effort: id === 'off' ? 'minimal' : id } }),
  },
  {
    providerId: 'gemini',
    model: 'gemini-3-flash-preview',
    choices: ['default', 'minimal', 'low', 'medium', 'high'],
    start: 'default',
    wire: chat,
  },
  {
    providerId: 'gemini',
    model: 'gemini-2.5-flash',
    choices: ['default', 'off', 'low', 'medium', 'high'],
    start: 'default',
    wire: chat,
  },
  {
    providerId: 'ollama',
    model: 'gpt-oss:20b',
    choices: ['low', 'medium', 'high'],
    start: 'medium',
    wire: chat,
  },
  {
    providerId: 'ollama',
    model: 'gpt-oss:120b',
    protocol: 'responses',
    choices: ['low', 'medium', 'high'],
    start: 'medium',
    wire: responses,
  },
];

for (const row of cases) {
  const preset = providerPresets.find(({ id }) => id === row.providerId)!;
  const profile: ModelProfile = {
    ...deepSeek,
    providerId: row.providerId,
    model: row.model,
    protocol: row.protocol ?? preset.protocol,
    baseUrl: row.baseUrl ?? preset.baseUrl,
  };
  test(`${row.providerId}/${row.model}/${profile.protocol} only dispatches the distinct options it advertises`, async (t) => {
    const captured: Record<string, unknown>[] = [];
    t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
      captured.push(JSON.parse(String(init.body)));
      return reply(profile.protocol);
    });
    const capability = resolveThinkingCapabilities(profile);
    assert.deepEqual(capability.options, row.choices);
    assert.equal(capability.defaultOption, row.start);
    for (const option of row.choices) await createProvider(profile, key, option).turn(request());
    assert.deepEqual(
      captured.map(wireFields),
      row.choices.map((id) => (id === 'default' ? {} : row.wire(id))),
    );
    const unlisted = row.choices.includes('xhigh') ? 'on' : 'xhigh';
    if (!row.choices.includes(unlisted))
      assert.throws(() => createProvider(profile, key, unlisted), {
        diagnosticReason: 'invalid_options',
      });
    const nonmatching = { ...profile, baseUrl: 'https://local-fixture.invalid/v1' };
    assert.deepEqual(resolveThinkingCapabilities(nonmatching).options, ['default']);
    await createProvider(nonmatching, key).turn(request());
    assert.deepEqual(wireFields(captured.at(-1)!), {});
  });
}

test('actual Run dispatch diagnostics distinguish mapped, off and default without promoting raw content', async (t) => {
  const trace = collectDiagnostics();
  const runId = randomUUID();
  t.mock.method(globalThis, 'fetch', async () => reply('messages'));
  for (const [profile, option] of [
    [deepSeek, 'max'],
    [deepSeek, 'off'],
    [{ ...deepSeek, model: 'secret-model' }, 'default'],
  ] as const) {
    await createProvider(profile, key, option).turn({
      ...request(),
      directProse: true,
      budgetPurpose: 'long-writing',
      diagnostic(event, data) {
        trace.report(event, { runId, ...data });
      },
    });
  }
  const dispatches = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
  assert.deepEqual(
    dispatches.map(({ fields }) => [
      fields.thinkingOption,
      fields.dispatchedThinkingOption,
      fields.thinkingMapping,
      fields.thinkingDisabled,
    ]),
    [
      ['max', 'max', 'mapped', undefined],
      ['off', 'off', 'mapped', true],
      ['default', 'default', 'default', undefined],
    ],
  );
  assert.ok(
    dispatches.every(
      ({ fields }) => fields.runId === runId && fields.spanId && fields.requestForm === 'direct-prose',
    ),
  );
  assert.doesNotMatch(
    JSON.stringify(trace.rows),
    /PRIVATE_|example\.invalid|deepseek\.com|secret-model|FIXTURE_KEY/,
  );
  assert.deepEqual(trace.rejected, []);
  for (const bad of [
    { thinkingOption: key },
    { dispatchedThinkingOption: 'ultra' },
    { requestBody: key },
    { baseUrl: key },
  ]) {
    assert.equal(
      validateDiagnostic(
        'worker',
        { event: 'model.budget_dispatched', fields: bad },
        new Uint8Array(32),
      ),
      undefined,
    );
  }
});

test('explicit provider groups select known compatibility thinking mappings without requiring an official base', () => {
  const codex: ModelProfile = {
    ...deepSeek,
    providerId: 'custom',
    providerGroupId: 'codex',
    protocol: 'responses',
    model: 'gpt-6.2-sol',
    baseUrl: 'https://gateway.example/v1',
  };
  const antigravity: ModelProfile = {
    ...codex,
    providerGroupId: 'antigravity',
    protocol: 'genai',
    model: 'models/gemini-4-neon',
  };
  for (const [profile, options, initial, wire] of [
    [
      codex,
      ['low', 'medium', 'high', 'xhigh', 'max'],
      'medium',
      (choice: string) => ({ reasoning: { effort: choice } }),
    ],
    [
      antigravity,
      ['low', 'medium', 'high', 'xhigh'],
      'high',
      (choice: string) => ({ thinkingConfig: { thinkingLevel: choice.toUpperCase() } }),
    ],
  ] as const) {
    assert.deepEqual(resolveThinkingCapabilities(profile).options, ['default', ...options]);
    assert.equal(resolveThinkingCapabilities(profile).defaultOption, initial);
    for (const option of options) assert.deepEqual(mapThinking(profile, option)?.fields, wire(option));
    assert.deepEqual(mapThinking(profile, 'default')?.fields, {});
  }
  assert.equal(mapThinking(antigravity, 'max'), undefined);
  for (const profile of [
    { ...codex, providerGroupId: 'openai' },
    { ...codex, protocol: 'chat' },
    { ...codex, model: 'gpt-6.2-sol-unknown' },
    { ...antigravity, model: 'gemini-4-hydrogen' },
    { ...antigravity, providerGroupId: 'gemini' },
    { ...antigravity, protocol: 'chat' },
    { ...antigravity, providerGroupId: undefined },
  ] satisfies ModelProfile[]) {
    assert.deepEqual(resolveThinkingCapabilities(profile).options, ['default']);
    assert.deepEqual(mapThinking(profile)?.fields, {});
  }
  assert.deepEqual(resolveThinkingCapabilities({ ...codex, providerGroupId: undefined }).options, [
    'low',
    'medium',
    'high',
  ]);
});

test('grouped custom connections can reuse an exact official-route mapping but not a saved declaration', () => {
  const profile: ModelProfile = {
    ...deepSeek,
    providerId: 'custom',
    providerGroupId: 'deepseek',
    manualLimits: { maxOutputTokens: 1000 },
    capabilities: {
      contextWindow: 500_000,
      maxOutputTokens: 50_000,
      source: 'provider',
      thinking: { options: ['low'], defaultOption: 'low', mode: 'effort', source: 'provider' },
    },
  };
  assert.deepEqual(resolveThinkingCapabilities(profile).options, ['off', 'low', 'high', 'max']);
  assert.equal(resolveThinkingCapabilities(profile).defaultOption, 'high');
  assert.deepEqual(mapThinking(profile, 'max')?.fields, messagesThinking('max'));
  assert.deepEqual(savedCapabilities(profile), {
    contextWindow: 64_000,
    maxOutputTokens: 1000,
    source: 'manual',
  });
  assert.deepEqual(
    resolveThinkingCapabilities({ ...profile, baseUrl: 'https://other.example/anthropic' }).options,
    ['default'],
  );
});
