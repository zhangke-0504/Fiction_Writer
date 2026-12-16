import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BookCopies } from '../electron/book-copies.js';
import { WorkspaceService } from '../electron/workspace.js';
import { renderDocument } from '../electron/documents.js';

async function setup(t: TestContext) {
  const libraryRoot = await mkdtemp(join(tmpdir(), 'writer-copy-'));
  t.after(() => rm(libraryRoot, { recursive: true, force: true }));
  const open = async () => {
    const service = new WorkspaceService({ libraryRoot });
    await service.init();
    return service;
  };
  const service = await open();
  const { id } = await service.createBook({
    title: '同名书',
    genre: '题材',
    style: '文风',
    summary: '摘要\n\n简介第二段',
  });
  return { service, id, libraryRoot, root: service.bookRoot(id), open };
}

test('duplicates all saved manuscript files with local references intact and fresh state', async (t) => {
  const { service, id, root, open } = await setup(t);
  const book = await service.readDocument(id, { type: 'book', id });
  const synopsis = book.body + ' ' + id;
  await service.writeDesktopDocument(id, {
    ...book,
    fields: { ...book.fields, author: '作者' },
    body: synopsis,
  });
  const files = new Map([
    ['outline.md', '<!-- beat:begin -->\n开场'],
    [
      'subjects/hero.md',
      renderDocument({ type: 'subject', id: 'hero' }, { kind: 'character', name: '主角' }, '人物'),
    ],
    [
      'foreshadowing/start.md',
      renderDocument(
        { type: 'clue', id: 'start' },
        { title: '线索', subjectIds: ['hero'], setupChapterId: 'b' },
        '伏笔',
      ),
    ],
    ['chapters/a.md', renderDocument({ type: 'chapter', id: 'a' }, { title: '同名', order: 2 }, '')],
    [
      'chapters/b.md',
      renderDocument(
        { type: 'chapter', id: 'b' },
        { title: '同名', order: 1, beatIds: ['begin'] },
        '正文\r\n',
      ),
    ],
  ]);
  for (const [name, body] of files) await writeFile(join(root, name), body);
  for (const name of ['.fiction-writer/memory.json', 'notes.md', 'chapters/export.txt'])
    await writeFile(join(root, name), 'not a manuscript');
  await service.reconcileBookTime(id);
  const original = (await service.listBooks()).books[0];
  const { book: pending, publish } = await service.prepareDuplicate(id);
  const copy = pending.id;
  assert.notEqual(copy, id);
  await publish();
  const reopened = await open();
  const view = await reopened.listBooks();
  assert.deepEqual(
    view.books.find((b) => b.id === id),
    original,
  );
  const duplicate = view.books.find((b) => b.id === copy)!;
  assert.equal(duplicate.title, original.title);
  assert.equal(duplicate.lastEditedAt, null);
  assert.equal(duplicate.createdAt, pending.createdAt);
  const copied = await reopened.readDocument(copy, { type: 'book', id: copy });
  assert.deepEqual(copied.fields, { ...book.fields, id: copy, author: '作者' });
  assert.equal(copied.body, synopsis);
  const dest = reopened.bookRoot(copy);
  assert.deepEqual((await reopened.readBook(copy)).diagnostics, []);
  for (const [name, body] of files) assert.equal(await readFile(join(dest, name), 'utf8'), body);
  assert.deepEqual(await readdir(join(dest, '.fiction-writer')), ['library.json']);
  assert.ok(!(await readdir(dest)).includes('notes.md'));
  assert.deepEqual((await readdir(join(dest, 'chapters'))).sort(), ['a.md', 'b.md']);
  assert.deepEqual(
    (await reopened.readNavigation(copy)).documents.filter((d) => d.type === 'chapter').map((d) => d.id),
    ['b', 'a'],
  );
  await writeFile(join(dest, 'chapters/b.md'), 'changed outside');
  assert.equal(await readFile(join(root, 'chapters/b.md'), 'utf8'), files.get('chapters/b.md'));
  await reopened.moveBookToTrash(id);
  await reopened.deleteBook(id, undefined, 'trash');
  assert.equal((await reopened.readDocument(copy, { type: 'book', id: copy })).body, synopsis);
});

test('only a pending row exists before publication, and a stale library scan cannot resurrect it', async (t) => {
  const { service, id, root } = await setup(t);
  const finished = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let events = 0;
  const copies = new BookCopies(service, () => {
    if (++events === 2) finished.resolve();
  });
  const copy = await copies.start(id, async () => {
    ready.resolve();
    await release.promise;
  });
  await ready.promise;
  const read = () => service.listBooks();
  const pending = await copies.libraryView(read);
  assert.equal(pending.books.length, 1);
  assert.deepEqual(pending.pendingCopies, [copy]);
  await assert.rejects(service.checkedRoot(copy.id));
  const final = await copies.libraryView(async () => {
    const view = await read();
    release.resolve();
    await finished.promise;
    return view;
  });
  assert.equal(final.books.length, 2);
  assert.deepEqual(final.pendingCopies, []);
  assert.equal(final.copyFailure, undefined);
  await service.deleteBook(copy.id);
  assert.ok(await readFile(join(root, 'book.md')));
});

for (const kind of ['managed', 'external', 'trash', 'unreadable', 'occupied', 'write'] as const) {
  test(`copy refuses partial publication after ${kind} failure and allows retry`, async (t) => {
    const { service, id, root, libraryRoot } = await setup(t);
    const initial = await readFile(join(root, 'book.md'));
    const { book, publish } = await service.prepareDuplicate(id);
    const outline = join(root, 'outline.md');
    const target = service.bookRoot(book.id);
    if (kind === 'unreadable') await unlink(outline);
    await assert.rejects(
      publish(async () => {
        if (kind === 'managed') {
          const doc = await service.readDocument(id, { type: 'outline', id: 'outline' });
          await service.writeDesktopDocument(id, { ...doc, body: 'changed' });
        }
        if (kind === 'external') await writeFile(outline, 'changed');
        if (kind === 'trash') await service.moveBookToTrash(id);
        if (kind === 'occupied') await writeFile(target, 'keep');
        if (kind === 'write') throw new Error('disk full');
      }),
    );
    if (kind === 'trash') await service.restoreTrashedBook(id);
    if (kind === 'unreadable') await writeFile(outline, '');
    if (kind === 'occupied') assert.equal(await readFile(target, 'utf8'), 'keep');
    else await assert.rejects(readdir(target), { code: 'ENOENT' });
    assert.equal(
      (await readdir(libraryRoot)).some((n) => n.startsWith('.pending-copy-')),
      false,
    );
    assert.deepEqual(await readFile(join(root, 'book.md')), initial);
    if (kind === 'managed' || kind === 'external')
      assert.equal(await readFile(outline, 'utf8'), 'changed');
    await (await service.prepareDuplicate(id)).publish();
    assert.equal((await service.listBooks()).books.length, 2);
  });
}

test('restart removes only owned staging while retaining published copies and unrelated directories', async (t) => {
  const { service, id, open, libraryRoot } = await setup(t);
  const { book, publish } = await service.prepareDuplicate(id);
  await publish();
  const orphan = randomUUID();
  const dir = join(libraryRoot, '.pending-copy-' + orphan);
  const other = join(libraryRoot, '.pending-copy-' + randomUUID());
  await mkdir(dir);
  await writeFile(join(dir, '.owner'), orphan);
  await mkdir(other);
  await writeFile(join(other, '.owner'), 'unrelated');
  const restarted = await open();
  const view = await restarted.listBooks();
  assert.deepEqual(view.books.map((b) => b.id).sort(), [id, book.id].sort());
  assert.equal(view.diagnostics.length, 0);
  await assert.rejects(readdir(dir), { code: 'ENOENT' });
  assert.equal(await readFile(join(other, '.owner'), 'utf8'), 'unrelated');
});
