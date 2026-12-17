import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceService } from '../electron/workspace.js';

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-autosave-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  let hold = false;
  const service = new WorkspaceService({
    libraryRoot: root,
    beforeReplace: async () => {
      if (!hold) return;
      reached.resolve();
      await release.promise;
    },
  });
  await service.init();
  const { id } = await service.createBook({ title: '临时书', summary: '测试' });
  const chapters = ['one', 'two'].map((key, i) => ({
    id: key,
    type: 'chapter' as const,
    fields: { order: i + 1, title: key },
    expect: null,
    body: key,
  }));
  assert.equal((await service.writeChanges(id, chapters)).error, undefined);
  const first = await service.readDocument(id, chapters[0]);
  return {
    service,
    root,
    id,
    first,
    second: chapters[1],
    pause: () => {
      hold = true;
    },
    reached: reached.promise,
    release: release.resolve,
  };
}

test('ordinary managed writes hold subsequent reads until replacement', async (t) => {
  const { service, id, first, second, pause, reached, release } = await setup(t);
  pause();
  const write = service.writeDesktopDocument(id, { ...first, body: 'new' });
  await reached;
  let read = false;
  const later = service.readDocument(id, second).then(() => {
    read = true;
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(read, false);
  } finally {
    release();
  }
  await Promise.all([write, later]);
  assert.equal(read, true);
});

test('only foreground reads of unrelated documents bypass a running autosave', async (t) => {
  const { service, id, first, second, pause, reached, release } = await setup(t);
  pause();
  const write = service.writeDesktopDocument(
    id,
    { ...first, body: 'new' },
    undefined,
    undefined,
    'auto',
  );
  await reached;
  let completed = 0;
  // A watcher queues a time-index reconciliation even when it only saw a staged file.
  const history = service.reconcileBookTime(id);
  const blocked = [
    service.readDocument(id, first, undefined, true),
    service.readDocument(id, second),
    service.readNavigation(id),
  ].map((p) => p.then(() => completed++));
  try {
    const doc = await Promise.race([
      service.readDocument(id, second, undefined, true),
      new Promise<undefined>((resolve) => setTimeout(resolve, 1000).unref()),
    ]);
    assert.equal(doc?.body, 'two');
    const rename = service.writeDocument(id, {
      ...(await service.readDocument(id, second, undefined, true)),
      fields: { title: 'renamed', order: 2 },
    });
    blocked.push(
      rename.then(() => completed++),
      service.readDocument(id, second, undefined, true).then(() => completed++),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(completed, 0);
  } finally {
    release();
  }
  await Promise.all([write, history, ...blocked]);
  assert.equal(completed, 5);
});
test('automatic updates cannot create, clear, rename or unlink; explicit saves still can', async (t) => {
  const { service, id, first } = await setup(t);
  const save = (doc: typeof first) =>
    service.writeDesktopDocument(id, doc, undefined, undefined, 'auto');
  const book = await service.readDocument(id, { type: 'book', id });
  for (const doc of [book, first])
    assert.equal((await save({ ...doc, body: ' ' })).reason, 'manual_required');
  assert.equal((await save({ ...first, id: 'missing', revision: '' })).reason, 'conflict');
  const ref = { type: 'outline' as const, id: 'outline' };
  const outline = await service.readDocument(id, ref);
  assert.ok((await save({ ...outline, body: '<!-- beat:one -->\n' })).committedRevision);
  await service.writeDocument(id, { ...first, fields: { ...first.fields, beatIds: ['one'] } });
  const linked = await service.readDocument(id, first),
    saved = await service.readDocument(id, ref);
  const changed = { ...saved, body: 'still not empty' };
  assert.equal((await save(changed)).reason, 'manual_required');
  assert.deepEqual(await service.readDocument(id, ref), saved);
  assert.deepEqual(await service.readDocument(id, first), linked);
  await save({ ...linked, body: 'changed', fields: { ...linked.fields, title: 'forbidden' } });
  assert.deepEqual((await service.readDocument(id, first)).fields, linked.fields);
  assert.equal((await service.writeDesktopDocument(id, changed)).committed.length, 2);
});

test('an external chapter link added during outline staging prevents automatic unlinking', async (t) => {
  const { root, id, service, first, pause, reached, release } = await setup(t);
  const ref = { type: 'outline' as const, id: 'outline' };
  const initial = await service.readDocument(id, ref);
  await service.writeDesktopDocument(id, { ...initial, body: '<!-- beat:one -->\n' });
  const outline = await service.readDocument(id, ref);
  pause();
  const saving = service.writeDesktopDocument(
    id,
    { ...outline, body: 'new' },
    undefined,
    undefined,
    'auto',
  );
  await reached;
  try {
    await writeFile(
      join(root, id, 'chapters', 'one.md'),
      '---\ntitle: one\norder: 1\nbeatIds: [one]\n---\none',
    );
  } finally {
    release();
  }
  assert.equal((await saving).reason, 'manual_required');
  assert.deepEqual(await service.readDocument(id, ref), outline);
  assert.deepEqual((await service.readDocument(id, first)).fields.beatIds, ['one']);
});
