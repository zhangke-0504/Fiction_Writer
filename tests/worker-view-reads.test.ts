import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ReadProbe } from '../electron/read-probe.js';
import { ViewReads } from '../electron/view-reads.js';
import { WorkerRequests } from '../electron/worker-requests.js';
import { WorkspaceService } from '../electron/workspace.js';
import { cancelReadMethod, extendReadMethod, type RpcRequest } from '../shared/rpc.js';

const read = { id: 'initial', generation: 1 };
const focus = { ...read, generation: 2, reconcile: true };

test('startup strengthens one request until actual access and freezes its start cursor', async () => {
  const ready = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let cursor = 0;
  const reads = new ViewReads(
    ready.promise,
    () => cursor,
    () => 0,
  );
  let scans = 0;
  const pending = reads.run(read, undefined, async ({ begin }) => {
    assert.deepEqual(begin(), focus);
    scans++;
    started.resolve();
    await release.promise;
    return { books: [], trash: [] };
  });
  assert.equal(reads.extend(focus), true);
  assert.equal(reads.extend(read), true);
  assert.equal(scans, 0);
  cursor = 42;
  ready.resolve();
  await started.promise;
  cursor++;
  assert.deepEqual(reads.extend({ ...focus, generation: 3 }), { ...focus, startSeq: 42 });
  release.resolve();
  assert.deepEqual(await pending, { books: [], trash: [], coverage: { ...focus, startSeq: 42 } });
  assert.equal(scans, 1);
  assert.equal(reads.extend(focus), false);
  assert.equal(reads.cancel(read.id), false);
});

test('cancelled startup reads detach immediately and initialization failure releases the rest', async () => {
  const ready = Promise.withResolvers<void>();
  const reads = new ViewReads(
    ready.promise,
    () => 0,
    () => 0,
  );
  const never = async () => assert.fail('unexpected disk access');
  const cancelled = reads.run(read, undefined, never);
  const current = reads.run({ ...read, id: 'current' }, undefined, never);
  assert.equal(reads.cancel(read.id), true);
  assert.equal(reads.cancel(read.id), false);
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(reads.extend(focus), false);
  ready.reject(new Error('initialization failed'));
  await assert.rejects(current, /initialization failed/);
  assert.equal(reads.cancel('current'), false);
});

test('the dispatching worker identifies active and completed coverage and ignores old controls', async () => {
  const sent: RpcRequest[] = [];
  const worker = new WorkerRequests('first', (message) => sent.push(message));
  const initial = worker.request('library.list', { read });
  const extension = worker.request(extendReadMethod, focus);
  const coverage = { ...read, startSeq: 17 };
  worker.receive({ id: sent[1].id, result: { ...coverage } });
  assert.deepEqual(await extension, { ...coverage, workerId: 'first' });
  worker.receive({ id: sent[0].id, result: { books: [], coverage: { ...coverage } } });
  assert.deepEqual(await initial, { books: [], coverage: { ...coverage, workerId: 'first' } });
  assert.equal(await worker.request(extendReadMethod, focus), false);
  await worker.request(cancelReadMethod, { id: read.id });
  assert.equal(sent.length, 2);
  const old = worker.request('book.navigation.read', { read: { ...read, id: 'old' } });
  worker.exit();
  await assert.rejects(old, { diagnosticReason: 'backend_exit' });
  const successor = new WorkerRequests('second', (message) => sent.push(message));
  await successor.request(cancelReadMethod, { id: 'old' });
  assert.equal(sent.length, 3);
  assert.equal(worker.size, 0);
});

test('renderer destruction releases only registered view requests, leaving independent reads and writes', async () => {
  const sent: RpcRequest[] = [];
  const worker = new WorkerRequests('worker', (message) => sent.push(message));
  const view = worker.request('book.doc.read', { read });
  const extend = worker.request(extendReadMethod, focus);
  const confirm = worker.request('book.doc.read', { bookId: 'book' });
  const write = worker.request('book.doc.write', { bookId: 'book' });
  worker.releaseViews();
  worker.releaseViews();
  await Promise.all([view, extend].map((p) => assert.rejects(p, { diagnosticReason: 'cancelled' })));
  assert.equal(worker.size, 2);
  assert.equal(sent.length, 5);
  assert.equal(sent[4].method, cancelReadMethod);
  assert.deepEqual(sent[4].args, { id: read.id });
  worker.receive({ id: sent[0].id, result: {} });
  worker.receive({ id: sent[2].id, result: { revision: 'actual' } });
  worker.receive({ id: sent[3].id, result: { committed: [] } });
  assert.deepEqual(await confirm, { revision: 'actual' });
  assert.deepEqual(await write, { committed: [] });
  assert.equal(worker.size, 0);
});

test('timeout stops an orphaned scan, and transport failures leave no subscriptions', async () => {
  const sent: RpcRequest[] = [];
  const worker = new WorkerRequests('worker', (message) => sent.push(message), 0);
  await assert.rejects(worker.request('book.navigation.read', { read }), {
    diagnosticReason: 'timeout',
  });
  assert.equal(worker.size, 0);
  assert.equal(sent[1].method, cancelReadMethod);
  assert.deepEqual(sent[1].args, { id: read.id });
  const closed = new WorkerRequests('worker', () => {
    throw new Error('disconnected');
  });
  await assert.rejects(closed.request('library.list', { read }), /disconnected/);
  assert.equal(closed.size, 0);
  assert.equal(await closed.request(extendReadMethod, focus), false);
});

class FixtureProbe extends ReadProbe {
  private readonly gates = new Map<string, () => void>();

  hold(point: string) {
    this.inspect({ hold: point });
    return new Promise<void>((resolve) => this.gates.set(point, resolve));
  }

  override pause(point: string, signal?: AbortSignal) {
    const pending = super.pause(point, signal);
    if (pending) this.gates.get(point)?.();
    return pending;
  }
}

async function fixture(t: TestContext, beforeReplace?: () => Promise<void>) {
  const libraryRoot = await mkdtemp(join(tmpdir(), 'fw-view-reads-'));
  t.after(() => rm(libraryRoot, { recursive: true, force: true }));
  const probe = new FixtureProbe();
  let cursor = 0;
  const workspace = new WorkspaceService({
    libraryRoot,
    probe,
    beforeReplace,
    onChange: () => ++cursor,
  });
  await workspace.init();
  const { id } = await workspace.createBook({ title: '测试', summary: '简介' });
  const reads = new ViewReads(
    Promise.resolve(),
    () => cursor,
    (book) => workspace.locationEpoch(book),
  );
  const navigate = (key = read.id) =>
    reads.run({ ...read, id: key }, id, ({ signal, begin }) =>
      workspace.readNavigation(id, signal, begin),
    );
  return { workspace, probe, reads, id, navigate, libraryRoot, cursor: () => cursor };
}

test('a queued write is independent of cancelled readers and precedes navigation coverage', async (t) => {
  const staged = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { workspace, probe, reads, id, navigate, cursor } = await fixture(t, async () => {
    staged.resolve();
    await release.promise;
  });
  const doc = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
  const write = workspace.writeDesktopDocument(id, { ...doc, body: '新大纲' });
  await staged.promise;
  const blocked = Promise.withResolvers<void>();
  const obsolete = reads.run(read, id, ({ signal, begin }) => {
    blocked.resolve();
    return workspace.readDocument(id, doc, signal, true, begin);
  });
  await blocked.promise;
  const current = navigate('current');
  try {
    reads.cancel(read.id);
    await assert.rejects(obsolete, { name: 'AbortError' });
    assert.equal(reads.extend({ id: 'current', generation: 3 }), true);
    assert.equal(probe.inspect().navigation, undefined);
  } finally {
    release.resolve();
  }
  assert.equal((await write).committed.length, 1);
  assert.equal((await current).coverage.startSeq, cursor());
  assert.equal(probe.inspect().navigation, 1);
  assert.equal((await workspace.readDocument(id, doc)).body, '新大纲');
});

test('cancellation stops before the next metadata batch and does not affect a replacement scan', async (t) => {
  const { workspace, probe, id, reads, navigate } = await fixture(t);
  const chapters = join(workspace.bookRoot(id), 'chapters');
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      writeFile(
        join(chapters, 'chapter-' + i + '.md'),
        '---\ntitle: Test\norder: ' + (i + 1) + '\n---\n',
      ),
    ),
  );
  const batch = probe.hold('batch');
  const opened = new Set<Awaited<ReturnType<typeof fs.open>>>();
  const open = fs.open;
  const metadata = t.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
    const file = await open(...args);
    opened.add(file);
    const close = file.close.bind(file);
    t.mock.method(file, 'close', async () => {
      await close();
      opened.delete(file);
    });
    return file;
  });
  const old = navigate();
  await batch;
  assert.equal(probe.inspect().metadata, 12);
  assert.equal(reads.cancel(read.id), true);
  await assert.rejects(old, { name: 'AbortError' });
  assert.equal(probe.inspect().metadata, 12);
  assert.ok(metadata.mock.callCount() > 0);
  assert.equal(opened.size, 0);
  const next = navigate('next');
  assert.equal(reads.cancel(read.id), false);
  await next;
  assert.equal(probe.inspect().metadata, 12 + 22);
});

test('moving and restoring the same book invalidates a scan that crossed both moves', async (t) => {
  const { workspace, probe, id, navigate } = await fixture(t);
  const enumerated = probe.hold('enumerated');
  const previous = navigate();
  await enumerated;
  try {
    await workspace.moveBookToTrash(id);
    await workspace.restoreTrashedBook(id);
  } finally {
    probe.inspect({ release: 'enumerated' });
  }
  await assert.rejects(previous, { diagnosticReason: 'unavailable' });
  await navigate('after-restore');
  assert.equal(probe.inspect().navigation, 2);
});

test('a restore follows the last file handle of a cancelled trash summary', async (t) => {
  const { workspace, id } = await fixture(t);
  await workspace.moveBookToTrash(id);
  const path = join(workspace.trashBookRoot(id), 'book.md');
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const events: string[] = [];
  const original = fs.readFile;
  t.mock.method(fs, 'readFile', async (...args: Parameters<typeof original>) => {
    if (args[0] !== path) return original(...args);
    const handle = await fs.open(path, 'r');
    started.resolve();
    try {
      await finish.promise;
      return await handle.readFile();
    } finally {
      await handle.close();
      events.push('closed');
    }
  });
  const rename = fs.rename;
  t.mock.method(fs, 'rename', async (...args: Parameters<typeof rename>) => {
    if (args[0] === workspace.trashBookRoot(id)) events.push('restore');
    return rename(...args);
  });
  const cancel = new AbortController();
  const scan = workspace.listTrashedBooks(new Set(), cancel.signal);
  await started.promise;
  const restore = workspace.restoreTrashedBook(id);
  try {
    cancel.abort();
    await assert.rejects(scan, { name: 'AbortError' });
  } finally {
    finish.resolve();
  }
  await restore;
  assert.deepEqual(events, ['closed', 'restore']);
  assert.equal((await workspace.readDocument(id, { type: 'book', id })).fields.title, '测试');
});

test('a cancelled library scan cannot leak a partial view and time checks survive view release', async (t) => {
  const { libraryRoot, id, probe, reads } = await fixture(t);
  const fresh = new WorkspaceService({ libraryRoot, probe });
  await fresh.init();
  const close = fresh.watchExternal(() => {});
  const scan = (key: string) =>
    reads.run({ ...focus, id: key }, undefined, ({ signal, begin }) =>
      fresh.listBooks(signal, begin().reconcile),
    );
  try {
    const listing = probe.hold('library');
    const first = scan('obsolete');
    await listing;
    reads.cancel('obsolete');
    await assert.rejects(first, { name: 'AbortError' });
    assert.equal(probe.inspect().libraryFiles, undefined);
    const checking = probe.hold('checked');
    await scan('current');
    await checking;
    assert.equal(probe.inspect().checks, 1);
    assert.equal(reads.cancel('current'), false);
    probe.inspect({ release: 'checked' });
    await fresh.readDocument(id, { type: 'book', id });
    assert.equal(probe.inspect().checks, 1);
  } finally {
    probe.inspect({ release: 'checked' });
    close();
  }
  await writeFile(join(fresh.bookRoot(id), 'outline.md'), '外部改动');
  const updated = await fresh.listBooks(undefined, true);
  assert.ok(updated.books[0].lastEditedAt);
  assert.equal(probe.inspect().checks, 1);
});
