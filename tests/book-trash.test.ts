import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { RunManager } from '../electron/agent/runs.js';
import { BookDeletions } from '../electron/book-deletions.js';
import { Journal } from '../electron/journal.js';
import { WorkspaceService } from '../electron/workspace.js';

const hasFeedback = (id: string) => (error: unknown) =>
  (error as { feedback?: { id: string } }).feedback?.id === id;

async function fixture(t: TestContext, beforeReplace?: (path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'fiction-writer-trash-'));
  const state = join(root, 'state');
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library'), beforeReplace });
  await workspace.init();
  const openRuns = async () => {
    const runs = new RunManager(state, new Journal(() => {}));
    await runs.init((id) => workspace.bookRoot(id));
    return runs;
  };
  const runs = await openRuns();
  t.after(async () => {
    await runs.stopAll();
    await rm(root, { recursive: true, force: true });
  });
  const makeBook = () => workspace.createBook({ title: '同名小说', summary: '已保存的稿件' });
  const lifecycle = (manager = runs, clear?: (bookId: string) => Promise<void>) =>
    new BookDeletions(state, workspace, manager, () => {}, undefined, clear);
  return { root, state, workspace, openRuns, runs, makeBook, lifecycle };
}

async function eventually(condition: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await condition()) return;
    await delay(15);
  }
  assert.fail('timed out waiting for recovery');
}

test('move and restore keep the same manuscript, sidecars and sessions across restart', async (t) => {
  const { workspace, makeBook, runs, openRuns, lifecycle } = await fixture(t);
  const { id } = await makeBook();
  const other = await makeBook();
  const service = lifecycle();
  const active = workspace.bookRoot(id);
  const trash = workspace.trashBookRoot(id);
  const session = await runs.create({ bookId: id, cwd: active }, 'Novel');
  const ordinary = await runs.create({ cwd: active }, 'Folder');
  const sibling = await runs.create({ bookId: other.id, cwd: workspace.bookRoot(other.id) }, 'Sibling');
  const original = await readFile(join(active, 'book.md'));
  await mkdir(join(active, '.fiction-writer'), { recursive: true });
  await writeFile(join(active, '.fiction-writer', 'memory.json'), '{"note":"saved"}');
  await writeFile(join(active, 'chapters', 'extra.md'), 'previous version');
  await assert.rejects(service.purge(id), hasFeedback('bookTrashNotFound'));
  await service.move(id);
  assert.deepEqual(await readFile(join(trash, 'book.md')), original);
  assert.equal(await workspace.bookDirectoryMissing(id), true);
  assert.equal(await service.confirmedMissing(id), false);
  await assert.rejects(workspace.readBook(id), hasFeedback('bookDirectoryUnavailable'));
  const restarted = await openRuns();
  const reloaded = lifecycle(restarted);
  assert.equal(restarted.get(session.id).session.id, session.id);
  assert.equal(restarted.get(ordinary.id).session.missing, undefined);
  const view = await reloaded.libraryView();
  assert.deepEqual(
    view.books.map((b) => b.id),
    [other.id],
  );
  assert.equal(view.trash[0]?.id, id);
  assert.ok(view.trash[0]?.trashedAt);
  await mkdir(active);
  await writeFile(join(active, 'replacement.txt'), 'keep');
  await assert.rejects(reloaded.restore(id), hasFeedback('bookTrashConflict'));
  await assert.rejects(workspace.readBook(id), hasFeedback('bookDirectoryUnavailable'));
  assert.equal(await readFile(join(active, 'replacement.txt'), 'utf8'), 'keep');
  await rm(active, { recursive: true });
  await unlink(join(trash, 'book.md'));
  assert.equal((await reloaded.libraryView()).trash[0]?.title, '同名小说');
  await writeFile(join(trash, 'book.md'), original);
  await reloaded.restore(id);
  assert.deepEqual(await readFile(join(active, 'book.md')), original);
  assert.equal(await readFile(join(active, 'chapters', 'extra.md'), 'utf8'), 'previous version');
  assert.equal(
    await readFile(join(active, '.fiction-writer', 'memory.json'), 'utf8'),
    '{"note":"saved"}',
  );
  await reloaded.move(id);
  await reloaded.purge(id);
  assert.throws(() => restarted.get(session.id));
  assert.equal(restarted.get(ordinary.id).session.id, ordinary.id);
  assert.equal(restarted.get(sibling.id).session.id, sibling.id);
  assert.equal(await workspace.trashDirectoryMissing(id), true);
});

test('moving stops an active run and serializes an admitted session and a manuscript write', async (t) => {
  const writing = Promise.withResolvers<void>();
  const finishWrite = Promise.withResolvers<void>();
  const { workspace, makeBook, runs, lifecycle } = await fixture(t, async () => {
    writing.resolve();
    await finishWrite.promise;
  });
  const { id } = await makeBook();
  const target = { bookId: id, cwd: workspace.bookRoot(id) };
  const session = await runs.create(target, 'Active');
  const ready = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  const epoch = runs.targetEpoch(target);
  runs.start(session.id, 'Test a held run', async (ctx) => {
    ready.resolve();
    await new Promise<void>((resolve) =>
      ctx.signal.addEventListener(
        'abort',
        () => {
          stopped.resolve();
          resolve();
        },
        { once: true },
      ),
    );
  });
  await ready.promise;
  const accept = Promise.withResolvers<void>();
  const admitted = runs.create(target, 'Admitted before move', () => accept.promise);
  const outline = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
  const write = workspace.writeChanges(id, [
    { ...outline, body: 'Committed before move', expect: outline.revision },
  ]);
  await writing.promise;
  const service = lifecycle();
  const move = service.move(id);
  try {
    await assert.rejects(runs.create(target, 'Too late'), hasFeedback('runWorkspaceUnavailable'));
    assert.throws(
      () => runs.start(session.id, 'Too late', async () => {}),
      hasFeedback('runWorkspaceUnavailable'),
    );
    accept.resolve();
    await stopped.promise;
    assert.equal(await workspace.bookDirectoryMissing(id), false);
  } finally {
    accept.resolve();
    finishWrite.resolve();
  }
  const created = await admitted;
  assert.equal((await write).error, undefined);
  await move;
  assert.equal(runs.get(session.id).run?.status, 'cancelled');
  assert.equal(runs.get(created.id).session.id, created.id);
  assert.equal(
    await readFile(join(workspace.trashBookRoot(id), 'outline.md'), 'utf8'),
    'Committed before move',
  );
  await service.restore(id);
  assert.throws(
    () => runs.start(session.id, 'Stale', async () => {}, undefined, undefined, epoch),
    hasFeedback('runWorkspaceUnavailable'),
  );
});

test('purge records stay visible after directory removal and legacy records never target trash', async (t) => {
  const { workspace, makeBook, lifecycle, state } = await fixture(t);
  const first = await makeBook();
  const legacy = await makeBook();
  const mixed = await makeBook();
  const fail = lifecycle(undefined, async () => {
    throw new Error('test blocks associated cleanup');
  });
  await fail.move(first.id);
  await assert.rejects(fail.purge(first.id), hasFeedback('bookDeleteArtifactsFailed'));
  assert.equal(await workspace.trashDirectoryMissing(first.id), true);
  assert.equal((await fail.libraryView()).trash[0]?.pendingPurge, true);
  await assert.rejects(fail.restore(first.id), hasFeedback('bookTrashPending'));
  await fail.move(mixed.id);
  const old = join(state, 'pending-book-deletions');
  await mkdir(old);
  await writeFile(join(old, `${legacy.id}.pending`), '');
  await writeFile(join(old, `${mixed.id}.pending`), '');
  await writeFile(join(old, 'not.valid.pending'), '');
  const good = lifecycle();
  await good.resume();
  await eventually(async () => {
    const view = await good.libraryView();
    return (
      view.completedBookDeletions?.includes(legacy.id) === true &&
      view.completedBookDeletions.includes(first.id)
    );
  });
  assert.equal(await workspace.bookDirectoryMissing(legacy.id), true);
  assert.deepEqual(
    (await good.libraryView()).trash.map(({ id }) => id),
    [mixed.id],
  );
  await readFile(join(workspace.trashBookRoot(mixed.id), 'book.md'));
});

test('trash operations reject escaping IDs and linked book directories', async (t) => {
  const { workspace, makeBook, lifecycle } = await fixture(t);
  const { id } = await makeBook();
  const service = lifecycle();
  await assert.rejects(service.move('../outside'), hasFeedback('bookInvalidId'));
  const trash = await workspace.trashStateDirectory('entries', true);
  assert.ok(trash);
  const linked = 'linked-book';
  await symlink(workspace.bookRoot(id), workspace.trashBookRoot(linked), 'junction');
  await assert.rejects(service.restore(linked), hasFeedback('bookDirectoryUnavailable'));
  await assert.rejects(service.purge(linked), hasFeedback('bookDirectoryUnavailable'));
  assert.equal((await workspace.readBook(id)).documents[0]?.id, id);
});

test('a purge retry uses its trash location, never an active replacement directory', async (t) => {
  const { workspace, makeBook, lifecycle } = await fixture(t);
  const book = await makeBook();
  const blocked = lifecycle(undefined, async () => {
    throw new Error('block final cleanup');
  });
  await blocked.move(book.id);
  await assert.rejects(blocked.purge(book.id), hasFeedback('bookDeleteArtifactsFailed'));
  const replacement = workspace.bookRoot(book.id);
  await mkdir(replacement);
  await writeFile(join(replacement, 'replacement.md'), 'never purge');
  await assert.rejects(workspace.checkedRoot(book.id), hasFeedback('bookDirectoryUnavailable'));
  await lifecycle().purge(book.id);
  assert.equal(await readFile(join(replacement, 'replacement.md'), 'utf8'), 'never purge');
});
