import assert from 'node:assert/strict';
import { mkdir, mkdtempDisposable, readFile, readdir, rename, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ProfileStore } from '../electron/agent/profiles.js';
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
    JSON.parse(raw).map(({ cipher }: { cipher: string }) => cipher),
    ['cipher-first', 'cipher-last'],
  );
  assert.deepEqual(await readdir(dir.path), ['profiles.json']);
  const restarted = new ProfileStore(dir.path, async (cipher) => `decrypted-${cipher}`, noDiscover);
  await restarted.init();
  assert.deepEqual(restarted.list(), store.list());
  await assert.rejects(restarted.resolve(target.id), /请先选择一个已保存的模型配置/);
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
  assert.equal(await readFile(path, 'utf8'), '[]');
});
