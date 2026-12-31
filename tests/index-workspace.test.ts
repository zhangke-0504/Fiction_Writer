import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';
import { BookIndex } from '../electron/book-index.js';
import { renderDocument } from '../electron/documents.js';
import { ReadSet, SavedReads } from '../electron/saved-reads.js';
import { observers, transfer } from './manuscript-race-fixture.js';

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

test('read probes distinguish identity and actual byte checks from parsing', async (t) => {
  const { service, id, probe, scan } = await fixture(t);
  await scan();
  const before = probe.inspect();
  await probe.run('verified', () => service.readSavedDocument(id, one));
  const after = probe.inspect();
  assert.equal(after['index.identity'] - before['index.identity'], 2);
  assert.equal(after['index.digest'] - before['index.digest'], 1);
  assert.equal(after['io:verified:full'], 1);
  assert.ok(after['io:verified:bytes'] > 0);
  assert.equal(after['io:verified:parse'], undefined);
});

test('fact queries match full diagnostics, recover lost layers and do not publish stale scans', async (t) => {
  const { service, direct, id, root, path, probe } = await fixture(t);
  await fs.writeFile(join(root, 'outline.md'), '<!-- beat:first -->\n'.repeat(2));
  await fs.writeFile(path, chapter('[甲](subjects/gone.md) [乙](subjects/other.md)'));
  const compare = async () => {
    const actual = await service.readFacts(id);
    const expected = await direct.readAll(id);
    assert.deepEqual(actual.diagnostics, expected.diagnostics);
    assert.deepEqual(actual.diagnosticFeedback, expected.diagnosticFeedback);
    assert.deepEqual(
      actual.documents.map((d) => [d.type, d.id, d.fields, d.revision, d.bodyLength, d.hasBody]),
      expected.documents.map((d) => [
        d.type,
        d.id,
        d.fields,
        d.revision,
        d.body.length,
        !!d.body.trim(),
      ]),
    );
    return actual;
  };
  assert.equal((await compare()).diagnostics.length, 2);
  await fs.writeFile(path, Buffer.concat([Buffer.from(chapter('可读头部')), Buffer.from([255])]));
  assert.ok((await service.readNavigation(id)).documents.some((d) => d.id === one.id));
  assert.equal((await compare()).complete, false);
  await fs.writeFile(path, chapter('恢复'));
  const held = probe.hold('indexed');
  const late = service.readFacts(id);
  await held;
  await fs.writeFile(path, chapter('    '));
  probe.inspect({ release: 'indexed' });
  assert.equal((await late).documents.find((d) => d.id === one.id)?.hasBody, false);
  t.mock.method(
    BookIndex.prototype,
    'diagnose',
    () => {
      throw Error('bad derived state');
    },
    { times: 1 },
  );
  assert.equal((await compare()).complete, true);
  assert.ok(probe.inspect()['index.failed'] > 0);
  await fs.rename(join(root, 'chapters'), join(root, 'aside'));
  await fs.writeFile(join(root, 'chapters'), 'unavailable');
  assert.equal((await compare()).complete, false);
});

for (const via of observers)
  for (const mode of ['remove', 'transfer', 'reverse'])
    test('verified facts across batches: ' + via + ' ' + mode, async (t) => {
      const { ws, book, signal, during, expected } = await transfer(
        t,
        'diagnostics',
        mode === 'reverse',
      );
      const read = () => ws.readFacts(book, signal);
      await read();
      ws.discardIndex(true);
      const result = await during(read, via, mode === 'remove' ? 'onlyFirst' : 'both');
      const chapters = result.documents.filter((d) => d.type === 'chapter');
      assert.equal(chapters.length, 6);
      assert.deepEqual(
        chapters.filter((d) => d.hasBody).map((d) => d.id),
        mode === 'remove' ? [] : [expected],
      );
      assert.deepEqual(result.documents, (await read()).documents);
    });

test('a failed strong read retires earlier facts even without a body or an index', async (t) => {
  for (const direct of [false, true])
    for (const missing of [false, true]) {
      const { ws, book, signal, probe, file } = await transfer(t, 'diagnostics', false, direct);
      await ws.readFacts(book, signal);
      ws.discardIndex(true);
      let paused = false,
        batches = 0;
      const checkpoint = ws.batches.checkpoint.bind(ws.batches);
      const hook = t.mock.method(
        ws.batches,
        'checkpoint',
        async (...args: Parameters<typeof checkpoint>) => {
          if (!paused && args[0] === 'diagnostics' && ++batches === (direct ? 4 : 1)) {
            paused = true;
            if (missing) await fs.unlink(file(1));
            else await fs.writeFile(file(1), 'invalid');
            await assert.rejects(ws.readSavedDocument(book, { type: 'chapter', id: 'ch-1' }, signal));
          }
          return checkpoint(...args);
        },
      );
      const result = await ws.readFacts(book, signal);
      hook.mock.restore();
      assert.ok(paused);
      assert.equal(
        result.documents.some((d) => d.id === 'ch-1'),
        false,
      );
      assert.equal(result.diagnostics.length, missing ? 0 : 1);
      assert.equal(probe.inspect()['index.recheck'], 1);
      await ws.readFacts(book, signal);
      assert.equal(probe.inspect()['index.recheck'], 1);
    }
});

test('equal strong observations and body eviction do not invalidate an active scan', async (t) => {
  const { ws, book, signal, probe } = await transfer(t, 'diagnostics', false);
  const checkpoint = ws.batches.checkpoint.bind(ws.batches);
  let checks = 0;
  t.mock.method(ws.batches, 'checkpoint', async (...args: Parameters<typeof checkpoint>) => {
    if (args[0] === 'diagnostics' && checks++ < 2) {
      ws.discardIndex(true);
      await ws.readSavedDocument(book, { type: 'chapter', id: 'ch-1' }, signal);
    }
    return checkpoint(...args);
  });
  assert.equal((await ws.readFacts(book, signal)).documents.length, 8);
  assert.equal(checks, 2);
  assert.equal(probe.inspect()['index.recheck'] ?? 0, 0);
});

for (const mode of ['missing', 'unreadable', 'evicted'])
  test('guard observations retire earlier facts: ' + mode, async (t) => {
    const { service, id, path } = await fixture(t);
    const { source, documents } = await service.readFacts(id);
    const doc = documents.find((d) => d.id === one.id)!;
    if (mode === 'missing') await fs.unlink(path);
    if (mode === 'evicted') {
      service.discardIndex();
      assert.ok(service.sourceCurrent(id, source));
      await fs.writeFile(path, chapter('新版'));
    }
    const read = fs.readFile;
    let denied = 0;
    const hook = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof read>) => {
      if (mode === 'unreadable' && args[0] === path) {
        denied++;
        throw Error('unreadable');
      }
      return read(...args);
    });
    const result = await service.writeChanges(
      id,
      [{ ...one, fields, body: '草稿', expect: doc.revision }],
      undefined,
      [{ ...one, revision: doc.revision }],
    );
    assert.deepEqual(result.committed, []);
    assert.equal(service.sourceCurrent(id, source), false);
    const fresh = await service.readFacts(id);
    assert.equal(
      fresh.documents.some((row) => row.id === one.id),
      mode === 'evicted',
    );
    if (mode === 'unreadable') {
      assert.equal(fresh.diagnostics.length, 1);
      assert.equal(denied, 2);
    }
    hook.mock.restore();
  });

test('an older byte check cannot undo a newer observation or revive a retired token', () => {
  const saved = new SavedReads();
  const active = new ReadSet(saved, 'book/0/a');
  const late = saved.begin();
  active.body(one, saved.begin(), 'current');
  const guard = new ReadSet(saved, 'book/0/a');
  guard.observe(one, late, 'old');
  new ReadSet(saved, 'book/1/b').observe(one, saved.begin(), 'different');
  assert.ok(active.valid);
  guard.observe(one, saved.begin(), 'different');
  assert.equal(active.valid, false);
  const delayed = new ReadSet(saved, 'book/0/a');
  delayed.body(one, late, 'current');
  assert.equal(delayed.valid, false);
  const next = new ReadSet(saved, 'book/0/a');
  next.body(one, saved.begin(), 'different');
  assert.ok(next.valid);
});

test('a watcher hint is resolved by later identical bytes, not an older read or a reverted edit', () => {
  const saved = new SavedReads();
  const reader = new ReadSet(saved, 'book');
  const old = saved.begin();
  reader.header(one, old, 'first', 1, 'v1');
  reader.body(one, old, 'v1');
  saved.hint('book', one);
  reader.body(one, old, 'v1');
  assert.equal(reader.valid, false);
  const strong = new ReadSet(saved, 'book');
  const fresh = saved.begin();
  strong.header(one, fresh, 'touched', 1, 'v1');
  strong.body(one, fresh, 'v1');
  assert.ok(reader.valid);
  strong.body(one, saved.begin(), 'v2');
  strong.body(one, saved.begin(), 'v1');
  assert.equal(reader.valid, false);
});

test('full and selected inventories reconcile only the observed IDs, even after eviction', async (t) => {
  const { service, id, root } = await fixture(t);
  const signal = new AbortController().signal;
  const select = async (name: string) => {
    const source = await service.captureSource(id, signal, undefined, {
      type: 'chapter',
      ids: new Set([name]),
    });
    await service.readNavigation(id, signal, undefined, undefined, source);
    return () => service.sourceCurrent(id, source);
  };
  const present = await select('one'),
    absent = await select('two');
  await select('three');
  service.discardIndex();
  const hook = t.mock.method(fs, 'readdir', async () => {
    throw Error('unavailable');
  });
  try {
    assert.equal((await service.readFacts(id)).complete, false);
  } finally {
    hook.mock.restore();
  }
  assert.ok(present() && absent());
  const path = join(root, 'chapters', 'two.md');
  const text = renderDocument({ type: 'chapter', id: 'two' }, { ...fields, order: 2 }, '补入');
  await fs.writeFile(path, text);
  const { source } = await service.readFacts(id);
  assert.equal(absent(), false);
  assert.ok(present());
  const both = await select('two');
  await fs.unlink(path);
  await select('two');
  assert.equal(service.sourceCurrent(id, source), false);
  assert.equal(both(), false);
  await fs.writeFile(path, text);
  await service.readFacts(id);
  assert.equal(both(), false);
  assert.ok(present());
});

test('an older enumeration cannot supersede a newer observation across scopes', () => {
  const saved = new SavedReads();
  const list = (ids: string[] | undefined, names: string[], started = saved.begin(), where = 'book') => {
    const read = new ReadSet(saved, where, ids ? { ids: new Set(ids) } : undefined);
    read.inventory('chapter', names, started);
    return read;
  };
  const late = saved.begin();
  const single = list(['one'], []);
  assert.equal(list(undefined, ['one.md'], late).valid, false);
  assert.ok(single.valid);
  const old = saved.begin();
  const full = list(undefined, ['one.md', 'two.md']);
  assert.equal(single.valid, false);
  assert.equal(list(['two'], [], old).valid, false);
  assert.ok(full.valid);
  const deletion = saved.begin();
  list(['two'], ['two.md']);
  list(['one'], [], saved.begin(), 'other');
  assert.ok(full.valid);
  assert.ok(list(['one'], [], deletion).valid);
  assert.equal(full.valid, false);
  const current = list(undefined, ['two.md']);
  list(['one'], []);
  list(undefined, ['two.md']);
  assert.ok(current.valid);

  // This old listing is wrong about two, but newer than the full view about three.
  const withThree = list(undefined, ['two.md', 'three.md']);
  const partial = saved.begin();
  const newer = list(['two'], ['two.md']);
  assert.equal(list(undefined, [], partial).valid, false);
  assert.ok(newer.valid);
  assert.equal(withThree.valid, false);
});

for (const directory of [false, true])
  test('an ID-only absence invalidates an earlier batch of facts: directory=' + directory, async (t) => {
    const { ws, book, signal, removeDuring } = await transfer(t, 'diagnostics', false);
    const read = () => ws.readFacts(book, signal);
    await read();
    ws.discardIndex();
    const facts = await removeDuring(read, 'id', { directory });
    const chapters = facts.documents.filter((d) => d.type === 'chapter');
    assert.equal(facts.complete, true);
    assert.equal(chapters.length, 5);
    assert.ok(chapters.every((d) => !d.hasBody && d.id !== 'ch-1'));
    assert.deepEqual(facts.documents, (await read()).documents);
  });

for (const scoped of [false, true])
  test('a new stamp needs fresh byte proof, not another header: scoped=' + scoped, () => {
    const saved = new SavedReads();
    const verified = (revision: string, stamp: string, started = saved.begin()) => {
      const r = new ReadSet(saved, 'book');
      r.header(one, started, stamp, 1, revision);
      r.body(one, started, revision);
      return r;
    };
    const nav = (stamp: string, order = 1) => {
      const r = new ReadSet(saved, 'book', scoped ? { type: 'chapter' } : undefined);
      r.header(one, saved.begin(), stamp, order);
      return r;
    };
    const active = verified('A', 'old');
    const before = saved.begin();
    assert.ok(nav('new').valid);
    assert.equal(active.valid, false);
    assert.ok(nav('new').valid);
    verified('A', 'old', before);
    assert.equal(active.valid, false);
    assert.ok(verified('A', 'new').valid);
    assert.ok(active.valid);
    nav('later');
    verified('B', 'later');
    verified('A', 'old');
    assert.equal(active.valid, false);
    const ordered = verified('A', 'old');
    nav('new', 2);
    verified('A', 'old');
    assert.equal(ordered.valid, false);
    const readable = verified('A', 'old');
    new ReadSet(saved, 'book').header(one, saved.begin());
    verified('A', 'old');
    assert.equal(readable.valid, false);
  });

test('late proof of identical bytes cannot omit reference diagnostics', async (t) => {
  const { service, id, root, path, scan } = await fixture(t);
  await fs.writeFile(path, chapter('[缺项](subjects/missing.md)'));
  const expected = await scan();
  assert.equal(expected.diagnostics.length, 1);
  const first = await service.readSavedDocument(id, one);
  const checkpoint = service.batches.checkpoint.bind(service.batches);
  let batches = 0,
    waiting = false,
    confirmed = false;
  service.batches.checkpoint = async (...args) => {
    if (args[0] === 'diagnostics' && ++batches === 2) {
      const st = await fs.stat(path);
      await fs.utimes(path, st.atime, new Date(st.mtimeMs + 3000));
      await service.readNavigation(id);
      waiting = true;
    }
    return checkpoint(...args);
  };
  const lstat = fs.lstat;
  t.mock.method(fs, 'lstat', async (...args: Parameters<typeof lstat>) => {
    if (waiting && args[0] === root) {
      waiting = false;
      confirmed = (await service.readSavedDocument(id, one)).revision === first.revision;
    }
    return lstat(...args);
  });
  const actual = await scan();
  assert.ok(confirmed);
  assert.deepEqual(actual, expected);
});

for (const change of ['clear', 'move', 'same'] as const)
  test('a raw check before cold fact registration: ' + change, async (t) => {
    const { ws, book, signal, probe, beforeRegistration } = await transfer(t, 'diagnostics', false);
    const facts = await beforeRegistration(() => ws.readFacts(book, signal), change);
    assert.ok(facts.complete);
    assert.deepEqual(
      facts.documents.filter((d) => d.type === 'chapter' && d.hasBody).map((d) => d.id),
      change === 'move' ? ['ch-6'] : change === 'same' ? ['ch-1'] : [],
    );
    if (change === 'same') assert.equal(probe.inspect()['index.recheck'] ?? 0, 0);
  });

for (const via of ['raw', 'desktop', 'strong'] as const)
  test('a cold saved read cannot return an older revision: ' + via, async (t) => {
    const { ws, book, signal, beforeRegistration } = await transfer(t, 'diagnostics', false);
    const doc = await beforeRegistration(
      () => ws.readSavedDocument(book, { type: 'chapter', id: 'ch-1' }, signal),
      'clear',
      via,
    );
    assert.equal(doc.body.trim(), '');
  });
