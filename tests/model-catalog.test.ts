import assert from 'node:assert/strict';
import { mkdir, mkdtempDisposable, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ProfileStore } from '../electron/agent/profiles.js';
import { discoverCatalogCapabilities } from '../electron/agent/provider-capabilities.js';
import { legacyModelReference } from '../shared/model-reference.js';
import { zhipuChatBase } from '../shared/model-providers.js';
import { feedbackOf } from '../electron/feedback.js';
import type { ModelCatalogConnection, ModelProfile } from '../shared/contracts.js';
import { mapHarnessThinking } from '../shared/thinking-capabilities.js';

const input = {
  name: 'Fixture',
  baseUrl: 'https://gateway.example/v1',
  protocol: 'responses',
  providerGroupId: 'codex',
  cipher: 'cipher-fixture',
} as const;
const model = { model: 'gpt-6.2-sol', thinkingOptions: ['low', 'max'] as const };
const target = (connection: ModelCatalogConnection, index = 0) => ({
  profileId: connection.id,
  modelEntryId: connection.models[index].id,
});

test('legacy arrays restore the original model without rewriting or selecting among multiple connections', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-catalog-migration-'));
  const path = join(temp.path, 'profiles.json');
  const entry = { ...input, id: 'first', model: model.model, manualLimits: { maxOutputTokens: 2048 } };
  for (const entries of [[], [entry], [entry, { ...entry, id: 'second' }]]) {
    const raw = JSON.stringify(entries);
    await writeFile(path, raw);
    const store = new ProfileStore(temp.path, async () => assert.fail('unexpected credential use'));
    await store.init();
    const catalog = store.snapshot();
    assert.equal(catalog.activeProfileId, entries.length === 1 ? 'first' : null);
    assert.deepEqual(
      catalog.profiles.map((profile) => target(profile)),
      entries.map(({ id }) => legacyModelReference(id)),
    );
    assert.equal(await readFile(path, 'utf8'), raw);
    assert.ok(!JSON.stringify(catalog).includes('cipher-fixture'));
  }
  await writeFile(path, '{"version":2,"activeProfileId":"stale","profiles":[]}');
  const corrupt = new ProfileStore(temp.path, async (value) => value);
  await assert.rejects(corrupt.init(), (e) => feedbackOf(e)?.id === 'profileFileUnreadable');
});

test('activation is global, persists independently of saving, and never substitutes another model', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-catalog-enable-'));
  const path = join(temp.path, 'profiles.json');
  const store = new ProfileStore(temp.path, async (value) => value);
  await store.init();
  const saved = await store.save({ ...input, models: [model, { model: 'another' }] });
  const [a] = saved.profiles;
  assert.equal(saved.activeProfileId, null);
  assert.deepEqual(a.models[0].thinking.options, ['low', 'max']);
  assert.deepEqual(a.models[1].thinking.options, ['default']);
  const reopened = new ProfileStore(temp.path, async (value) => value);
  await reopened.init();
  assert.equal(reopened.snapshot().activeProfileId, null);
  await store.activate(a.id);
  const [, b] = (await store.save({ ...input, models: [model] })).profiles;
  assert.equal(store.snapshot().activeProfileId, a.id);
  const accepted = await store.resolve(target(a));
  assert.equal(accepted.profile.model, model.model);
  assert.deepEqual(accepted.thinking.options, ['low', 'max']);
  await store.activate(b.id);
  assert.throws(accepted.assertCurrent, /模型不可用/);
  await assert.rejects(store.resolve(target(a)), /模型不可用/);
  assert.equal((await store.resolve(target(a), undefined, false)).key, input.cipher);
  const parked = join(temp.path, 'parked.json');
  await rename(path, parked);
  await mkdir(path);
  await assert.rejects(store.activate(a.id));
  assert.equal(store.snapshot().activeProfileId, b.id);
});

test('replacing a model invalidates its old reference and clearing an active profile does not enable its neighbor', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-catalog-replace-'));
  const store = new ProfileStore(temp.path, async (value) => value);
  await store.init();
  const [a] = (await store.save({ ...input, models: [model, { model: 'another' }] })).profiles;
  await store.activate(a.id);
  const [updated] = (
    await store.save({
      ...input,
      id: a.id,
      models: [
        { ...a.models[0], model: 'renamed' },
        { ...a.models[1], manualLimits: { maxOutputTokens: 1024 } },
      ],
    })
  ).profiles;
  assert.notEqual(a.models[0].id, updated.models[0].id);
  assert.equal(a.models[1].id, updated.models[1].id);
  await assert.rejects(store.resolve(target(a)), /模型不可用/);
  assert.equal((await store.resolve(target(updated, 1))).profile.manualLimits?.maxOutputTokens, 1024);
  const [, b] = (await store.save({ ...input, models: [] })).profiles;
  await store.remove(a.id);
  assert.deepEqual(store.snapshot(), { activeProfileId: null, profiles: [b] });
});

test('limits on an official connection override one field at a time and leave other models alone', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-catalog-limits-'));
  const store = new ProfileStore(temp.path, async () => assert.fail('no provider lookup'));
  await store.init();
  const draft = {
    ...input,
    providerGroupId: 'zhipu',
    baseUrl: zhipuChatBase,
    protocol: 'chat',
  } as const;
  const [connection] = (
    await store.save({
      ...draft,
      models: [
        { model: 'glm-5.3', manualLimits: { maxOutputTokens: 2048 } },
        { model: 'glm-5.3-flash' },
      ],
    })
  ).profiles;
  assert.deepEqual(
    connection.models.map(({ capabilities }) => [
      capabilities.contextWindow,
      capabilities.maxOutputTokens,
    ]),
    [
      [1_000_000, 2048],
      [1_000_000, 131_072],
    ],
  );
  await assert.rejects(
    store.save({
      ...draft,
      id: connection.id,
      models: [{ model: 'glm-5.3', manualLimits: { contextWindow: 100_000 } }],
    }),
    (error) => {
      const feedback = feedbackOf(error);
      return (
        feedback?.id === 'profileModelLimitInvalid' &&
        feedback.params.row === 1 &&
        feedback.params.detail.feedback?.id === 'profileOutputExceedsContext'
      );
    },
  );
  assert.deepEqual(store.snapshot().profiles, [connection]);
});

test('official capability lookup reads once and independently matches each model', async () => {
  const deepseek: ModelProfile = {
    id: 'official',
    name: 'Official',
    baseUrl: 'https://api.deepseek.com',
    protocol: 'chat',
    providerId: 'deepseek',
    model: 'deepseek-flash',
  };
  let calls = 0;
  const results = await discoverCatalogCapabilities(
    [
      deepseek,
      { ...deepseek, model: 'deepseek-v4-pro' },
      { ...deepseek, model: 'unknown' },
      { ...deepseek, baseUrl: input.baseUrl },
    ],
    'fixture',
    async () => {
      calls++;
      return Response.json({
        data: [
          { id: 'deepseek-flash', context_window: 8000, max_output_tokens: 3000 },
          { id: 'deepseek-v4-pro', context_window: 9000, max_output_tokens: 1000 },
        ],
      });
    },
  );
  assert.equal(calls, 1);
  assert.deepEqual(
    results.map(({ maxOutputTokens, source }) => [maxOutputTokens, source]),
    [
      [3000, 'provider'],
      [1000, 'provider'],
      [8192, 'generic-fallback'],
      [8192, 'generic-fallback'],
    ],
  );
});

test('new known rows default to available non-closing levels, and restoring old off never disables reasoning', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-catalog-effort-'));
  const store = new ProfileStore(temp.path, async (value) => value);
  await store.init();
  const [connection] = (
    await store.save({
      ...input,
      models: [
        { model: 'gpt-6.1-sol' },
        { model: 'gpt-6.2-sol', thinkingOptions: ['off', 'max'], defaultThinkingOption: 'off' },
        {
          model: 'manual',
          manualThinking: true,
          thinkingOptions: ['high', 'max'],
          defaultThinkingOption: 'max',
        },
      ],
    })
  ).profiles;
  assert.deepEqual(
    connection.models.map(({ thinking }) => [thinking.options, thinking.defaultOption]),
    [
      [['low', 'medium', 'high', 'xhigh', 'max'], 'medium'],
      [['max'], 'max'],
      [['high', 'max'], 'max'],
    ],
  );
  const [updated] = (
    await store.save({
      ...connection,
      baseUrl: input.baseUrl + '/new-path',
      models: connection.models,
    })
  ).profiles;
  assert.deepEqual(updated.models[2].thinking.options, ['default']);
  const [declared] = (
    await store.save({
      ...updated,
      baseUrl: input.baseUrl,
      models: [
        ...updated.models.slice(0, 2),
        {
          ...updated.models[2],
          manualThinking: true,
          confirmManualThinking: true,
          thinkingOptions: ['low'],
        },
      ],
    })
  ).profiles;
  assert.deepEqual(declared.models[2].thinking.options, ['low']);
});

test('a custom profile on an exact official route uses the mapping without gaining official limits', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-catalog-compatible-'));
  const store = new ProfileStore(temp.path, async () => assert.fail('Custom save must not probe'));
  await store.init();
  const [official] = (
    await store.save({
      name: 'Originally custom',
      baseUrl: 'https://api.deepseek.com/anthropic',
      protocol: 'messages',
      providerId: 'custom',
      cipher: 'fixture',
      models: [{ model: 'deepseek-flash', manualLimits: { maxOutputTokens: 4000 } }],
    })
  ).profiles;
  const row = official.models[0];
  assert.equal(official.providerId, 'custom');
  assert.deepEqual(row.thinking.options, ['low', 'high', 'max']);
  assert.equal(row.capabilities.contextWindow, 64_000);
  assert.equal(row.capabilities.maxOutputTokens, 4000);
  const profile = { ...official, model: row.model };
  assert.deepEqual(mapHarnessThinking(profile, 'default')?.fields, {
    thinking: { type: 'enabled' },
    output_config: { effort: 'high' },
  });
  assert.deepEqual(
    mapHarnessThinking({ ...profile, baseUrl: 'https://example.invalid/anthropic' }, 'default')?.fields,
    {},
  );
});

test('switching between GenAI spellings of the same resource keeps the row identity and prevents duplicate requests', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-catalog-native-'));
  const store = new ProfileStore(temp.path, async (value) => value);
  await store.init();
  const model = { model: 'models/gemini-4-neon', manualLimits: { maxOutputTokens: 2000 } };
  const draft = { ...input, protocol: 'genai', providerGroupId: 'antigravity' } as const;
  const [before] = (await store.save({ ...draft, models: [model] })).profiles;
  const canonical = { ...before.models[0], model: 'gemini-4-neon' };
  const [after] = (await store.save({ ...before, models: [canonical] })).profiles;
  assert.equal(after.models[0].id, before.models[0].id);
  assert.deepEqual(after.models[0].manualLimits, model.manualLimits);
  await assert.rejects(
    store.save({ ...after, models: [canonical, model] }),
    (error) => feedbackOf(error)?.id === 'profileDuplicateModel',
  );
});
