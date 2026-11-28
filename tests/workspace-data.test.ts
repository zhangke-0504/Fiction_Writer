import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { FileTools } from '../electron/agent/files.js';
import { migrateWorkspaceData } from '../electron/workspace-migration.js';
import { prepareWorkspacePaths, resolveWorkspacePaths } from '../electron/workspace-paths.js';
import { WorkspaceService } from '../electron/workspace.js';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-data-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return {
    root,
    documents: join(root, 'Documents'),
    userData: join(root, 'electron-profile'),
    dataRoot: join(root, 'project', 'data'),
  };
}

test('workspace roots use the app, installed executable or isolated test directory', async (t) => {
  const { root, userData } = await fixture(t);
  const appPath = join(root, 'checkout');
  const dev = resolveWorkspacePaths({ appPath, userData });
  const installed = resolveWorkspacePaths({
    appPath: join(root, 'Fiction Writer', 'resources', 'app.asar'),
    executablePath: join(root, 'Fiction Writer', 'Fiction Writer.exe'),
    userData,
  });
  const testRoot = join(root, 'test-output');
  const isolated = resolveWorkspacePaths({ appPath, userData, testRoot });
  assert.deepEqual(dev, {
    dataRoot: join(appPath, 'data'),
    libraryRoot: join(appPath, 'data', 'library'),
    stateRoot: join(appPath, 'data', 'state'),
    profileRoot: userData,
  });
  assert.equal(installed.libraryRoot, join(root, 'Fiction Writer', 'data', 'library'));
  assert.equal(installed.stateRoot, join(root, 'Fiction Writer', 'data', 'state'));
  assert.equal(isolated.libraryRoot, join(testRoot, 'library'));
  assert.equal(isolated.stateRoot, join(testRoot, 'state'));
  assert.equal(isolated.profileRoot, isolated.stateRoot);

  await prepareWorkspacePaths(isolated);
  assert.deepEqual(await readdir(isolated.libraryRoot), []);
  assert.deepEqual(await readdir(join(isolated.stateRoot, 'sessions')), []);
  await mkdir(installed.dataRoot, { recursive: true });
  await writeFile(installed.libraryRoot, 'occupied');
  await assert.rejects(prepareWorkspacePaths(installed), (error: Error) =>
    error.message.includes(installed.libraryRoot),
  );

  await prepareWorkspacePaths(dev);
  await mkdir(userData, { recursive: true });
  const profile = join(userData, 'profiles.json');
  const history = join(dev.stateRoot, 'sessions', 'session.jsonl');
  const logs = join(dev.stateRoot, 'logs');
  const diagnostic = join(logs, 'backend-2026-01-01.jsonl');
  const chapter = join(dev.libraryRoot, 'chapter.md');
  await mkdir(logs);
  await Promise.all([
    writeFile(profile, '{}'),
    writeFile(history, '{}'),
    writeFile(diagnostic, '{}'),
    writeFile(chapter, 'fixture'),
  ]);
  const files = new FileTools(
    new WorkspaceService({ libraryRoot: dev.libraryRoot }),
    dev.stateRoot,
    undefined,
    userData,
  );
  for (const path of [history, profile, diagnostic]) await assert.rejects(files.attachments([path]));
  assert.equal((await files.attachments([chapter]))[0].text, 'fixture');
});

test('migration verifies and preserves book files, memory and session journals', async (t) => {
  const paths = await fixture(t);
  const book = join('library', 'test-book');
  const sourceBook = join(paths.documents, 'Fiction_Writer', book);
  const sourceSessions = join(paths.userData, 'sessions');
  const memory = join('.fiction-writer', 'memory.json');
  await mkdir(join(sourceBook, '.fiction-writer'), { recursive: true });
  await mkdir(join(sourceBook, 'chapters'));
  await mkdir(sourceSessions, { recursive: true });
  await writeFile(join(sourceBook, 'book.md'), '# 迁移测试\r\n');
  await writeFile(join(sourceBook, memory), '{"version":1}');
  const session = '11111111-1111-4111-8111-111111111111.jsonl';
  await writeFile(join(sourceSessions, session), '{"session":{"cwd":"old"}}\n{');
  await writeFile(join(paths.userData, 'profiles.json'), '{}');

  assert.deepEqual(await migrateWorkspaceData(paths), {
    outcome: 'migrated',
    libraryFiles: 2,
    sessionFiles: 1,
    missingLibrary: false,
    missingSessions: false,
  });
  for (const file of ['book.md', memory])
    assert.deepEqual(
      await readFile(join(paths.dataRoot, book, file)),
      await readFile(join(sourceBook, file)),
    );
  const targetSession = join(paths.dataRoot, 'state', 'sessions', session);
  assert.deepEqual(await readFile(targetSession), await readFile(join(sourceSessions, session)));
  assert.deepEqual(await readdir(join(paths.dataRoot, book, 'chapters')), []);
  assert.deepEqual(await readdir(join(paths.dataRoot, 'state')), ['sessions']);
  await writeFile(targetSession, 'new history');
  await assert.rejects(migrateWorkspaceData(paths), /迁移目标已存在/);
  assert.equal(await readFile(targetSession, 'utf8'), 'new history');
  assert.match(await readFile(join(sourceSessions, session), 'utf8'), /old/);
});

test('a failed or interrupted migration leaves data retryable and handles absent sources', async (t) => {
  const paths = await fixture(t);
  assert.deepEqual(await migrateWorkspaceData(paths), { outcome: 'none' });
  const sourceLibrary = join(paths.documents, 'Fiction_Writer', 'library');
  await mkdir(sourceLibrary, { recursive: true });
  await mkdir(paths.userData);
  await writeFile(join(sourceLibrary, 'readme.md'), 'original');
  const sourceSessions = join(paths.userData, 'sessions');
  await writeFile(sourceSessions, 'invalid, occupied by a file');
  const previous = join(paths.root, 'project', '.data-migration', 'interrupted');
  await mkdir(previous, { recursive: true });
  await writeFile(join(previous, 'unverified'), 'partial');

  await assert.rejects(migrateWorkspaceData(paths), /迁移来源不是普通目录/);
  await assert.rejects(readdir(paths.dataRoot), { code: 'ENOENT' });
  assert.equal(await readFile(join(sourceLibrary, 'readme.md'), 'utf8'), 'original');
  await unlink(sourceSessions);
  assert.deepEqual(await migrateWorkspaceData(paths), {
    outcome: 'migrated',
    libraryFiles: 1,
    sessionFiles: 0,
    missingLibrary: false,
    missingSessions: true,
  });
  assert.deepEqual(await readdir(join(paths.dataRoot, 'state', 'sessions')), []);
  assert.equal(await readFile(join(previous, 'unverified'), 'utf8'), 'partial');
});
