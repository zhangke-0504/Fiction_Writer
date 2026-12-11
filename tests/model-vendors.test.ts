import assert from 'node:assert/strict';
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { feedbackOf } from '../electron/feedback.js';
import { fetchModelDirectory } from '../electron/agent/model-directory.js';
import { ProfileStore } from '../electron/agent/profiles.js';
import { checkProvider } from '../electron/agent/provider.js';
import { parseStoredProfiles, type StoredProfile } from '../electron/agent/profile-records.js';
import { resolveModelRoute } from '../shared/model-routes.js';
import { modelVendor, modelVendors } from '../shared/model-vendors.js';
import { profileProtocol } from '../shared/model-providers.js';
import type { ModelProfile } from '../shared/contracts.js';

const cipher = 'test-encrypted-value';
const key = 'fixture-key';
const noDecrypt = async () => assert.fail('Unexpected credential use');

const legacy = {
  id: 'legacy',
  name: 'Arbitrary label',
  protocol: 'messages',
  baseUrl: 'https://api.meta.ai',
  providerId: 'custom',
  clientFamilyId: 'claude-code',
  notes: 'old private note',
  website: 'https://fixture.invalid',
  cipher,
  models: [
    { id: 'first', model: 'z-first' },
    { id: 'second', model: 'a-second' },
  ],
} satisfies StoredProfile;

// The full UI catalog test confirms the template values including the two blank addresses.
test('all registered preset routes keep their HTTPS origin and select the defined API family', () => {
  for (const { id } of modelVendors) {
    const { baseUrl, protocol } = modelVendor(id);
    if (!baseUrl) continue;
    assert.equal(profileProtocol(baseUrl, protocol), protocol);
    const route = resolveModelRoute({ baseUrl, protocol, presetRouting: true });
    assert.equal(new URL(route.baseUrl).origin, new URL(baseUrl).origin);
    assert.ok(route.baseUrl.startsWith(baseUrl));
    assert.ok(!route.baseUrl.endsWith('/v1/v1'));
    assert.equal(route.auth, id === 'deepseek' ? 'x-api-key' : 'authorization');
    if (route.modelsUrl) assert.equal(new URL(route.modelsUrl).origin, new URL(baseUrl).origin);
  }
});

test('preset detection and discovery share operation prefixes and authentication without protocol fallback', async (t) => {
  let visited: { url: string; method?: string; auth: string | null; xApiKey: string | null }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    visited.push({
      url,
      method: init?.method,
      auth: headers.get('authorization'),
      xApiKey: headers.get('x-api-key'),
    });
    assert.equal(init?.redirect, 'error');
    return init?.method === 'GET'
      ? Response.json({ data: [{ id: 'z-first' }] })
      : new Response(null, { status: 401 });
  });
  for (const [id, request, directory] of [
    ['mistral', '/v1/chat/completions', '/v1/models'],
    ['meta', '/v1/messages', '/v1/models'],
    ['tencent', '/plan/anthropic/v1/messages', '/plan/v3/models'],
    [
      'streamlake',
      '/api/gateway/v1/endpoints/kat-coder-pro-v2.5/claude-code-proxy/v1/messages',
      '/api/gateway/v1/endpoints/kat-coder-pro-v2.5/claude-code-proxy/v1/models',
    ],
  ] as const) {
    const { baseUrl, protocol } = modelVendor(id);
    const profile: ModelProfile = {
      id,
      name: id,
      baseUrl: baseUrl!,
      protocol,
      model: 'z-first',
      presetRouting: true,
    };
    visited = [];
    assert.equal((await checkProvider(profile, key, AbortSignal.timeout(3000))).connection, false);
    assert.deepEqual(
      (await fetchModelDirectory(profile, key)).models.map(({ model }) => model),
      ['z-first'],
    );
    assert.deepEqual(visited, [
      { url: new URL(request, baseUrl).href, method: 'POST', auth: `Bearer ${key}`, xApiKey: null },
      { url: new URL(directory, baseUrl).href, method: 'GET', auth: `Bearer ${key}`, xApiKey: null },
    ]);
  }
  const { baseUrl } = legacy;
  assert.deepEqual(resolveModelRoute({ baseUrl, protocol: 'messages' }), {
    baseUrl,
    auth: 'x-api-key',
    exactMessages: false,
  });
  assert.equal(resolveModelRoute({ baseUrl, protocol: 'chat', presetRouting: true }).baseUrl, baseUrl);
  assert.equal(
    resolveModelRoute({ baseUrl: baseUrl + '/unrelated', protocol: 'messages', presetRouting: true })
      .auth,
    'x-api-key',
  );
  assert.equal(
    resolveModelRoute({ baseUrl: baseUrl + '/v1', protocol: 'messages', presetRouting: true }).baseUrl,
    baseUrl + '/v1',
  );
});

test('legacy vendor inference is read-only and persists identities without altering a versioned catalog', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-vendors-'));
  const path = join(temp.path, 'profiles.json');
  const codex: StoredProfile = {
    ...legacy,
    id: 'sol',
    baseUrl: 'https://gateway.invalid/v1',
    protocol: 'responses',
    providerGroupId: 'codex',
    models: [
      {
        id: 'sol-row',
        model: 'gpt-6.2-sol',
        thinkingOptions: ['high', 'max'],
        defaultThinkingOption: 'max',
        manualLimits: { maxOutputTokens: 4096 },
      },
    ],
  };
  const genai: StoredProfile = {
    ...legacy,
    id: 'neon',
    baseUrl: 'https://gateway.invalid/v1',
    protocol: 'genai',
    providerGroupId: 'antigravity',
    models: [{ id: 'neon-row', model: 'gemini-4-neon' }],
  };
  const profiles = [
    legacy,
    codex,
    genai,
    ...[
      ['deepseek', 'https://api.deepseek.com/anthropic', 'messages'],
      ['qianwen', 'https://maas.qianwenaiapi.com/apps/anthropic', 'messages'],
      ['qwencloud', 'https://dashscope-intl.aliyuncs.com/apps/anthropic', 'messages'],
      ['ambiguous', 'https://token-plan.maas.qianwenaiapi.com/apps/anthropic', 'messages'],
      ['unknown', 'https://gateway.invalid/v1', 'chat'],
    ].map(([id, baseUrl, protocol]) => ({ ...legacy, id, baseUrl, protocol, name: 'Misleading label' })),
  ];
  const raw = JSON.stringify({ version: 2, activeProfileId: codex.id, profiles });
  await writeFile(path, raw);
  let store = new ProfileStore(temp.path, noDecrypt);
  await store.init();
  const before = store.snapshot();
  assert.equal(await readFile(path, 'utf8'), raw);
  assert.deepEqual(
    before.profiles.map(({ vendorId }) => vendorId),
    ['meta', 'openai', 'gemini', 'deepseek', 'qianwen', 'qwencloud', 'custom', 'custom'],
  );
  assert.deepEqual(before.profiles[1].models[0].thinking.options, ['high', 'max']);
  assert.deepEqual(before.profiles[2].models[0].thinking.options, ['low', 'medium', 'high', 'xhigh']);
  const first = before.profiles[0];
  assert.ok(
    !('notes' in first) && !('website' in first) && !('clientFamilyId' in first) && !('cipher' in first),
  );
  await store.save({ ...first, name: 'Edited', vendorId: 'gemini' });
  const disk = parseStoredProfiles(await readFile(path, 'utf8'));
  assert.equal(disk.activeProfileId, 'sol');
  assert.deepEqual(
    disk.profiles.slice(1).map(({ vendorId: _, ...record }) => record),
    profiles.slice(1),
  );
  assert.deepEqual(
    disk.profiles[0].models.map(({ id }) => id),
    ['first', 'second'],
  );
  assert.equal(disk.profiles[0].notes, legacy.notes);
  assert.equal(disk.profiles[0].website, legacy.website);
  assert.equal(disk.profiles[0].cipher, cipher);
  assert.equal(disk.profiles[0].presetRouting, undefined);
  assert.equal(disk.profiles[0].vendorId, 'meta');
  store = new ProfileStore(temp.path, async (value) => {
    assert.equal(value, cipher);
    return key;
  });
  await store.init();
  assert.deepEqual(store.snapshot().profiles.slice(1), before.profiles.slice(1));
  assert.equal((await store.resolveFirstModel('legacy')).profile.model, 'z-first');
  assert.equal(store.snapshot().activeProfileId, 'sol');
});

test('new exact routes opt in, nonmatching drafts use ordinary routing, and testing empty profiles needs no key', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-vendor-route-'));
  const store = new ProfileStore(temp.path, async (value) => {
    assert.equal(value, cipher);
    return key;
  });
  await store.init();
  const { id: _, clientFamilyId: _client, ...fields } = legacy;
  const [a] = (await store.save({ ...fields, vendorId: 'custom' })).profiles;
  assert.equal(a.vendorId, 'custom');
  assert.equal(a.presetRouting, true);
  const [changed] = (await store.save({ ...a, baseUrl: 'https://api.meta.ai/other' })).profiles;
  assert.equal(changed.presetRouting, undefined);
  const b = (await store.save({ ...fields, models: [] })).profiles.at(-1)!;
  await assert.rejects(
    store.resolveFirstModel(b.id),
    (e) => feedbackOf(e)?.id === 'profileCheckNeedsModel',
  );
  assert.equal(store.snapshot().activeProfileId, null);
});
