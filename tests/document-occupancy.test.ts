import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { DocumentBusyError, DocumentOccupancy } from '../electron/document-occupancy.js';
import { WorkspaceService } from '../electron/workspace.js';
import { EditReviewStore } from '../electron/edit-review.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { RunManager } from '../electron/agent/runs.js';
import { Journal } from '../electron/journal.js';
import { ToolFailure } from '../electron/agent/local-tool.js';
import type { DocRef, DocumentBusy } from '../shared/contracts.js';

const chapter = { type: 'chapter', id: 'first' } as const;
const other = { type: 'chapter', id: 'second' } as const;
const outline = { type: 'outline', id: 'outline' } as const;
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-occupancy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}));
  await runs.init();
  const occupancy = new DocumentOccupancy((id) => runs.sessionLabel(id));
  const stateRoot = join(root, 'state');
  const review = new EditReviewStore(stateRoot, undefined, occupancy);
  await review.init();
  const hooks: { beforeReplace?: () => Promise<void> } = {};
  const workspace = new WorkspaceService({
    libraryRoot: join(root, 'library'),
    occupancy,
    review,
    beforeReplace: () => hooks.beforeReplace?.(),
  });
  await workspace.init();
  const { id } = await workspace.createBook({ title: 'New fixture', summary: 'Synthetic book.' });
  const target = { cwd: workspace.bookRoot(id), bookId: id };
  const a = await runs.create(target, 'First conversation');
  const b = await runs.create(target, 'Second conversation');
  const initial = await workspace.readDocument(id, outline);
  assert.equal(
    (
      await workspace.writeChanges(id, [
        { ...initial, expect: initial.revision, body: '<!-- beat:storm -->\n\nStorm.' },
        {
          ...chapter,
          expect: null,
          fields: { title: 'First', order: 1, beatIds: ['storm'] },
          body: 'Original first.',
        },
        { ...other, expect: null, fields: { title: 'Second', order: 2 }, body: 'Original second.' },
      ])
    ).error,
    undefined,
  );
  return { stateRoot, review, hooks, workspace, occupancy, id, runs, a, b };
}

test('document claims are atomic, book-scoped, and released independently per operation', () => {
  const lock = new DocumentOccupancy();
  const release = lock.reserve('book', 'a', [chapter]);
  const releaseAgain = lock.reserve('book', 'a', [chapter]);
  const alias = process.platform === 'win32' ? { ...chapter, id: 'FIRST' } : chapter;
  assert.throws(() => lock.reserve('book', 'b', [other, alias]), DocumentBusyError);
  lock.reserve('book', 'b', [other])();
  lock.reserve('other-book', 'b', [chapter])();
  release();
  assert.throws(() => lock.reserve('book', 'b', [alias]), DocumentBusyError);
  releaseAgain();
  lock.reserve('book', 'b', [alias])();
});

test('manual writes retain revision semantics, while occupied direct and derived writes make no changes', async (t) => {
  const { workspace, occupancy, id, a, b } = await fixture(t);
  const release = occupancy.reserve(id, a.id, [chapter]);
  const current = await workspace.readDocument(id, chapter);
  const source = await workspace.readDocument(id, outline);
  const derived = await workspace.writeChanges(
    id,
    [{ ...source, expect: source.revision, body: '' }],
    undefined,
    [],
    undefined,
    false,
    undefined,
    { writerSessionId: b.id },
  );
  assert.equal(derived.reason, 'document_busy');
  assert.deepEqual(derived.documentBusy?.document, chapter);
  assert.equal(derived.documentBusy?.owners[0].label, a.label);
  assert.deepEqual(derived.committed, []);
  assert.equal((await workspace.readDocument(id, outline)).revision, source.revision);
  const deleted = await workspace.deleteDocument(id, chapter, undefined, undefined, {
    writerSessionId: b.id,
  });
  assert.equal(deleted.reason, 'document_busy');
  assert.equal(
    (await workspace.writeDesktopDocument(id, { ...current, body: 'Manual.' })).error,
    undefined,
  );
  release();
  const stale = await workspace.writeChanges(
    id,
    [{ ...current, expect: current.revision, body: 'Stale.' }],
    undefined,
    [],
    undefined,
    false,
    undefined,
    { writerSessionId: b.id },
  );
  assert.equal(stale.reason, 'conflict');
  assert.equal((await workspace.readDocument(id, chapter)).body, 'Manual.');
});

test('an occupied chapter is reported separately from a successful batch item; failure releases its own claim', async (t) => {
  const { workspace, occupancy, id, runs, a, b } = await fixture(t);
  const released = occupancy.reserve(id, a.id, [chapter]);
  const rev = async (doc: DocRef) => (await workspace.readDocument(id, doc)).revision;
  const operations = await Promise.all(
    [chapter, other].map(async (doc) => ({
      ...doc,
      action: 'update',
      revision: await rev(doc),
      fields: { title: 'Renamed' },
    })),
  );
  let failure: unknown;
  runs.start(b.id, 'Rename two chapters', async (ctx) => {
    try {
      await bookApplyChangesTool(workspace, id).execute({ operations }, ctx);
    } catch (error) {
      failure = error;
    }
  });
  await runs.wait(b.id);
  assert.ok(failure instanceof ToolFailure);
  const { committed, results } = failure.value as {
    committed: DocRef[];
    results: { documentBusy?: DocumentBusy }[];
  };
  assert.equal(failure.diagnosticReason, 'partial_write');
  assert.deepEqual(
    committed.map(({ id }) => id),
    [other.id],
  );
  assert.equal(results[0].documentBusy?.stage, 'writing');
  assert.equal(await rev(chapter), operations[0].revision);
  assert.notEqual(await rev(other), operations[1].revision);
  released();
  await assert.rejects(
    workspace.withWriterDocument(id, a.id, chapter, async () => {
      throw new DOMException('Stopped', 'AbortError');
    }),
    { name: 'AbortError' },
  );
  occupancy.reserve(id, b.id, [chapter])();
});

const barrier = () => ({
  entered: Promise.withResolvers<void>(),
  resume: Promise.withResolvers<void>(),
});

test('the document stays occupied through confirmed publication and undo, then releases', async (t) => {
  const { workspace, review, hooks, id, a, b } = await fixture(t);
  const run = { bookId: id, sessionId: a.id, runId: 'first-run' };
  const old = await workspace.readDocument(id, chapter);
  const write = (body: string, ref: typeof old, owner: string) =>
    workspace.writeChanges(
      id,
      [{ ...ref, expect: ref.revision, body }],
      undefined,
      [],
      undefined,
      false,
      undefined,
      { writerSessionId: owner },
    );
  const publishing = barrier();
  const job = workspace.writeChanges(
    id,
    [{ ...old, expect: old.revision, body: 'AI first.' }],
    undefined,
    [],
    undefined,
    false,
    undefined,
    {
      origin: { ...run, callId: 'first-call' },
      onCommitted: async () => {
        publishing.entered.resolve();
        await publishing.resume.promise;
      },
    },
  );
  t.after(() => publishing.resume.resolve());
  await publishing.entered.promise;
  assert.match(
    await readFile(join(workspace.bookRoot(id), 'chapters', chapter.id + '.md'), 'utf8'),
    /AI first/,
  );
  assert.deepEqual(review.snapshot({ bookId: id }).runs, []);
  assert.equal((await write('Not yet.', old, b.id)).documentBusy?.stage, 'writing');
  publishing.resume.resolve();
  assert.equal((await job).error, undefined);
  const saved = await workspace.readDocument(id, chapter);
  assert.equal((await write('Not now.', saved, b.id)).documentBusy?.stage, 'pending');
  assert.deepEqual(review.snapshot({ bookId: id }).runs[0]?.pendingDocuments, [chapter]);
  const detail = await review.detail(run, workspace);
  assert.ok(detail?.reviewVersion);
  assert.equal(
    (await review.decide({ ...run, action: 'keep', reviewVersion: '0'.repeat(64) }, workspace)).stale,
    true,
  );
  assert.equal((await write('Still pending.', saved, b.id)).documentBusy?.stage, 'pending');

  const restoring = barrier();
  t.after(() => restoring.resume.resolve());
  hooks.beforeReplace = async () => {
    restoring.entered.resolve();
    await restoring.resume.promise;
  };
  const undo = review.decide({ ...run, action: 'undo', reviewVersion: detail.reviewVersion }, workspace);
  await restoring.entered.promise;
  assert.equal((await write('Still occupied.', saved, b.id)).documentBusy?.stage, 'decision');
  restoring.resume.resolve();
  assert.equal((await undo).outcomes[0]?.status, 'undone');
  assert.equal((await workspace.readDocument(id, chapter)).body, old.body);
  const newWrite = await write('A new request.', await workspace.readDocument(id, chapter), b.id);
  assert.deepEqual(newWrite.committed, [chapter]);
});

test('restart reconstructs all actual review owners and hard deletion removes only its own claims', async (t) => {
  const { workspace, stateRoot, id, a, b } = await fixture(t);
  // Create older records in which different sessions were able to write the same file.
  const legacy = new EditReviewStore(stateRoot);
  await legacy.init();
  const runs = [
    { bookId: id, sessionId: a.id, runId: 'old-a' },
    { bookId: id, sessionId: b.id, runId: 'old-b' },
  ];
  const current = await workspace.readDocument(id, chapter);
  for (const [i, run] of runs.entries()) {
    const after = { ...current, body: 'Recorded revision ' + i };
    const commit = {
      origin: { ...run, callId: 'recorded' },
      changeId: 'c' + i,
      coupled: false,
      files: [{ before: current, after, fields: [] }],
    };
    await legacy.prepare(commit);
    await legacy.confirm(commit, chapter);
    await legacy.finish(commit, [chapter]);
  }
  const unconfirmed = { ...runs[0], runId: 'unconfirmed' };
  const second = await workspace.readDocument(id, other);
  await legacy.prepare({
    origin: { ...unconfirmed, callId: 'prepared' },
    changeId: 'prepared',
    coupled: false,
    files: [{ before: second, after: { ...second, body: 'Not confirmed.' }, fields: [] }],
  });

  const restored = new DocumentOccupancy();
  const store = new EditReviewStore(stateRoot, undefined, restored);
  await store.init();
  await store.recover(workspace);
  assert.throws(
    () => restored.reserve(id, a.id, [chapter]),
    (error) => error instanceof DocumentBusyError && error.busy.owners.length === 2,
  );
  restored.reserve(id, b.id, [other])();
  assert.equal((await workspace.readDocument(id, other)).body, second.body);
  assert.equal((await workspace.readDocument(id, chapter)).body, current.body);
  await store.removeSession(b.id);
  restored.reserve(id, a.id, [chapter])();
  assert.throws(() => restored.reserve(id, b.id, [chapter]), DocumentBusyError);
  await store.removeBook(id);
  restored.reserve(id, b.id, [chapter])();
  assert.deepEqual(store.snapshot({ bookId: id }).runs, []);
});

test('only the last confirmed decision frees a document shared by two runs of its owning session', async (t) => {
  const { workspace, review, occupancy, id, a, b, hooks } = await fixture(t);
  const first = { bookId: id, sessionId: a.id, runId: 'first-run' };
  const second = { ...first, runId: 'second-run' };
  const write = async (run: typeof first, body: string) => {
    const doc = await workspace.readDocument(id, chapter);
    const result = await workspace.writeChanges(
      id,
      [{ ...doc, expect: doc.revision, body }],
      undefined,
      [],
      undefined,
      false,
      undefined,
      { origin: { ...run, callId: 'write' } },
    );
    assert.deepEqual(result.committed, [chapter]);
  };
  const decide = async (run: typeof first, action: 'keep' | 'undo') => {
    const detail = await review.detail(run, workspace);
    return review.decide({ ...run, action, reviewVersion: detail.reviewVersion }, workspace);
  };
  await write(first, 'Original first.\n\nAI paragraph one.');
  await write(second, 'Original first.\n\nAI paragraph one.\n\nAI paragraph two.');
  assert.equal((await decide(first, 'keep')).outcomes[0]?.status, 'kept');
  assert.throws(() => occupancy.reserve(id, b.id, [chapter]), DocumentBusyError);
  hooks.beforeReplace = async () => {
    throw Object.assign(new Error('Fixture write failed'), { code: 'EIO' });
  };
  assert.equal((await decide(second, 'undo')).outcomes[0]?.status, 'failed');
  assert.throws(() => occupancy.reserve(id, b.id, [chapter]), DocumentBusyError);
  assert.match((await workspace.readDocument(id, chapter)).body, /paragraph two/);
  hooks.beforeReplace = undefined;
  assert.equal((await decide(second, 'undo')).outcomes[0]?.status, 'undone');
  occupancy.reserve(id, b.id, [chapter])();
  assert.match((await workspace.readDocument(id, chapter)).body, /paragraph one/);
  assert.doesNotMatch((await workspace.readDocument(id, chapter)).body, /paragraph two/);
});
