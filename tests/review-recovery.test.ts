import assert from 'node:assert/strict';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { EditReviewStore } from '../electron/edit-review.js';
import { ReadProbe } from '../electron/read-probe.js';
import { ReviewReads } from '../electron/review-reads.js';
import { WorkspaceService } from '../electron/workspace.js';
import { docKey, renderDocument } from '../electron/documents.js';
import { DocumentOccupancy } from '../electron/document-occupancy.js';
import type { DocRef } from '../shared/contracts.js';

const ref = (i: number): DocRef => ({ type: 'chapter', id: 'c' + i });

test('review batches share a limit, promote the current chapter and release only cancelled work', async () => {
  const probe = new ReadProbe();
  const reads = new ReviewReads(probe, 2);
  const first = Promise.withResolvers<void>();
  const last = Promise.withResolvers<void>();
  const cancelled = new AbortController();
  const keys = Array.from({ length: 15 }, (_, i) => docKey(ref(i)));
  const seen: string[] = [];
  const batch = reads.run(
    'a',
    keys,
    async (key) => {
      seen.push('a:' + key);
      await first.promise;
    },
    undefined,
    ref(9),
  );
  const other = reads.run(
    'b',
    keys,
    async (key) => {
      seen.push('b:' + key);
      cancelled.abort();
      await last.promise;
    },
    cancelled.signal,
  );
  assert.deepEqual(seen, ['a:' + keys[9], 'a:' + keys[0]]);
  reads.prioritize('b', ref(14));
  first.resolve();
  await batch;
  assert.equal(seen[2], 'b:' + keys[14]);
  assert.equal(seen.length, 16);
  last.resolve();
  await assert.rejects(other, { name: 'AbortError' });
  assert.equal(probe.inspect()['review:peak'], 2);
  await reads.run('a', ['retry'], async (key) => {
    seen.push(key);
  });
  assert.equal(seen.at(-1), 'retry');
});

async function setup(t: TestContext, count: number, perDocument: number) {
  const root = await mkdtemp(join(tmpdir(), 'fw-review-recovery-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const probe = new ReadProbe();
  const occupancy = new DocumentOccupancy();
  const store = new EditReviewStore(join(root, 'state'), undefined, occupancy, probe);
  const workspace = new WorkspaceService({
    libraryRoot: join(root, 'library'),
    review: store,
    occupancy,
  });
  await workspace.init();
  await store.init();
  const { id } = await workspace.createBook({ title: '审阅', summary: '简介' });
  const run = { bookId: id, sessionId: 'session', runId: 'run' };
  const body = (i: number, word: string) =>
    Array.from({ length: perDocument }, (_, j) => word + i + '-' + j + '。\n段落' + j + '。\n').join('');
  const originals = Array.from({ length: count }, (_, i) => ({
    ...ref(i),
    fields: { title: '章节' + i, order: i + 1 },
    body: body(i, '甲'),
    expect: null,
  }));
  assert.equal((await workspace.writeChanges(id, originals)).error, undefined);
  const changes = await Promise.all(
    originals.map(async (doc, i) => ({
      ...doc,
      expect: (await workspace.readDocument(id, doc)).revision,
      body: body(i, '乙'),
    })),
  );
  const report = await workspace.writeChanges(id, changes, undefined, [], undefined, false, undefined, {
    origin: { ...run, callId: 'write' },
  });
  assert.equal(report.error, undefined);
  return { probe, store, workspace, run, changes };
}

test('pausing publication after confirmation retains the writing claim until pending ownership takes over', async (t) => {
  const { store, workspace, run, probe } = await setup(t, 1, 1);
  const target = { ...ref(2), fields: { order: 2, title: '第二章' }, body: '第二章', expect: null };
  await workspace.writeChanges(run.bookId, [target]);
  const before = await workspace.readDocument(run.bookId, target);
  const changes = [{ ...target, body: '新正文', expect: before.revision }];
  const paused = Promise.withResolvers<void>();
  const pause = probe.pause.bind(probe);
  t.mock.method(probe, 'pause', (key: string, signal?: AbortSignal) => {
    const pending = pause(key, signal);
    if (key === 'review-publish' && pending) paused.resolve();
    return pending;
  });
  probe.inspect({ hold: 'review-publish' });
  const publish = workspace.writeChanges(
    run.bookId,
    changes,
    undefined,
    [],
    undefined,
    false,
    undefined,
    {
      origin: { ...run, callId: 'next-call' },
    },
  );
  const other = () =>
    workspace.writeChanges(run.bookId, changes, undefined, [], undefined, false, undefined, {
      writerSessionId: 'other',
    });
  try {
    await paused.promise;
    assert.equal(probe.inspect()['review:count:confirm'], 2);
    assert.equal(probe.inspect()['review:count:finish'], 1);
    assert.equal(store.snapshot(run).runs[0].pending, 1);
    assert.equal((await other()).documentBusy?.stage, 'writing');
  } finally {
    probe.inspect({ release: 'review-publish' });
  }
  assert.equal((await publish).error, undefined);
  assert.equal((await other()).documentBusy?.stage, 'pending');
  assert.equal(store.snapshot(run).runs[0].pending, 2);
});

test('a 500-block review reuses verified locations and recomputes only externally changed documents', async (t) => {
  const { probe, store, workspace, run, changes } = await setup(t, 20, 25);
  const access = workspace.readSavedDocument.bind(workspace);
  const seen: string[] = [];
  const hold = Promise.withResolvers<void>();
  t.mock.method(workspace, 'readSavedDocument', async (...args: Parameters<typeof access>) => {
    seen.push(args[1].id);
    if (seen.length === 2) hold.resolve();
    if (seen.length === 1) await hold.promise;
    return access(...args);
  });
  const first = await store.detail(run, workspace, undefined, ref(17));
  assert.equal(seen[0], ref(17).id);
  assert.equal(first.pending, 500);
  assert.deepEqual(
    first.documents.map(({ doc }) => doc.id),
    changes.map(({ id }) => id),
  );
  assert.ok(
    first.documents.every(({ hunks }) => hunks.length === 25 && hunks[0].from! < hunks[1].from!),
  );
  const before = probe.inspect();
  assert.equal(before['review:peak'], 8);
  assert.equal(before['review:located'], 500);
  assert.equal(before['review:count:prepare'], 1);
  assert.equal(before['review:count:confirm'], 20);
  assert.equal(before['review:count:finish'], 1);
  assert.ok(before['review:bytes:confirm'] > before['review:bytes:finish']);
  assert.deepEqual(await store.detail(run, workspace), first);
  assert.equal(probe.inspect()['review:reused'], 500);
  const changed = changes[4];
  const chapters = join(workspace.bookRoot(run.bookId), 'chapters');
  await writeFile(
    join(chapters, changed.id + '.md'),
    renderDocument(changed, changed.fields, '前言\n' + changed.body),
  );
  await unlink(join(chapters, changes[8].id + '.md'));
  const latest = await store.detail(run, workspace);
  assert.equal(latest.reviewVersion, first.reviewVersion);
  assert.equal(latest.pending, 500);
  assert.equal(latest.documents[4].hunks[0].from, 3);
  assert.equal(latest.documents[8].hunks[0].conflict, 'missing');
  assert.deepEqual(latest.documents[10], first.documents[10]);
  assert.equal(probe.inspect()['review:reused'], 950);
  assert.equal(probe.inspect()['review:located'], 550);
});

test('an in-flight review cannot restore an accepted decision or a hard-deleted Session', async (t) => {
  const { store, workspace, run, probe } = await setup(t, 1, 100);
  const first = await store.detail(run, workspace);
  const read = workspace.readSavedDocument.bind(workspace);
  let started = Promise.withResolvers<void>();
  let finish = Promise.withResolvers<void>();
  t.mock.method(workspace, 'readSavedDocument', async (...args: Parameters<typeof read>) => {
    const doc = await read(...args);
    started.resolve();
    await finish.promise;
    return doc;
  });
  const old = store.detail(run, workspace);
  await started.promise;
  const unitId = first.documents[0].hunks[0].unitId;
  const decision = await store.decide(
    { ...run, reviewVersion: first.reviewVersion, action: 'keep', unitId },
    workspace,
  );
  assert.equal(decision.outcomes[0].status, 'kept');
  finish.resolve();
  const updated = await old;
  assert.equal(updated.pending, 99);
  assert.ok(updated.documents[0].hunks.every((h) => h.unitId !== unitId));
  assert.equal(probe.inspect()['review:obsolete'], 1);
  started = Promise.withResolvers<void>();
  finish = Promise.withResolvers<void>();
  const reading = store.detail(run, workspace);
  await started.promise;
  await store.removeSession(run.sessionId);
  finish.resolve();
  assert.equal((await reading).pending, 0);
  assert.deepEqual(store.snapshot(run).runs, []);
});
