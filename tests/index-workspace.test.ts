import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';
import { BookIndex } from '../electron/book-index.js';
import { renderDocument } from '../electron/documents.js';

const one = { type: 'chapter', id: 'one' } as const;
const fields = { title: '同名', order: 1 };
const chapter = (body: string) => renderDocument(one, fields, body);
const outline = { type: 'outline', id: 'outline' } as const;

class ScanProbe extends ReadProbe {
  private readonly gates = new Map<string, () => void>();

  hold(point: string) {
    this.inspect({ hold: point });
    return new Promise<void>((resolve) => this.gates.set(point, resolve));
  }

  override pause(point: string, signal?: AbortSignal) {
    const waiting = super.pause(point, signal);
    if (waiting) this.gates.get(point)?.();
    return waiting;
  }
}

async function fixture(t: TestContext) {
  const libraryRoot = await fs.mkdtemp(join(tmpdir(), 'fw-index-'));
  t.after(() => fs.rm(libraryRoot, { recursive: true, force: true }));
  const probe = new ScanProbe();
  const service = new WorkspaceService({ libraryRoot, probe });
  const direct = new WorkspaceService({ libraryRoot, directReads: true, fullPlanning: true });
  await service.init();
  await direct.init();
  const { id } = await service.createBook({ title: '同名', summary: '简介' });
  const root = service.bookRoot(id);
  const path = join(root, 'chapters', 'one.md');
  await fs.writeFile(path, chapter('内容'));
  const scan = (workspace = service) => workspace.readDiagnostics(id, new AbortController().signal);
  return { libraryRoot, probe, service, direct, id, root, path, scan };
}

test('metadata and diagnostics agree with direct disk reads after external edits and eviction', async (t) => {
  const { probe, service, direct, id, root, path, scan } = await fixture(t);
  const hero = join(root, 'subjects', 'hero.md');
  const heroFile = renderDocument(
    { type: 'subject', id: 'hero' },
    { name: '甲', kind: 'character' },
    '说明',
  );
  const second = join(root, 'chapters', 'two.md');
  await fs.writeFile(path, chapter('[甲](subjects/hero.md) [乙](subjects/hero.md)'));
  await fs.writeFile(
    second,
    renderDocument({ type: 'chapter', id: 'two' }, { ...fields, beatIds: ['first'] }, '另一章'),
  );
  const compare = async () => {
    assert.deepEqual(await service.readNavigation(id), await direct.readNavigation(id));
    const result = await scan();
    assert.deepEqual(result, await scan(direct));
    return result.diagnostics;
  };
  assert.equal((await compare()).length, 2);
  service.discardIndex(true);
  const reads = t.mock.method(fs, 'readFile');
  await scan();
  assert.equal(reads.mock.callCount(), 0);
  const before = probe.inspect()['index.diagnostics.recomputed'];
  await fs.writeFile(hero, heroFile);
  assert.equal((await scan()).diagnostics.length, 1);
  assert.equal(probe.inspect()['index.diagnostics.recomputed'] - before, 2);
  assert.deepEqual(
    reads.mock.calls.map((call) => call.arguments[0]),
    [hero],
  );
  reads.mock.restore();
  await fs.writeFile(hero, Buffer.concat([Buffer.from(heroFile), Buffer.from([255])]));
  assert.equal((await compare()).length, 3);
  await fs.writeFile(hero, heroFile);
  await fs.rename(hero, join(root, 'subjects', 'other.md'));
  assert.equal((await compare()).length, 3);
  await fs.rename(join(root, 'subjects', 'other.md'), hero);
  const beat = '<!-- beat:first -->\n';
  await fs.writeFile(join(root, 'outline.md'), beat.repeat(2));
  assert.match((await compare())[0], /重复/);
  await fs.writeFile(join(root, 'outline.md'), beat);
  assert.deepEqual(await compare(), []);
  await fs.unlink(hero);
  await fs.writeFile(join(root, 'outline.md'), '');
  assert.equal((await compare()).length, 2);
  await fs.rename(join(root, 'chapters'), join(root, 'aside'));
  await fs.writeFile(join(root, 'chapters'), 'broken directory');
  assert.equal((await service.readNavigation(id)).directories.chapter, 'unreadable');
  await compare();
  await fs.unlink(join(root, 'chapters'));
  await fs.rename(join(root, 'aside'), join(root, 'chapters'));
  service.discardIndex();
  assert.equal(probe.inspect()['index.dependencies.bytes'], 0);
  assert.equal((await compare()).length, 2);
});

test('a late scan cannot restore an earlier commit or an external replacement', async (t) => {
  const { probe, service, id, root, scan, direct } = await fixture(t);
  await fs.writeFile(join(root, 'outline.md'), '[甲](subjects/hero.md) [丙](subjects/third.md)');
  const initial = await service.readDocument(id, outline);
  const held = probe.hold('indexed');
  const old = scan();
  await held;
  try {
    const result = await service.writeDesktopDocument(id, {
      ...initial,
      body: '[甲](subjects/hero.md)',
    });
    assert.ok(result.committedRevision);
  } finally {
    probe.inspect({ release: 'indexed' });
  }
  assert.deepEqual(await old, await scan(direct));
  assert.equal((await scan()).diagnostics.length, 1);

  const file = join(root, 'outline.md');
  const original = await fs.stat(file);
  const temp = join(root, 'new.tmp');
  await fs.writeFile(temp, '[甲](subjects/else.md)');
  await fs.utimes(temp, original.atime, original.mtime);
  await fs.rename(temp, file);
  const current = await service.readSavedDocument(id, outline);
  assert.match(current.body, /else/);
  assert.deepEqual(await scan(), await scan(direct));
  assert.match((await scan()).diagnostics[0], /else/);
});

test('stable file publication rejects a changing read and retries only the missed facts', async (t) => {
  const { probe, service, id, root, scan } = await fixture(t);
  await scan();
  const file = join(root, 'outline.md');
  await fs.writeFile(file, '[甲](subjects/original.md)');
  const held = probe.hold('indexed');
  const pending = scan();
  await held;
  await fs.writeFile(file, '[乙](subjects/replaced.md)');
  probe.inspect({ release: 'indexed' });
  assert.match((await pending).diagnostics[0], /replaced/);
  assert.ok(probe.inspect()['index.recheck'] > 0);
  const doc = await service.readSavedDocument(id, outline);
  assert.match(doc.body, /replaced/);
  doc.body = 'uncommitted';
  assert.match((await service.readSavedDocument(id, outline)).body, /replaced/);
});

test('copies, trash, purge and same-path replacements cannot publish a previous scan', async (t) => {
  const { service, probe, id, libraryRoot, root, scan } = await fixture(t);
  const hold = probe.hold('indexed');
  const previous = scan();
  await hold;
  const copy = await service.prepareDuplicate(id);
  await copy.publish();
  assert.equal((await service.readDocument(copy.book.id, one)).body, '内容');
  await service.moveBookToTrash(id);
  await service.restoreTrashedBook(id);
  await service.moveBookToTrash(id);
  await service.deleteBook(id, undefined, 'trash');
  const fresh = await service.createBook({ title: '新书', summary: '新简介' });
  await fs.rename(service.bookRoot(fresh.id), root);
  await fs.writeFile(
    join(root, 'book.md'),
    renderDocument({ type: 'book', id }, { title: '新书' }, '新简介'),
  );
  probe.inspect({ release: 'indexed' });
  await assert.rejects(previous, { code: 'unavailable' });
  assert.ok(!(await service.readNavigation(id)).documents.some((d) => d.type === 'chapter'));
  assert.equal(
    (await service.readIndexed(copy.book.id)).documents.find((d) => d.type === 'chapter')?.body,
    '内容',
  );

  const late = probe.hold('enumerated');
  const prior = service.readNavigation(id);
  await late;
  await fs.rename(root, join(libraryRoot, 'replaced'));
  await fs.mkdir(root);
  await fs.writeFile(
    join(root, 'book.md'),
    renderDocument({ type: 'book', id }, { title: '同名' }, '另一本'),
  );
  await fs.writeFile(join(root, 'outline.md'), '');
  probe.inspect({ release: 'enumerated' });
  await assert.rejects(prior, { code: 'unavailable' });
  assert.equal((await service.readSavedDocument(id, { type: 'book', id })).body, '另一本');
});

test('discarding all derived state and switching to direct reads never replays a write', async (t) => {
  const { service, probe, id, path, direct, scan } = await fixture(t);
  await scan();
  const before = await service.readDocument(id, one);
  const local = await service.writeDesktopDocument(
    id,
    { ...before, body: '实存' },
    undefined,
    undefined,
    'local',
  );
  assert.ok(local.committedRevision);
  const until = await fs.readFile(path);
  const renamed = t.mock.method(fs, 'rename');
  service.discardIndex();
  assert.deepEqual(await service.readAll(id), await direct.readAll(id));
  assert.deepEqual(await scan(), await scan(direct));
  assert.deepEqual(await fs.readFile(path), until);
  assert.equal(renamed.mock.callCount(), 0);
  assert.equal(probe.inspect()['plan:local'], 1);
  assert.equal((await direct.writeDesktopDocument(id, { ...before, body: '旧稿' })).reason, 'conflict');
  assert.equal(renamed.mock.callCount(), 0);
});

test('a failed forced read cannot silently reuse an earlier success at the same stamp', async (t) => {
  const { service, id, path, scan } = await fixture(t);
  await scan();
  const original = fs.readFile;
  const calls = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof original>) => {
    if (args[0] === path) throw new Error('temporarily unreadable');
    return original(...args);
  });
  const failed = await service.readDiagnostics(id, new AbortController().signal, () => ({
    id: 'strong',
    generation: 2,
    reconcile: true,
  }));
  assert.equal(failed.diagnostics.length, 1);
  assert.deepEqual(await scan(), failed);
  calls.mock.restore();
  assert.deepEqual((await scan()).diagnostics, []);
});

test('an overlapping scan cannot prune a newer inventory or republish an evicted book', async (t) => {
  const { service, probe, root, id, scan, direct } = await fixture(t);
  const held = probe.hold('indexed');
  const old = scan();
  await held;
  const other = join(root, 'chapters', 'other.md');
  await fs.writeFile(
    other,
    renderDocument({ type: 'chapter', id: 'other' }, fields, '[断链](subjects/missing.md)'),
  );
  const next = await scan();
  assert.equal(next.diagnostics.length, 1);
  probe.inspect({ release: 'indexed' });
  assert.deepEqual(await old, next);
  const reads = t.mock.method(fs, 'readFile');
  await scan();
  assert.ok(!reads.mock.calls.some((call) => call.arguments[0] === other));
  reads.mock.restore();
  service.discardIndex();
  const gate = probe.hold('indexed');
  const pending = scan();
  await gate;
  for (let i = 0; i < 2; i++) {
    const extra = await service.createBook({ title: '其他书', summary: '正文' });
    await service.readNavigation(extra.id);
  }
  await fs.unlink(other);
  probe.inspect({ release: 'indexed' });
  assert.deepEqual(await pending, await scan(direct));
  assert.deepEqual(await service.readNavigation(id), await direct.readNavigation(id));
});

test('a broken derived cache falls back to files without losing a local diagnostic', async (t) => {
  const { probe, path, scan, direct } = await fixture(t);
  await fs.writeFile(path, chapter('[旧链接](subjects/missing.md)'));
  const expected = await scan(direct);
  await scan();
  t.mock.method(
    BookIndex.prototype,
    'diagnose',
    () => {
      throw new Error('damaged index');
    },
    { times: 1 },
  );
  assert.deepEqual(await scan(), expected);
  assert.equal(probe.inspect()['index.failed'], 1);
  assert.deepEqual(await scan(), expected);
});

test('hot automatic and explicit saves leave unrelated bodies alone through watcher reconciliation', async (t) => {
  const { probe, service, id, root, path, scan } = await fixture(t);
  for (let n = 2; n <= 100; n++) {
    await fs.writeFile(
      join(root, 'chapters', n + '.md'),
      renderDocument(
        { type: 'chapter', id: String(n) },
        { order: n, title: '同名' },
        '普通正文。'.repeat(1000),
      ),
    );
  }
  await service.reconcileBookTime(id);
  await service.readNavigation(id);
  await scan();
  const reads = t.mock.method(fs, 'readFile');
  let latest = await service.readDocument(id, one);
  for (const automatic of [true, false]) {
    service.discardIndex(true);
    const event = Promise.withResolvers<void>();
    const close = service.watchExternal((book) => {
      if (book === id) event.resolve();
    });
    const timeout = setTimeout(() => event.reject(new Error('Missing watcher event')), 10000);
    const start = reads.mock.callCount();
    const before = probe.inspect({ target: 'chapter/one' });
    try {
      const result = await service.writeDesktopDocument(
        id,
        { ...latest, body: latest.body + '字' },
        undefined,
        undefined,
        automatic ? 'automatic' : undefined,
      );
      latest = await service.readDocument(id, one);
      assert.equal(result.committedRevision, latest.revision);
      await event.promise;
      // Time reconciliation is queued before delivery. These operations wait for that same queue.
      await service.readNavigation(id);
      assert.deepEqual((await scan()).diagnostics, []);
      const files = reads.mock.calls
        .slice(start)
        .map((call) => String(call.arguments[0]))
        .filter((file) => file.endsWith('.md'));
      assert.ok(files.length >= 3);
      assert.deepEqual([...new Set(files)], [path]);
      const after = probe.inspect();
      assert.equal(after['index.diagnostics.recomputed'] - before['index.diagnostics.recomputed'], 1);
      assert.equal(after['plan:local'] - (before['plan:local'] ?? 0), 1);
    } finally {
      clearTimeout(timeout);
      close();
    }
  }
});
