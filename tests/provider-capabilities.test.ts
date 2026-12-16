import assert from 'node:assert/strict';
import { mkdtemp, mkdtempDisposable, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ModelProfile } from '../shared/contracts.js';
import {
  newProfileProviderId,
  parseProfileBase,
  profileProtocol,
  providerPresets,
} from '../shared/model-providers.js';
import {
  canDiscover,
  discoverCapabilities,
  fallbackCapabilities,
  savedCapabilities,
} from '../electron/agent/provider-capabilities.js';
import { planModelBudget } from '../electron/agent/context-budget.js';
import { createProvider } from '../electron/agent/provider.js';
import { SingleModelStore as ProfileStore } from './single-model-store.js';
import { feedbackOf } from '../electron/feedback.js';

const profile: ModelProfile = {
  id: 'existing',
  name: 'DS',
  model: 'deepseek-flash',
  protocol: 'messages',
  baseUrl: 'https://api.deepseek.com/anthropic',
  providerId: 'deepseek',
};
const key = 'synthetic-auth-marker';
const cipher = 'synthetic-cipher';
const models = (id: string, context_window = 345_678, max_output_tokens = 23_456) => ({
  id,
  context_window,
  max_output_tokens,
});
const discovered = { contextWindow: 345_678, maxOutputTokens: 23_456, source: 'provider' };

test('DeepSeek discovery sends one fixed authenticated metadata request and selects the configured ID', async () => {
  let calls = 0;
  const fetcher: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(url, 'https://api.deepseek.com/models');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.body, undefined);
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${key}`);
    return Response.json({ data: [models('other', 1000, 100), models('deepseek-flash')] });
  };
  for (const model of ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'])
    assert.deepEqual(await discoverCapabilities({ ...profile, model }, key, fetcher), discovered);
  assert.equal(calls, 3);
});

test('unsupported endpoints and explicitly custom configurations never send capability credentials', async () => {
  for (const patch of [
    { baseUrl: 'https://api.deepseek.com.evil.invalid/anthropic' },
    { baseUrl: 'https://api.deepseek.com:8443/anthropic' },
    { baseUrl: 'https://api.deepseek.com' },
    { baseUrl: 'http://api.deepseek.com/anthropic' },
    { providerId: 'custom' as const },
  ]) {
    let calls = 0;
    const result = await discoverCapabilities({ ...profile, ...patch }, key, async () => {
      calls++;
      return Response.json({});
    });
    assert.equal(calls, 0);
    assert.deepEqual(result, {
      contextWindow: 64_000,
      maxOutputTokens: 8_192,
      source: 'generic-fallback',
      issue: 'not_supported',
    });
  }
});

test('new grouped profiles classify the effective preset route rather than the initially filled address', () => {
  for (const { id, baseUrl, protocol } of providerPresets)
    assert.equal(newProfileProviderId(id, baseUrl, profileProtocol(baseUrl, protocol)), id);
  assert.deepEqual(parseProfileBase(' https://API.DEEPSEEK.com:443/anthropic/v1/ '), {
    baseUrl: 'https://api.deepseek.com/anthropic/v1',
  });
  assert.deepEqual(parseProfileBase('https://api.deepseek.com/anthropic?'), { issue: 'base' });
  const base = 'https://api.deepseek.com/anthropic/v1';
  assert.equal(newProfileProviderId('deepseek', base, profileProtocol(base, 'chat')), 'deepseek');
  assert.equal(newProfileProviderId('deepseek', base, 'genai'), 'custom');
  assert.equal(newProfileProviderId('claude', base, 'messages'), 'custom');
  assert.equal(
    newProfileProviderId('deepseek', 'https://api.deepseek.com.example/anthropic', 'messages'),
    'custom',
  );
  assert.equal(
    newProfileProviderId('zhipu', 'https://open.bigmodel.cn/api/coding/paas/v4', 'chat'),
    'zhipu',
  );
  assert.equal(newProfileProviderId('ollama', 'http://127.0.0.1:11434/v1', 'chat'), 'ollama');
  assert.equal(newProfileProviderId('ollama', 'http://127.0.0.1:11435/v1', 'chat'), 'custom');
  assert.equal(newProfileProviderId('codex', 'https://api.openai.com/v1', 'responses'), 'custom');
});

test('one new profile flow keeps the official DeepSeek query and a custom gateway in the same group', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'fw-new-profile-'));
  let queries = 0;
  const store = new ProfileStore(
    dir.path,
    async (value) => {
      assert.equal(value, cipher);
      return key;
    },
    (definition, credential) =>
      discoverCapabilities(definition, credential, async (url, init) => {
        queries++;
        assert.equal(url, 'https://api.deepseek.com/models');
        assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${key}`);
        return Response.json({ data: [models(profile.model)] });
      }),
  );
  await store.init();
  const draft = {
    name: 'Preset parameters',
    model: profile.model,
    protocol: 'messages',
    providerGroupId: 'deepseek',
    baseUrl: 'https://API.DEEPSEEK.COM/anthropic/',
    cipher,
  } as const;
  const official = await store.save(draft);
  assert.equal(official.providerId, 'deepseek');
  assert.equal(official.baseUrl, profile.baseUrl);
  assert.equal(official.providerGroupId, undefined);
  assert.deepEqual(official.capabilities, discovered);
  assert.equal(queries, 1);

  const customInput = {
    ...draft,
    name: 'Gateway parameters',
    baseUrl: 'http://127.0.0.1:9/route/v1/',
    manualLimits: { maxOutputTokens: 4_000 },
  };
  const check = await store.resolveDraft(customInput);
  assert.equal(check.key, key);
  assert.equal(check.profile.providerId, 'custom');
  assert.equal(check.profile.providerGroupId, 'deepseek');
  assert.equal(check.profile.protocol, 'messages');
  assert.equal(check.profile.baseUrl, 'http://127.0.0.1:9/route/v1');
  assert.equal(store.list().length, 1);
  const custom = await store.save(customInput);
  assert.equal(custom.providerId, 'custom');
  assert.equal(custom.providerGroupId, 'deepseek');
  assert.equal(custom.baseUrl, check.profile.baseUrl);
  assert.deepEqual(custom.capabilities, {
    contextWindow: 64_000,
    maxOutputTokens: 4_000,
    source: 'manual',
  });
  const legacyStyle = await store.save({ ...draft, providerId: 'custom' });
  assert.equal(legacyStyle.providerId, 'custom');
  assert.equal(queries, 1);
});

test('missing, ambiguous, oversized, invalid and failed metadata are bounded fallbacks', async () => {
  for (const [response, issue] of [
    [() => Response.json({ data: [] }), 'model_missing'],
    [() => Response.json({ data: [models(profile.model), models(profile.model)] }), 'invalid'],
    [() => Response.json({ data: [{ id: profile.model }] }), 'invalid'],
    [() => Response.json({ data: [models(profile.model, 5, 20)] }), 'invalid'],
    [() => new Response('x'.repeat(256 * 1024 + 1)), 'invalid'],
    [() => new Response(key, { status: 401 }), 'auth'],
    [() => Response.redirect('https://not-deepseek.invalid'), 'unavailable'],
  ] as const) {
    assert.deepEqual(await discoverCapabilities(profile, key, async () => response()), {
      contextWindow: 1_048_576,
      maxOutputTokens: 393_216,
      source: 'provider-fallback',
      issue,
    });
  }
  const timed = await discoverCapabilities(
    profile,
    key,
    async (_, init) => {
      await new Promise<void>((_, reject) => {
        const keepAlive = setTimeout(() => reject(new Error('did not time out')), 1000);
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(keepAlive);
            reject(init.signal?.reason);
          },
          { once: true },
        );
      });
      throw new Error();
    },
    5,
  );
  assert.equal(timed.issue, 'timeout');
  const unknown = await discoverCapabilities({ ...profile, model: 'unknown' }, key, async () =>
    Response.json({ data: [] }),
  );
  assert.equal(unknown.source, 'generic-fallback');
});

test('profile store persists discovery and fallback, reloads without querying and never reuses different-origin credentials for discovery', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'fw-profile-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'profiles.json');
  const legacy = { ...profile, providerId: undefined, cipher };
  const gateway = { ...legacy, id: 'gateway', baseUrl: 'https://example.invalid/anthropic' };
  await writeFile(path, JSON.stringify([legacy, gateway]));
  const calls: string[] = [];
  const decrypt = async (value: string) => {
    assert.equal(value, cipher);
    return key;
  };
  const discover: typeof discoverCapabilities = (profile, key) =>
    discoverCapabilities(profile, key, async (_, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${key}`);
      calls.push(profile.model);
      return profile.model === 'deepseek-v4-pro'
        ? new Response(key, { status: 503 })
        : Response.json({ data: [models('deepseek-flash')] });
    });
  const store = new ProfileStore(dir, decrypt, discover);
  await store.init();
  assert.equal(store.list()[0].capabilities?.source, 'provider-fallback');
  assert.equal(store.list()[1].providerId, 'custom');
  assert.deepEqual(calls, []);
  const saved = await store.save(profile);
  assert.equal(saved.id, legacy.id);
  assert.deepEqual(saved.capabilities, discovered);
  const fromDisk = new ProfileStore(dir, decrypt, discover);
  await fromDisk.init();
  assert.deepEqual((await fromDisk.resolve(profile.id)).profile.capabilities, discovered);
  assert.deepEqual(calls, ['deepseek-flash']);
  const previous = await store.resolve(profile.id);
  const changed = await store.save({ ...profile, model: 'deepseek-v4-pro' });
  assert.equal(changed.capabilities?.source, 'provider-fallback');
  assert.deepEqual(previous.profile.capabilities, discovered);
  const restarted = new ProfileStore(dir, decrypt, discover);
  await restarted.init();
  assert.deepEqual((await restarted.resolve(profile.id)).profile, changed);
  await assert.rejects(restarted.save({ ...profile, id: gateway.id }), /API Key/);
  const custom = await restarted.save({ ...profile, id: gateway.id, baseUrl: gateway.baseUrl });
  assert.equal(custom.capabilities?.source, 'generic-fallback');
  assert.deepEqual(calls, ['deepseek-flash', 'deepseek-v4-pro']);
  assert.doesNotMatch(await readFile(path, 'utf8'), /synthetic-auth-marker/);
  assert.doesNotMatch(JSON.stringify(restarted.list()), /synthetic-cipher|synthetic-auth-marker/);
});

test('the official Zhipu Anthropic addresses select Messages for saved and existing profiles', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'fw-zhipu-profile-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'profiles.json');
  const zhipu = {
    name: 'My Zhipu GLM',
    model: 'glm-5.4',
    protocol: 'chat',
    providerId: 'zhipu',
    cipher,
  } as const;
  const official = 'https://open.bigmodel.cn/api/anthropic';
  const profiles = [
    { ...zhipu, id: 'legacy-root', baseUrl: official },
    { ...zhipu, id: 'legacy-versioned', baseUrl: official + '/v1' },
    { ...zhipu, id: 'standard', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
    { ...zhipu, id: 'gateway', baseUrl: 'https://open.bigmodel.cn.example.invalid/api/anthropic' },
  ];
  await writeFile(path, JSON.stringify(profiles));
  const store = new ProfileStore(dir, async () => key);
  await store.init();
  assert.deepEqual(
    store.list().map(({ protocol }) => protocol),
    ['messages', 'messages', 'chat', 'chat'],
  );
  assert.equal((await store.resolve('legacy-root')).profile.protocol, 'messages');
  for (const baseUrl of [official, official + '/v1']) {
    const saved = await store.save({ ...zhipu, baseUrl });
    assert.equal(saved.protocol, 'messages');
  }
});

const zhipuChat: ModelProfile = {
  id: 'official-zhipu',
  name: 'Zhipu Chat',
  model: 'glm-5.3',
  protocol: 'chat',
  baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
  providerId: 'zhipu',
};
const zhipuCodingChatBase = 'https://open.bigmodel.cn/api/coding/paas/v4';
const glmFallback = {
  contextWindow: 1_000_000,
  maxOutputTokens: 131_072,
  source: 'provider-fallback',
  issue: 'not_supported',
};
const genericFallback = {
  contextWindow: 64_000,
  maxOutputTokens: 8_192,
  source: 'generic-fallback',
  issue: 'not_supported',
} as const;

test('documented official Zhipu Chat model limits require no credentials lookup', async () => {
  const unexpectedLookup: typeof fetch = async () =>
    assert.fail('no metadata endpoint for this profile');
  const standardModels = [
    'glm-5.2',
    'glm-5.3',
    'glm-5.3-flash',
    'glm-5.3-flashx',
    'glm-5.3-flashx-legal',
  ];
  for (const profile of [
    ...standardModels.map((model) => ({ ...zhipuChat, model })),
    ...['glm-5.4', 'glm-5.3-flash'].map((model) => ({
      ...zhipuChat,
      baseUrl: zhipuCodingChatBase,
      model,
    })),
  ]) {
    assert.equal(canDiscover(profile), false);
    assert.deepEqual(fallbackCapabilities(profile), glmFallback);
    assert.deepEqual(await discoverCapabilities(profile, key, unexpectedLookup), glmFallback);
    assert.deepEqual(savedCapabilities(profile), glmFallback);
  }
  const model = createProvider(zhipuChat, undefined);
  const ordinary = planModelBudget(model, 'standard');
  const whole = planModelBudget(model, 'long-writing');
  assert.deepEqual([ordinary.maxTokens, ordinary.inputTokens], [32_768, 966_032]);
  assert.deepEqual([whole.maxTokens, whole.inputTokens], [65_536, 933_264]);
});

test('already saved official Zhipu Chat limits are derived without rewriting the profile', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'fw-zhipu-limits-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'profiles.json');
  const oldProfile = { ...zhipuChat, cipher, capabilities: genericFallback };
  const original = JSON.stringify([oldProfile], null, 4) + '\n';
  await writeFile(path, original);
  let decrypts = 0;
  const store = new ProfileStore(
    dir,
    async (storedCipher) => {
      assert.equal(storedCipher, cipher);
      decrypts++;
      return key;
    },
    async () => assert.fail('saving documented limits must not do remote discovery'),
  );
  await store.init();
  assert.deepEqual(store.list(), [{ ...zhipuChat, vendorId: 'zhipu', capabilities: glmFallback }]);
  assert.equal(decrypts, 0);
  assert.equal(await readFile(path, 'utf8'), original);
  const resolved = await store.resolve(zhipuChat.id);
  assert.deepEqual(resolved.profile, { ...zhipuChat, vendorId: 'zhipu', capabilities: glmFallback });
  assert.equal(resolved.key, key);
  assert.equal(decrypts, 1);
  assert.equal(await readFile(path, 'utf8'), original);
  const saved = await store.save(zhipuChat);
  assert.deepEqual(saved, { ...zhipuChat, vendorId: 'zhipu', capabilities: glmFallback });
  const disk = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(disk.profiles[0].cipher, cipher);
  assert.deepEqual(disk.profiles[0].models[0].capabilities, glmFallback);
  assert.equal(decrypts, 1);
});

test('Zhipu unknown models, proxies and Messages retain generic limits', async () => {
  const unexpectedLookup: typeof fetch = async () => assert.fail('unrecognized profiles must not query');
  for (const patch of [
    { model: 'glm-5.3-private' },
    { model: 'glm-5.4' },
    { baseUrl: 'https://open.bigmodel.cn.example.invalid/api/paas/v4' },
    { baseUrl: 'https://open.bigmodel.cn/api/anthropic/v1', protocol: 'messages' },
    { baseUrl: zhipuCodingChatBase, model: 'glm-5.3-flashx-legal' },
    { baseUrl: zhipuCodingChatBase, model: 'glm-5.3-private' },
    { providerId: 'custom' },
  ] as const) {
    const profile = { ...zhipuChat, ...patch, capabilities: genericFallback };
    assert.equal(canDiscover(profile), false);
    assert.deepEqual(savedCapabilities(profile), genericFallback);
    assert.deepEqual(await discoverCapabilities(profile, key, unexpectedLookup), genericFallback);
  }
});

test('custom limits save independently, survive reload and feed the existing request budget', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'fw-custom-model-limits-'));
  const path = join(dir.path, 'profiles.json');
  const input = { ...profile, providerId: 'custom' as const };
  const legacy = JSON.stringify([{ ...input, cipher, capabilities: discovered }]);
  await writeFile(path, legacy);
  const open = async () => {
    const store = new ProfileStore(
      dir.path,
      async () => key,
      async () => assert.fail('custom limits must never use provider discovery'),
    );
    await store.init();
    return store;
  };
  const store = await open();
  assert.deepEqual(store.list(), [{ ...input, vendorId: 'deepseek', capabilities: genericFallback }]);
  assert.equal(await readFile(path, 'utf8'), legacy);

  for (const [limits, window, output] of [
    [undefined, 64_000, 8_192],
    [{ contextWindow: 96_000 }, 96_000, 8_192],
    [{ maxOutputTokens: 4_000 }, 64_000, 4_000],
    [{ contextWindow: 120_000, maxOutputTokens: 20_000 }, 120_000, 20_000],
  ] as const) {
    const saved = await store.save({ ...input, manualLimits: limits });
    assert.equal(saved.id, input.id);
    assert.deepEqual(saved.manualLimits, limits);
    assert.deepEqual(
      saved.capabilities,
      limits
        ? {
            contextWindow: window,
            maxOutputTokens: output,
            source: 'manual',
          }
        : genericFallback,
    );
    const stored = JSON.parse(await readFile(path, 'utf8')).profiles[0].models[0];
    assert.deepEqual(stored.manualLimits, limits);
    assert.deepEqual(stored.capabilities, genericFallback);
  }

  const restarted = await open();
  const resolved = await restarted.resolve(input.id);
  assert.deepEqual(resolved.profile, store.list()[0]);
  const provider = createProvider(resolved.profile, resolved.key);
  const standard = planModelBudget(provider);
  assert.equal(standard.capabilities.source, 'manual');
  assert.equal(standard.maxTokens, 20_000);
  assert.equal(standard.inputTokens, 98_800);
  const writing = planModelBudget(provider, 'long-writing');
  assert.equal(writing.maxTokens, 20_000);
  assert.equal(writing.inputTokens, 98_800);
  const cleared = await restarted.save(input);
  assert.deepEqual(cleared, { ...input, vendorId: 'deepseek', capabilities: genericFallback });
  assert.deepEqual((await open()).list(), [cleared]);
  assert.equal(planModelBudget(provider, 'long-writing').maxTokens, 20_000);
});

test('invalid manual limits leave the saved profile unchanged and presets support overrides', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'fw-invalid-model-limits-'));
  const path = join(dir.path, 'profiles.json');
  const store = new ProfileStore(
    dir.path,
    async () => key,
    async () => assert.fail('unexpected discovery'),
  );
  await store.init();
  const { id: _, ...input } = profile;
  const custom = { ...input, providerId: 'custom' as const };
  const saved = await store.save({ ...custom, cipher, manualLimits: { maxOutputTokens: 2_048 } });
  const before = await readFile(path, 'utf8');
  for (const [manualLimits, message] of [
    [{ contextWindow: 0 }, 'profileContextWindowInvalid'],
    [{ contextWindow: Number.MAX_SAFE_INTEGER + 1 }, 'profileContextWindowInvalid'],
    [{ contextWindow: '32000' }, 'profileContextWindowInvalid'],
    [{ maxOutputTokens: 1.5 }, 'profileMaxOutputInvalid'],
    [{ maxOutputTokens: -1 }, 'profileMaxOutputInvalid'],
    [{ contextWindow: 4_096 }, 'profileOutputExceedsContext'],
    [{ maxOutputTokens: 64_001 }, 'profileOutputExceedsContext'],
    [{ contextWindow: 8_192, maxOutputTokens: 8_193 }, 'profileOutputExceedsContext'],
    [[], 'requestInvalid'],
  ] as const) {
    await assert.rejects(store.save({ ...custom, id: saved.id, manualLimits }), (error) => {
      const feedback = feedbackOf(error);
      return (
        feedback?.id === 'profileModelLimitInvalid' &&
        feedback.params.row === 1 &&
        feedback.params.detail.feedback?.id === message
      );
    });
  }
  assert.deepEqual(store.list(), [saved]);
  assert.equal(await readFile(path, 'utf8'), before);

  const preset = await store.save({
    ...input,
    providerId: 'zhipu',
    baseUrl: zhipuChat.baseUrl,
    protocol: 'chat',
    model: zhipuChat.model,
    cipher,
    manualLimits: { contextWindow: 32_000, maxOutputTokens: 2_048 },
  });
  assert.deepEqual(preset.manualLimits, { contextWindow: 32_000, maxOutputTokens: 2_048 });
  assert.deepEqual(preset.capabilities, {
    contextWindow: 32_000,
    maxOutputTokens: 2_048,
    source: 'manual',
  });
});
