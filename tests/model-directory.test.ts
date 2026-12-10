import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { enrichModels, fetchModelDirectory } from '../electron/agent/model-directory.js';
import { ProfileStore } from '../electron/agent/profiles.js';
import type { ModelDirectoryEntry, Protocol } from '../shared/contracts.js';
import { mergeDirectoryLimits, genericCapabilities } from '../shared/model-limits.js';

test('directory normalizes model names and sends only the matching protocol credentials via GET', async (t) => {
  const calls: { method?: string; path?: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((req, res) => {
    calls.push({ method: req.method, path: req.url, headers: req.headers });
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify(
        req.url?.includes('pageSize')
          ? {
              models: [
                { name: 'models/native', inputTokenLimit: 40_000, outputTokenLimit: 4096 },
                { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
              ],
            }
          : {
              data: [
                { id: ' target ', context_window: 80_000, max_output_tokens: -1 },
                { id: 'target' },
                { id: 'image', supported_endpoint_types: ['image-generation'] },
              ],
            },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  for (const protocol of ['chat', 'responses', 'messages', 'genai'] as const) {
    const result = await fetchModelDirectory({ baseUrl, protocol }, 'fixture');
    const call = calls.at(-1)!;
    assert.equal(call.method, 'GET');
    assert.equal(call.path, protocol === 'genai' ? '/v1/models?pageSize=1000' : '/v1/models');
    assert.equal(call.headers['anthropic-version'], protocol === 'messages' ? '2023-06-01' : undefined);
    assert.equal(call.headers['x-api-key'], protocol === 'messages' ? 'fixture' : undefined);
    assert.equal(call.headers['x-goog-api-key'], protocol === 'genai' ? 'fixture' : undefined);
    assert.equal(
      call.headers.authorization,
      ['chat', 'responses'].includes(protocol) ? 'Bearer fixture' : undefined,
    );
    assert.deepEqual(
      result.models.map(({ model, limits }) => [model, limits]),
      protocol === 'genai'
        ? [['native', { contextWindow: 40_000, maxOutputTokens: 4096, maxInputTokens: 40_000 }]]
        : [['target', { contextWindow: 80_000 }]],
    );
  }
  assert.equal(calls.length, 4);
});

test('directory has bounded same-origin fallback, no auth retry or redirect, and limits bytes and time', async () => {
  const connection = { baseUrl: 'https://example.invalid/gateway', protocol: 'chat' as const };
  const visited: string[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    visited.push(String(url));
    assert.equal(init?.redirect, 'error');
    if (visited.length === 1) return new Response(null, { status: 404 });
    return Response.json({ data: [{ id: 'works' }] });
  };
  assert.deepEqual(
    (await fetchModelDirectory(connection, 'fixture', { fetcher })).models.map(({ model }) => model),
    ['works'],
  );
  assert.deepEqual(visited, [
    'https://example.invalid/gateway/models',
    'https://example.invalid/gateway/v1/models',
  ]);
  for (const [status, issue] of [
    [401, 'auth'],
    [403, 'auth'],
    [302, 'unavailable'],
  ] as const) {
    let calls = 0;
    assert.equal(
      (
        await fetchModelDirectory(connection, 'fixture', {
          fetcher: async () => {
            calls++;
            return new Response(null, { status, headers: { location: 'https://other.invalid' } });
          },
        })
      ).issue,
      issue,
    );
    assert.equal(calls, 1);
  }
  const oversized: typeof fetch = async () => new Response(' '.repeat(2 * 1024 * 1024 + 1));
  assert.ok((await fetchModelDirectory(connection, 'fixture', { fetcher: oversized })).issue);
  const slow: typeof fetch = async (_, init) => {
    await new Promise<void>((resolve) => {
      const alarm = setTimeout(resolve, 1000);
      init?.signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(alarm);
          resolve();
        },
        { once: true },
      );
    });
    init?.signal?.throwIfAborted();
    return Response.json({ data: [] });
  };
  assert.equal(
    (await fetchModelDirectory(connection, 'fixture', { fetcher: slow, timeout: 20 })).issue,
    'timeout',
  );
});

test('catalog metadata not matched to the route is a reference, not an effective quota or field mapping', () => {
  const model = 'gpt-6.1-sol';
  const native: ModelDirectoryEntry = {
    model,
    limits: { maxOutputTokens: 1000 },
    limitSources: { maxOutputTokens: 'directory' },
  };
  const data = {
    openai: {
      npm: '@ai-sdk/openai',
      models: {
        [model]: { limit: { context: 1_050_000, output: 128_000, input: 980_000 } },
      },
    },
  };
  const [gateway] = enrichModels(
    [native],
    { baseUrl: 'https://example.invalid/v1', protocol: 'responses' },
    data,
  );
  const [official] = enrichModels(
    [native],
    { baseUrl: 'https://api.openai.com/v1', protocol: 'responses' },
    data,
  );
  assert.equal(gateway.reference?.contextWindow, 1_050_000);
  assert.deepEqual(mergeDirectoryLimits(genericCapabilities, gateway), {
    contextWindow: 64_000,
    maxOutputTokens: 1000,
    source: 'generic-fallback',
    limitSources: {
      contextWindow: 'generic-fallback',
      maxOutputTokens: 'directory',
      maxInputTokens: 'generic-fallback',
    },
  });
  assert.deepEqual(official.limits, {
    contextWindow: 1_050_000,
    maxOutputTokens: 1000,
    maxInputTokens: 980_000,
  });
  assert.equal(official.limitSources.contextWindow, 'public-catalog');
});

test('public metadata enrichment only uses a fixed anonymous URL', async () => {
  const calls: string[] = [];
  const connection = { baseUrl: 'https://gateway.invalid/tenant/v1', protocol: 'responses' as const };
  const { models } = await fetchModelDirectory(connection, 'private-fixture-key', {
    publicMetadata: true,
    fetcher: async (url, init) => {
      calls.push(String(url));
      if (calls.length === 1) return Response.json({ data: [{ id: 'gpt-6.1-sol' }] });
      assert.equal(init?.headers, undefined);
      assert.equal(init?.body, undefined);
      return Response.json({});
    },
  });
  assert.equal(models.length, 1);
  assert.deepEqual(calls, [connection.baseUrl + '/models', 'https://models.dev/api.json']);
});

test('directory results are tied to address, protocol, configuration and current key, not the renderer payload', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-directory-'));
  const path = join(temp.path, 'profiles.json');
  const draft = {
    baseUrl: 'https://example.invalid/v1',
    protocol: 'responses',
    cipher: 'cipher',
    draftId: 'first-form',
  } as const;
  let calls = 0;
  const store = new ProfileStore(temp.path, async (cipher) => cipher, undefined, {
    fetcher: async () => {
      calls++;
      return Response.json({
        data: [{ id: 'listed', context_window: 50_000, max_input_tokens: 13_000 }],
      });
    },
  });
  await store.init();
  const { token } = await store.discoverDraft(draft);
  assert.equal(typeof token, 'string');
  await assert.rejects(readFile(path), { code: 'ENOENT' });
  const save = (
    fields: Partial<{
      id: string;
      draftId: string;
      baseUrl: string;
      protocol: Protocol;
      cipher: string;
      directoryToken: string;
    }>,
  ) =>
    store.save({
      ...draft,
      name: 'Fixture',
      directoryToken: token,
      models: [{ model: 'listed' }],
      ...fields,
    });
  for (const fields of [
    { baseUrl: draft.baseUrl + '/other' },
    { protocol: 'chat' as const },
    { cipher: 'new-key' },
    { draftId: 'other-form' },
  ]) {
    assert.equal((await save(fields)).profiles.at(-1)!.models[0].baseLimits.contextWindow, 64_000);
  }
  const profile = (await save({})).profiles.at(-1)!;
  assert.equal(profile.models[0].baseLimits.contextWindow, 50_000);
  assert.equal(profile.models[0].baseLimits.maxInputTokens, 13_000);
  const { token: existingToken } = await store.discoverDraft({
    ...draft,
    id: profile.id,
    cipher: undefined,
  });
  assert.equal(
    (await save({ directoryToken: existingToken })).profiles.at(-1)!.models[0].baseLimits.contextWindow,
    64_000,
  );
  await assert.rejects(
    store.discoverDraft({
      ...draft,
      id: profile.id,
      baseUrl: 'https://elsewhere.invalid/v1',
      cipher: undefined,
    }),
    /API Key/,
  );
  assert.equal(calls, 2);
});

test('legacy client migration and reclassification preserve credentials, row IDs and the actual protocol', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-client-'));
  const path = join(temp.path, 'profiles.json');
  const base = { baseUrl: 'https://example.invalid/v1', cipher: 'opaque-fixture', providerId: 'custom' };
  const records = [
    {
      ...base,
      id: 'a',
      name: 'One',
      protocol: 'responses',
      providerGroupId: 'codex',
      model: 'gpt-6.1-sol',
    },
    {
      ...base,
      id: 'b',
      name: 'Two',
      protocol: 'messages',
      providerGroupId: 'deepseek',
      model: 'synthetic',
    },
    {
      ...base,
      id: 'c',
      name: 'Three',
      protocol: 'genai',
      providerGroupId: 'antigravity',
      model: 'gemini-4-neon',
    },
    { ...base, id: 'd', name: 'Four', protocol: 'chat', model: 'other' },
  ];
  const raw = JSON.stringify(records);
  await writeFile(path, raw);
  const open = async () => {
    const store = new ProfileStore(temp.path, async () =>
      assert.fail('Should not decrypt when reclassifying'),
    );
    await store.init();
    return store;
  };
  const store = await open();
  const catalog = store.snapshot();
  assert.equal(catalog.activeProfileId, null);
  assert.deepEqual(
    catalog.profiles.map(({ clientFamilyId }) => clientFamilyId),
    ['codex', 'claude-code', 'antigravity', undefined],
  );
  assert.equal(await readFile(path, 'utf8'), raw);
  const first = catalog.profiles[0];
  await store.activate(first.id);
  await store.save({ ...first, clientFamilyId: 'opencode' });
  const reopened = (await open()).snapshot();
  assert.equal(reopened.activeProfileId, first.id);
  assert.deepEqual(reopened.profiles[0], { ...first, clientFamilyId: 'opencode' });
  assert.equal(JSON.parse(await readFile(path, 'utf8')).profiles[0].cipher, 'opaque-fixture');
});
