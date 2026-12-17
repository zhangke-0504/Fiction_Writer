import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { digest, docKey, maxDocBytes, WorkspaceError } from '../electron/documents.js';
import {
  invalidPlanReferences,
  invalidReferenceError,
  planBody,
  planChanges,
  type PlanningRequest,
} from '../electron/manuscript-plan.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { Change, DocRef, Manuscript } from '../shared/contracts.js';

const id = 'atlas';
const chapter = { type: 'chapter', id: 'one' } as const;
test('chapter autosave reads its target and verifies it after staging, with a full-plan switch', async (t) => {
  const { root } = await library(t);
  for (const fullPlanning of [false, true]) {
    const probe = new ReadProbe();
    const service = new WorkspaceService({ libraryRoot: root, probe, fullPlanning });
    await service.init();
    await service.reconcileBookTime(id);
    const doc = await service.readDocument(id, chapter);
    probe.inspect({ target: docKey(chapter) });
    const saved = await service.writeDesktopDocument(
      id,
      { ...doc, body: doc.body + '对话。' },
      undefined,
      undefined,
      'auto',
    );
    assert.equal(saved.error, undefined);
    assert.ok(saved.committedRevision);
    const counts = probe.inspect({});
    assert.equal(counts['io:verify:full'], 1);
    assert.equal(counts[fullPlanning ? 'plan:full:disabled' : 'plan:local'], 1);
    if (fullPlanning) assert.ok(counts['io:planning:enumerate'] > 0);
    else {
      assert.equal(counts['io:planning:full'], 1);
      assert.equal(counts['io:planning:parse'], 1);
      assert.equal(counts['io:planning:unrelatedFull'] ?? 0, 0);
      assert.equal(counts['io:planning:enumerate'] ?? 0, 0);
    }
    assert.equal((await service.readDocument(id, chapter)).revision, saved.committedRevision);
  }
});
const body = '旧话。[旧链](subjects/lost.md)\r\n';
async function library(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-plans-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const book = join(root, id);
  const files = new Map<string, Buffer>([
    ['book.md', Buffer.from('---\ntitle: 作品\n---\n简介')],
    ['outline.md', Buffer.from('<!-- beat:one -->')],
    [
      'chapters/one.md',
      Buffer.from('\uFEFF---\r\ntitle: 第一章\r\norder: 1\r\nbeatIds: [one, missing]\r\n---\r\n' + body),
    ],
    ['chapters/two.md', Buffer.from('---\ntitle: 第二章\norder: 2\n---\n另一份正文')],
    ['subjects/Hero.md', Buffer.from('---\nname: 人物\nkind: character\n---\n说明')],
    ['subjects/wrong.md', Buffer.from('---\nid: another\nname: 主体\nkind: item\n---\n说明')],
    [
      'subjects/bad.md',
      Buffer.concat([Buffer.from('---\nname: 主体\nkind: scene\n---\n'), Buffer.from([0xff])]),
    ],
    [
      'foreshadowing/secret.md',
      Buffer.from('---\ntitle: 伏笔\nsubjectIds: [lost]\nsetupBeatId: one\n---\n说明'),
    ],
  ]);
  for (const folder of ['chapters', 'subjects', 'foreshadowing'])
    await mkdir(join(book, folder), { recursive: true });
  for (const [file, bytes] of files) await writeFile(join(book, file), bytes);
  return { root, book, files };
}

function request(doc: Manuscript, text: string, auto = true): PlanningRequest {
  return {
    changes: [{ type: doc.type, id: doc.id, fields: doc.fields, expect: doc.revision, body: text }],
    options: { desktopDocument: true, autosaveId: auto ? 'automatic' : undefined },
    guards: [],
    bindNewClues: false,
  };
}

test('compare plans on an immutable Markdown baseline before executing one replacement', async (t) => {
  const { root, book, files } = await library(t);
  let replacements = 0;
  const service = new WorkspaceService({
    libraryRoot: root,
    beforeReplace: () => {
      replacements++;
    },
  });
  await service.init();
  const { documents, diagnostics } = await service.readAll(id);
  const byKey = new Map(documents.map((doc) => [docKey(doc), doc]));
  const original = byKey.get('chapter/one')!;
  const read = async (ref: DocRef) => byKey.get(docKey(ref)) ?? null;
  const matches = async (ref: DocRef, expect: string | null, observed?: string) =>
    (observed ?? byKey.get(docKey(ref))?.revision) === expect;

  async function compare(input: PlanningRequest) {
    async function outcome(local: boolean) {
      try {
        const result = local ? await planBody(input, read, matches) : undefined;
        if (typeof result === 'string') assert.fail('Unexpected fallback: ' + result);
        const plan =
          result?.plan ?? (await planChanges(input, documents, !!diagnostics.length, matches));
        const invalid = result ? result.invalid : invalidPlanReferences(plan, input.bindNewClues);
        if (invalid) return { invalid, error: failure(invalidReferenceError(invalid)) };
        return {
          files: plan.ordered.map(({ ref, expect, text }) => ({
            ref,
            expect,
            bytes: text === undefined ? undefined : Buffer.from(text),
            before: plan.original.get(docKey(ref)),
            after: plan.projected.get(docKey(ref)),
          })),
          removed: plan.removed,
          removedBeats: plan.removedBeats,
          review: plan.referenceFields,
        };
      } catch (error) {
        assert.ok(error instanceof WorkspaceError);
        return { error: failure(error) };
      }
    }
    const full = await outcome(false);
    assert.deepEqual(await outcome(true), full);
    return full;
  }
  function failure(error: WorkspaceError) {
    return { code: error.code, message: error.message, feedback: error.feedback };
  }

  const submitted = '\uFEFF对话𠮷。\r\n[自己](chapters/one.md) [人物](../subjects/Hero.md#here)\r\n';
  const successful = await compare(request(original, submitted));
  assert.equal(successful.files?.[0].after?.body, submitted);
  assert.ok(
    (await compare(request(original, '[改名](subjects/lost.md) [重复](subjects/lost.md)'))).files,
  );
  assert.ok((await compare(request(original, '`[代码](subjects/no.md)`'))).files);
  assert.equal((await compare(request(original, '  '))).error?.code, 'manual_required');
  assert.ok((await compare(request(original, '  ', false))).files);
  const weight = '𠮷'.repeat(maxDocBytes / 4);
  assert.ok((await compare(request(original, weight))).files);
  assert.equal((await compare(request(original, weight + 'a'))).error?.code, 'validation');
  const stale = request({ ...original, revision: 'outdated' }, '改写');
  assert.equal((await compare(stale)).error?.code, 'conflict');
  const wrongFields = request({ ...original, fields: { title: '随请求夹带' } }, '改写');
  assert.deepEqual((await compare(wrongFields)).files?.[0].after?.fields, original.fields);

  const clue = byKey.get('clue/secret')!;
  for (const doc of [clue, byKey.get('subject/Hero')!, byKey.get('book/atlas')!])
    for (const auto of [true, false]) assert.ok((await compare(request(doc, '改写', auto))).files);
  const bookDoc = byKey.get('book/atlas')!;
  assert.equal((await compare(request(bookDoc, '  '))).error?.code, 'manual_required');
  assert.equal((await compare(request(bookDoc, '  ', false))).error?.code, 'validation');
  const broken = await compare(
    request(
      clue,
      '[一](subjects/lost.md) [二](subjects/hero.md) [三](subjects/wrong.md) [四](subjects/bad.md)',
    ),
  );
  assert.deepEqual(
    broken.invalid?.map((issue) => issue.target.id),
    ['lost', 'hero', 'wrong', 'bad'],
  );
  const many = Array.from({ length: 70 }, (_, n) => '[一](chapters/missing' + n + '.md)').join(' ');
  const rejected = await compare(request(original, many));
  assert.equal(rejected.invalid?.length, 64);
  assert.equal(rejected.invalid?.[63].target.id, 'missing63');
  assert.doesNotMatch(rejected.error!.message, /missing6/);

  assert.equal(replacements, 0);
  for (const [file, bytes] of files) assert.deepEqual(await readFile(join(book, file)), bytes);
  const report = await service.writeDesktopDocument(
    id,
    { ...original, body: submitted },
    undefined,
    undefined,
    'auto',
  );
  assert.equal(report.committedRevision, digest(successful.files![0].bytes!));
  assert.equal(replacements, 1);
  assert.deepEqual(await readFile(join(book, 'chapters/one.md')), successful.files![0].bytes);
});

test('route structural and uncertain requests to the full planner before execution', async (t) => {
  const { root } = await library(t);
  const service = new WorkspaceService({ libraryRoot: root });
  await service.init();
  const doc = await service.readDocument(id, chapter);
  const input = request(doc, '对话', false);
  const update = input.changes[0] as Extract<Change, { body: string }>;
  const route = (patch: Partial<PlanningRequest>) =>
    planBody(
      { ...input, ...patch },
      async (ref) => (ref.id === doc.id ? doc : undefined),
      async () => true,
    );
  for (const change of [
    { ...update, expect: null },
    { ...update, type: 'outline' as const, id: 'outline' },
    { ...chapter, expect: doc.revision, delete: true as const },
  ])
    assert.equal(await route({ changes: [change] }), 'structure');
  for (const fields of [
    { ...doc.fields, title: '改名' },
    { ...doc.fields, order: 2 },
  ])
    assert.equal(await route({ changes: [{ ...update, fields }] }), 'fields');
  assert.equal(await route({ changes: [update, update] }), 'batch');
  assert.equal(await route({ options: {} }), 'managed');
  const origin = { bookId: id, sessionId: 's', runId: 'r', callId: 'c' };
  for (const options of [{ origin }, { writerSessionId: 's' }, { reviewUndo: true }, { coupled: true }])
    assert.equal(await route({ options: { ...input.options, ...options } }), 'managed');
  for (const patch of [
    { guards: [chapter] },
    { bindNewClues: true },
    { expectedChapterPlacement: 'old' },
  ])
    assert.equal(await route(patch), 'guard');
  assert.equal(
    await route({
      options: { ...input.options, reviewMapping: { base: 'old', generation: 1, ranges: [] } },
    }),
    'mapping',
  );
  assert.equal(await route({ changes: [{ ...update, body: '[人](subjects/Hero.md)' }] }), 'dependency');
});

test('resolve new body targets by exact inventory identity and current full bytes', async (t) => {
  const { root, book, files } = await library(t);
  const probe = new ReadProbe();
  const service = new WorkspaceService({ libraryRoot: root, probe });
  await service.init();
  await service.reconcileBookTime(id);
  const clue = { type: 'clue', id: 'secret' } as const;
  await service.readIndexed(id);
  const doc = await service.readDocument(id, clue);
  const write = (body: string) =>
    service.writeDesktopDocument(id, { ...doc, body }, undefined, undefined, 'auto');
  const broken = await write(
    '[新正文](subjects/lost.md) [错大小写](subjects/hero.md) [错身份](subjects/wrong.md) [坏编码](subjects/bad.md)',
  );
  assert.equal(broken.reason, 'invalid_references');
  assert.deepEqual(
    broken.invalidReferences?.map((issue) => [issue.field, issue.target.id]),
    [
      ['body', 'lost'],
      ['body', 'hero'],
      ['body', 'wrong'],
      ['body', 'bad'],
    ],
  );
  const person = join(book, 'subjects/Hero.md');
  const validLink = '[正确](subjects/Hero.md) [重复](subjects/Hero.md)';
  await writeFile(person, files.get('subjects/bad.md')!);
  assert.equal((await write(validLink)).reason, 'invalid_references');
  await rm(person);
  assert.equal((await write(validLink)).reason, 'invalid_references');
  assert.deepEqual(await service.readDocument(id, clue), doc);
  await writeFile(person, files.get('subjects/Hero.md')!);
  const before = probe.inspect({ target: docKey(clue) });
  assert.ok((await write(validLink)).committedRevision);
  const after = probe.inspect({});
  assert.equal(after['io:planning:parse'] - before['io:planning:parse'], 2);
  assert.equal(after['plan:local'], 4);
  assert.equal(after['plan:full'] ?? 0, 0);
  const updated = await service.readDocument(id, clue);
  assert.ok(
    (
      await service.writeDesktopDocument(
        id,
        { ...updated, body: '移除链接' },
        undefined,
        undefined,
        'auto',
      )
    ).committedRevision,
  );
  assert.equal(probe.inspect({})['io:planning:parse'] - after['io:planning:parse'], 1);
  assert.deepEqual(await readFile(person), files.get('subjects/Hero.md'));
});

test('all existing desktop bodies autosave only the author text and keep disk attributes', async (t) => {
  const { root } = await library(t);
  const probe = new ReadProbe();
  const service = new WorkspaceService({ libraryRoot: root, probe });
  await service.init();
  await service.reconcileBookTime(id);
  for (const ref of [
    chapter,
    { type: 'subject', id: 'Hero' },
    { type: 'clue', id: 'secret' },
    { type: 'book', id },
  ] as const) {
    const original = await service.readDocument(id, ref);
    const auto = await service.writeDesktopDocument(
      id,
      { ...original, fields: { title: '忽略' }, body: '新正文' },
      undefined,
      undefined,
      'auto',
    );
    const current = await service.readDocument(id, ref);
    assert.equal(auto.committedRevision, current.revision);
    assert.equal(current.body, '新正文');
    assert.deepEqual(current.fields, original.fields);
  }
  const counts = probe.inspect({});
  assert.equal(counts['plan:local'], 4);
  assert.equal(counts['io:planning:parse'], 4);
  assert.equal(counts['plan:full'] ?? 0, 0);
});

test('explicit body saves stay local, while a property form and a one-item batch use full planning', async (t) => {
  const { root } = await library(t);
  const probe = new ReadProbe();
  const service = new WorkspaceService({ libraryRoot: root, probe });
  await service.init();
  await service.reconcileBookTime(id);
  for (const ref of [
    chapter,
    { type: 'subject', id: 'Hero' },
    { type: 'clue', id: 'secret' },
    { type: 'book', id },
  ] as const) {
    const original = await service.readDocument(id, ref);
    const text = ref.type === 'book' ? '简介修改' : '';
    const explicit = await service.writeDesktopDocument(id, { ...original, body: text });
    const current = await service.readDocument(id, ref);
    assert.equal(explicit.committedRevision, current.revision);
    assert.equal(current.body, text);
    assert.deepEqual(current.fields, original.fields);
  }
  const summary = probe.inspect({});
  assert.equal(summary['plan:local'], 4);
  assert.equal(summary['io:planning:parse'], 4);
  const previous = await service.readDocument(id, chapter);
  const renamed = await service.writeDesktopDocument(id, {
    ...previous,
    fields: { ...previous.fields, title: '改名' },
  });
  assert.ok(renamed.committedRevision);
  const current = await service.readDocument(id, chapter);
  assert.equal(current.fields.title, '改名');
  assert.equal(current.body, '');
  assert.equal(
    (await service.writeDesktopChanges(id, request(current, '短文', false).changes)).error,
    undefined,
  );
  assert.equal(probe.inspect({})['plan:full:fields'], 1);
  assert.equal(probe.inspect({})['plan:full:managed'], 1);
});

test('only a committed submitted snapshot delivers its review mapping, including manual saves', async (t) => {
  const { root, book } = await library(t);
  const probe = new ReadProbe();
  const deliveries: unknown[] = [];
  const service = new WorkspaceService({
    libraryRoot: root,
    probe,
    review: {
      prepare: async () => assert.fail('not an AI edit'),
      confirm: async () => assert.fail('not an AI edit'),
      finish: async () => assert.fail('not an AI edit'),
      saved: async (bookId, before, after, mapping) => {
        deliveries.push({ bookId, before, after, mapping });
      },
      interrupt: () => {},
    },
  });
  await service.init();
  const original = await service.readDocument(id, chapter);
  const mapping = {
    base: original.revision,
    generation: 17,
    ranges: [{ source: 'member', from: 0, to: 2, tail: false, deletion: false }],
  };
  const first = await service.writeDesktopDocument(
    id,
    { ...original, body: '润色。' },
    undefined,
    mapping,
  );
  const submitted = await service.readDocument(id, chapter);
  assert.equal(first.committedRevision, submitted.revision);
  assert.deepEqual(deliveries, [{ bookId: id, before: original, after: submitted, mapping }]);
  const next = { ...mapping, base: submitted.revision, generation: 18 };
  const saved = await service.writeDesktopDocument(
    id,
    { ...submitted, body: '再次润色。' },
    undefined,
    next,
    'auto',
  );
  const second = await service.readDocument(id, chapter);
  assert.equal(saved.committedRevision, second.revision);
  assert.deepEqual(deliveries[1], { bookId: id, before: submitted, after: second, mapping: next });
  await writeFile(join(book, 'chapters/one.md'), '---\ntitle: 外部版本\norder: 3\n---\n外部');
  const conflict = await service.writeDesktopDocument(id, { ...second, body: '未提交' }, undefined, {
    ...next,
    base: second.revision,
    generation: 19,
  });
  assert.equal(conflict.reason, 'conflict');
  assert.equal(deliveries.length, 2);
  assert.equal(probe.inspect({})['plan:full'] ?? 0, 0);
  const latest = await service.readDocument(id, chapter);
  const unmapped = await service.writeDesktopDocument(
    id,
    { ...latest, body: '手动修订' },
    undefined,
    mapping,
  );
  assert.ok(unmapped.committedRevision);
  assert.equal(probe.inspect({})['plan:full:mapping'], 1);
  assert.equal(deliveries.length, 2);
});
