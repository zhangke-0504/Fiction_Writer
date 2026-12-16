import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { WorkspaceService } from '../electron/workspace.js';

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
