import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ProfileStore } from '../electron/agent/profiles.js';
import {
  isProfileMigrationArgument,
  migrateModelProfiles,
  profileMigrationSource,
} from '../electron/profile-migration.js';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-profiles-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, userData: join(root, 'legacy'), stateRoot: join(root, 'project', 'data', 'state') };
}

const profile = {
  id: 'profile-keep-id',
  name: 'Synthetic profile',
  model: 'local-fixture',
  baseUrl: 'http://127.0.0.1:1/v1',
  protocol: 'chat',
  cipher: 'synthetic-ciphertext',
};
const stored = (name = profile.name) =>
  Buffer.from(JSON.stringify([{ ...profile, name }], null, 4) + '\r\n');

test('model profile import arguments are explicit and require an absolute source', async (t) => {
  const { root } = await fixture(t);
  const file = join(root, 'previous install', 'profiles.json');
  assert.ok(isProfileMigrationArgument('--migrate-profiles'));
  assert.ok(isProfileMigrationArgument('--from-profiles'));
  assert.ok(!isProfileMigrationArgument('--migrate-data'));
  assert.equal(profileMigrationSource(['--migrate-profiles']), undefined);
  assert.equal(profileMigrationSource(['--migrate-profiles', '--from-profiles', file]), file);
  assert.equal(profileMigrationSource(['--migrate-profiles', `--from-profiles=${file}`]), file);
  assert.throws(() => profileMigrationSource(['--from-profiles', file]), /需要与/);
  for (const args of [
    ['--from-profiles'],
    ['--from-profiles=relative'],
    [`--from-profiles=${file}`, '--from-profiles', file],
  ])
    assert.throws(() => profileMigrationSource(['--migrate-profiles', ...args]), /绝对文件路径/);
});

test('profile import preserves the source, stored ID and ciphertext even with existing writing data', async (t) => {
  const paths = await fixture(t);
  const source = join(paths.userData, 'profiles.json');
  const book = join(paths.root, 'project', 'data', 'library', 'fixture.md');
  const target = join(paths.stateRoot, 'profiles.json');
  await mkdir(paths.userData);
  await mkdir(join(paths.root, 'project', 'data', 'library'), { recursive: true });
  await writeFile(source, stored());
  await writeFile(book, 'Original manuscript');
  assert.deepEqual(await migrateModelProfiles(paths), { outcome: 'migrated', target });
  assert.deepEqual(await readFile(target), await readFile(source));
  assert.deepEqual(await readdir(paths.stateRoot), ['profiles.json']);
  assert.equal(await readFile(book, 'utf8'), 'Original manuscript');
  const profiles = new ProfileStore(paths.stateRoot, async (cipher) => {
    assert.equal(cipher, profile.cipher);
    return 'fixture-plaintext-only-in-memory';
  });
  await profiles.init();
  const catalog = profiles.snapshot();
  assert.equal(catalog.activeProfileId, profile.id);
  assert.equal(catalog.profiles[0].id, profile.id);
  assert.ok(!('cipher' in catalog.profiles[0]));
  assert.equal(
    (
      await profiles.resolve({
        profileId: profile.id,
        modelEntryId: catalog.profiles[0].models[0].id,
      })
    ).key,
    'fixture-plaintext-only-in-memory',
  );
  await writeFile(target, stored('destination edited'));
  await assert.rejects(migrateModelProfiles(paths), /不会覆盖/);
  assert.deepEqual(await readFile(target), stored('destination edited'));
  assert.deepEqual(await readFile(source), stored());
});

test('profile import preserves a versioned catalog and its explicit empty activation', async (t) => {
  const paths = await fixture(t);
  await mkdir(paths.userData);
  const source = join(paths.userData, 'profiles.json');
  const { model, ...connection } = profile;
  const bytes = Buffer.from(
    JSON.stringify(
      {
        version: 2,
        activeProfileId: null,
        profiles: [{ ...connection, models: [{ id: 'kept-row', model, thinkingOptions: [] }] }],
      },
      null,
      4,
    ) + '\r\n',
  );
  await writeFile(source, bytes);
  const result = await migrateModelProfiles(paths);
  assert.equal(result.outcome, 'migrated');
  assert.deepEqual(await readFile(join(paths.stateRoot, 'profiles.json')), bytes);
  const store = new ProfileStore(paths.stateRoot, async () =>
    assert.fail('must not decrypt upon import'),
  );
  await store.init();
  assert.equal(store.snapshot().activeProfileId, null);
  assert.equal(store.snapshot().profiles[0].models[0].id, 'kept-row');
});

test('profile import reports missing and invalid sources without leaking file contents', async (t) => {
  const paths = await fixture(t);
  const target = join(paths.stateRoot, 'profiles.json');
  const bad = join(paths.root, 'profiles.json');
  assert.deepEqual(await migrateModelProfiles(paths), { outcome: 'none' });
  await assert.rejects(migrateModelProfiles({ ...paths, sourcePath: bad }), /来源不存在/);
  await assert.rejects(migrateModelProfiles({ ...paths, sourcePath: 'relative' }), /绝对文件路径/);
  await writeFile(bad, 'sensitive-fixture-marker is not JSON');
  await assert.rejects(migrateModelProfiles({ ...paths, sourcePath: bad }), (error: Error) => {
    assert.match(error.message, /模型配置文件格式无效/);
    assert.doesNotMatch(error.message, /sensitive-fixture-marker/);
    return true;
  });
  const linked = join(paths.root, 'linked-source');
  await mkdir(paths.userData);
  await symlink(paths.userData, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(migrateModelProfiles({ ...paths, sourcePath: linked }), /不是普通文件/);
  await assert.rejects(readFile(target), { code: 'ENOENT' });
  await mkdir(join(paths.root, 'project', 'data'), { recursive: true });
  await writeFile(paths.stateRoot, 'occupied state');
  await writeFile(bad, stored());
  await assert.rejects(migrateModelProfiles({ ...paths, sourcePath: bad }));
  assert.equal(await readFile(paths.stateRoot, 'utf8'), 'occupied state');
  assert.deepEqual(await readFile(bad), stored());
});

test('two simultaneous profile imports cannot overwrite the first publication', async (t) => {
  const paths = await fixture(t);
  const files = [join(paths.root, 'first.json'), join(paths.root, 'second.json')];
  const target = join(paths.stateRoot, 'profiles.json');
  await Promise.all(files.map((path, i) => writeFile(path, stored(`fixture-${i}`))));
  const results = await Promise.allSettled(
    files.map((sourcePath) => migrateModelProfiles({ ...paths, sourcePath })),
  );
  const winner = results.findIndex((r) => r.status === 'fulfilled');
  assert.ok(winner >= 0);
  const rejected = results[1 - winner];
  assert.ok(rejected.status === 'rejected');
  assert.match(String(rejected.reason), /不会覆盖/);
  assert.deepEqual(await readFile(target), stored(`fixture-${winner}`));
  assert.deepEqual(await readdir(paths.stateRoot), ['profiles.json']);
});

test('profile import rejects a redirected data root before creating the state directory', async (t) => {
  const paths = await fixture(t);
  const redirected = join(paths.root, 'unrelated-directory');
  const oldFile = join(paths.root, 'profiles.json');
  await mkdir(redirected);
  await mkdir(join(paths.root, 'project'));
  await writeFile(oldFile, stored());
  await symlink(
    redirected,
    join(paths.root, 'project', 'data'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await assert.rejects(migrateModelProfiles({ ...paths, sourcePath: oldFile }), /不是普通目录/);
  assert.deepEqual(await readdir(redirected), []);
});
