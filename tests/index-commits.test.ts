import assert from 'node:assert/strict';
import { lstat, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CommitBatch } from '../electron/manuscript-commits.js';
import { BookIndex } from '../electron/book-index.js';
import { documentStamp } from '../electron/document-stamp.js';
import { digest, renderDocument } from '../electron/documents.js';
import type { FileRecord } from '../electron/library-history.js';
import { ReadSet } from '../electron/saved-reads.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { DocRef, Manuscript } from '../shared/contracts.js';
import { draftAfterCommit } from '../src/workspace-drafts.js';

const refs = ['one', 'two', 'three'].map((id) => ({ type: 'chapter' as const, id }));
const [first, second, third] = refs;
const file = (doc: DocRef) => 'chapters/' + doc.id + '.md';

class CommitProbe extends ReadProbe {
  private readonly reached = Promise.withResolvers<void>();

  override pause(point: string, signal?: AbortSignal) {
    const wait = super.pause(point, signal);
    if (wait) this.reached.resolve();
    return wait;
  }

  async during<T>(
    point: 'beforeReplace' | 'afterReplace',
    save: () => Promise<T>,
    intervene: () => Promise<void>,
  ) {
    this.inspect({ hold: point });
    const pending = save();
    try {
      await Promise.race([
        this.reached.promise,
        pending.then(() => assert.fail('Save bypassed ' + point)),
      ]);
      await intervene();
    } finally {
      this.inspect({ release: point });
      await pending;
    }
    return pending;
  }
}

async function fixture(t: TestContext, chaptersToSeed = refs) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T12:00:00Z') });
  const root = await mkdtemp(join(tmpdir(), 'fw-index-commit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const probe = new CommitProbe();
  const notifications: DocRef[][] = [];
  const attempts: string[] = [];
  const review = {
    prepared: [] as DocRef[][],
    confirmed: [] as DocRef[],
    finished: [] as DocRef[][],
    interrupted: [] as DocRef[],
  };
  const hooks: { stage?: (path: string) => Promise<void> } = {};
  const service = new WorkspaceService({
    libraryRoot: root,
    probe,
    onChange: (_id, docs) => notifications.push(docs),
    beforeReplace: (path) => {
      attempts.push(path);
      return hooks.stage?.(path);
    },
    review: {
      prepare: async (commit) => {
        review.prepared.push(commit.files.map(({ after: { type, id } }) => ({ type, id })));
      },
      confirm: async (_commit, doc) => {
        review.confirmed.push(doc);
      },
      finish: async (_commit, docs) => {
        review.finished.push(docs);
      },
      interrupt: (_id, docs) => {
        review.interrupted.push(...docs);
      },
    },
  });
  await service.init();
  const { id } = await service.createBook({ title: '索引测试', summary: '简介' });
  const book = service.bookRoot(id);
  const chapters = join(book, 'chapters');
  const path = (doc: DocRef) => join(book, file(doc));
  const history = async () =>
    JSON.parse(await readFile(join(book, '.fiction-writer', 'library.json'), 'utf8')) as {
      lastEditedAt: string;
      files: Record<string, FileRecord>;
    };
  const initial = await service.writeDesktopChanges(
    id,
    chaptersToSeed.map((ref, index) => ({
      ...ref,
      expect: null,
      fields: { title: ref.id, order: index + 1 },
      body: '原文',
    })),
  );
  assert.deepEqual(initial.committed, chaptersToSeed);
  await service.readDiagnostics(id, new AbortController().signal);
  const documents = async () =>
    (await service.readIndexed(id)).documents.filter((doc) => doc.type === 'chapter');
  const originals = await documents();
  await service.reconcileBookTime(id);
  const time = await history();
  const version = async () => (await service.exportVersion(id)).version;
  const before = await version();
  notifications.length = attempts.length = review.interrupted.length = 0;
  t.mock.timers.tick(1000);
  return {
    service,
    id,
    probe,
    originals,
    documents,
    history,
    time,
    version,
    before,
    path,
    chapters,
    attempts,
    notifications,
    review,
    hooks,
  };
}

for (const action of ['metadata', 'deletion', 'creation'] as const) {
  test('a staged ' + action + ' conflict leaves a warm index without a successful commit', async (t) => {
    const f = await fixture(t);
    const snapshot = await f.service.readFacts(f.id);
    const creating = action === 'creation';
    const doc: Manuscript = creating
      ? { ...f.originals[0], id: 'new', revision: '', fields: { title: '新增', order: 4 } }
      : f.originals[0];
    const ref = { type: doc.type, id: doc.id };
    const path = f.path(ref);
    const external = renderDocument(ref, { ...doc.fields, title: '外部标题' }, doc.body);
    const result = await f.probe.during(
      'beforeReplace',
      () =>
        f.service.writeDesktopDocument(
          f.id,
          { ...doc, body: '作者草稿' },
          undefined,
          undefined,
          creating ? undefined : 'auto',
        ),
      async () => {
        assert.equal((await readdir(f.chapters)).filter((name) => name.endsWith('.tmp')).length, 1);
        if (action === 'deletion') await rm(path);
        else await writeFile(path, external, { flag: creating ? 'wx' : 'w' });
      },
    );
    assert.equal(result.reason, 'conflict');
    assert.deepEqual(result.committed, []);
    assert.deepEqual(result.pending, [ref]);
    assert.equal(result.committedRevision, undefined);
    assert.equal(
      f.service.sourceCurrent(f.id, snapshot.source),
      false,
      'replacement check must notify earlier readers',
    );
    assert.deepEqual(f.notifications, []);
    assert.deepEqual(f.attempts, [path]);
    assert.deepEqual(f.review.interrupted, []);
    assert.equal(await f.version(), f.before);
    assert.deepEqual(await f.history(), f.time);
    assert.equal(
      (await readdir(f.chapters)).some((name) => name.endsWith('.tmp')),
      false,
    );
    const latest = (await f.documents()).find((entry) => entry.id === doc.id);
    if (action === 'deletion') {
      assert.equal(latest, undefined);
      await assert.rejects(readFile(path), { code: 'ENOENT' });
    } else {
      assert.equal(latest?.revision, digest(external));
      assert.equal(await readFile(path, 'utf8'), external);
    }
  });
}

test('an external replacement before stamp capture cannot claim the submitted revision', async (t) => {
  const f = await fixture(t);
  const doc = f.originals[0];
  const path = f.path(first);
  const submitted = '稿件';
  const ours = digest(renderDocument(doc, doc.fields, submitted));
  const external = renderDocument(doc, doc.fields, '外部');
  const invalidated = t.mock.method(BookIndex.prototype, 'invalidate');
  const result = await f.probe.during(
    'afterReplace',
    () =>
      f.service.writeDesktopDocument(f.id, { ...doc, body: submitted }, undefined, undefined, 'auto'),
    async () => {
      assert.equal(digest(await readFile(path)), ours);
      assert.deepEqual(
        invalidated.mock.calls.map((call) => call.arguments[0]),
        [first],
      );
      assert.deepEqual(f.notifications, []);
      await writeFile(path, external);
      const past = new Date('2001-01-01');
      await utimes(path, past, past);
    },
  );
  assert.equal(result.committedRevision, ours);
  assert.deepEqual(f.attempts, [path]);
  assert.deepEqual(f.notifications, [[first]]);
  const stamp = documentStamp(await lstat(path, { bigint: true }));
  const saved = (await f.history()).files[file(first)];
  assert.equal(saved.revision, ours);
  assert.notEqual(saved.stamp, stamp);
  const latest = await f.service.readDocument(f.id, first);
  assert.equal(latest.revision, digest(external));
  assert.equal(latest.body, '外部');
  const draft = { base: doc.revision, baseText: doc.body, text: submitted + '之后' };
  assert.equal(draftAfterCommit(draft, doc, latest, result.committedRevision, submitted), draft);
  assert.deepEqual((await f.documents())[0], latest);
  t.mock.timers.tick(1000);
  assert.equal(await f.service.reconcileBookTime(f.id), true);
  const updated = await f.history();
  assert.deepEqual(updated.files[file(first)], { stamp, revision: latest.revision });
  assert.equal(updated.lastEditedAt, new Date().toISOString());
  assert.equal(await f.service.reconcileBookTime(f.id), false);
});

test('only a committed prefix invalidates its index, advances history and confirms review ownership', async (t) => {
  const f = await fixture(t);
  const invalidated = t.mock.method(BookIndex.prototype, 'invalidate');
  const receipts: Array<{ doc: DocRef; revision?: string }> = [];
  const batch = new CommitBatch();
  f.hooks.stage = async (path) => {
    if (path === f.path(second))
      await writeFile(path, renderDocument(second, f.originals[1].fields, '冲突'));
  };
  const result = await f.service.writeChanges(
    f.id,
    f.originals.map((doc) => ({ ...doc, expect: doc.revision, body: '改写' })),
    undefined,
    [],
    undefined,
    false,
    undefined,
    {
      origin: { bookId: f.id, sessionId: 's', runId: 'r', callId: 'c' },
      batch,
      onCommitted: async (doc, revision) => {
        receipts.push({ doc, revision });
        throw new Error('optional observer failed');
      },
    },
  );
  assert.equal(result.reason, 'conflict');
  assert.deepEqual(result.committed, [first]);
  assert.deepEqual(result.pending, [second, third]);
  assert.deepEqual(f.attempts, [f.path(first), f.path(second)]);
  assert.deepEqual(f.notifications, [[first]]);
  assert.deepEqual(
    invalidated.mock.calls.map((call) => call.arguments[0]),
    [first],
  );
  const revision = digest(await readFile(f.path(first)));
  assert.deepEqual(receipts, [{ doc: first, revision }]);
  assert.deepEqual(batch.stopped, { failed: second, unattempted: [third] });
  assert.equal(batch.commits.length, 1);
  assert.equal(batch.revisionOf(first), revision);
  assert.equal(batch.commits[0].previousRevision, f.originals[0].revision);
  assert.equal(batch.commits[0].sequence, 0);
  assert.ok(!JSON.stringify(result).includes('changeId'));
  assert.deepEqual(f.review.prepared, [refs]);
  assert.deepEqual(f.review.confirmed, [first]);
  assert.deepEqual(f.review.finished, [[first]]);
  assert.equal(await f.version(), f.before + 1);
  const actual = await f.history();
  assert.equal(actual.lastEditedAt, new Date().toISOString());
  assert.equal(actual.files[file(first)].revision, revision);
  for (const doc of [second, third]) assert.deepEqual(actual.files[file(doc)], f.time.files[file(doc)]);
  assert.deepEqual(
    (await f.documents()).map((doc) => doc.body),
    ['改写', '冲突', '原文'],
  );
  assert.equal(
    (await readdir(f.chapters)).some((name) => name.endsWith('.tmp')),
    false,
  );
});

test('a broken index update retires the view without replaying a completed autosave', async (t) => {
  const f = await fixture(t);
  const fail = t.mock.method(
    BookIndex.prototype,
    'invalidate',
    () => {
      throw new Error('Index failure');
    },
    { times: 1 },
  );
  const result = await f.service.writeDesktopDocument(
    f.id,
    { ...f.originals[0], body: '更新' },
    undefined,
    undefined,
    'auto',
  );
  assert.equal(fail.mock.callCount(), 1);
  assert.equal(f.probe.inspect({})['index.failed'], 1);
  assert.deepEqual(result.committed, [first]);
  assert.deepEqual(result.pending, []);
  assert.equal(result.error, undefined);
  assert.deepEqual(f.attempts, [f.path(first)]);
  assert.deepEqual(f.notifications, [[first]]);
  assert.deepEqual(f.review.interrupted, [first]);
  const revision = digest(await readFile(f.path(first)));
  assert.equal(result.committedRevision, revision);
  assert.equal((await f.history()).files[file(first)].revision, revision);
  assert.equal(await f.version(), f.before + 1);
  const updated = (await f.documents())[0];
  assert.equal(updated.body, '更新');
  assert.equal(updated.revision, revision);
  assert.deepEqual(await f.service.readDocument(f.id, first), updated);
});

test('cancelling a staged review leaves the index and saved revision untouched', async (t) => {
  const f = await fixture(t);
  const invalidated = t.mock.method(BookIndex.prototype, 'invalidate');
  const doc = f.originals[0];
  const stop = new AbortController();
  const result = await f.probe.during(
    'beforeReplace',
    () =>
      f.service.writeChanges(
        f.id,
        [{ ...doc, expect: doc.revision, body: '候选文字' }],
        stop.signal,
        [],
        undefined,
        false,
        undefined,
        { origin: { bookId: f.id, sessionId: 's', runId: 'r', callId: 'c' } },
      ),
    async () => {
      assert.deepEqual(f.review.prepared, [[first]]);
      stop.abort();
    },
  );
  assert.equal(result.reason, 'cancelled');
  assert.deepEqual(result.committed, []);
  assert.deepEqual(result.pending, [first]);
  assert.deepEqual(f.review.confirmed, []);
  assert.deepEqual(f.review.finished, [[]]);
  assert.deepEqual(f.notifications, []);
  assert.equal(invalidated.mock.callCount(), 0);
  assert.equal(await f.version(), f.before);
  assert.deepEqual(await f.history(), f.time);
  assert.equal(digest(await readFile(f.path(first))), doc.revision);
  assert.deepEqual(await f.documents(), f.originals);
  assert.equal(
    (await readdir(f.chapters)).some((name) => name.endsWith('.tmp')),
    false,
  );
});

test('an unchanged replacement still has a receipt but no new editing time or version', async (t) => {
  const f = await fixture(t);
  const result = await f.service.writeDesktopDocument(f.id, f.originals[0]);
  assert.equal(result.committedRevision, f.originals[0].revision);
  assert.deepEqual(f.notifications, [[first]]);
  assert.deepEqual(f.review.interrupted, []);
  assert.equal(await f.version(), f.before);
  assert.equal(await f.service.reconcileBookTime(f.id), false);
  assert.equal((await f.history()).lastEditedAt, f.time.lastEditedAt);
});

test('an obsolete writer does not invalidate a current reader or advance history', async (t) => {
  const f = await fixture(t);
  const { source } = await f.service.readFacts(f.id);
  const stale = { ...f.originals[0], revision: '0'.repeat(64), body: '不应提交' };
  const before = f.probe.inspect()['io:planning:full'] ?? 0;
  const report = await f.service.writeDesktopDocument(f.id, stale);
  assert.equal(report.reason, 'conflict');
  assert.deepEqual(report.committed, []);
  assert.equal(f.probe.inspect()['io:planning:full'] - before, 1);
  assert.ok(f.service.sourceCurrent(f.id, source));
  assert.deepEqual(f.notifications, []);
  assert.deepEqual(f.attempts, []);
  assert.deepEqual(f.review.confirmed, []);
  assert.equal(await f.version(), f.before);
  assert.deepEqual(await f.history(), f.time);
});

test('full planning observes every changed source even if another item rejects the write', async (t) => {
  const f = await fixture(t);
  const signal = new AbortController().signal;
  const reads = [];
  for (const doc of f.originals) {
    const source = await f.service.captureSource(f.id, signal);
    const { results } = await f.service.searchBatch(
      f.id,
      source,
      [doc],
      signal,
      () => undefined,
      async (_, current) => current.revision,
    );
    assert.deepEqual(results, [doc.revision]);
    reads.push(source);
  }
  for (const doc of f.originals.slice(0, 2))
    await writeFile(f.path(doc), renderDocument(doc, doc.fields, '已在别处修改'));
  const before = f.probe.inspect()['plan:full'] ?? 0;
  const report = await f.service.writeChanges(f.id, [
    { ...f.originals[2], expect: '0'.repeat(64), body: '不应提交' },
  ]);
  assert.equal(f.probe.inspect()['plan:full'] - before, 1);
  assert.equal(report.reason, 'conflict');
  assert.deepEqual(report.committed, []);
  assert.deepEqual(
    reads.map((source) => f.service.sourceCurrent(f.id, source)),
    [false, false, true],
  );
  assert.deepEqual(f.notifications, []);
  assert.deepEqual(f.review.confirmed, []);
  assert.deepEqual(f.attempts, []);
  assert.deepEqual(await f.history(), f.time);
  assert.equal(await f.version(), f.before);
});

test('full planning rejects chapter two but observes the missing first chapter without a commit', async (t) => {
  const chapters = Array.from({ length: 6 }, (_, i) => ({
    type: 'chapter' as const,
    id: 'ch-' + (i + 1),
  }));
  const f = await fixture(t, chapters);
  const signal = new AbortController().signal;
  const source = await f.service.captureSource(f.id, signal, undefined, {
    type: 'chapter',
    ids: new Set(['ch-1']),
  });
  const view = await f.service.readNavigation(f.id, signal, undefined, 'search', source);
  assert.deepEqual(
    view.documents.map((d) => d.id),
    ['ch-1'],
  );
  const review = structuredClone(f.review);
  await rm(f.path(chapters[0]));
  let listed: string[] | undefined;
  const inventory = ReadSet.prototype.inventory;
  t.mock.method(
    ReadSet.prototype,
    'inventory',
    function (this: ReadSet, ...args: Parameters<typeof inventory>) {
      if (args[0] === 'chapter') listed = [...args[1]];
      return inventory.apply(this, args);
    },
  );
  const before = f.probe.inspect()['plan:full'] ?? 0;
  const report = await f.service.writeChanges(f.id, [
    { ...f.originals[1], expect: '0'.repeat(64), body: '不应提交' },
  ]);
  assert.equal(f.probe.inspect()['plan:full'] - before, 1);
  assert.deepEqual(
    listed?.sort(),
    chapters.slice(1).map((d) => d.id + '.md'),
  );
  assert.equal(report.reason, 'conflict');
  assert.deepEqual(report.committed, []);
  assert.deepEqual(f.notifications, []);
  assert.deepEqual(f.attempts, []);
  assert.deepEqual(f.review, review);
  assert.deepEqual(await f.history(), f.time);
  assert.equal(f.service.sourceCurrent(f.id, source), false);
});
