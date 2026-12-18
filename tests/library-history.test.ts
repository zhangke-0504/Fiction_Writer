import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { WorkspaceService } from '../electron/workspace.js';
import { digest } from '../electron/documents.js';
import type { FileRecord } from '../electron/library-history.js';

const title = '同名';
const chapter = { type: 'chapter', id: 'one' } as const;
const outline = { type: 'outline', id: 'outline' } as const;
async function fixture(t: TestContext, beforeReplace?: (path: string) => void) {
  const libraryRoot = await mkdtemp(join(tmpdir(), 'writer-time-'));
  t.after(() => rm(libraryRoot, { recursive: true, force: true }));
  const open = async () => {
    const service = new WorkspaceService({ libraryRoot, beforeReplace });
    await service.init();
    return service;
  };
  const service = await open();
  const create = async () => (await service.createBook({ title, summary: '正文' })).id;
  const list = async (workspace = service) => (await workspace.listBooks()).books;
  return { service, create, list, open };
}

test('personal books use saved changes only, then creation time and stable IDs', async (t) => {
  const { service, create, list, open } = await fixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-02T10:00:00Z') });
  const first = await create();
  t.mock.timers.tick(2000);
  const second = await create(),
    third = await create();
  assert.deepEqual(
    (await list()).map((b) => b.id),
    [...[second, third].sort(), first],
  );
  assert.ok((await list()).every((b) => b.lastEditedAt === null));
  const original = await service.readDocument(first, outline);
  t.mock.timers.tick(2000);
  await service.writeDesktopDocument(first, { ...original, body: '新大纲' });
  const edited = (await list())[0];
  assert.equal(edited.id, first);
  assert.equal(edited.lastEditedAt, new Date().toISOString());
  t.mock.timers.tick(2000);
  assert.ok((await service.writeDesktopDocument(first, original)).error);
  await service.writeDesktopDocument(first, await service.readDocument(first, outline));
  await service.updateBookMemory(first, () => ({ value: undefined, replacement: '{}' }));
  await service.reconcileBookTime(first);
  await service.moveBookToTrash(first);
  await service.restoreTrashedBook(first);
  assert.deepEqual((await list())[0], edited);
  assert.deepEqual(await list(await open()), await list());
});

test('a partial batch records the successful write and history failures never reverse receipts', async (t) => {
  const { service, create, list } = await fixture(t, (path) => {
    if (path.endsWith('two.md')) throw new Error('blocked');
  });
  const id = await create();
  const result = await service.writeDesktopChanges(
    id,
    ['one', 'two'].map((name, index) => ({
      ...chapter,
      id: name,
      expect: null,
      fields: { title: name, order: index + 1 },
      body: '',
    })),
  );
  assert.deepEqual(result.committed, [chapter]);
  assert.ok((await list())[0].lastEditedAt);
  const path = join(service.bookRoot(id), '.fiction-writer', 'library.json');
  await unlink(path);
  await mkdir(path);
  const removed = await service.deleteDocument(id, chapter);
  assert.deepEqual(removed.committed, [chapter]);
  assert.equal((await service.listBooks()).diagnostics.length, 1);
  await rm(path, { recursive: true });
  assert.equal((await service.listBooks()).diagnostics.length, 0);
  assert.ok((await list())[0].lastEditedAt);
});

test('library rereads pick up external edits when there is no file watcher', async (t) => {
  const { service, create, list } = await fixture(t);
  const id = await create();
  assert.equal((await list())[0].lastEditedAt, null);
  const path = join(service.bookRoot(id), 'outline.md');
  await writeFile(path, 'external');
  const time = (await list())[0].lastEditedAt;
  assert.ok(time);
  await utimes(path, new Date(), new Date());
  assert.equal((await list())[0].lastEditedAt, time);
});

test('a live watcher reconciles external edits and ignores memory updates', async (t) => {
  const { service, create, list } = await fixture(t);
  const id = await create();
  const other = await create();
  const changes: string[] = [];
  const close = service.watchExternal((bookId) => {
    if (bookId) changes.push(bookId);
  });
  try {
    await writeFile(join(service.bookRoot(id), 'outline.md'), 'external edit');
    for (let i = 0; i < 100; i++) {
      if (changes.includes(id) && (await list())[0].lastEditedAt) break;
      await wait(25);
    }
    assert.deepEqual(changes, [id]);
    const [modified, unchanged] = await list();
    assert.equal(modified.id, id);
    assert.ok(modified.lastEditedAt);
    assert.equal(unchanged.id, other);
    assert.equal(unchanged.lastEditedAt, null);
    await service.updateBookMemory(other, () => ({ value: undefined, replacement: '{}' }));
    await service.checkLibraryTimes([id, other]);
    assert.deepEqual(await list(), [modified, unchanged]);
  } finally {
    close();
  }
});

test('external changes, touches, deletions and legacy books recover from manuscript files', async (t) => {
  const { service, create, list, open } = await fixture(t);
  const id = await create();
  const root = service.bookRoot(id);
  const path = join(root, 'chapters', 'one.md');
  const summary = join(root, 'book.md');
  const old = await readFile(summary);
  const legacy = new Date('2020-01-02T12:00:00Z');
  await utimes(summary, legacy, legacy);
  await utimes(join(root, 'outline.md'), legacy, legacy);
  const sidecar = join(root, '.fiction-writer', 'library.json');
  await unlink(sidecar);
  const initial = (await list(await open()))[0];
  assert.equal(initial.lastEditedAt, null);
  assert.equal(initial.createdAt, legacy.toISOString());
  const edited = new Date('2021-01-02T12:00:00Z');
  await writeFile(path, '---\ntitle: 第一章\norder: 1\n---\n文字');
  await utimes(path, edited, edited);
  await writeFile(sidecar, '{bad');
  const restarted = await open();
  assert.equal((await list(restarted))[0].lastEditedAt, edited.toISOString());
  await utimes(path, new Date(), new Date());
  await writeFile(join(root, 'notes.md'), 'unrelated');
  assert.equal(await restarted.reconcileBookTime(id), false);
  await writeFile(path, '---\ntitle: 第一章\norder: 1\n---\n更多文字');
  assert.equal(await restarted.reconcileBookTime(id), true);
  assert.equal(await restarted.reconcileBookTime(id), false);
  const last = (await list(restarted))[0].lastEditedAt!;
  await unlink(path);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(last) + 1000 });
  assert.equal((await list(await open()))[0].lastEditedAt, new Date().toISOString());
  assert.deepEqual(await readFile(summary), old);
});

async function history(root: string) {
  return JSON.parse(await readFile(join(root, '.fiction-writer', 'library.json'), 'utf8')) as {
    createdAt: string;
    lastEditedAt: string | null;
    files: Record<string, FileRecord>;
  };
}

test('precise history checks reuse a verified revision and reconcile every named edit', async (t) => {
  const { service, create } = await fixture(t);
  const id = await create();
  const root = service.bookRoot(id);
  const names = ['chapters/one.md', 'chapters/two.md', 'chapters/three.md'];
  const paths = names.map((name) => join(root, name));
  const text = (n: number, body: string) => '---\ntitle: 章节\norder: ' + n + '\n---\n' + body;
  for (const [i, path] of paths.entries()) await writeFile(path, text(i + 1, '原文'));
  await service.reconcileBookTime(id);
  await service.readIndexed(id);
  await writeFile(paths[0], text(1, '已核实'));
  const known = await service.readDocument(id, chapter);
  const reads = t.mock.method(fs, 'readFile');
  const scans = t.mock.method(fs, 'readdir');
  const bodies = () =>
    reads.mock.calls
      .map((call) => String(call.arguments[0]))
      .filter((path) => paths.includes(path))
      .sort();
  await service.reconcileBookTime(id, new Set([names[0]]));
  const first = await history(root);
  assert.equal(first.files[names[0]].revision, known.revision);
  assert.deepEqual(bodies(), []);

  await writeFile(paths[0], text(1, '新版本'));
  await writeFile(paths[1], text(2, '另一份新版本'));
  const affected = new Set(names.slice(0, 2));
  await service.reconcileBookTime(id, affected);
  const updated = await history(root);
  assert.equal(updated.files[names[0]].revision, digest(text(1, '新版本')));
  assert.equal(updated.files[names[1]].revision, digest(text(2, '另一份新版本')));
  assert.deepEqual(updated.files[names[2]], first.files[names[2]]);
  assert.deepEqual(bodies(), paths.slice(0, 2).sort());
  assert.ok(!scans.mock.calls.some((call) => call.arguments[0] === join(root, 'chapters')));
  assert.equal(await service.reconcileBookTime(id, affected), false);
  assert.equal((await history(root)).lastEditedAt, updated.lastEditedAt);
});

test('a failed inventory does not remove history and the next precise notice still retries it', async (t) => {
  const { service, create } = await fixture(t);
  const id = await create();
  const root = service.bookRoot(id);
  const name = 'chapters/one.md';
  await writeFile(join(root, name), '---\ntitle: 章节\norder: 1\n---\n正文');
  await service.reconcileBookTime(id);
  const before = await history(root);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(before.lastEditedAt!) + 2000 });
  await unlink(join(root, name));
  const read = fs.readdir;
  const blocked = t.mock.method(fs, 'readdir', async (...args: Parameters<typeof read>) => {
    if (args[0] === join(root, 'chapters')) throw new Error('Directory unavailable');
    return read(...args);
  });
  await service.reconcileBookTime(id);
  assert.deepEqual(await history(root), before);
  blocked.mock.restore();
  await service.reconcileBookTime(id, new Set(['outline.md']));
  const after = await history(root);
  assert.equal(after.files[name], undefined);
  assert.equal(after.lastEditedAt, new Date().toISOString());
  assert.equal(await service.reconcileBookTime(id), false);
});

test('a new folder at the same book path rebuilds its own history', async (t) => {
  const { service, create } = await fixture(t);
  const id = await create();
  const root = service.bookRoot(id);
  await writeFile(join(root, 'chapters', 'one.md'), '---\ntitle: 旧章\norder: 1\n---\n旧文');
  await service.reconcileBookTime(id);
  await service.readIndexed(id);
  await fs.rename(root, root + '-previous');
  await mkdir(root);
  const legacy = new Date('2020-03-02T12:00:00Z');
  const fresh = '---\ntitle: 新作品\n---\n简介';
  for (const [name, text] of [
    ['book.md', fresh],
    ['outline.md', ''],
  ]) {
    const path = join(root, name);
    await writeFile(path, text);
    await utimes(path, legacy, legacy);
  }
  await service.reconcileBookTime(id, new Set(['outline.md']));
  const rebuilt = await history(root);
  assert.equal(rebuilt.createdAt, legacy.toISOString());
  assert.equal(rebuilt.lastEditedAt, null);
  assert.equal(rebuilt.files['book.md'].revision, digest(fresh));
  assert.equal(rebuilt.files['chapters/one.md'], undefined);
});
