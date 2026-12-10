import { test, expect, _electron as electron, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ModelProfile } from '../../shared/contracts';
import { modelFixtureRpc, saveModelFixture } from './model-fixtures';

const list = (page: Page) => modelFixtureRpc<ModelProfile[]>(page, 'profiles.list');

test('normal startup ignores the old profile file and saves encrypted settings only under its data root', async ({}, info) => {
  const root = info.outputPath('first');
  const otherRoot = info.outputPath('second');
  const userDataFile = join(root, 'electron-user-data', 'profiles.json');
  const dataFile = join(root, 'state', 'profiles.json');
  const legacy = JSON.stringify([
    {
      id: 'legacy',
      name: 'legacy',
      model: 'legacy',
      baseUrl: 'http://127.0.0.1:1/v1',
      protocol: 'chat',
      cipher: 'legacy-fixture',
    },
  ]);
  const key = 'synthetic-key-for-storage-check';
  const launch = (path: string) =>
    electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: path } });
  await mkdir(dirname(userDataFile), { recursive: true });
  await writeFile(userDataFile, legacy);
  let app = await launch(root);
  let id: string;
  try {
    const page = await app.firstWindow();
    await expect.poll(() => list(page)).toEqual([]);
    ({ id } = await saveModelFixture(
      page,
      {
        name: 'Data-root fixture',
        model: 'test-model',
        baseUrl: 'http://127.0.0.1:1/v1',
        protocol: 'chat',
        apiKey: key,
      },
      false,
    ));
    const saved = await readFile(dataFile, 'utf8');
    expect(saved).not.toContain(key);
    expect(JSON.parse(saved)).toMatchObject({
      version: 2,
      activeProfileId: null,
      profiles: [expect.objectContaining({ id, cipher: expect.any(String) })],
    });
    expect(await readFile(userDataFile, 'utf8')).toBe(legacy);
  } finally {
    await app.close();
  }
  app = await launch(root);
  try {
    const page = await app.firstWindow();
    await expect.poll(async () => (await list(page)).map((profile) => profile.id)).toEqual([id]);
  } finally {
    await app.close();
  }
  app = await launch(otherRoot);
  try {
    const page = await app.firstWindow();
    await expect.poll(() => list(page)).toEqual([]);
    expect(await readFile(userDataFile, 'utf8')).toBe(legacy);
  } finally {
    await app.close();
  }
});
