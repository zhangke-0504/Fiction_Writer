import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  rmdir,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { FileTools } from '../electron/agent/files.js';
import { RunManager } from '../electron/agent/runs.js';
import { Journal } from '../electron/journal.js';
import {
  isWorkspaceMigrationArgument,
  migrateWorkspaceData,
  workspaceMigrationSource,
} from '../electron/workspace-migration.js';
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

test('workspace roots separate Windows binaries, writable data, and the existing profile', async (t) => {
  const { root, userData } = await fixture(t);
  const appPath = join(root, 'checkout');
  const dev = resolveWorkspacePaths({ appPath, userData });
  const installedAt = (root: string) =>
    resolveWorkspacePaths({
      appPath: join(root, 'app', 'resources', 'app.asar'),
      executablePath: join(root, 'app', 'Fiction Writer.exe'),
      packagedWindows: true,
      userData,
    });
  const defaultRoot = join(root, 'AppData', 'Local', 'Programs', 'Fiction Writer');
  const customRoot = join(root, '长篇 小说', 'Fiction Writer');
  const installed = installedAt(customRoot);
  const testRoot = join(root, 'test-output');
  const isolated = resolveWorkspacePaths({ appPath, userData, testRoot, packagedWindows: true });
  assert.deepEqual(dev, {
    dataRoot: join(appPath, 'data'),
    libraryRoot: join(appPath, 'data', 'library'),
    stateRoot: join(appPath, 'data', 'state'),
    userData,
  });
  assert.equal(installed.libraryRoot, join(customRoot, 'data', 'library'));
  assert.equal(installed.stateRoot, join(customRoot, 'data', 'state'));
  assert.equal(installed.userData, userData);
  assert.equal(installedAt(defaultRoot).dataRoot, join(defaultRoot, 'data'));
  for (const invalid of [
    undefined,
    'app/Fiction Writer.exe',
    join(root, 'win-unpacked', 'Fiction Writer.exe'),
  ]) {
    assert.throws(
      () => resolveWorkspacePaths({ appPath, userData, packagedWindows: true, executablePath: invalid }),
      /无法解析安装数据目录/,
    );
  }
  assert.equal(isolated.libraryRoot, join(testRoot, 'library'));
  assert.equal(isolated.stateRoot, join(testRoot, 'state'));
  assert.equal(isolated.userData, userData);

  await prepareWorkspacePaths(isolated);
  assert.deepEqual(await readdir(isolated.libraryRoot), []);
  assert.deepEqual(await readdir(join(isolated.stateRoot, 'sessions')), []);
  await mkdir(installed.dataRoot, { recursive: true });
  await writeFile(installed.libraryRoot, 'occupied');
  await assert.rejects(prepareWorkspacePaths(installed), (error: Error) =>
    error.message.includes(installed.libraryRoot),
  );
  assert.equal(await readFile(installed.libraryRoot, 'utf8'), 'occupied');
  assert.deepEqual(await readdir(installed.dataRoot), ['library']);
  assert.deepEqual(await readdir(customRoot), ['data']);
  await assert.rejects(readdir(join(defaultRoot, 'data')), { code: 'ENOENT' });

  await prepareWorkspacePaths(dev);
  await mkdir(userData, { recursive: true });
  const legacyProfile = join(userData, 'profiles.json');
  const profile = join(dev.stateRoot, 'profiles.json');
  const history = join(dev.stateRoot, 'sessions', 'session.jsonl');
  const logs = join(dev.stateRoot, 'logs');
  const diagnostic = join(logs, 'backend-2026-01-01.jsonl');
  const chapter = join(dev.libraryRoot, 'chapter.md');
  await mkdir(logs);
  await Promise.all([
    writeFile(profile, '{}'),
    writeFile(legacyProfile, '{}'),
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
  for (const path of [history, profile, legacyProfile, diagnostic])
    await assert.rejects(files.attachments([path]));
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

test('installed migration arguments require one explicit absolute path and cannot trigger normal startup', async (t) => {
  const { root } = await fixture(t);
  const source = join(root, 'old workspace', 'data');
  const args = ['--migrate-data', '--from-data', source];
  assert.ok(args.some(isWorkspaceMigrationArgument));
  assert.equal(workspaceMigrationSource(args, true), source);
  assert.equal(workspaceMigrationSource(['--migrate-data', `--from-data=${source}`], true), source);
  assert.equal(workspaceMigrationSource(['--migrate-data'], false), undefined);
  assert.ok(['--from-data'].some(isWorkspaceMigrationArgument));
  assert.ok(!['--inspect=0', source].some(isWorkspaceMigrationArgument));
  assert.throws(() => workspaceMigrationSource(args, false), /只能与/);
  assert.throws(() => workspaceMigrationSource(args.slice(1), true), /只能与/);
  for (const invalid of [
    args.slice(0, 2),
    [...args, '--from-data', source],
    ['--migrate-data', '--from-data=relative'],
  ])
    assert.throws(() => workspaceMigrationSource(invalid, true), /绝对数据目录/);
});

test('explicit import copies library, history and recovery state, not logs or settings', async (t) => {
  const paths = await fixture(t);
  const sourceDataRoot = join(paths.root, 'source checkout', 'data');
  const workspace = new WorkspaceService({ libraryRoot: join(sourceDataRoot, 'library') });
  await workspace.init();
  const { id: bookId } = await workspace.createBook({ title: '迁入作品', summary: '合成样稿' });
  const id = randomUUID();
  const earlier = 'Conversation before the import';
  const history =
    JSON.stringify({
      session: {
        id,
        bookId,
        cwd: workspace.bookRoot(bookId),
        label: 'Before',
        updated: new Date().toISOString(),
      },
      line: { role: 'user', text: earlier },
    }) + '\n';
  const included = [
    [join('library', bookId, '.fiction-writer', 'memory.json'), '{"version":1}'],
    [join('library', '.trash', 'another-book', 'book.md'), 'Trashed fixture'],
    [join('state', 'sessions', id + '.jsonl'), history],
    [join('state', 'sessions', `${id}.writing-artifacts`, 'fragment.md'), 'Writing state'],
    [join('state', 'edit-review', 'proposed.json'), '{}'],
    [join('state', 'pending-book-deletions', 'stable.pending'), ''],
  ];
  const excluded = [
    [join('state', 'logs', 'backend-2026-01-01.jsonl'), 'source-only diagnostics'],
    [join('state', 'profiles.json'), 'source-only config'],
    [join('electron-user-data', 'Preferences'), 'source-only settings'],
  ];
  for (const [file, text] of [...included, ...excluded]) {
    await mkdir(join(sourceDataRoot, file, '..'), { recursive: true });
    await writeFile(join(sourceDataRoot, file), text);
  }
  const imported = await migrateWorkspaceData({ ...paths, sourceDataRoot });
  assert.equal(imported.outcome, 'migrated');
  for (const [file, text] of included)
    assert.equal(await readFile(join(paths.dataRoot, file), 'utf8'), text);
  for (const [file] of excluded)
    await assert.rejects(readFile(join(paths.dataRoot, file)), { code: 'ENOENT' });
  for (const [file, text] of [...included, ...excluded])
    assert.equal(await readFile(join(sourceDataRoot, file), 'utf8'), text);
  const installed = new WorkspaceService({ libraryRoot: join(paths.dataRoot, 'library') });
  await installed.init();
  const runs = new RunManager(join(paths.dataRoot, 'state'), new Journal(() => {}));
  await runs.init((book) => installed.bookRoot(book));
  const [session] = runs.snapshot().sessions;
  assert.equal(session.session.id, id);
  assert.deepEqual(session.messages, [{ role: 'user', text: earlier }]);
  assert.equal(session.session.cwd, await realpath(join(paths.dataRoot, 'library', bookId)));
});

test('explicit import fails closed for invalid, overlapping and linked sources, and can retry', async (t) => {
  const paths = await fixture(t);
  const sourceDataRoot = join(paths.root, 'data');
  const attempt = () => migrateWorkspaceData({ ...paths, sourceDataRoot });
  const sourceSessions = join(sourceDataRoot, 'state', 'sessions');
  const earlierStaging = join(paths.root, 'project', '.data-migration', 'interrupted');
  await mkdir(earlierStaging, { recursive: true });
  await writeFile(join(earlierStaging, 'incomplete'), 'partial');
  await mkdir(sourceDataRoot);
  await assert.rejects(migrateWorkspaceData({ ...paths, sourceDataRoot: 'relative' }), /绝对数据目录/);
  await assert.rejects(migrateWorkspaceData({ ...paths, sourceDataRoot: paths.root }), /重合或嵌套/);
  await assert.rejects(attempt(), /没有书库或会话/);
  await mkdir(paths.dataRoot);
  await assert.rejects(attempt(), /迁移目标已存在/);
  assert.deepEqual(await readdir(paths.dataRoot), []);
  await rmdir(paths.dataRoot);

  await mkdir(join(sourceDataRoot, 'state'));
  await symlink(earlierStaging, sourceSessions, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(attempt(), /迁移来源不是普通目录/);
  await assert.rejects(readdir(paths.dataRoot), { code: 'ENOENT' });
  await unlink(sourceSessions);
  await mkdir(sourceSessions);
  await writeFile(join(sourceSessions, 'history.jsonl'), 'original');
  assert.deepEqual(await attempt(), {
    outcome: 'migrated',
    libraryFiles: 0,
    sessionFiles: 1,
    missingLibrary: true,
    missingSessions: false,
  });
  assert.deepEqual(await readdir(join(paths.dataRoot, 'library')), []);
  assert.equal(await readFile(join(sourceSessions, 'history.jsonl'), 'utf8'), 'original');
  assert.equal(await readFile(join(earlierStaging, 'incomplete'), 'utf8'), 'partial');
});
