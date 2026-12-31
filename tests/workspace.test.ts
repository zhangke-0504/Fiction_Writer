import { collectDiagnostics } from './diagnostic-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, mkdir, rm, rmdir } from 'node:fs/promises';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  digest,
  parseDocument,
  parseDocumentMetadata,
  readFrontmatter,
  renderDocument,
} from '../electron/documents.js';
import { draftAfterCommit, Drafts, reviewForSave } from '../src/workspace-drafts.js';
import { CommitBatch } from '../electron/manuscript-commits.js';
import { WorkspaceError, WorkspaceService } from '../electron/workspace.js';

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'fiction-writer-'));
  const service = new WorkspaceService({ libraryRoot: join(root, 'library') });
  await service.init();
  return { root, service };
}
test('creates and rebuilds a Markdown book without a database', async () => {
  const { root, service } = await setup();
  const created = await service.createBook({ title: '潮汐之后', summary: '一段简介', genre: '科幻' });
  const view = await service.readBook(created.id);
  assert.equal(view.documents.find((d) => d.type === 'book')?.fields.title, '潮汐之后');
  assert.equal(view.documents.find((d) => d.type === 'outline')?.id, 'outline');
  const restarted = new WorkspaceService({ libraryRoot: join(root, 'library') });
  const library = await restarted.listBooks();
  assert.equal(library.books[0]?.title, '潮汐之后');
  assert.match(await readFile(join(root, 'library', created.id, 'book.md'), 'utf8'), /title: 潮汐之后/);
});
test('short frontmatter costs one bounded read regardless of the body length', async (t) => {
  const { root } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'chapter.md');
  const header = Buffer.from('\ufeff---\r\ntitle: 第一章\r\norder: 1\r\n---\r\n');
  for (const size of [6000, 60_000]) {
    // Invalid bytes immediately after the header must not reach the UTF-8 decoder.
    await writeFile(path, Buffer.concat([header, Buffer.alloc(size, 0xff)]));
    const file = await fs.open(path, 'r');
    try {
      const read = t.mock.method(file, 'read');
      const bytes = await readFrontmatter(file, header.length + size);
      assert.deepEqual(bytes, header);
      assert.deepEqual(parseDocumentMetadata({ type: 'chapter', id: 'chapter' }, bytes!), {
        id: 'chapter',
        title: '第一章',
        order: 1,
      });
      assert.equal(read.mock.callCount(), 1);
      // The mock's inferred overload only exposes the options-object signature.
      const args: readonly unknown[] = read.mock.calls[0].arguments;
      assert.equal(args[2], 1024);
    } finally {
      await file.close();
    }
  }
});
test('navigation is ordered and reports local failures without taking full revisions', async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const { id } = await service.createBook({ title: '目录测试', summary: '简介' });
  const chapter = (name: string) => join(root, 'library', id, 'chapters', `${name}.md`);
  const longHeader = chapter('wide-header');
  await writeFile(longHeader, `---\ntitle: 第二章\norder: 2\ncomment: ${'z'.repeat(26_000)}\n---\n正文`);
  await writeFile(chapter('first'), '\ufeff---\r\ntitle: 第一章\r\norder: 1\r\n---');
  await writeFile(chapter('z-tie'), '---\ntitle: 并列\norder: 2\n---\n' + '文字'.repeat(20_000));
  // A delimiter-like line crossing the first read boundary must not end the header.
  await writeFile(
    chapter('boundary'),
    '---\ntitle: 边界\norder: 3\n#' +
      ' '.repeat(1020 - Buffer.byteLength('---\ntitle: 边界\norder: 3\n#')) +
      '\n---not-a-delimiter\n---\n正文',
  );
  await writeFile(chapter('bad'), '---\ntitle: [\n---\n');
  const subjects = join(root, 'library', id, 'subjects');
  await rmdir(subjects);
  await writeFile(subjects, 'not a directory');

  const fullReads = t.mock.method(fs, 'readFile');
  const view = await service.readNavigation(id);
  const chapters = view.documents.filter((doc) => doc.type === 'chapter');
  // The invalid YAML on the deliberately ambiguous line is a local failure, not a truncated header.
  assert.deepEqual(
    chapters.map(({ id }) => id),
    ['first', 'wide-header', 'z-tie'],
  );
  assert.ok(chapters.every((doc) => !('revision' in doc) && !('body' in doc)));
  assert.deepEqual(view.unreadable.map(({ type, id }) => `${type}/${id}`).sort(), [
    'chapter/bad',
    'chapter/boundary',
  ]);
  assert.deepEqual(view.directories, { chapter: 'complete', subject: 'unreadable', clue: 'complete' });
  assert.equal(view.diagnosticFeedback?.length, 3);
  assert.deepEqual(
    fullReads.mock.calls.map(({ arguments: [path] }) => path),
    [longHeader],
  );
});
test('deferred diagnostics preserve full reference checks and stop on cancellation', async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const { id } = await service.createBook({ title: '诊断测试', summary: '简介' });
  const chapter = join(root, 'library', id, 'chapters', 'one.md');
  const body = '[断开的引用](chapters/missing.md)';
  const original = renderDocument({ type: 'chapter', id: 'one' }, { title: '一', order: 1 }, body);
  await writeFile(chapter, original);
  const { documents: _, ...expected } = await service.readBook(id);
  assert.equal((await service.readNavigation(id)).diagnostics.length, 0);
  assert.deepEqual(await service.readDiagnostics(id, new AbortController().signal), expected);
  assert.match(expected.diagnostics[0], /chapter\/missing/);
  assert.equal(await readFile(chapter, 'utf8'), original);

  // Force an actual disk check even though the preceding scan has populated the index.
  const cancelled = new AbortController();
  const originalRead = fs.readFile.bind(fs);
  const reads = t.mock.method(fs, 'readFile', (...args: Parameters<typeof fs.readFile>) => {
    cancelled.abort();
    return originalRead(...args);
  });
  await assert.rejects(
    service.readDiagnostics(id, cancelled.signal, () => ({
      id: 'cancelled',
      generation: 1,
      reconcile: true,
    })),
    { name: 'AbortError' },
  );
  assert.equal(reads.mock.callCount(), 1);
});
test('desktop book writes report the committed revision without changing ordinary write receipts', async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  const original = await service.readDocument(id, { type: 'book', id });
  const file = join(root, 'library', id, 'book.md');
  const written = await service.writeDesktopDocument(id, { ...original, body: '  ## 简介\n' });
  assert.equal(written.error, undefined);
  assert.equal(written.committedRevision, digest(await readFile(file)));
  assert.notEqual(written.committedRevision, original.revision);
  const stale = await service.writeDesktopDocument(id, { ...original, body: '不应覆盖' });
  assert.equal(stale.reason, 'conflict');
  assert.equal(Object.hasOwn(stale, 'committedRevision'), false);
  const latest = await service.readDocument(id, original);
  const ordinary = await service.writeDocument(id, { ...latest, body: 'SD' });
  assert.deepEqual(JSON.parse(JSON.stringify(ordinary)), {
    committed: [{ type: 'book', id }],
    pending: [],
  });
});
test('an external metadata write before readback cannot become a synopsis draft baseline', async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const { id } = await service.createBook({ title: 'A', summary: '已保存简介' });
  const ref = { type: 'book' as const, id };
  const original = await service.readDocument(id, ref);
  const draft = { base: original.revision, baseText: original.body, text: '未保存的简介' };
  const drafts = new Drafts();
  drafts.set(`${id}/book/${id}`, draft);
  assert.deepEqual(drafts.snapshot(id), []);

  const renamed = { ...original, fields: { ...original.fields, title: 'B' } };
  const written = await service.writeDesktopDocument(id, renamed);
  assert.ok(written.committedRevision);
  assert.equal(written.error, undefined);
  // The external edit lands after the rename commits, but before readback, with the very same body.
  await writeFile(
    join(root, 'library', id, 'book.md'),
    renderDocument(ref, { ...renamed.fields, style: '外部编辑' }, original.body),
  );
  const latest = await service.readDocument(id, ref);
  assert.equal(latest.body, original.body);
  assert.notEqual(latest.revision, written.committedRevision);
  assert.equal(draftAfterCommit(draft, original, latest, written.committedRevision), draft);
  assert.equal(draftAfterCommit(draft, original, latest, undefined), draft);

  const report = await service.writeDesktopDocument(id, { ...original, body: draft.text });
  assert.equal(report.reason, 'conflict');
  assert.equal((await service.readDocument(id, ref)).fields.style, '外部编辑');
  const submitted = '提交中的简介';
  const saved = await service.writeDesktopDocument(id, { ...latest, body: submitted });
  const readback = await service.readDocument(id, ref);
  const inFlight = { ...draft, base: latest.revision, text: '保存期间继续编辑' };
  assert.deepEqual(draftAfterCommit(inFlight, latest, readback, saved.committedRevision, submitted), {
    base: readback.revision,
    baseText: submitted,
    text: inFlight.text,
  });
});
test('draft reconciliation requires its document, submitted baseline and expected body', () => {
  const original = { type: 'chapter' as const, id: 'a', fields: {}, revision: 'before', body: 'saved' };
  const committed = { ...original, revision: 'after' };
  const draft = { base: original.revision, baseText: original.body, text: 'unsaved' };

  for (const latest of [
    { ...committed, id: 'b' },
    { ...committed, type: 'subject' as const },
    { ...committed, revision: 'external' },
    { ...committed, body: 'unexpected' },
  ])
    assert.equal(draftAfterCommit(draft, original, latest, committed.revision), draft);

  for (const other of [
    { ...draft, base: 'external' },
    { ...draft, baseText: 'different' },
  ])
    assert.equal(draftAfterCommit(other, original, committed, committed.revision), other);

  assert.deepEqual(draftAfterCommit(draft, original, committed, committed.revision), {
    ...draft,
    base: committed.revision,
  });
});

test('a confirmed outline write reconciles its decoded body with a leading BOM', () => {
  const ref = { type: 'outline' as const, id: 'outline' };
  const original = { ...ref, fields: {}, revision: 'before', body: 'saved' };
  const text = '\uFEFF# Outline';
  const committed = parseDocument(ref, Buffer.from(renderDocument(ref, {}, text)));
  assert.equal(committed.body, '# Outline');
  const draft = { base: original.revision, baseText: original.body, text };
  assert.equal(draftAfterCommit(draft, original, committed, committed.revision, text), undefined);

  const continued = { ...draft, text: `${text}\nMore` };
  assert.deepEqual(draftAfterCommit(continued, original, committed, committed.revision, text), {
    ...continued,
    base: committed.revision,
    baseText: committed.body,
  });

  const withoutBom = { ...draft, text: committed.body };
  assert.deepEqual(draftAfterCommit(withoutBom, original, committed, committed.revision, text), {
    ...withoutBom,
    base: committed.revision,
    baseText: committed.body,
  });
});

test('a late read cannot replace a newer observation of the same document', () => {
  const drafts = new Drafts();
  const key = 'book/chapter/a';

  const older = drafts.trackRead(key);
  const newer = drafts.trackRead(key);
  assert.equal(newer('restored-original'), 'accepted');
  assert.equal(older('committed'), 'superseded');
  assert.equal(older('restored-original'), 'same');

  const earlierRefresh = drafts.trackRead(key);
  const readback = drafts.trackRead(key, 'readback');
  assert.equal(earlierRefresh('external'), 'accepted');
  assert.equal(readback('committed'), 'superseded');

  const readWhileVisible = drafts.trackRead(key);
  const readAfterLeaving = drafts.trackRead(key);
  assert.equal(readAfterLeaving('committed', false), 'accepted');
  assert.equal(readWhileVisible('restored-original'), 'accepted');

  const beforeMissing = drafts.trackRead(key);
  assert.equal(drafts.trackRead(key)(), 'accepted');
  assert.equal(beforeMissing('committed'), 'superseded');
  assert.equal(drafts.trackRead('other/chapter/a')('committed'), 'accepted');
});

test('stable ids survive edits and revision conflicts refuse writes', async () => {
  const { service } = await setup();
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  const subject = {
    type: 'subject' as const,
    id: 'hero',
    fields: { name: '主角', kind: 'character' as const },
    body: '说明',
    revision: '',
  };
  const result = await service.writeDocument(id, subject);
  assert.deepEqual(result.committed, [{ type: 'subject', id: 'hero' }]);
  const current = await service.readDocument(id, subject);
  const rename = await service.writeDocument(id, {
    ...current,
    fields: { ...current.fields, name: '新主角' },
  });
  assert.equal(rename.committed.length, 1);
  assert.equal((await service.readDocument(id, subject)).id, 'hero');
  const conflict = await service.writeChanges(id, [
    {
      type: 'subject',
      id: 'hero',
      expect: current.revision,
      fields: { name: '覆盖' },
      body: '不应写入',
    },
  ]);
  assert.equal(conflict.committed.length, 0);
  assert.match(conflict.error ?? '', /已变化/);
  assert.deepEqual(conflict.errorFeedback, {
    id: 'documentFileChanged',
    params: { document: 'subject/hero' },
  });
  assert.equal(Object.hasOwn(JSON.parse(JSON.stringify(conflict)), 'errorFeedback'), false);
  assert.equal((await service.readDocument(id, subject)).fields.name, '新主角');
});
test('indexed inventory reuses unchanged Markdown and refreshes external edits and removals', async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  const chapter = { type: 'chapter' as const, id: 'one' };
  await service.writeChanges(id, [
    { ...chapter, expect: null, fields: { title: 'One', order: 1 }, body: 'start' },
  ]);
  const path = join(service.bookRoot(id), 'chapters', 'one.md');
  let reads = 0;
  const read = fs.readFile;
  t.mock.method(fs, 'readFile', (...args: Parameters<typeof read>) => {
    if (args[0] === path) reads++;
    return read(...args);
  });
  const first = (await service.readIndexed(id)).documents.find((doc) => doc.type === 'chapter')!;
  assert.equal(first.body, 'start');
  first.fields.order = 999;
  const before = (await service.readAll(id)).documents.find((doc) => doc.type === 'chapter')!;
  assert.equal(before.fields.order, 1);
  assert.equal(reads, 1);
  const file = (await read(path, 'utf8')).replace('start', 'other');
  await writeFile(path, file);
  const after = (await service.readIndexed(id)).documents.find((doc) => doc.type === 'chapter')!;
  assert.equal(after.body, 'other');
  assert.notEqual(after.revision, before.revision);
  assert.equal(reads, 2);
  await rm(path);
  assert.equal(
    (await service.readIndexed(id)).documents.some((doc) => doc.type === 'chapter'),
    false,
  );
});
test('deleting a chapter clears explicit references but keeps the clue', async () => {
  const { service } = await setup();
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  await service.writeChanges(id, [
    {
      type: 'subject',
      id: 'key',
      expect: null,
      fields: { name: '钥匙', kind: 'item' },
      body: '用于开门',
    },
  ]);
  const chapter = {
    type: 'chapter' as const,
    id: 'c1',
    fields: { title: '第一章', order: 1 },
    body: '[钥匙](../subjects/key.md)',
    revision: '',
  };
  await service.writeDocument(id, chapter);
  const clue = {
    type: 'clue' as const,
    id: 'clue1',
    fields: { title: '钥匙伏笔', subjectIds: ['key'], setupChapterId: 'c1' },
    body: '[第一章](chapters/c1.md)',
    revision: '',
  };
  await service.writeDocument(id, clue);
  const original = await service.readDocument(id, chapter);
  const prior = await service.readDocument(id, clue);
  const batch = new CommitBatch();
  const observed: unknown[] = [];
  const report = await service.deleteDocument(
    id,
    chapter,
    undefined,
    (event, fields) => {
      if (event === 'workspace.document.committed')
        observed.push([
          fields?.changeId,
          fields?.documentRef,
          fields?.operation,
          fields?.expectedRevision,
          fields?.revision,
        ]);
    },
    { batch },
  );
  assert.deepEqual(report.pending, []);
  const after = await service.readDocument(id, clue);
  const { changeId } = batch.commits[0];
  assert.ok(changeId);
  assert.deepEqual(batch.commits, [
    {
      changeId,
      bookId: id,
      sequence: 0,
      document: { type: 'clue', id: 'clue1' },
      previousRevision: prior.revision,
      operation: 'write',
      revision: after.revision,
    },
    {
      changeId,
      bookId: id,
      sequence: 1,
      document: { type: 'chapter', id: 'c1' },
      previousRevision: original.revision,
      operation: 'delete',
    },
  ]);
  assert.deepEqual(
    observed,
    batch.commits.map((c) => [
      c.changeId,
      c.document.type + '/' + c.document.id,
      c.operation,
      c.previousRevision,
      c.revision,
    ]),
  );
  assert.deepEqual(Object.keys(report).sort(), ['committed', 'pending']);
  assert.equal(after.fields.setupChapterId, undefined);
  assert.equal(after.body, '第一章');
  await assert.rejects(service.readDocument(id, chapter));
});
test('malformed metadata is diagnosed locally', async () => {
  const { root, service } = await setup();
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  await mkdir(join(root, 'library', id, 'subjects'), { recursive: true });
  await writeFile(join(root, 'library', id, 'subjects', 'bad.md'), '---\nname: [\n---\nbody');
  const view = await service.readBook(id);
  assert.deepEqual(view.diagnostics, ['subject/bad: 无法解析 YAML frontmatter']);
  assert.deepEqual(view.diagnosticFeedback, [
    { scope: 'subject/bad', feedback: { id: 'documentFrontmatterInvalid' } },
  ]);
  assert.ok(view.documents.some((d) => d.type === 'book'));
});
test('rejects invalid required fields', async () => {
  const { service } = await setup();
  await assert.rejects(service.createBook({ title: ' ', summary: 'x' }), (error: unknown) => {
    assert.ok(error instanceof WorkspaceError);
    assert.equal(error.message, '小说名必须是有效的非空文本');
    assert.deepEqual(error.feedback, { id: 'documentFieldRequired', params: { field: 'bookTitle' } });
    return true;
  });
  await assert.rejects(service.createBook({ title: 'x', summary: '' }), WorkspaceError);
});

test('reference validation detects new invalid targets without changing the original', async () => {
  const { service } = await setup();
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  const invalid = await service.writeChanges(id, [
    {
      type: 'clue',
      id: 'c',
      expect: null,
      fields: { title: '债务', payoffChapterId: 'missing' },
      body: '回收',
    },
  ]);
  assert.match(invalid.error ?? '', /无效引用/);
  assert.equal(invalid.committed.length, 0);
  const view = await service.readBook(id);
  assert.equal(
    view.documents.some((d) => d.type === 'clue'),
    false,
  );
});

test('related cleanup keeps prose and inline code untouched, and does not delete the clue', async () => {
  const { service } = await setup();
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  const writes = await service.writeChanges(id, [
    { type: 'chapter', id: 'ch1', expect: null, fields: { title: '第一章', order: 1 }, body: '' },
    { type: 'chapter', id: 'ch2', expect: null, fields: { title: '第二章', order: 2 }, body: '' },
    {
      type: 'clue',
      id: 'hint',
      expect: null,
      fields: { title: '灯塔', setupChapterId: 'ch1', payoffChapterId: 'ch2' },
      body: '保留',
    },
  ]);
  assert.equal(writes.error, undefined);
  const outline = await service.readDocument(id, { type: 'outline', id: 'outline' });
  await service.writeDocument(id, {
    ...outline,
    body: '[第二章](chapters/ch2.md) 回收。名称第二章。`[示例](chapters/ch2.md)`',
  });
  assert.equal((await service.deleteDocument(id, { type: 'chapter', id: 'ch2' })).error, undefined);
  const clue = await service.readDocument(id, { type: 'clue', id: 'hint' });
  assert.equal(clue.fields.setupChapterId, 'ch1');
  assert.equal(clue.fields.payoffChapterId, undefined);
  assert.equal(
    (await service.readDocument(id, outline)).body,
    '第二章 回收。名称第二章。`[示例](chapters/ch2.md)`',
  );
});

test('a desktop outline write reports its own revision when it also updates a chapter', async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  const outline = await service.readDocument(id, { type: 'outline', id: 'outline' });
  assert.equal(
    (await service.writeDocument(id, { ...outline, body: '<!-- beat:retired -->\n' })).error,
    undefined,
  );
  const chapter = { type: 'chapter', id: 'outline' } as const;
  assert.equal(
    (
      await service.writeChanges(id, [
        {
          ...chapter,
          expect: null,
          fields: { title: '第一章', order: 1, beatIds: ['retired'] },
          body: '正文',
        },
      ])
    ).error,
    undefined,
  );
  const original = await service.readDocument(id, outline);
  const report = await service.writeDesktopDocument(id, { ...original, body: '# 新大纲\n' });
  assert.equal(report.error, undefined);
  assert.deepEqual(report.committed, [{ type: 'outline', id: 'outline' }, chapter]);
  const file = join(root, 'library', id, 'outline.md');
  assert.equal(report.committedRevision, digest(await readFile(file)));
  assert.notEqual(report.committedRevision, original.revision);
  const updatedChapter = await service.readDocument(id, chapter);
  assert.deepEqual(updatedChapter.fields.beatIds, []);
  assert.notEqual(report.committedRevision, updatedChapter.revision);
  await writeFile(file, '# 外部修订\n');
  assert.notEqual(report.committedRevision, (await service.readDocument(id, outline)).revision);
});

test('desktop batch receipts include replacements but have no revision for deleted documents', async (t) => {
  const { root, service } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  const chapter = { type: 'chapter', id: 'shared' } as const;
  const subject = { type: 'subject', id: 'shared' } as const;
  const seeded = await service.writeChanges(id, [
    { ...chapter, expect: null, fields: { title: '第一章', order: 1 }, body: '正文' },
    { ...subject, expect: null, fields: { name: '灯塔', kind: 'scene' }, body: '' },
  ]);
  assert.equal(seeded.error, undefined);
  const original = await service.readDocument(id, chapter);
  const removed = await service.readDocument(id, subject);
  const report = await service.writeDesktopChanges(id, [
    {
      ...chapter,
      expect: original.revision,
      fields: { ...original.fields, order: 2 },
      body: original.body,
    },
    { ...subject, expect: removed.revision, delete: true },
  ]);
  assert.equal(report.error, undefined);
  assert.deepEqual(report.committed, [chapter, subject]);
  assert.deepEqual(report.pending, []);
  const file = join(root, 'library', id, 'chapters', 'shared.md');
  assert.deepEqual(report.committedRevisions, [
    { doc: chapter, revision: digest(await readFile(file)) },
  ]);
  await assert.rejects(service.readDocument(id, subject), { code: 'ENOENT' });
});

for (const change of ['metadata edit', 'deletion', 'creation'] as const) {
  test(`managed write preserves an external ${change} before replacement`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'fw-replace-conflict-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const chapter = { type: 'chapter', id: 'one' } as const;
    const initial = { ...chapter, revision: '', fields: { title: 'One', order: 1 }, body: 'Original' };
    const external = renderDocument(chapter, { ...initial.fields, title: 'External' }, initial.body);
    const events: string[][] = [];
    let target: string | undefined;
    const service = new WorkspaceService({
      libraryRoot: root,
      onChange: (_id, refs) => events.push(refs.map((ref) => ref.id)),
      async beforeReplace(path) {
        if (path !== target) return;
        assert.equal((await readdir(chapters)).filter((name) => name.endsWith('.tmp')).length, 1);
        if (change === 'deletion') await rm(path);
        else await writeFile(path, external, { flag: change === 'creation' ? 'wx' : 'w' });
      },
    });
    await service.init();
    const { id } = await service.createBook({ title: 'A', summary: 'S' });
    const chapters = join(service.bookRoot(id), 'chapters');
    const file = join(chapters, 'one.md');
    let original = initial;
    if (change !== 'creation') {
      const created = await service.writeDesktopDocument(id, initial);
      assert.ok(created.committedRevision);
      assert.equal(created.committedRevision, digest(await readFile(file)));
      original = { ...initial, revision: created.committedRevision };
    }

    events.length = 0;
    target = file;
    const trace = collectDiagnostics();
    const report = await service.writeDesktopDocument(
      id,
      { ...original, body: 'Writer draft' },
      trace.report,
    );

    assert.equal(report.reason, 'conflict');
    assert.deepEqual(report.errorFeedback, {
      id: 'documentFileChanged',
      params: { document: 'chapter/one' },
    });
    assert.deepEqual(report.committed, []);
    assert.deepEqual(report.pending, [chapter]);
    assert.equal(Object.hasOwn(report, 'committedRevision'), false);
    assert.deepEqual(trace.rejected, []);
    assert.deepEqual(
      trace.rows.filter(({ event }) => event === 'workspace.conflict').map(({ fields }) => fields.step),
      ['replace'],
    );
    assert.equal(
      trace.rows.some(({ event }) => event === 'workspace.document.committed'),
      false,
    );
    assert.deepEqual(events, []);
    assert.deepEqual(await readdir(chapters), change === 'deletion' ? [] : ['one.md']);
    if (change === 'deletion') await assert.rejects(readFile(file), { code: 'ENOENT' });
    else assert.equal(await readFile(file, 'utf8'), external);
  });
}

test('managed batch stops at a conflict before replacement and reports only completed writes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-batch-conflict-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const refs = ['a', 'b', 'c'].map((id) => ({ type: 'chapter' as const, id }));
  const [first, second, third] = refs;
  const events: string[][] = [];
  const attempts: string[] = [];
  let externalEdit: { path: string; bytes: string } | undefined;
  const service = new WorkspaceService({
    libraryRoot: root,
    onChange: (_id, docs) => events.push(docs.map((doc) => doc.id)),
    async beforeReplace(path) {
      if (!externalEdit) return;
      attempts.push(path);
      if (path === externalEdit.path) await writeFile(path, externalEdit.bytes);
    },
  });
  await service.init();
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  const chapters = join(service.bookRoot(id), 'chapters');
  const file = (ref: (typeof refs)[number]) => join(chapters, `${ref.id}.md`);
  const created = await service.writeDesktopChanges(
    id,
    refs.map((ref, index) => ({
      ...ref,
      expect: null,
      fields: { title: ref.id, order: index + 1 },
      body: 'Old',
    })),
  );
  assert.deepEqual(created.committed, refs);
  assert.deepEqual(created.pending, []);
  const originals = await Promise.all(refs.map((ref) => service.readDocument(id, ref)));
  const normal = await service.writeDesktopDocument(id, { ...originals[0], body: 'Normal update' });
  assert.equal(normal.committedRevision, digest(await readFile(file(first))));
  originals[0] = await service.readDocument(id, first);
  assert.equal(originals[0].body, 'Normal update');
  const thirdBefore = await readFile(file(third), 'utf8');
  externalEdit = { path: file(second), bytes: renderDocument(second, originals[1].fields, 'External') };
  events.length = 0;
  const trace = collectDiagnostics();
  const report = await service.writeDesktopChanges(
    id,
    originals.map((doc) => ({ ...doc, expect: doc.revision, body: 'Writer draft' })),
    trace.report,
  );

  assert.equal(report.reason, 'conflict');
  assert.deepEqual(report.committed, [first]);
  assert.deepEqual(report.pending, [second, third]);
  assert.deepEqual(report.committedRevisions, [
    { doc: first, revision: digest(await readFile(file(first))) },
  ]);
  assert.deepEqual(attempts, [file(first), file(second)]);
  assert.deepEqual(events, [['a']]);
  assert.deepEqual(trace.rejected, []);
  assert.equal(trace.rows.filter(({ event }) => event === 'workspace.document.committed').length, 1);
  assert.equal((await service.readDocument(id, first)).body, 'Writer draft');
  assert.equal(await readFile(file(second), 'utf8'), externalEdit.bytes);
  assert.equal(await readFile(file(third), 'utf8'), thirdBefore);
  assert.deepEqual((await readdir(chapters)).sort(), ['a.md', 'b.md', 'c.md']);
});

test('mid-batch failure preserves the old bytes of uncommitted files and reports exact outcomes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-partial-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let inject = false;
  const events: string[][] = [];
  const service = new WorkspaceService({
    libraryRoot: root,
    onChange: (_id, refs) => events.push(refs.map((r) => r.id)),
    beforeReplace(path) {
      if (inject && path.endsWith('b.md'))
        throw new WorkspaceError('injected sharing violation', undefined, { id: 'writeFailed' });
    },
  });
  await service.init();
  const { id } = await service.createBook({ title: 'A', summary: 'S' });
  await service.writeChanges(
    id,
    ['a', 'b'].map((key, i) => ({
      type: 'chapter',
      id: key,
      expect: null,
      fields: { title: key, order: i + 1 },
      body: `${key} old`,
    })),
  );
  const before = (await service.readAll(id)).documents.filter((d) => d.type === 'chapter');
  inject = true;
  const trace = collectDiagnostics();
  const report = await service.writeDesktopChanges(
    id,
    before.map((doc) => ({ ...doc, expect: doc.revision, body: 'new text' })),
    trace.report,
  );
  assert.deepEqual(trace.rejected, []);
  assert.deepEqual(
    trace.rows.map((e) => e.event),
    [
      'workspace.commit.started',
      'workspace.preconditions',
      'workspace.document.committed',
      'workspace.document.pending',
      'workspace.commit.finished',
      'workspace.notified',
    ],
  );
  const final = trace.rows.find((e) => e.event === 'workspace.commit.finished')!;
  assert.equal(final.fields.outcome, 'partial');
  assert.equal(final.fields.committed, 1);
  assert.equal(final.fields.pending, 1);
  assert.equal(trace.rows.at(-1)?.fields.changeId, final.fields.changeId);
  assert.equal(trace.rows.at(-1)?.fields.journalSeq, events.length);
  assert.notEqual(trace.rows[2].fields.documentRef, trace.rows[3].fields.documentRef);
  assert.doesNotMatch(JSON.stringify(trace.rows), /sharing violation|new text/);
  assert.deepEqual(report.committed, [{ type: 'chapter', id: 'a' }]);
  assert.deepEqual(report.pending, [{ type: 'chapter', id: 'b' }]);
  assert.match(report.error ?? '', /sharing violation/);
  assert.deepEqual(report.errorFeedback, { id: 'writeFailed' });
  assert.equal(Object.prototype.propertyIsEnumerable.call(report, 'errorFeedback'), true);
  const file = join(root, id, 'chapters', 'a.md');
  assert.deepEqual(report.committedRevisions, [
    { doc: { type: 'chapter', id: 'a' }, revision: digest(await readFile(file)) },
  ]);
  assert.deepEqual(events.at(-1), ['a']);
  assert.equal((await service.readDocument(id, before[0])).body, 'new text');
  assert.equal((await service.readDocument(id, before[1])).revision, before[1].revision);
});

test('only a matching save readback advances the base without replacing newer review positions', () => {
  const original = { type: 'chapter' as const, id: 'a', fields: {}, revision: 'one', body: 'B' };
  const latest = { ...original, body: 'C', revision: 'two' };
  const draft = {
    base: 'one',
    baseText: 'B',
    text: '前\nD',
    ranges: [{ source: 'h', from: 2, to: 3, tail: false, deletion: false }],
  };
  assert.equal(draftAfterCommit(draft, original, latest, 'other', 'C'), draft);
  const next = draftAfterCommit(draft, original, latest, 'two', 'C');
  assert.deepEqual(next, { ...draft, base: 'two', baseText: 'C' });
  assert.equal(next?.ranges, draft.ranges);
});

test('review receipts only rebase matching drafts, including inactive documents and late edits', async () => {
  const drafts = new Drafts();
  const doc = { type: 'outline' as const, id: 'outline' };
  const key = 'book/outline/outline';
  const latest = { ...doc, fields: {}, revision: 'after', body: 'A' };
  const initial = { base: 'before', baseText: 'B', text: 'C outside' };
  drafts.set(key, initial);
  const receipt = {
    doc,
    generation: drafts.get(key)!.generation!,
    before: 'before',
    after: 'after',
    body: 'A',
    text: 'A outside',
  };
  assert.equal(
    await drafts.reconcileReview('book', receipt, async () => ({ ...latest, revision: 'external' })),
    false,
  );
  assert.ok(await drafts.reconcileReview('book', receipt, async () => latest));
  assert.equal(drafts.get(key)?.base, 'after');
  assert.equal(drafts.get(key)?.text, 'A outside');
  drafts.set(key, initial);
  receipt.generation = drafts.get(key)!.generation!;
  assert.equal(
    await drafts.reconcileReview('book', receipt, async () => {
      drafts.set(key, { ...initial, text: 'new input' });
      return latest;
    }),
    false,
  );
  assert.equal(drafts.get(key)?.text, 'new input');
  assert.equal(drafts.get(key)?.base, 'before');
  drafts.set(key, { ...initial, text: 'C' });
  assert.ok(
    await drafts.reconcileReview(
      'book',
      { ...receipt, generation: drafts.get(key)!.generation!, text: 'A' },
      async () => latest,
    ),
  );
  assert.equal(drafts.has(key), false);
});

test('outline save coordinates follow BOM decoding without mutating the draft', () => {
  const range = { source: 'target', from: 3, to: 4, tail: false, deletion: false };
  const draft = { text: '\uFEFF前\n改', base: 'v1', generation: 1, ranges: [range] };
  assert.deepEqual(reviewForSave({ type: 'outline', id: 'outline' }, draft)?.ranges, [
    { ...range, from: 2, to: 3 },
  ]);
  assert.equal(reviewForSave({ type: 'chapter', id: 'a' }, draft)?.ranges[0], range);
  assert.equal(range.from, 3);
});
