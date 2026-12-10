import assert from 'node:assert/strict';
import { mkdir, mkdtempDisposable, readFile, readdir, rename, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SingleModelStore as ProfileStore } from './single-model-store.js';
import { fallbackCapabilities } from '../electron/agent/provider-capabilities.js';
import { feedbackOf } from '../electron/feedback.js';

const input = {
  name: 'Fixture profile',
  model: 'fixture',
  baseUrl: 'http://127.0.0.1:9/v1',
  providerId: 'deepseek',
  protocol: 'chat',
} as const;

const noDecrypt = async () => assert.fail('Deletion must not decrypt a key');
const noDiscover = async () => assert.fail('Deletion must not query a provider');

test('hard deletion removes only the requested profile and its ciphertext across restart', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'fw-profile-delete-'));
  const store = new ProfileStore(dir.path, noDecrypt, noDiscover);
  await store.init();
  const first = await store.save({ ...input, cipher: 'cipher-first' });
  const target = await store.save({ ...input, cipher: 'cipher-target' });
  const last = await store.save({ ...input, cipher: 'cipher-last' });

  await store.remove(target.id);
  assert.deepEqual(
    store.list().map(({ id }) => id),
    [first.id, last.id],
  );
  const raw = await readFile(join(dir.path, 'profiles.json'), 'utf8');
  assert.ok(!raw.includes(target.id) && !raw.includes('cipher-target'));
  assert.deepEqual(
    JSON.parse(raw).profiles.map(({ cipher }: { cipher: string }) => cipher),
    ['cipher-first', 'cipher-last'],
  );
  assert.deepEqual(await readdir(dir.path), ['profiles.json']);
  const restarted = new ProfileStore(dir.path, async (cipher) => `decrypted-${cipher}`, noDiscover);
  await restarted.init();
  assert.deepEqual(restarted.list(), store.list());
  await assert.rejects(restarted.resolve(target.id), /所选模型不可用/);
  assert.equal((await restarted.resolve(last.id)).key, 'decrypted-cipher-last');
  await assert.rejects(
    restarted.remove(target.id),
    (error) => feedbackOf(error)?.id === 'profileMissing',
  );
});

test('deletion shares the save queue and a failed write preserves the current set', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'fw-profile-delete-queue-'));
  const path = join(dir.path, 'profiles.json');
  const parked = join(dir.path, 'profiles-before-failure.json');
  const enteredDiscovery = Promise.withResolvers<void>();
  const releaseDiscovery = Promise.withResolvers<void>();
  const store = new ProfileStore(
    dir.path,
    async (cipher) => cipher,
    async (profile) => {
      enteredDiscovery.resolve();
      await releaseDiscovery.promise;
      return fallbackCapabilities(profile);
    },
  );
  await store.init();
  const target = await store.save({ ...input, cipher: 'target' });
  const keep = await store.save({ ...input, cipher: 'keep' });
  const saving = store.save({
    ...input,
    id: target.id,
    model: 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com',
    cipher: 'updated-target',
  });
  await enteredDiscovery.promise;
  const removing = store.remove(target.id);
  releaseDiscovery.resolve();
  await Promise.all([saving, removing]);
  assert.deepEqual(
    store.list().map(({ id }) => id),
    [keep.id],
  );

  const before = await readFile(path, 'utf8');
  await rename(path, parked);
  await mkdir(path);
  await assert.rejects(
    store.remove(keep.id),
    (error) => feedbackOf(error)?.id === 'profileDeleteFailed',
  );
  assert.equal((await store.resolve(keep.id)).key, 'keep');
  assert.deepEqual(await readdir(dir.path), ['profiles-before-failure.json', 'profiles.json']);
  assert.equal(await readFile(parked, 'utf8'), before);
  await rmdir(path);
  await rename(parked, path);
  await store.remove(keep.id);
  assert.deepEqual(store.list(), []);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {
    version: 2,
    activeProfileId: null,
    profiles: [],
  });
});

test('saving a grouped custom connection retains the group and manual limits without discovery', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'fw-grouped-profile-'));
  const store = new ProfileStore(dir.path, noDecrypt, noDiscover);
  await store.init();
  const settings = {
    ...input,
    providerId: 'custom',
    providerGroupId: 'deepseek',
    model: 'deepseek-flash',
    protocol: 'messages',
    baseUrl: 'https://api.deepseek.com/anthropic',
    manualLimits: { contextWindow: 120_000 },
  } as const;
  const saved = await store.save({ ...settings, cipher: 'fixture-cipher' });
  assert.equal(saved.providerId, 'custom');
  assert.equal(saved.providerGroupId, 'deepseek');
  assert.deepEqual(saved.capabilities, {
    contextWindow: 120_000,
    maxOutputTokens: 8192,
    source: 'manual',
  });
  await store.save({ ...settings, id: saved.id, manualLimits: { maxOutputTokens: 2048 } });
  const restarted = new ProfileStore(dir.path, noDecrypt, noDiscover);
  await restarted.init();
  const [read] = restarted.list();
  assert.equal(read.id, saved.id);
  assert.equal(read.providerGroupId, 'deepseek');
  assert.deepEqual(read.manualLimits, { maxOutputTokens: 2048 });
  assert.deepEqual(read.capabilities, {
    contextWindow: 64_000,
    maxOutputTokens: 2048,
    source: 'manual',
  });
});

test('existing grouped and unassigned custom profiles retain their identity, key and saved group on edit', async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), 'fw-existing-profile-'));
  const path = join(dir.path, 'profiles.json');
  const grouped = {
    ...input,
    id: 'already-grouped',
    providerId: 'custom',
    providerGroupId: 'antigravity',
    model: 'gemini-4-neon',
    protocol: 'genai',
    manualLimits: { contextWindow: 96_000, maxOutputTokens: 12_000 },
    cipher: 'opaque-fixture',
  } as const;
  const legacy = { ...grouped, id: 'old-custom', providerGroupId: undefined };
  const before = JSON.stringify([grouped, legacy]);
  await writeFile(path, before);
  const store = new ProfileStore(dir.path, noDecrypt, noDiscover);
  await store.init();
  assert.equal(await readFile(path, 'utf8'), before);
  for (const record of [grouped, legacy]) {
    const { cipher: _, ...fields } = record;
    const saved = await store.save({ ...fields, name: `Edited ${record.id}` });
    assert.equal(saved.id, record.id);
    assert.equal(saved.providerGroupId, record.providerGroupId);
    assert.deepEqual(saved.manualLimits, record.manualLimits);
    assert.ok(!('cipher' in saved));
  }
  const disk = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(disk.version, 2);
  assert.equal(disk.activeProfileId, null);
  assert.deepEqual(
    disk.profiles.map((record: { id: string; name: string; cipher: string }) => [
      record.id,
      record.name,
      record.cipher,
    ]),
    [grouped, legacy].map((record) => [record.id, `Edited ${record.id}`, record.cipher]),
  );
  const restarted = new ProfileStore(dir.path, noDecrypt, noDiscover);
  await restarted.init();
  assert.deepEqual(restarted.list(), store.list());
});
