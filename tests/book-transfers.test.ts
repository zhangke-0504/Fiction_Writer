import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { WorkspaceService } from '../electron/workspace.js';
import { ReadProbe } from '../electron/read-probe.js';
import { BookTransferManager } from '../electron/book-transfers.js';
import { Publication, recoverTransfers } from '../electron/transfer-publication.js';
import { prepareTransfer } from '../electron/transfer-files.js';
import { transferActive } from '../shared/contracts.js';
import { parseTxt, decodeTxt } from '../electron/novel-txt.js';

async function setup(t: TestContext, probe?: ReadProbe) {
  const dir = await mkdtemp(join(tmpdir(), 'fw-transfer-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const libraryRoot = join(dir, 'library');
  const workspace = new WorkspaceService({ libraryRoot, probe });
  await workspace.init();
  const file = join(dir, 'Novel.txt');
  await writeFile(file, '第一章\n测试\n第二章\n结尾');
  const releases = new Map<string, () => void>();
  let paused = false;
  const events: number[] = [],
    published: string[] = [];
  const manager = new BookTransferManager(
    workspace,
    (s) => events.push(s.version),
    (id) => published.push(id),
    (signal) => {
      if (!paused) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const id = randomUUID();
        releases.set(id, resolve);
        signal.addEventListener(
          'abort',
          () => {
            releases.delete(id);
            reject(signal.reason);
          },
          { once: true },
        );
      });
    },
    async (work, signal, progress, confirm) => {
      signal.throwIfAborted();
      return prepareTransfer(work, progress, confirm);
    },
  );
  await manager.init();
  const start = (source = file, requestKey = randomUUID()) =>
    manager.start({ direction: 'import', format: 'txt', target: 'personal', requestKey }, source);
  const save = (bookId: string, out: string) =>
    manager.start({ direction: 'export', format: 'txt', bookId, requestKey: randomUUID() }, out);
  const until = async (predicate: () => boolean) => {
    for (let i = 0; i < 500; i++) {
      if (predicate()) return;
      await wait(10);
    }
    assert.fail('timeout: ' + JSON.stringify(manager.snapshot()));
  };
  const idle = () => until(() => !manager.snapshot().tasks.some(transferActive));
  const hold = () => {
    paused = true;
  };
  const release = () => {
    paused = false;
    for (const fn of releases.values()) fn();
    releases.clear();
  };
  const held = () => until(() => releases.size > 0);
  const last = () => manager.snapshot().tasks.at(-1)!;
  return {
    dir,
    libraryRoot,
    file,
    workspace,
    manager,
    start,
    save,
    until,
    idle,
    hold,
    release,
    held,
    last,
    events,
    published,
  };
}

test('import is private until publication; source changes, queue dedup and cancellation', async (t) => {
  const { dir, file, workspace, manager, start, idle, hold, release, held, last, events, published } =
    await setup(t);
  hold();
  const request = randomUUID();
  const accepted = await start(file, request);
  await held();
  assert.deepEqual(await start(file, request), accepted);
  assert.deepEqual(await start(), { problem: 'busy' });
  assert.equal((await workspace.listBooks()).books.length, 0);
  await assert.rejects(workspace.readBook(last().bookId));
  const second = join(dir, 'other.txt');
  await writeFile(second, 'text');
  await start(second);
  assert.equal(last().phase, 'queued');
  assert.equal(manager.cancel(last().taskId), true);
  await writeFile(file, 'changed');
  release();
  await idle();
  assert.equal(last().problem, 'changed');
  assert.equal(published.length, 0);
  await start();
  await idle();
  await start();
  await idle();
  const books = (await workspace.listBooks()).books;
  assert.equal(books.length, 2);
  assert.notEqual(books[0].id, books[1].id);
  assert.ok(books.every((b) => b.lastEditedAt === null));
  assert.equal(published.length, 2);
  assert.deepEqual(
    events,
    events.map((_, i) => i + 1),
  );
});

test('a suspended index scan cannot publish a partial export or seed another import', async (t) => {
  const probe = new ReadProbe();
  const { dir, workspace, start, save, idle, last, until } = await setup(t, probe);
  await start();
  await idle();
  const id = last().bookId;
  probe.inspect({ hold: 'indexed' });
  const pending = workspace.readDiagnostics(id, new AbortController().signal);
  try {
    await until(() => probe.inspect()['paused:indexed'] === 1);
    const out = join(dir, 'export.txt');
    await save(id, out);
    await idle();
    assert.equal(last().phase, 'completed');
    assert.equal(parseTxt(decodeTxt(await readFile(out)), out).chapters[0].body, '测试');
    await start(out);
    await idle();
    assert.equal(last().phase, 'completed');
    assert.notEqual(last().bookId, id);
    const copy = await workspace.readIndexed(last().bookId);
    assert.equal(copy.documents.find((doc) => doc.type === 'chapter')?.body, '测试');
  } finally {
    probe.inspect({ release: 'indexed' });
    await pending;
  }
});

test('publish an independent snapshot; ignore drafts and refuse races at destination', async (t) => {
  const { dir, workspace, start, save, idle, hold, held, release, last, manager } = await setup(t);
  await start();
  await idle();
  const id = last().bookId;
  const out = join(dir, 'book.txt');
  hold();
  await save(id, out);
  await held();
  const doc = (await workspace.readAll(id)).documents.find((d) => d.type === 'chapter')!;
  await workspace.writeChanges(id, [{ ...doc, expect: doc.revision, body: 'new' }]);
  assert.equal((await workspace.readDocument(id, doc)).body, 'new');
  release();
  await idle();
  assert.equal(last().phase, 'completed');
  assert.equal(parseTxt(decodeTxt(await readFile(out)), out).chapters[0].body, '测试');
  hold();
  await save(id, out);
  await held();
  await writeFile(out, 'external');
  release();
  await idle();
  assert.equal(last().problem, 'target');
  assert.equal(await readFile(out, 'utf8'), 'external');
  await save(id, out);
  await idle();
  assert.match(await readFile(out, 'utf8'), /new/);
  hold();
  await save(id, out);
  await held();
  manager.cancel(last().taskId);
  await idle();
  assert.equal(last().phase, 'cancelled');
  await writeFile(join(workspace.bookRoot(id), 'chapters', doc.id + '.md'), 'broken');
  release();
  await save(id, out);
  await idle();
  assert.equal(last().phase, 'failed');
  assert.match(await readFile(out, 'utf8'), /new/);
});

test('recovery only removes owned temporary data, never deletes a published book or foreign folder', async (t) => {
  const { dir, libraryRoot, workspace } = await setup(t);
  const record = () => ({
    taskId: randomUUID(),
    bookId: randomUUID(),
    createdAt: new Date().toISOString(),
  });
  const first = new Publication(workspace, record());
  await first.init();
  await mkdir(first.staging);
  await first.publish();
  const other = join(libraryRoot, '.pending-transfer-' + randomUUID());
  await mkdir(other);
  await writeFile(join(other, '.owner'), 'bad');
  const out = join(dir, 'other.txt');
  const exp = new Publication(workspace, { ...record(), destination: out });
  await exp.init();
  await writeFile(out, 'external');
  await assert.rejects(exp.publish());
  const zip = new Publication(workspace, {
    ...record(),
    format: 'zip',
    destination: join(dir, 'file.ZIP'),
  });
  await zip.init();
  const imported = new Publication(workspace, { ...record(), format: 'zip' });
  await imported.init();
  await mkdir(imported.staging);
  await imported.publish();
  assert.throws(
    () => new Publication(workspace, { ...record(), format: 'txt', destination: zip.target }),
  );
  const recovered = await recoverTransfers(workspace);
  assert.deepEqual(recovered.map((r) => r.format).sort(), ['txt', 'zip']);
  await access(imported.target);
  await assert.rejects(access(zip.staging));
  assert.equal(await readFile(out, 'utf8'), 'external');
  await access(other);
  await access(first.target);
  await assert.rejects(access(exp.staging));
  await assert.rejects(access(first.folder));
});

test('selection state, active paths and publish boundary are checked independently', async (t) => {
  const { dir, manager, start, save, idle, hold, release, held, last } = await setup(t);
  await start();
  await idle();
  const id = last().bookId;
  const file = join(dir, 'later.txt');
  await writeFile(file, 'created during selection');
  const args = { direction: 'export', format: 'txt', bookId: id, requestKey: randomUUID() } as const;
  assert.deepEqual(await manager.start(args, file, null), { problem: 'target' });
  hold();
  await save(id, file);
  await held();
  assert.deepEqual(await start(file), { problem: 'busy' });
  assert.deepEqual(await save(id, join(dir, 'different.txt')), { problem: 'busy' });
  assert.deepEqual(await manager.start({ ...args, format: 'zip' }, join(dir, 'same.zip')), {
    problem: 'busy',
  });
  assert.deepEqual(await manager.start({ ...args, format: 'zip' }, file), { problem: 'invalid' });
  release();
  await idle();
  assert.equal(manager.cancel(last().taskId), false);
  assert.equal(last().phase, 'completed');
});

test('shutdown cancels pending work and releases the queue without publishing', async (t) => {
  const { dir, manager, start, idle, hold, held, last, workspace } = await setup(t);
  hold();
  await start();
  await held();
  const zip = join(dir, 'queued.zip');
  await writeFile(zip, 'queued');
  const input = {
    direction: 'import',
    format: 'zip',
    requestKey: randomUUID(),
    target: 'personal',
  } as const;
  const opened = t.mock.method(fs, 'open');
  const read = t.mock.method(fs, 'readFile');
  const sampled = t.mock.method(fs, 'lstat');
  const accepted = await manager.start(input, zip);
  assert.equal(sampled.mock.calls.filter((call) => call.arguments[0] === zip).length, 1);
  assert.ok(!opened.mock.calls.some((call) => call.arguments[0] === zip));
  assert.ok(!read.mock.calls.some((call) => call.arguments[0] === zip));
  assert.deepEqual(await manager.start(input, zip), accepted);
  assert.equal(last().format, 'zip');
  assert.equal(last().title, 'queued');
  assert.equal(last().phase, 'queued');
  await manager.shutdown();
  await idle();
  assert.deepEqual(
    manager.snapshot().tasks.map((t) => t.phase),
    ['cancelled', 'cancelled'],
  );
  assert.deepEqual(await start(), { problem: 'busy' });
  assert.equal((await workspace.listBooks()).books.length, 0);
});

test('queued ZIP imports reject missing, non-file, replaced and rewritten sources before decoding', async (t) => {
  const { manager, dir, hold, start, held, last, release, idle, workspace, libraryRoot, published } =
    await setup(t);
  hold();
  await start();
  await held();
  const blocker = last().taskId;
  const paths = ['missing.zip', 'directory.zip', 'replaced.zip', 'rewritten.zip'].map((name) =>
    join(dir, name),
  );
  const time = 1700000000;
  for (const path of paths) {
    // Invalid bytes would report 'archive' if the queued task proceeded to decoding.
    await writeFile(path, 'old');
    await fs.utimes(path, time, time);
    const request = {
      direction: 'import',
      format: 'zip',
      target: 'personal',
      requestKey: randomUUID(),
    } as const;
    const reply = await manager.start(request, path);
    assert.ok(reply && 'taskId' in reply);
    assert.equal(last().phase, 'queued');
  }
  const [missing, directory, replaced, rewritten] = paths;
  await rm(missing);
  await rm(directory);
  await mkdir(directory);
  const saved = join(dir, 'saved.zip');
  await fs.rename(replaced, saved);
  await writeFile(replaced, 'new');
  await fs.utimes(replaced, time, time);
  const old = await fs.lstat(saved, { bigint: true });
  const replacement = await fs.lstat(replaced, { bigint: true });
  assert.notEqual(replacement.ino, old.ino);
  assert.equal(replacement.mtimeNs, old.mtimeNs);
  await writeFile(rewritten, 'new');
  await fs.utimes(rewritten, time + 10, time + 10);
  assert.ok(manager.cancel(blocker));
  release();
  await idle();
  const tasks = manager.snapshot().tasks.filter((task) => task.format === 'zip');
  assert.equal(tasks.length, paths.length);
  for (const task of tasks) {
    assert.equal(task.phase, 'failed');
    assert.equal(task.problem, 'changed', task.title);
  }
  assert.deepEqual(published, []);
  assert.equal((await workspace.listBooks()).books.length, 0);
  assert.ok(!(await fs.readdir(libraryRoot)).some((name) => name.startsWith('.pending-transfer-')));
});

test('an active ZIP reserves its file across hard-link aliases, formats and status changes', async (t) => {
  const { manager, workspace, file, dir, start, hold, held, release, idle, save, last } = await setup(t);
  const { id } = await workspace.createBook({ title: 'Export', summary: 'Summary' });
  const zip = join(dir, 'alias.zip');
  await fs.link(file, zip);
  const input = {
    direction: 'import',
    format: 'zip',
    target: 'personal',
    requestKey: randomUUID(),
  } as const;
  const { lstat } = fs;
  t.mock.method(fs, 'lstat', async (...args: Parameters<typeof lstat>) => {
    const stat = await lstat(...args);
    if (String(args[0]).endsWith('.zip') && 'ctimeNs' in stat) stat.ctimeNs -= 1n;
    return stat;
  });
  hold();
  await start();
  await held();
  assert.deepEqual(await manager.start(input, zip), { problem: 'busy' });
  const other = join(dir, 'other.zip');
  await writeFile(other, 'other');
  const alias = join(dir, 'other.txt');
  await fs.link(other, alias);
  const queued = await manager.start(input, other);
  assert.ok(queued && 'taskId' in queued);
  assert.equal(last().phase, 'queued');
  assert.deepEqual(await manager.start(input, other), queued);
  assert.deepEqual(await manager.start({ ...input, requestKey: randomUUID() }, other), {
    problem: 'busy',
  });
  assert.deepEqual(await start(alias), { problem: 'busy' });
  assert.deepEqual(await save(id, alias), { problem: 'busy' });
  assert.ok(manager.cancel(queued.taskId));
  release();
  await idle();
});
