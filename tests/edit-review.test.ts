import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { DocRef, Fields, Manuscript } from '../shared/contracts.js';
import type { EditReviewDecision, EditReviewScope } from '../shared/edit-review.js';
import { mapReviewRanges } from '../shared/review-ranges.js';
import type { ReviewReplacement } from '../shared/edit-review.js';
import { runAgent } from '../electron/agent/loop.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { bookReadTools } from '../electron/agent/book-read-tools.js';
import type { RunContext } from '../electron/agent/runs.js';
import { Gate, ScriptedProvider } from '../electron/agent/scripted.js';
import { digest, renderDocument } from '../electron/documents.js';
import { EditReviewStore } from '../electron/edit-review.js';
import { WorkspaceService } from '../electron/workspace.js';

const outline = { type: 'outline', id: 'outline' } as const;
const chapter = { type: 'chapter', id: 'chapter-one' } as const;
const subject = { type: 'subject', id: 'subject-one' } as const;
const clue = { type: 'clue', id: 'clue-one' } as const;
const chapterFields = { title: '第一章', order: 1 };
const original = ['远处的旧灯塔。', '船靠岸后，货主去检点货物。', '渔网在风里抖动。'].join('\n\n');
const changed = original.replace('旧灯塔', '红灯塔').replace('渔网', '船帆');

async function fixture(
  context: TestContext,
  onReviewChange?: (bookId: string, sessionId: string) => void,
) {
  const root = await mkdtemp(join(tmpdir(), 'fiction-writer-review-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const stateRoot = join(root, 'state');
  const reviews = new EditReviewStore(stateRoot, onReviewChange);
  const hook: { beforeReplace?: (path: string) => Promise<void> } = {};
  const workspace = new WorkspaceService({
    libraryRoot: join(root, 'library'),
    review: reviews,
    beforeReplace: async (path) => hook.beforeReplace?.(path),
  });
  await workspace.init();
  await reviews.init();
  const book = await workspace.createBook({ title: '岛屿', summary: '在海上' });
  const run = { bookId: book.id, sessionId: 'session-review', runId: 'run-review' };

  const read = (doc: DocRef) => workspace.readDocument(book.id, doc);
  const write = async (doc: DocRef, body: string, callId?: string, fields?: Fields) => {
    const current = await read(doc).catch(() => undefined);
    return workspace.writeChanges(
      book.id,
      [{ ...doc, expect: current?.revision ?? null, fields: fields ?? current?.fields ?? {}, body }],
      undefined,
      [],
      undefined,
      false,
      undefined,
      callId ? { origin: { ...run, callId } } : undefined,
    );
  };
  const decide = async (
    action: EditReviewDecision['action'],
    options: Partial<EditReviewDecision> = {},
    store = reviews,
  ) => {
    const reviewVersion = options.reviewVersion ?? (await store.detail(run, workspace)).reviewVersion;
    return store.decide({ ...run, action, ...options, reviewVersion }, workspace);
  };
  return {
    stateRoot,
    run,
    hook,
    reviews,
    workspace,
    read,
    write,
    decide,
    snapshot: () => reviews.snapshot(run),
    detail: () => reviews.detail(run, workspace),
  };
}

test('cancelling a review detail read preserves pending changes and independent decisions', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '旧大纲。');
  await f.write(outline, '新大纲。', 'review');
  const original = await f.detail();
  const controller = new AbortController();
  const reading = f.reviews.detail(f.run, f.workspace, controller.signal);
  controller.abort();
  await assert.rejects(reading, { name: 'AbortError' });
  assert.deepEqual(await f.detail(), original);
  const decision = await f.decide('keep', { reviewVersion: original.reviewVersion });
  assert.equal(decision.outcomes[0]?.status, 'kept');
  assert.equal((await f.read(outline)).body, '新大纲。');
});

test('review records actual existing body replacements, survives restart, and prunes a removed session', async (context) => {
  const f = await fixture(context);
  await f.write(outline, '第一次航行。');
  await f.write(chapter, '章节原文。', undefined, chapterFields);
  const originalOutline = await f.read(outline);
  const originalChapter = await f.read(chapter);
  f.hook.beforeReplace = async (path) => {
    if (basename(path) === 'chapter-one.md') throw new Error('fixture replacement failed');
  };
  const report = await f.workspace.writeChanges(
    f.run.bookId,
    [
      { ...outline, expect: originalOutline.revision, fields: {}, body: '第二次航行。' },
      { ...chapter, expect: originalChapter.revision, fields: chapterFields, body: '新正文。' },
    ],
    undefined,
    [],
    undefined,
    false,
    undefined,
    { origin: { ...f.run, callId: 'partial-commit' } },
  );
  assert.deepEqual(report.committed, [outline]);
  assert.deepEqual(report.pending, [chapter]);
  assert.equal((await f.read(chapter)).body, originalChapter.body);
  f.hook.beforeReplace = undefined;
  await f.write(clue, ' \n', 'empty-card', { title: '线索' });
  await f.write(chapter, originalChapter.body, 'metadata', { ...chapterFields, title: '新章名' });
  await f.write(outline, (await f.read(outline)).body, 'no-op');
  await f.write(chapter, '作者的正文。');

  assert.deepEqual(
    (await f.detail()).documents.map(({ doc }) => doc),
    [outline],
  );
  const restored = new EditReviewStore(f.stateRoot);
  await restored.init();
  await restored.recover(f.workspace);
  assert.equal(restored.snapshot(f.run).runs[0]?.pending, 1);
  const result = await f.decide('undo', {}, restored);
  assert.deepEqual(
    result.outcomes.map(({ status }) => status),
    ['undone'],
  );
  assert.equal((await f.read(outline)).body, originalOutline.body);
  assert.equal((await f.read(chapter)).body.trim(), '作者的正文。');
  await restored.pruneSessions(() => false);
  const afterDelete = new EditReviewStore(f.stateRoot);
  await afterDelete.init();
  assert.deepEqual(afterDelete.snapshot(f.run).runs, []);
});

test('Harness continues writing after a live Keep and allows undo of a later same-range edit', async (context) => {
  const f = await fixture(context);
  await f.write(outline, '旧计划。');
  const author = '把大纲改成从港口启航。';
  const firstCommitted = Promise.withResolvers<void>();
  const secondCommitted = Promise.withResolvers<void>();
  const nextWrite = new Gate();
  const finish = new Gate();
  const saved = '从港口启航。';
  const later = '从海湾启航。';
  const provider = new ScriptedProvider([
    () => ({
      role: 'assistant',
      text: '',
      calls: [
        {
          id: 'read-outline',
          name: 'book_get_context',
          args: JSON.stringify({ type: outline.type, documentId: outline.id }),
        },
      ],
    }),
    async ({ tools }) => {
      assert.ok(tools.some(({ name }) => name === 'book_apply_changes'));
      return {
        role: 'assistant',
        text: '',
        calls: [
          {
            id: 'write-outline',
            name: 'book_apply_changes',
            args: JSON.stringify({
              operations: [
                {
                  ...outline,
                  action: 'update',
                  revision: (await f.read(outline)).revision,
                  body: saved,
                },
              ],
            }),
          },
        ],
      };
    },
    async ({ history, signal }) => {
      const receipt = history.at(-1);
      assert.equal(receipt?.role, 'tool');
      assert.match(JSON.stringify(receipt), /"committed"|已提交/u);
      firstCommitted.resolve();
      await nextWrite.wait(signal);
      return {
        role: 'assistant',
        text: '',
        calls: [
          {
            id: 'follow-up-outline',
            name: 'book_apply_changes',
            args: JSON.stringify({
              operations: [
                {
                  ...outline,
                  action: 'update',
                  revision: (await f.read(outline)).revision,
                  body: later,
                },
              ],
            }),
          },
        ],
      };
    },
    async ({ history, signal }) => {
      assert.match(JSON.stringify(history.at(-1)), /"committed"|已提交/u);
      secondCommitted.resolve();
      await finish.wait(signal);
      return { role: 'assistant', text: '已更新。', calls: [] };
    },
  ]);
  const ctx: RunContext = {
    id: f.run.runId,
    session: {
      id: f.run.sessionId,
      bookId: f.run.bookId,
      cwd: f.workspace.bookRoot(f.run.bookId),
      label: '审阅夹具',
      updated: '',
    },
    signal: new AbortController().signal,
    text() {},
    async line() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
  };
  const tools = [
    ...bookReadTools(f.workspace, f.run.bookId),
    bookApplyChangesTool(f.workspace, f.run.bookId),
  ];
  const running = runAgent(ctx, provider, '依据稿件更新大纲。', [], author, tools, undefined, {
    bootstrap: ['book_get_context', 'book_apply_changes'],
  });
  try {
    await Promise.race([
      firstCommitted.promise,
      running.then(() => assert.fail('missing first commit')),
    ]);
    const first = await f.detail();
    assert.deepEqual(
      first.documents.map(({ doc }) => doc),
      [outline],
    );
    const originalUnit = first.documents[0]!.hunks[0]!.unitId;
    assert.equal(
      (await f.decide('keep', { unitId: originalUnit, reviewVersion: first.reviewVersion })).outcomes[0]
        ?.status,
      'kept',
    );
    assert.equal((await f.detail()).pending, 0);
    nextWrite.release();

    await Promise.race([
      secondCommitted.promise,
      running.then(() => assert.fail('missing second commit')),
    ]);
    const second = await f.detail();
    assert.equal((await f.read(outline)).body, later);
    assert.notEqual(second.documents[0]?.hunks[0]?.unitId, originalUnit);
    assert.equal(
      (await f.decide('undo', { reviewVersion: second.reviewVersion })).outcomes[0]?.status,
      'undone',
    );
    assert.equal((await f.read(outline)).body, saved);
  } finally {
    nextWrite.release();
    finish.release();
    await running;
  }
});

test('individual Keep leaves the file unchanged and bulk Undo preserves a later saved author paragraph', async (context) => {
  const f = await fixture(context);
  await f.write(chapter, original, undefined, chapterFields);
  await f.write(chapter, changed, 'rewrite');
  const saved = await f.read(chapter);
  const hunks = (await f.detail()).documents.flatMap(({ hunks }) => hunks);
  assert.equal(hunks.length, 2);
  assert.ok(hunks[0].lineDiff);
  assert.deepEqual((await f.detail()).documents[0]?.lineCounts, { added: 2, removed: 2 });
  assert.equal((await f.decide('keep', { unitId: hunks[0]!.unitId })).outcomes[0]?.status, 'kept');
  assert.deepEqual((await f.detail()).documents[0]?.lineCounts, { added: 1, removed: 1 });
  assert.equal((await f.read(chapter)).revision, saved.revision);
  await f.write(chapter, saved.body.replace('货主去检点货物', '作者添上了船员的反应'));
  const result = await f.decide('undo');
  assert.deepEqual(
    result.outcomes.map(({ status }) => status),
    ['undone'],
  );
  assert.match((await f.read(chapter)).body, /红灯塔[\s\S]*作者添上了船员的反应[\s\S]*渔网/u);
  assert.deepEqual((await f.decide('undo')).outcomes, []);
});

test('the same content revision after an author write does not join separate AI commits', async (context) => {
  const f = await fixture(context);
  const before = '初次启航。';
  const after = '改为返航。';
  await f.write(outline, before);
  await f.write(outline, after, 'first-ai');
  const firstRevision = (await f.read(outline)).revision;
  await f.write(outline, '作者临时安排一艘小船。');
  await f.write(outline, after);
  assert.equal((await f.read(outline)).revision, firstRevision);
  await f.write(outline, before, 'second-ai');
  assert.equal((await f.detail()).documents[0]?.hunks.length, 2);
});

test('a dirty overlapping author draft conflicts without preventing independent file rollback', async (context) => {
  const f = await fixture(context);
  await f.write(chapter, '原稿章节', undefined, chapterFields);
  await f.write(subject, '原稿主体', undefined, { name: '船长', kind: 'character' });
  await f.write(chapter, '修改章节', 'chapter-edit');
  await f.write(subject, '修改主体', 'subject-edit');
  const saved = await f.read(chapter);
  const result = await f.decide('undo', {
    drafts: [
      { doc: chapter, base: saved.revision, baseText: saved.body, text: '作者修改', generation: 1 },
    ],
  });
  assert.ok(result.outcomes.some(({ status, reason }) => status === 'conflict' && reason === 'draft'));
  assert.ok(result.outcomes.some(({ status }) => status === 'undone'));
  assert.equal((await f.read(chapter)).revision, saved.revision);
  assert.equal((await f.read(subject)).body.trim(), '原稿主体');
});

test('Undo preserves a later outline-beat reference and a changed file at the replacement boundary', async (context) => {
  const f = await fixture(context);
  await f.write(outline, '旧大纲。');
  await f.write(outline, '旧大纲。\n\n<!-- beat:storm -->\n\n暴风雨。', 'add-beat');
  await f.write(chapter, '作者写了关联章节。', undefined, { ...chapterFields, beatIds: ['storm'] });
  const outlineResult = await f.decide('undo');
  assert.equal(outlineResult.outcomes[0]?.status, 'conflict');
  assert.deepEqual((await f.read(chapter)).fields.beatIds, ['storm']);
  assert.match((await f.read(outline)).body, /beat:storm/u);

  await f.write(subject, '原主体。', undefined, { name: '大副', kind: 'character' });
  await f.write(subject, 'AI 主体。', 'edit-subject');
  const subjectUnit = (await f.detail()).documents.find(({ doc }) => doc.type === 'subject')?.hunks[0]
    ?.unitId;
  assert.ok(subjectUnit);
  f.hook.beforeReplace = async (path) => {
    if (basename(path) === 'subject-one.md')
      await writeFile(path, renderDocument(subject, { name: '大副', kind: 'character' }, '外部更新。'));
  };
  const subjectResult = await f.decide('undo', { unitId: subjectUnit });
  assert.equal(subjectResult.outcomes[0]?.status, 'conflict');
  assert.equal((await f.read(subject)).body.trim(), '外部更新。');
});

test('a coupled cross-file undo keeps its actual partial receipt and retries only the remaining file', async (context) => {
  const f = await fixture(context);
  await f.write(outline, '旧大纲。');
  await f.write(chapter, '旧章正文。', undefined, chapterFields);
  const a = await f.read(outline),
    b = await f.read(chapter);
  assert.deepEqual(
    (
      await f.workspace.writeChanges(
        f.run.bookId,
        [
          { ...a, expect: a.revision, body: '新大纲。' },
          { ...b, expect: b.revision, body: '新章正文。' },
        ],
        undefined,
        [],
        undefined,
        false,
        undefined,
        { origin: { ...f.run, callId: 'coupled' }, coupled: true },
      )
    ).committed,
    [outline, chapter],
  );
  const hunks = (await f.detail()).documents.flatMap((document) => document.hunks);
  assert.deepEqual(new Set(hunks.map(({ unitId }) => unitId)).size, 1);
  let replacements: string[] = [];
  f.hook.beforeReplace = async (path) => {
    replacements.push(basename(path));
    if (replacements.length === 2) throw new Error('fixture second replacement failed');
  };
  const drafts = await Promise.all(
    [outline, chapter].map(
      async (doc) =>
        (
          await polish(f, doc, [
            { from: 0, to: 0, insert: '保留在草稿里\n' },
            { from: 1, to: 1, insert: '框内' },
          ])
        ).draft,
    ),
  );
  const attempt = await f.decide('undo', { drafts });
  assert.equal(attempt.outcomes[0]?.status, 'partial');
  assert.equal(attempt.receipts?.length, 1);
  assert.deepEqual(attempt.receipts?.[0].doc, attempt.outcomes[0]?.committed?.[0]);
  assert.equal(attempt.receipts?.[0].text, '保留在草稿里\n' + attempt.receipts?.[0].body);
  assert.equal(attempt.outcomes[0]?.committed?.length, 1);
  const remaining = replacements[1];
  replacements = [];
  f.hook.beforeReplace = async (path) => {
    replacements.push(basename(path));
  };
  assert.deepEqual(
    (await f.decide('undo')).outcomes.map(({ status }) => status),
    ['undone'],
  );
  assert.deepEqual(replacements, [remaining]);
  assert.equal((await f.read(outline)).body, a.body);
  assert.equal((await f.read(chapter)).body, b.body);
});

test('a draft change that cancels a queued undo keeps the saved manuscript and leaves the edit reviewable', async (context) => {
  const f = await fixture(context);
  await f.write(chapter, '第一份正文。', undefined, chapterFields);
  await f.write(chapter, '第二份正文。', 'chapter-edit');
  const before = await f.read(chapter);
  const controller = new AbortController();
  f.hook.beforeReplace = async () => controller.abort();
  const result = await f.reviews.decide(
    { ...f.run, action: 'undo', reviewVersion: (await f.detail()).reviewVersion },
    f.workspace,
    controller.signal,
  );
  assert.equal(result.outcomes[0]?.reason, 'cancelled');
  assert.equal((await f.read(chapter)).revision, before.revision);
  assert.equal(f.snapshot().runs[0]?.pending, 1);
  f.hook.beforeReplace = undefined;
  assert.equal((await f.decide('undo')).outcomes[0]?.status, 'undone');
  assert.equal((await f.read(chapter)).body.trim(), '第一份正文。');
});

test('a missing manuscript remains deleted when its earlier AI edit is undone', async (context) => {
  const f = await fixture(context);
  await f.write(subject, '作者设置。', undefined, { name: '水手', kind: 'character' });
  await f.write(subject, '新的设置。', 'subject-edit');
  assert.deepEqual((await f.workspace.deleteDocument(f.run.bookId, subject)).committed, [subject]);
  const result = await f.decide('undo');
  assert.equal(result.outcomes[0]?.status, 'conflict');
  assert.equal(result.outcomes[0]?.reason, 'missing');
  await assert.rejects(f.read(subject));
});

test('startup removes abandoned owned review temporary files without touching other entries', async (context) => {
  const f = await fixture(context);
  await f.write(outline, '作者原稿。');
  await f.write(outline, 'AI 修改。', 'outline-edit');
  const directory = join(f.stateRoot, 'edit-review');
  const unrelated = 'other.tmp';
  const unrelatedDirectory = `.${randomUUID()}.tmp`;
  await writeFile(join(directory, `.${randomUUID()}.tmp`), '{"incomplete":');
  await writeFile(join(directory, unrelated), 'fixture');
  await mkdir(join(directory, unrelatedDirectory));

  const restarted = new EditReviewStore(f.stateRoot);
  await restarted.init();
  assert.deepEqual(
    (await readdir(directory)).sort(),
    [unrelated, unrelatedDirectory, `${f.run.runId}.json`].sort(),
  );
  assert.equal(restarted.snapshot(f.run).runs[0]?.pending, 1);
});

test('a coupled commit with an unconfirmed participant blocks only its own Undo after restart', async (context) => {
  const f = await fixture(context);
  await f.write(subject, '作者人物说明。', undefined, { name: '水手', kind: 'character' });
  await f.write(subject, 'AI 人物说明。', 'independent');
  await f.write(outline, '作者大纲。');
  await f.write(chapter, '作者章节。', undefined, chapterFields);
  const originalOutline = await f.read(outline);
  const originalChapter = await f.read(chapter);
  const replacement = (doc: Manuscript, body: string): Manuscript => ({
    ...doc,
    body,
    revision: digest(renderDocument(doc, doc.fields, body)),
  });
  const updatedOutline = replacement(originalOutline, 'AI 大纲。');
  const updatedChapter = replacement(originalChapter, 'AI 章节。');
  const commit = {
    origin: { ...f.run, callId: 'coupled' },
    changeId: 'partial-review-confirmation',
    coupled: true,
    files: [
      { before: originalOutline, after: updatedOutline, fields: [] },
      { before: originalChapter, after: updatedChapter, fields: [] },
    ],
  };
  await f.reviews.prepare(commit);
  await f.write(outline, updatedOutline.body);
  await f.reviews.confirm(commit, outline);
  // Both disk writes landed, but the second one has no reliable receipt after a hard exit.
  await f.write(chapter, updatedChapter.body);

  const restarted = new EditReviewStore(f.stateRoot);
  await restarted.init();
  await restarted.recover(f.workspace);
  const detail = await restarted.detail(f.run, f.workspace);
  assert.equal(
    detail.documents.find(({ doc }) => doc.type === 'outline')?.hunks[0]?.conflict,
    'unavailable',
  );
  assert.equal(
    detail.documents.find(({ doc }) => doc.type === 'subject')?.hunks[0]?.conflict,
    undefined,
  );
  const result = await f.decide('undo', {}, restarted);
  assert.ok(
    result.outcomes.some(({ status, reason }) => status === 'conflict' && reason === 'unavailable'),
  );
  assert.ok(result.outcomes.some(({ status }) => status === 'undone'));
  assert.equal((await f.read(outline)).body, updatedOutline.body);
  assert.equal((await f.read(chapter)).body, updatedChapter.body);
  assert.equal((await f.read(subject)).body, '作者人物说明。');
  assert.equal((await f.decide('keep', {}, restarted)).outcomes[0]?.status, 'kept');
});

test('review restores first descriptions and their same-run updates without undoing card creation', async (context) => {
  const f = await fixture(context);
  const subjectFields = { name: '水手', kind: 'character' } as const;
  const clueFields = { title: '断绳', subjectIds: [subject.id] };
  const untracked = { type: 'clue', id: 'older-clue' } as const;
  await f.write(untracked, '旧会话未记录的说明。', undefined, { title: '旧伏笔' });
  await f.write(subject, '他曾经在港口值夜。', 'create-subject', subjectFields);
  const originalHunk = (await f.detail()).documents[0]?.hunks[0];
  assert.equal(originalHunk?.before, '');
  await f.write(clue, '缆绳上的缺口是人为制造。', 'create-clue', clueFields);
  const finalDescription = '他曾经在码头值夜。';
  await f.write(subject, finalDescription, 'update-subject');
  const updated = (await f.detail()).documents.find(({ doc }) => doc.type === 'subject');
  assert.equal(updated?.hunks.length, 1);
  assert.equal(updated?.hunks[0]?.id, originalHunk?.id);
  assert.equal(updated?.hunks[0]?.before, '');
  assert.equal(updated?.hunks[0]?.after, finalDescription);

  const currentFields = { ...subjectFields, name: '夜班水手' };
  const authorText = '\n\n作者补充一段后续安排。';
  await f.write(subject, finalDescription + authorText, undefined, currentFields);
  const outlineLinks = '[水手](subjects/subject-one.md)及[断绳](foreshadowing/clue-one.md)。';
  await f.write(outline, outlineLinks);

  const restored = new EditReviewStore(f.stateRoot);
  await restored.init();
  await restored.recover(f.workspace);
  const detail = await restored.detail(f.run, f.workspace);
  assert.deepEqual(
    detail.documents.map(({ doc }) => doc),
    [clue, subject],
  );
  assert.equal(detail.documents[0]?.hunks[0]?.before, '');
  const result = await f.decide('undo', {}, restored);
  assert.deepEqual(
    result.outcomes.map(({ status }) => status),
    ['undone', 'undone'],
  );
  assert.equal((await f.read(subject)).body, authorText);
  assert.equal((await f.read(subject)).fields.name, currentFields.name);
  assert.equal((await f.read(clue)).body, '');
  assert.deepEqual((await f.read(clue)).fields.subjectIds, [subject.id]);
  assert.equal((await f.read(outline)).body, outlineLinks);
  assert.equal((await f.read(untracked)).body, '旧会话未记录的说明。');
});

test('publishing a partially committed creation batch includes only confirmed descriptions', async (context) => {
  const publications: EditReviewScope[] = [];
  const f = await fixture(context, (bookId, sessionId) => publications.push({ bookId, sessionId }));
  f.hook.beforeReplace = async (path) => {
    if (basename(path) === 'clue-one.md') {
      assert.deepEqual(f.snapshot().runs, []);
      throw new Error('fixture creation failed');
    }
  };
  const report = await f.workspace.writeChanges(
    f.run.bookId,
    [
      { ...subject, expect: null, fields: { name: '渔夫', kind: 'character' }, body: '他熟悉码头。' },
      { ...clue, expect: null, fields: { title: '旧地图' }, body: '发现新的航线。' },
    ],
    undefined,
    [],
    undefined,
    false,
    undefined,
    { origin: { ...f.run, callId: 'create-cards' } },
  );
  assert.deepEqual(report.committed, [subject]);
  assert.deepEqual(report.pending, [clue]);
  assert.deepEqual(publications, [{ bookId: f.run.bookId, sessionId: f.run.sessionId }]);
  assert.equal(f.snapshot().runs[0]?.pending, 1);
  assert.deepEqual(
    (await f.detail()).documents.map(({ doc }) => doc),
    [subject],
  );
  await assert.rejects(f.read(clue));
});

test('a stale review version cannot retarget an earlier hunk ID or sweep in new changes', async (context) => {
  const f = await fixture(context);
  await f.write(chapter, original, undefined, chapterFields);
  await f.write(chapter, original.replace('渔网', '船帆'), 'first-change');
  const first = await f.detail();
  const oldHunk = first.documents[0]!.hunks[0]!;
  const oldUnit = oldHunk.unitId;
  await f.write(chapter, changed, 'new-earlier-change');
  const next = await f.detail();
  assert.equal(next.documents[0]?.hunks[0]?.unitId, oldUnit);
  assert.equal(next.documents[0]?.hunks[1]?.id, oldHunk.id);
  assert.notEqual(next.reviewVersion, first.reviewVersion);
  assert.deepEqual(await f.decide('keep', { unitId: oldUnit, reviewVersion: first.reviewVersion }), {
    outcomes: [],
    stale: true,
  });
  assert.deepEqual(await f.decide('undo', { reviewVersion: first.reviewVersion }), {
    outcomes: [],
    stale: true,
  });
  assert.equal((await f.read(chapter)).body, changed);
  assert.equal((await f.detail()).pending, 2);
});

test('an accepted bulk Undo leaves a subsequently queued AI publication pending', async (context) => {
  const f = await fixture(context);
  await f.write(outline, '原始大纲。');
  await f.write(outline, 'AI 大纲。', 'outline-edit');
  await f.write(subject, '原始说明。', undefined, { name: '水手', kind: 'character' });
  const card = await f.read(subject);
  const observed = await f.detail();
  const replacementReached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.hook.beforeReplace = async (path) => {
    if (basename(path) !== 'outline.md') return;
    replacementReached.resolve();
    await release.promise;
  };
  const decision = f.decide('undo', { reviewVersion: observed.reviewVersion });
  await Promise.race([
    replacementReached.promise,
    decision.then(() => assert.fail('Undo did not enter the workspace')),
  ]);
  const next = f.workspace.writeChanges(
    f.run.bookId,
    [{ ...card, expect: card.revision, body: 'AI 说明。' }],
    undefined,
    [],
    undefined,
    false,
    undefined,
    { origin: { ...f.run, callId: 'later-tool' } },
  );
  release.resolve();
  assert.deepEqual(
    (await decision).outcomes.map(({ status }) => status),
    ['undone'],
  );
  assert.deepEqual((await next).committed, [subject]);
  assert.equal((await f.read(outline)).body, '原始大纲。');
  assert.equal((await f.read(subject)).body, 'AI 说明。');
  assert.deepEqual(
    (await f.detail()).documents.map(({ doc }) => doc),
    [subject],
  );
});

test('restart restores accepted boundaries and pending later changes', async (context) => {
  const f = await fixture(context);
  await f.write(outline, '第一次。');
  await f.write(outline, '第二次。', 'second');
  assert.equal((await f.decide('keep')).outcomes[0]?.status, 'kept');
  await f.write(outline, '第三次。', 'third');
  const pending = await f.detail();
  const restored = new EditReviewStore(f.stateRoot);
  await restored.init();
  await restored.recover(f.workspace);
  assert.equal((await restored.detail(f.run, f.workspace)).reviewVersion, pending.reviewVersion);
  assert.equal((await f.decide('undo', {}, restored)).outcomes[0]?.status, 'undone');
  assert.equal((await f.read(outline)).body, '第二次。');
});

test('records without publication and boundary fields retain previous terminal decisions', async (context) => {
  const f = await fixture(context);
  await f.write(chapter, original, undefined, chapterFields);
  await f.write(chapter, changed, 'chapter-edit');
  const first = (await f.detail()).documents[0]!.hunks[0]!.unitId;
  assert.equal((await f.decide('keep', { unitId: first })).outcomes[0]?.status, 'kept');
  const path = join(f.stateRoot, 'edit-review', `${f.run.runId}.json`);
  const legacy: {
    boundaries?: string[];
    commits: { published?: boolean }[];
    decisions: Record<string, { acceptedThrough?: string }>;
  } = JSON.parse(await readFile(path, 'utf8'));
  delete legacy.boundaries;
  for (const commit of legacy.commits) delete commit.published;
  for (const decision of Object.values(legacy.decisions)) delete decision.acceptedThrough;
  await writeFile(path, JSON.stringify(legacy));

  const migrated = new EditReviewStore(f.stateRoot);
  await migrated.init();
  await migrated.recover(f.workspace);
  assert.equal((await migrated.detail(f.run, f.workspace)).pending, 1);
  assert.equal((await f.decide('undo', {}, migrated)).outcomes[0]?.status, 'undone');
  assert.equal((await f.read(chapter)).body, original.replace('旧灯塔', '红灯塔'));
});

test('a failed decision save does not leak into a later managed publication', async (context) => {
  const f = await fixture(context);
  await f.write(outline, '原大纲。');
  await f.write(outline, 'AI 大纲。', 'outline-edit');
  await f.write(subject, '原标题。', undefined, { name: '水手', kind: 'character' });
  const card = await f.read(subject);
  const { reviewVersion } = await f.detail();
  const path = join(f.stateRoot, 'edit-review', `${f.run.runId}.json`);
  const backup = `${path}.backup`;
  await rename(path, backup);
  await mkdir(path);

  const rejected = f.decide('keep', { reviewVersion });
  const next = f.workspace.writeChanges(
    f.run.bookId,
    [{ ...card, expect: card.revision, body: 'AI 说明。' }],
    undefined,
    [],
    undefined,
    false,
    undefined,
    { origin: { ...f.run, callId: 'concurrent-tool' } },
  );
  assert.equal((await rejected).outcomes[0]?.status, 'failed');
  assert.deepEqual((await next).committed, [subject]);
  await rmdir(path);
  await rename(backup, path);
  await f.write(subject, '后续 AI 说明。', 'later-tool');

  const restored = new EditReviewStore(f.stateRoot);
  await restored.init();
  assert.deepEqual(
    (await restored.detail(f.run, f.workspace)).documents.map(({ doc }) => doc),
    [outline, subject],
  );
});

async function polish(
  f: Awaited<ReturnType<typeof fixture>>,
  doc: DocRef,
  changes: ReviewReplacement[],
) {
  const current = await f.read(doc);
  const { hunks } = (await f.detail()).documents.find((d) => d.doc.id === doc.id)!;
  const ranges = mapReviewRanges(
    hunks.flatMap((h) => h.tracking ?? []),
    changes,
  );
  let text = current.body;
  for (const { from, to, insert } of [...changes].reverse())
    text = text.slice(0, from) + insert + text.slice(to);
  const draft = { doc, base: current.revision, baseText: current.body, text, generation: 4, ranges };
  const save = () =>
    f.workspace.writeDesktopDocument(f.run.bookId, { ...current, body: text }, undefined, draft);
  return { draft, save };
}

test('a repeated passage stays bound across author saves, stale decisions and restart', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '重复\n原稿\n重复');
  await f.write(outline, '重复\n改稿\n重复', 'ai');
  const first = await f.detail();
  const change = await polish(f, outline, [{ from: 3, to: 5, insert: '重复' }]);
  assert.ok((await change.save()).committedRevision);
  const second = await f.detail();
  assert.equal(second.documents[0].hunks[0].id, first.documents[0].hunks[0].id);
  assert.equal(second.documents[0].hunks[0].from, 3);
  assert.ok((await f.decide('undo', { reviewVersion: first.reviewVersion })).stale);
  const next = await polish(f, outline, [
    { from: 0, to: 0, insert: '前言\n' },
    { from: 3, to: 5, insert: '一\n二' },
  ]);
  assert.ok((await next.save()).committedRevision);
  assert.equal((await change.save()).reason, 'conflict');
  const restarted = new EditReviewStore(f.stateRoot);
  await restarted.init();
  await restarted.recover(f.workspace);
  const detail = await restarted.detail(f.run, f.workspace);
  assert.equal(detail.pending, 1);
  assert.equal(detail.documents[0].hunks[0].tracking?.from, 6);
  assert.equal(detail.documents[0].hunks[0].lineDiff?.before, '原稿\n');
  assert.deepEqual(detail.documents[0].lineCounts, { added: 1, removed: 1 });
  assert.equal((await f.decide('undo', {}, restarted)).outcomes[0].status, 'undone');
  assert.equal((await f.read(outline)).body, '前言\n重复\n原稿\n重复');
});

test('an overlapping external write is not an in-place polish and a new AI commit remains independent', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '原文\n中间\n尾');
  await f.write(outline, '改动\n中间\n尾', 'ai');
  const { save } = await polish(f, outline, [{ from: 0, to: 2, insert: '润色' }]);
  await save();
  await f.write(outline, '外部更新\n中间\n尾');
  await f.write(outline, '外部更新\n中间\n新结尾', 'later');
  const result = await f.decide('undo');
  assert.deepEqual(result.outcomes.map((o) => o.status).sort(), ['conflict', 'undone']);
  assert.equal((await f.read(outline)).body, '外部更新\n中间\n尾');
});

test('only a successful author save settles a fully cancelled standalone insertion', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '尾');
  await f.write(outline, '新增\n尾', 'ai');
  const { save } = await polish(f, outline, [{ from: 0, to: 3, insert: '' }]);
  f.hook.beforeReplace = async () => {
    throw new Error('fixture');
  };
  assert.ok((await save()).error);
  assert.equal((await f.detail()).pending, 1);
  f.hook.beforeReplace = undefined;
  assert.ok((await save()).committedRevision);
  assert.equal((await f.detail()).pending, 0);
  assert.deepEqual(f.snapshot().runs, []);
});

test('undo removes saved and unsaved in-place polish while outside input stays draft-only', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '开头\n他推开木门。\n结尾');
  await f.write(outline, '开头\n他推开铁门。\n结尾', 'ai');
  const { save } = await polish(f, outline, [{ from: 3, to: 3, insert: '随后，' }]);
  assert.ok((await save()).committedRevision);
  const { draft } = await polish(f, outline, [
    { from: 0, to: 0, insert: '作者的开场\n' },
    { from: 6, to: 7, insert: '她' },
    { from: 13, to: 13, insert: '另写的' },
  ]);
  const result = await f.decide('undo', { drafts: [draft] });
  const disk = await f.read(outline);
  assert.equal(result.outcomes[0].status, 'undone');
  assert.equal(disk.body, '开头\n他推开木门。\n结尾');
  assert.equal(result.receipts?.[0].text, '作者的开场\n开头\n他推开木门。\n另写的结尾');
  assert.equal(result.receipts?.[0].after, disk.revision);
});

test('bulk undo composes two ranges in one document and keeps a second document draft', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '原句\n中间\n原末');
  await f.write(chapter, '原章', undefined, chapterFields);
  await f.write(outline, '很长的改句\n中间\n尾', 'ai');
  await f.write(chapter, '改章', 'ai2');
  const a = await polish(f, outline, [
    { from: 1, to: 2, insert: '润色' },
    { from: 6, to: 6, insert: '留' },
    { from: 9, to: 10, insert: '换尾' },
  ]);
  const b = await polish(f, chapter, [
    { from: 0, to: 0, insert: '外部\n' },
    { from: 1, to: 2, insert: '稿' },
  ]);
  const result = await f.decide('undo', { drafts: [a.draft, b.draft] });
  assert.deepEqual(
    result.outcomes.map((o) => o.status),
    ['undone', 'undone', 'undone'],
  );
  assert.equal(result.receipts?.length, 2);
  const receipt = result.receipts?.find((r) => r.doc.type === 'outline');
  assert.equal(receipt?.text, '原句\n留中间\n原末');
  assert.equal(receipt?.before, a.draft.base);
  assert.equal(receipt?.after, (await f.read(outline)).revision);
  assert.equal(result.receipts?.find((r) => r.doc.type === 'chapter')?.text, '外部\n原章');
  assert.equal((await f.read(chapter)).body, '原章');
});

test('a deletion anchor survives a save and reinserts before ordinary draft text', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '前\n消失的段落\n后');
  await f.write(outline, '前\n后', 'ai');
  const { save } = await polish(f, outline, [{ from: 2, to: 2, insert: '新增' }]);
  await save();
  const { draft } = await polish(f, outline, [{ from: 2, to: 2, insert: '普通' }]);
  const result = await f.decide('undo', { drafts: [draft] });
  assert.equal((await f.read(outline)).body, '前\n消失的段落\n新增后');
  assert.equal(result.receipts?.[0].text, '前\n消失的段落\n普通新增后');
});

test('a cross-boundary replacement conflicts without suppressing independent edits', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '原\n中间\n旧');
  await f.write(outline, '新\n中间\n末', 'ai');
  const { draft } = await polish(f, outline, [{ from: 0, to: 3, insert: '混合' }]);
  const result = await f.decide('undo', { drafts: [draft] });
  assert.deepEqual(result.outcomes.map((o) => o.status).sort(), ['conflict', 'undone']);
  assert.equal(result.receipts?.[0].text, '混合间\n旧');
  assert.equal((await f.read(outline)).body, '新\n中间\n旧');
});

test('an earlier independent edit on the same line is not part of a later polish', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '他推开木门，走进了房间。');
  await f.write(outline, '他推开铁门，走进了房间。', 'ai');
  await f.write(outline, '后来他推开铁门，走进了房间。');
  const { save } = await polish(f, outline, [{ from: 0, to: 0, insert: '雨中，' }]);
  await save();
  assert.equal((await f.decide('undo')).outcomes[0].status, 'undone');
  assert.equal((await f.read(outline)).body, '后来他推开木门，走进了房间。');
});

test('a saved ambiguous cross-boundary edit stays conflicted while a known independent hunk can be undone', async (t) => {
  const f = await fixture(t);
  await f.write(outline, '原\n中间\n末');
  await f.write(outline, '改\n中间\n尾', 'ai');
  const { save } = await polish(f, outline, [
    { from: 0, to: 3, insert: '混合' },
    { from: 5, to: 6, insert: '作者润色' },
  ]);
  await save();
  const again = new EditReviewStore(f.stateRoot);
  await again.init();
  await again.recover(f.workspace);
  assert.deepEqual((await f.decide('undo', {}, again)).outcomes.map((o) => o.status).sort(), [
    'conflict',
    'undone',
  ]);
  assert.equal((await f.read(outline)).body, '混合间\n末');
  assert.equal((await again.detail(f.run, f.workspace)).pending, 1);
});
