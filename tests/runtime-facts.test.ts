import { randomUUID } from 'node:crypto';
import { chapterCheckpoints } from '../electron/agent/chapter-checkpoint.js';
import { FileTools } from '../electron/agent/files.js';
import { digest, renderDocument } from '../electron/documents.js';
import { ActiveContext } from '../electron/agent/active-context.js';
import { BookWork } from '../electron/agent/book-work.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import assert from 'node:assert/strict';
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import type { ModelRequest } from '../electron/agent/model.js';
import type { ToolResult } from '../shared/contracts.js';
import { runAgent } from '../electron/agent/loop.js';
import { SessionRepository } from '../electron/agent/session-repository.js';
import { RunManager } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { ToolExecutionFacts } from '../electron/agent/tool-execution.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import { EditReviewStore } from '../electron/edit-review.js';
import { ProviderDeadlineError } from '../electron/agent/provider.js';
import { Journal } from '../electron/journal.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';

const create = (id: string) => ({
  type: 'subject',
  id,
  action: 'create',
  fields: { name: id, kind: 'item' },
  body: 'description',
});
const call = (id: string) => ({
  id,
  name: 'book_apply_changes',
  args: JSON.stringify({ operations: [create(id)] }),
});
async function library(root: string, events: string[], reviews?: EditReviewStore) {
  const journal = new Journal(() => {});
  class Probe extends ReadProbe {
    override pause(point: string, signal?: AbortSignal) {
      if (point === 'beforeReplace' || point === 'afterReplace') events.push(point);
      return super.pause(point, signal);
    }
  }
  const probe = new Probe();
  const workspace = new WorkspaceService({
    libraryRoot: join(root, 'library'),
    probe,
    onChange(bookId, documents, changeId) {
      events.push('notify');
      return journal.emit({ type: 'book-change', bookId, documents, changeId });
    },
    review: reviews ?? {
      async prepare() {
        events.push('prepare');
      },
      async confirm() {
        events.push('confirm');
      },
      async finish() {
        events.push('finish');
      },
      interrupt() {},
    },
  });
  await workspace.init();
  const { id: bookId } = await workspace.createBook({ title: 'Test', summary: 'Test' });
  const runs = new RunManager(root, journal);
  await runs.init();
  const { id } = await runs.create({ cwd: workspace.bookRoot(bookId), bookId }, 'test');
  events.length = 0;
  const receipts = async (sessionId = id) =>
    (await readFile(join(runs.directory, sessionId + '.jsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        const { toolReceipt } = JSON.parse(line) as { toolReceipt?: ToolReceipt };
        return toolReceipt ? [toolReceipt] : [];
      });
  return { workspace, bookId, runs, id, receipts, probe, journal };
}
for (const fail of [false, true])
  test(`receipt boundary after a replacement (failure: ${fail})`, async (t) => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fw-facts-'));
    const events: string[] = [];
    const { workspace, bookId, runs, id, receipts } = await library(root.path, events);
    const before = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>(),
      after = Promise.withResolvers<void>(),
      finish = Promise.withResolvers<void>();
    const append = SessionRepository.prototype.append;
    t.mock.method(
      SessionRepository.prototype,
      'append',
      async function (this: SessionRepository, entry: Parameters<typeof append>[0]) {
        if (!entry.toolReceipt) return append.call(this, entry);
        before.resolve();
        await release.promise;
        if (fail) throw new Error('simulated unavailable receipt');
        await append.call(this, entry);
        events.push('receipt');
        after.resolve();
        await finish.promise;
      },
    );
    const provider = new ScriptedProvider([
      () => ({
        role: 'assistant',
        text: '',
        calls: fail ? [call('first'), call('second')] : [call('first')],
      }),
      () => ({ role: 'assistant', text: 'done', calls: [] }),
    ]);
    runs.start(id, 'write', async (ctx) => {
      await runAgent(ctx, provider, '', [], 'write', [bookApplyChangesTool(workspace, bookId)]);
    });
    const early = runs
      .wait(id)
      .then(() => assert.fail('premature completion: ' + runs.get(id).run?.error));
    try {
      await Promise.race([before.promise, early]);
      const doc = await workspace.readDocument(bookId, { type: 'subject', id: 'first' });
      assert.equal(doc.body, 'description');
      assert.deepEqual(events, [
        'prepare',
        'beforeReplace',
        'afterReplace',
        'confirm',
        'finish',
        'notify',
      ]);
      assert.deepEqual(await receipts(), []);
      release.resolve();
      if (!fail) {
        await Promise.race([after.promise, early]);
        assert.equal((await receipts())[0].commits[0].revision, doc.revision);
      }
    } finally {
      release.resolve();
      finish.resolve();
      await runs.wait(id);
    }
    const run = runs.get(id).run!;
    assert.equal(run.status, fail ? 'failed' : 'completed');
    if (fail) assert.equal(run.errorFeedback?.id, 'runToolReceiptUncertain');
    assert.equal((await receipts()).length, fail ? 0 : 1);
    assert.equal(events.filter((e) => e === 'afterReplace').length, 1);
    await assert.rejects(workspace.readDocument(bookId, { type: 'subject', id: 'second' }), {
      code: 'ENOENT',
    });
    events.length = 0;
    const deleted = await workspace.deleteDocument(bookId, { type: 'subject', id: 'first' });
    assert.deepEqual(deleted.committed, [{ type: 'subject', id: 'first' }]);
    assert.deepEqual(events, ['afterReplace', 'notify']);
  });

for (const mode of ['diagnostic', 'unit', 'repeated'] as const)
  test(`a new saved unit, not a checkpoint diagnostic, earns window progress: ${mode}`, async () => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fw-window-'));
    const { runs, id, receipts } = await library(root.path, []);
    const use = () => ({
      role: 'assistant' as const,
      text: '',
      calls: [{ id: 'test', name: 'book_generate_chapter', args: '{}' }],
    });
    const provider = new ScriptedProvider([
      use,
      ...(mode === 'repeated' ? [use] : []),
      () => ({ role: 'assistant', text: 'done', calls: [] }),
    ]);
    runs.start(id, 'draft', async (ctx) => {
      await runAgent(
        ctx,
        provider,
        '',
        [],
        'draft',
        [
          {
            name: 'book_generate_chapter',
            description: 'test',
            schema: { type: 'object', properties: {} },
            async execute(_args, call) {
              if (mode === 'diagnostic') {
                call.diagnostic?.('writing.checkpoint', { action: 'saved', unitId: 'unit' });
                call.diagnostic?.('workspace.document.committed', {
                  operation: 'write',
                  documentRef: 'chapter/one',
                  revision: 'a'.repeat(64),
                });
              } else call.execution!.savedUnits.add('unit');
              return {};
            },
          },
        ],
        1,
        { bootstrap: ['book_generate_chapter'], continueWindows: true },
      );
    });
    await runs.wait(id);
    const run = runs.get(id).run!;
    assert.equal(run.status, mode === 'unit' ? 'completed' : 'failed');
    if (mode !== 'unit') assert.equal(run.errorFeedback?.id, 'runIterationLimit');
    assert.deepEqual(
      (await receipts()).map((r) => r.commitCount),
      mode === 'repeated' ? [0, 0] : [0],
    );
  });

for (const mode of ['normal', 'empty', 'throws', 'suppress', 'duplicate', 'oversized'] as const) {
  test(`real writes do not depend on diagnostic delivery (${mode})`, async (t) => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fw-diagnostic-'));
    const events: string[] = [];
    const { workspace, bookId, runs, id, receipts } = await library(root.path, events);
    const observed = t.mock.method(ActiveContext.prototype, 'observeBookCommit');
    const trace = collectDiagnostics();
    const count = mode === 'oversized' ? 25 : 1;
    const ops = Array.from({ length: count }, (_, i) => create('card' + i));
    const provider = new ScriptedProvider([
      () => ({
        role: 'assistant',
        text: '',
        calls: [{ ...call('save'), args: JSON.stringify({ operations: ops }) }],
      }),
      () => ({ role: 'assistant', text: 'blocked', calls: [] }),
    ]);
    const tool = bookApplyChangesTool(workspace, bookId);
    const work = new BookWork(workspace, bookId);
    runs.start(
      id,
      'write',
      async (ctx) => {
        await work.tool().execute({ summary: 'catalog', chapters: 1, delivery: 'catalog' }, ctx);
        await runAgent(
          ctx,
          provider,
          '',
          [],
          'write',
          [
            work.observe({
              ...tool,
              async execute(args, source) {
                const value = await tool.execute(args, {
                  ...source,
                  diagnostic(event, fields) {
                    if (mode === 'suppress' && event === 'workspace.document.committed') return;
                    source.diagnostic?.(event, fields);
                    if (mode === 'duplicate' && event === 'workspace.document.committed')
                      source.diagnostic?.(event, fields);
                  },
                });
                return mode === 'oversized'
                  ? { ...(value as object), extra: 'x'.repeat(120001) }
                  : value;
              },
            }),
          ],
          undefined,
          { bootstrap: [tool.name], continueWindows: true },
        );
        await work.finish(ctx);
      },
      undefined,
      (event, fields) => {
        if (mode === 'throws') throw Error('diagnostics unavailable');
        if (mode !== 'empty') trace.report(event, fields);
      },
    );
    await runs.wait(id);
    assert.equal(
      runs.get(id).run?.status,
      'completed',
      runs.get(id).run?.error ?? 'Run did not complete',
    );
    assert.equal(runs.get(id).run?.taskOutcome, 'partial');
    const rows = await receipts();
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row.commitCount, count);
    assert.equal(!!row.resultOmitted, mode === 'oversized');
    assert.equal(row.commits.length, Math.min(24, count));
    const seen = observed.mock.calls.map((c) => c.arguments[0]);
    assert.deepEqual(
      seen.map((c) => c.id),
      ops.map((o) => o.id),
    );
    const saved = await workspace.readDocument(bookId, { type: 'subject', id: ops.at(-1)!.id });
    assert.equal(seen.at(-1)?.revision, saved.revision);
    for (const label of ['afterReplace', 'confirm', 'notify'])
      assert.equal(events.filter((x) => x === label).length, count);
    const commits = trace.rows.filter((r) => r.event === 'workspace.document.committed');
    assert.equal(
      commits.length,
      mode === 'duplicate' ? 2 : mode === 'normal' || mode === 'oversized' ? count : 0,
    );
    if (mode === 'normal') {
      const commit = commits[0].fields;
      assert.equal(commit.runId, row.runId);
      assert.equal(commit.callId, trace.rows.find((r) => r.event === 'tool.started')?.fields.callId);
      const notification = trace.rows.find((r) => r.event === 'workspace.notified')!.fields;
      assert.equal(notification.changeId, commit.changeId);
      assert.equal(typeof notification.journalSeq, 'number');
      assert.deepEqual(trace.rejected, []);
    }
    assert.doesNotMatch(JSON.stringify([rows, trace.rows]), /description|diagnostics unavailable/);
  });
}

for (const boundary of ['beforeReplace', 'afterReplace'])
  test(`stop at ${boundary} drains only the admitted operation`, async () => {
    await using root = await mkdtempDisposable(join(tmpdir(), 'fw-stop-'));
    const events: string[] = [];
    const { workspace, bookId, runs, id, receipts, probe } = await library(root.path, events);
    probe.inspect({ hold: boundary });
    const provider = new ScriptedProvider([
      () => ({ role: 'assistant', text: '', calls: [call('first'), call('second')] }),
    ]);
    runs.start(id, 'write', async (ctx) => {
      await runAgent(ctx, provider, '', [], 'write', [bookApplyChangesTool(workspace, bookId)]);
    });
    const deadline = performance.now() + 5000;
    try {
      while (!probe.inspect()['paused:' + boundary]) {
        assert.equal(runs.get(id).run?.status, 'running');
        assert.ok(performance.now() < deadline);
        await new Promise((r) => setTimeout(r, 5));
      }
      const stopping = runs.stop(id);
      assert.throws(() => runs.start(id, 'again', async () => {}), { diagnosticReason: 'busy' });
      probe.inspect({ release: boundary });
      await stopping;
    } finally {
      probe.inspect({ release: boundary });
      await runs.wait(id);
    }
    assert.equal(runs.get(id).run?.status, 'cancelled');
    assert.deepEqual(
      (await receipts()).map((r) => r.commitCount),
      [Number(boundary === 'afterReplace')],
    );
    assert.equal(events.filter((e) => e === 'confirm').length, Number(boundary === 'afterReplace'));
    assert.equal(events.filter((e) => e === 'afterReplace').length, Number(boundary === 'afterReplace'));
  });

test('a committed outline does not settle its unfinished linked repair', async () => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-linked-'));
  let interrupt = false;
  const workspace = new WorkspaceService({
    libraryRoot: join(root.path, 'library'),
    beforeReplace(path) {
      if (interrupt && path.endsWith('first.md')) throw Error('fixture: second file unavailable');
    },
  });
  await workspace.init();
  const { id: bookId } = await workspace.createBook({ title: 'Fixture', summary: 'test' });
  const outline = await workspace.readDocument(bookId, { type: 'outline', id: 'outline' });
  const chapter = { type: 'chapter' as const, id: 'first' };
  const initial = await workspace.writeChanges(bookId, [
    { ...outline, expect: outline.revision, body: '<!-- beat:retired -->' },
    {
      ...chapter,
      expect: null,
      fields: { order: 1, title: 'First', beatIds: ['retired'] },
      body: 'body',
    },
  ]);
  assert.equal(initial.error, undefined);
  const before = await workspace.readDocument(bookId, outline);
  const runs = new RunManager(root.path, new Journal(() => {}));
  await runs.init();
  const { id } = await runs.create({ cwd: workspace.bookRoot(bookId), bookId }, 'test');
  const work = new BookWork(workspace, bookId);
  let result: ToolResult | undefined;
  const outcomes: string[] = [];
  const provider = new ScriptedProvider([
    () =>
      request('outline', 'book_apply_changes', {
        operations: [
          {
            type: 'outline',
            id: 'outline',
            action: 'update',
            body: 'changed',
            revision: before.revision,
          },
          create('independent'),
        ],
      }),
    (req) => {
      result = lastResult(req);
      return answer('done');
    },
  ]);
  interrupt = true;
  runs.start(id, 'replace plan and linked references', async (ctx) => {
    await work.tool().execute({ summary: 'one chapter', chapters: 1, delivery: 'catalog' }, ctx);
    const save = work.observe(bookApplyChangesTool(workspace, bookId));
    await runAgent(ctx, provider, '', [], 'remove beat', [save]);
    interrupt = false;
    const finish = async () => {
      await work.finish(ctx);
      outcomes.push(runs.get(id).run!.taskOutcome!);
    };
    await finish();
    assert.deepEqual((await workspace.readDocument(bookId, chapter)).fields.beatIds, ['retired']);
    for (const fields of [{ title: 'Another' }, { beatIds: [] }]) {
      const { revision } = await workspace.readDocument(bookId, chapter);
      await save.execute({ operations: [{ ...chapter, action: 'update', fields, revision }] }, ctx);
      await finish();
    }
  });
  await runs.wait(id);
  assert.equal(
    runs.get(id).run?.status,
    'completed',
    runs.get(id).run?.error ?? 'Expected a completed Run',
  );
  const saved = await workspace.readDocument(bookId, outline);
  assert.equal(saved.body, 'changed');
  assert.deepEqual((await workspace.readDocument(bookId, chapter)).fields.beatIds, []);
  assert.equal(result?.reason, 'partial_write');
  const value = result?.value as { pending: unknown[]; committed: { revision: string }[] };
  assert.deepEqual(value.pending, [chapter]);
  assert.equal(value.committed[0].revision, saved.revision);
  const rows = (await readFile(join(runs.directory, id + '.jsonl'), 'utf8'))
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => JSON.parse(line).toolReceipt ?? []);
  assert.deepEqual(
    rows.map((r) => [r.outcome, r.commits.map((c: { id: string }) => c.id)]),
    [['partial', ['outline', 'independent']]],
  );
  assert.deepEqual(outcomes, ['partial', 'partial', 'fulfilled']);
});

test('ordinary file tools attribute only their own managed writes and deletion, not an AI review', async () => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-file-facts-'));
  const events: string[] = [];
  const { workspace, bookId, runs, receipts } = await library(root.path, events);
  const { id } = await runs.create({ cwd: workspace.bookRoot(bookId) }, 'ordinary');
  const ref = { type: 'chapter' as const, id: 'first' };
  const path = 'chapters/first.md';
  const content = renderDocument(ref, { title: 'First', order: 1 }, 'draft text');
  const provider = new ScriptedProvider([
    () => ({
      role: 'assistant',
      text: '',
      calls: [
        { id: 'create', name: 'write_file', args: JSON.stringify({ path, content }) },
        {
          id: 'edit',
          name: 'edit_file',
          args: JSON.stringify({ path, oldText: 'draft text', newText: 'final text' }),
        },
        {
          id: 'unmanaged',
          name: 'write_file',
          args: JSON.stringify({ path: 'unmanaged.txt', content: 'test' }),
        },
        { id: 'delete', name: 'delete_file', args: JSON.stringify({ path }) },
      ],
    }),
    () => ({ role: 'assistant', text: 'done', calls: [] }),
  ]);
  runs.start(id, 'edit', async (ctx) => {
    await runAgent(ctx, provider, '', [], 'edit', new FileTools(workspace, runs.directory).tools());
  });
  await runs.wait(id);
  const rows = await receipts(id);
  assert.deepEqual(
    rows.map((r) => r.commitCount),
    [1, 1, 0, 1],
  );
  assert.deepEqual(
    rows.flatMap((r) => r.commits),
    [
      { ...ref, operation: 'write', revision: digest(content) },
      { ...ref, operation: 'write', revision: digest(content.replace('draft text', 'final text')) },
      { ...ref, operation: 'delete' },
    ],
  );
  assert.deepEqual(await receipts(), []);
  assert.ok(!events.includes('prepare'));
  await assert.rejects(workspace.readDocument(bookId, ref), { code: 'ENOENT' });
});

const chapter = { type: 'chapter', id: 'first' } as const;
const skills = new SkillCatalog(join(process.cwd(), 'skills'));
const answer = (text: string) => ({ role: 'assistant' as const, text, calls: [] });
const request = (id: string, name: string, args: object) => ({
  ...answer(''),
  calls: [{ id, name, args: JSON.stringify(args) }],
});
function lastResult({ history }: ModelRequest) {
  const last = history.at(-1);
  assert.equal(last?.role, 'tool');
  return last.result;
}
async function seedChapter(root: string) {
  const events: string[] = [];
  const f = await library(root, events);
  const result = await f.workspace.writeChanges(f.bookId, [
    { ...chapter, expect: null, fields: { title: 'First', order: 1 }, body: '起点。' },
  ]);
  assert.equal(result.error, undefined);
  const current = () => f.workspace.readDocument(f.bookId, chapter);
  events.length = 0;
  return { ...f, events, current, before: await current() };
}
for (const external of [true, false])
  test(
    'chapter patch uses the previous publication, not a later external revision: ' + external,
    async (t) => {
      await using root = await mkdtempDisposable(join(tmpdir(), 'fw-draft-'));
      const { workspace, bookId, events, probe, current, before, id, runs, receipts } =
        await seedChapter(root.path);
      const expected = digest(renderDocument(chapter, before.fields, '第一次。'));
      const file = join(workspace.bookRoot(bookId), 'chapters', 'first.md');
      const pause = probe.pause.bind(probe);
      let changed = false;
      t.mock.method(probe, 'pause', (point: string, signal?: AbortSignal) => {
        const wait = pause(point, signal);
        if (point === 'afterReplace' && external && !changed) {
          changed = true;
          return writeFile(file, renderDocument(chapter, before.fields, '外改。'));
        }
        return wait;
      });
      const results: ToolResult[] = [];
      const model = new ScriptedProvider([
        () =>
          request('write', 'book_generate_chapter', {
            chapterId: chapter.id,
            mode: 'replace',
            revision: before.revision,
          }),
        () => answer('第一次。'),
        (req) => {
          const result = lastResult(req);
          results.push(result);
          const value = result.value as { revision?: string; committed?: { revision: string }[] };
          return request('patch', 'book_patch_chapter', {
            chapterId: chapter.id,
            revision: value.revision ?? value.committed?.[0].revision,
            blocks: [{ from: 1, to: 1, replacement: '第二次。' }],
          });
        },
        (req) => {
          results.push(lastResult(req));
          return answer('done');
        },
      ]);
      let observed: unknown;
      runs.start(
        id,
        '重写后修改',
        async (ctx) => {
          await runAgent(
            ctx,
            model,
            '',
            [],
            '重写后修改',
            bookChapterTools(workspace, bookId, model, skills, '重写后修改'),
          );
        },
        'default',
        (event, fields) => {
          if (event === 'chapter.generation.finished') observed = fields?.revision;
        },
      );
      await runs.wait(id);
      assert.equal(
        runs.get(id).run?.status,
        'completed',
        runs.get(id).run?.error ?? 'Expected a completed Run',
      );
      assert.equal(changed, external);
      assert.equal((await current()).body.trim(), external ? '外改。' : '第二次。');
      assert.equal(observed, expected);
      const rows = await receipts();
      assert.equal(rows[0].commits[0].revision, expected);
      assert.deepEqual(
        rows.map((r) => r.commitCount),
        external ? [1, 0] : [1, 1],
      );
      assert.deepEqual(
        results.map((r) => r.ok),
        external ? [false, false] : [true, true],
      );
      if (external) {
        assert.equal(results[1].reason, 'conflict');
        assert.equal(rows[0].outcome, 'partial');
      }
      for (const event of ['afterReplace', 'confirm', 'notify'])
        assert.equal(events.filter((e) => e === event).length, external ? 1 : 2);
    },
  );

test('old publication cleanup cannot unlink a newer unfinished checkpoint', async () => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-cleanup-'));
  const { workspace, bookId, runs, before, id } = await seedChapter(root.path);
  const nextId = randomUUID();
  runs.start(id, 'write', async (ctx) => {
    const model = new ScriptedProvider([() => answer('雨停了。')]);
    const writer = bookChapterTools(workspace, bookId, model, skills, '写雨').find(
      (t) => t.name === 'book_generate_chapter',
    )!;
    await writer.execute({ chapterId: chapter.id, mode: 'replace', revision: before.revision }, ctx);
    const old = await ctx.chapterDrafts!.load(chapter.id, 'replace');
    assert.ok(old?.publish);
    await ctx.chapterDrafts!.save({
      ...old,
      id: nextId,
      base: old.publish.revision,
      publish: undefined,
      fragments: [{ ...old.fragments[0], text: '雪落了。' }],
    });
  });
  await runs.wait(id);
  assert.equal(
    runs.get(id).run?.status,
    'completed',
    runs.get(id).run?.error ?? 'Expected a completed Run',
  );
  const store = chapterCheckpoints(runs.directory, id, bookId, new AbortController().signal);
  assert.equal((await store.load(chapter.id, 'replace'))?.id, nextId);
});

test('a cancelled outer batch counts only entered operations, unlike a failed middle item', async (t) => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-entered-'));
  const { workspace, bookId, runs, id } = await library(root.path, []);
  const trace = collectDiagnostics();
  const cancel = new AbortController();
  const write = workspace.writeChanges.bind(workspace);
  const mock = t.mock.method(workspace, 'writeChanges', async (...args: Parameters<typeof write>) => {
    const report = await write(...args);
    cancel.abort();
    return report;
  });
  const first = new ToolExecutionFacts(),
    second = new ToolExecutionFacts();
  runs.start(
    id,
    'batch',
    async (ctx) => {
      const batch = async (execution: ToolExecutionFacts, signal: AbortSignal, ids: string[]) => {
        const operations = ids.map(create);
        const work = new BookWork(workspace, bookId);
        const source = { ...ctx, execution, signal };
        try {
          await work.observe(bookApplyChangesTool(workspace, bookId)).execute({ operations }, source);
        } finally {
          await work.finish(source);
        }
      };
      await assert.rejects(batch(first, cancel.signal, ['one', 'two', 'three']), { name: 'AbortError' });
      mock.mock.restore();
      await assert.rejects(batch(second, ctx.signal, ['two', 'one', 'three']), {
        diagnosticReason: 'partial_write',
      });
    },
    'default',
    trace.report,
  );
  await runs.wait(id);
  assert.equal(
    runs.get(id).run?.status,
    'completed',
    runs.get(id).run?.error ?? 'Expected a completed Run',
  );
  assert.deepEqual(
    trace.rows.filter((r) => r.event === 'writing.task_result').map((r) => r.fields.count),
    [1, 3],
  );
  assert.deepEqual(first.results, ['committed', 'unattempted', 'unattempted']);
  assert.deepEqual(second.results, ['committed', 'failed', 'committed']);
  assert.equal([...first.commits()].length, 1);
  assert.equal([...second.commits()].length, 2);
});

test('concurrent partial commit and private progress have disjoint receipts, reviews and diagnostic joins', async () => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-parallel-'));
  const reviews = new EditReviewStore(root.path);
  await reviews.init();
  const events: string[] = [];
  const { workspace, bookId, id, runs, receipts, journal } = await library(root.path, events, reviews);
  const { id: other } = await runs.create({ bookId, cwd: workspace.bookRoot(bookId) }, 'second');
  const seed = await workspace.writeChanges(bookId, [
    { ...chapter, expect: null, body: '', fields: { title: 'First', order: 1 } },
    {
      type: 'subject',
      id: 'old',
      expect: null,
      body: 'original',
      fields: { kind: 'item', name: 'old' },
    },
  ]);
  assert.equal(seed.error, undefined);
  const cursor = journal.cursor;
  events.length = 0;
  const trace = collectDiagnostics();
  const reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const draftModel = new ScriptedProvider([
    () => request('native-private', 'book_generate_chapter', { chapterId: chapter.id, mode: 'draft' }),
    () => {
      throw new ProviderDeadlineError('first_payload');
    },
    () => request('beats', 'submit_chapter_beats', { first: '取灯', second: '点灯' }),
    () => answer('private-fragment-marker。'),
    async () => {
      reached.resolve();
      await release.promise;
      throw Error('stop second unit');
    },
    () => answer('done'),
  ]);
  const draft = runs.start(
    other,
    '写第一章',
    async (ctx) => {
      await runAgent(
        ctx,
        draftModel,
        '',
        [],
        '写第一章',
        bookChapterTools(workspace, bookId, draftModel, skills, '写第一章'),
      );
    },
    'default',
    trace.report,
  );
  const provider = new ScriptedProvider([
    () =>
      request('native-ordinary', 'book_apply_changes', {
        operations: [
          { ...create('card'), body: 'material-marker' },
          {
            type: 'subject',
            id: 'old',
            action: 'update',
            fields: { name: 'conflict' },
            revision: '0'.repeat(64),
          },
        ],
      }),
    (req) => {
      const result = lastResult(req).value as { results: { reason?: string }[] };
      assert.equal(result.results[1].reason, 'conflict');
      return answer('done');
    },
  ]);
  const ordinary = runs.start(
    id,
    'update',
    async (ctx) => {
      await Promise.race([reached.promise, runs.wait(other).then(() => assert.fail('missing unit'))]);
      await runAgent(ctx, provider, '', [], 'update', [bookApplyChangesTool(workspace, bookId)]);
    },
    'default',
    trace.report,
  );
  try {
    await runs.wait(id);
    assert.equal(runs.get(other).run?.status, 'running');
    assert.equal(
      runs.get(id).run?.status,
      'completed',
      runs.get(id).run?.error ?? 'Expected a completed Run',
    );
  } finally {
    release.resolve();
    await runs.wait(other);
  }
  const card = await workspace.readDocument(bookId, { type: 'subject', id: 'card' });
  assert.equal(card.body, 'material-marker');
  assert.equal((await workspace.readDocument(bookId, chapter)).body, '');
  const saved = await chapterCheckpoints(
    runs.directory,
    other,
    bookId,
    new AbortController().signal,
  ).load(chapter.id, 'draft');
  assert.equal(saved?.fragments.length, 1);
  assert.deepEqual(
    (await receipts()).map((r) => [r.runId, r.outcome, r.commitCount, r.commits[0].revision]),
    [[ordinary.runId, 'partial', 1, card.revision]],
  );
  assert.deepEqual(
    (await receipts(other)).map((r) => [r.runId, r.commitCount]),
    [[draft.runId, 0]],
  );
  assert.deepEqual(
    reviews.snapshot({ bookId }).runs.map((r) => [r.runId, r.pending]),
    [[ordinary.runId, 1]],
  );
  assert.equal(events.filter((e) => e === 'afterReplace').length, 1);
  const changes = journal.after(cursor)!.filter((e) => e.type === 'book-change');
  assert.equal(changes.length, 1);
  const fields = (name: string) => trace.rows.filter((r) => r.event === name).map((r) => r.fields);
  const commits = fields('workspace.document.committed');
  assert.equal(commits.length, 1);
  const [commit] = commits;
  const expected = collectDiagnostics();
  expected.report('workspace.document.committed', {
    documentRef: 'subject/card',
    revision: card.revision,
    operation: 'write',
  });
  assert.equal(commit.revision, expected.rows[0].fields.revision);
  assert.equal(commit.documentRef, expected.rows[0].fields.documentRef);
  assert.equal(commit.runId, ordinary.runId);
  assert.equal(commit.changeId, changes[0].changeId);
  assert.ok(commit.callId);
  assert.equal(commit.callId, fields('tool.started').find((f) => f.runId === ordinary.runId)?.callId);
  assert.deepEqual(
    fields('workspace.notified').map((f) => [f.runId, f.changeId, f.journalSeq]),
    [[ordinary.runId, commit.changeId, changes[0].seq]],
  );
  const units = fields('writing.checkpoint').filter((f) => f.action === 'saved' && f.unitId);
  assert.deepEqual(
    units.map((f) => [f.runId, f.taskId, f.unitId]),
    [[draft.runId, saved!.id, saved!.fragments[0].unit.id]],
  );
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(
    JSON.stringify([trace.rows, await receipts(), await receipts(other)]),
    /material-marker|private-fragment-marker|native-private|native-ordinary/,
  );
});

for (const external of [false, true])
  test(
    'explicit continuation after stopping the second replacement (external: ' + external + ')',
    async (t) => {
      await using root = await mkdtempDisposable(join(tmpdir(), 'fw-second-attempt-'));
      const { workspace, bookId, runs, id, current, before, events, receipts } = await seedChapter(
        root.path,
      );
      const store = chapterCheckpoints(runs.directory, id, bookId, new AbortController().signal);
      const load = () => store.load(chapter.id, 'replace');
      const generate = (callId: string, revision: string, resume = false) =>
        request(callId, 'book_generate_chapter', {
          chapterId: chapter.id,
          mode: 'replace',
          revision,
          direction: callId === 'original' ? '写雨' : '写灯',
          ...(resume && { resume: true }),
        });
      const original = '雨停了。',
        first = '她拿到了灯。',
        last = '岸边的光亮了。';
      let publishedId: string | undefined;
      let stopping: Promise<void> | undefined;
      const trace = collectDiagnostics();
      const provider = new ScriptedProvider([
        () => generate('original', before.revision),
        () => answer(original),
        async (req) => {
          const saved = lastResult(req).value as { revision: string };
          const checkpoint = await load();
          assert.equal(checkpoint?.publish?.revision, saved.revision);
          publishedId = checkpoint?.id;
          return generate('next', saved.revision);
        },
        () => {
          throw new ProviderDeadlineError('first_payload');
        },
        () => request('split', 'submit_chapter_beats', { first: '取灯', second: '点灯' }),
        () => answer(first),
        ({ onText }) => {
          onText('未完成的预览');
          stopping = runs.stop(id);
          return answer('迟到的片段');
        },
      ]);
      const start = (manager: RunManager, model: ScriptedProvider, prompt: string) =>
        manager.start(
          id,
          prompt,
          async (ctx) => {
            await runAgent(
              ctx,
              model,
              '',
              [],
              prompt,
              bookChapterTools(workspace, bookId, model, skills, prompt),
            );
          },
          'default',
          trace.report,
        );
      const { runId } = start(runs, provider, '重写后另写一版。');
      await runs.wait(id);
      await stopping;
      assert.ok(stopping);
      assert.ok(publishedId);
      assert.equal(runs.get(id).run?.status, 'cancelled');
      const saved = await load();
      assert.ok(saved);
      assert.notEqual(saved.id, publishedId);
      assert.equal(saved.runId, runId);
      assert.equal(saved.base, (await current()).revision);
      assert.equal(saved.publish, undefined);
      assert.deepEqual(
        saved.fragments.map((p) => p.text),
        [first],
      );
      assert.equal(saved.pending.length, 1);
      const originalReceipts = await receipts();
      assert.deepEqual(
        originalReceipts.map((r) => r.commitCount),
        [1, 0],
      );
      assert.equal((await current()).body, original);
      assert.equal(events.filter((e) => e === 'afterReplace').length, 1);
      if (external)
        assert.equal(
          (await workspace.writeDocument(bookId, { ...(await current()), body: '作者改稿。' })).error,
          undefined,
        );
      const atStop = await current();
      events.length = 0;
      const resumeModel = new ScriptedProvider([
        () => generate('resume', atStop.revision, true),
        ...(external
          ? []
          : [
              ({ system, tools }: ModelRequest) => {
                assert.equal(tools.length, 0);
                assert.ok(system.includes(first));
                assert.doesNotMatch(system, /未完成的预览|迟到的片段/);
                return answer(last);
              },
            ]),
        (req) => {
          const result = lastResult(req);
          if (external) assert.equal(result.reason, 'conflict');
          else assert.ok(result.ok);
          return answer('done');
        },
      ]);
      const turns = t.mock.method(resumeModel, 'turn');
      const restarted = new RunManager(root.path, new Journal(() => {}));
      await restarted.init();
      assert.equal(turns.mock.callCount(), 0);
      assert.deepEqual(events, []);
      assert.deepEqual(await receipts(), originalReceipts);
      assert.deepEqual(await load(), saved);
      const resumed = start(restarted, resumeModel, '继续上一次尚未完成的那一版。');
      await restarted.wait(id);
      assert.equal(
        restarted.get(id).run?.status,
        'completed',
        restarted.get(id).run?.error ?? 'resume failed',
      );
      assert.equal(turns.mock.callCount(), external ? 2 : 3);
      assert.equal((await current()).body, external ? '作者改稿。' : first + '\n\n' + last);
      const rows = await receipts();
      assert.deepEqual(rows.slice(0, 2), originalReceipts);
      assert.deepEqual(
        rows.slice(2).map((r) => [r.runId, r.commitCount]),
        [[resumed.runId, external ? 0 : 1]],
      );
      for (const event of ['afterReplace', 'confirm', 'notify'])
        assert.equal(events.filter((e) => e === event).length, external ? 0 : 1);
      const progress = trace.rows.filter(
        (r) => r.event === 'writing.checkpoint' && r.fields.taskId === saved.id,
      );
      assert.deepEqual(
        progress.filter((r) => r.fields.unitId).map((r) => r.fields.unitId),
        [saved.fragments[0].unit.id],
      );
      assert.ok(
        progress.some(
          (r) =>
            r.fields.runId === resumed.runId &&
            r.fields.action === (external ? 'invalidated' : 'reused'),
        ),
      );
      if (!external) assert.equal(await load(), undefined);
    },
  );
