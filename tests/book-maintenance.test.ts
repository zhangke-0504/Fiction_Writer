import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { ChatLine, Change, DocRef } from '../shared/contracts.js';
import { BookWork } from '../electron/agent/book-work.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { BookMaintenance, targetKey } from '../electron/agent/book-maintenance.js';
import { bookConsistencyTool } from '../electron/agent/book-consistency.js';
import { bookBatchHumanizerTool, bookHumanizerTool } from '../electron/agent/book-humanizer.js';
import { digest, renderDocument } from '../electron/documents.js';
import type { ModelProvider, ModelRequest } from '../electron/agent/model.js';
import { RunManager, type RunContext } from '../electron/agent/runs.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { sampleTextFile, type VoiceSource } from '../electron/agent/voice-sample.js';
import { Journal } from '../electron/journal.js';
import { WorkspaceService } from '../electron/workspace.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const skills = new SkillCatalog('skills', {
  async readGuides() {
    assert.fail('Consistency and Humanizer must not read creative writing guides');
  },
});
const chapter = (n: number) => ({ type: 'chapter', id: 'chapter-' + n }) as const;
const draft = (n: number) =>
  'Scene ' + n + ' began in the harbor; beyond the door, rain fell in regular sheets.\n\n';
const text = (req: ModelRequest) => req.history.find((row) => row.role === 'user')?.text ?? '';
const model = (answer: (req: ModelRequest) => string | Promise<string>): ModelProvider => ({
  effort: 'low',
  async turn(req) {
    req.onDispatch?.(req.spanId ?? randomUUID());
    return { role: 'assistant', text: await answer(req), calls: [] };
  },
});
async function fixture(t: TestContext, count = 0) {
  const root = await mkdtemp(join(tmpdir(), 'fw-maintenance-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const state = join(root, 'state');
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
  await workspace.init();
  const { id: bookId } = await workspace.createBook({ title: 'Harbor', summary: 'A route.' });
  const runs = new RunManager(state, new Journal(() => {}));
  await runs.init();
  const session = await runs.create({ cwd: workspace.bookRoot(bookId), bookId }, 'Harbor');
  const write = async (changes: Change[]) =>
    assert.equal((await workspace.writeChanges(bookId, changes)).error, undefined);
  if (count)
    await write(
      Array.from({ length: count }, (_, i) => ({
        ...chapter(i + 1),
        expect: null,
        fields: { title: 'Part ' + (i + 1), order: i + 1 },
        body: draft(i + 1),
      })),
    );
  const { report, rows, rejected } = collectDiagnostics();
  const current: ChatLine = { role: 'user', text: 'Check the book' };
  const voice: VoiceSource = {
    current,
    attachment: (_session, id) => current.attachments?.find((row) => row.id === id),
  };
  const makeContext = (signal = new AbortController().signal): RunContext => ({
    id: randomUUID(),
    callId: randomUUID(),
    session,
    signal,
    authorLine: 0,
    diagnostic: report,
    text() {},
    async line() {},
    progress() {},
    preview() {},
    async saveNovelTask() {},
  });
  return {
    root,
    state,
    bookId,
    workspace,
    ctx: makeContext(),
    makeContext,
    maintenance: new BookMaintenance(state),
    read: (ref: DocRef) => workspace.readDocument(bookId, ref),
    write,
    rows,
    rejected,
    voice,
  };
}

const subject = { type: 'subject', id: 'nora' } as const;
const clue = { type: 'clue', id: 'silver-key' } as const;

function reviewFixture(req: ModelRequest) {
  const data = JSON.parse(text(req));
  return data as {
    mode: 'check' | 'repair';
    targets: { key: string; type: string; id: string; body: string; range: number[] }[];
    related: { type: string; id: string; excerpt: string }[];
  };
}

test('scoped consistency edits only selected subjects or clues and checks without writing', async (t) => {
  const f = await fixture(t, 3);
  await f.write([
    {
      ...subject,
      expect: null,
      fields: { name: 'Nora', kind: 'character' },
      body: 'Nora lives inland.',
    },
    {
      ...clue,
      expect: null,
      fields: { title: 'Silver key', setupChapterId: chapter(1).id },
      body: 'It opens the cellar.',
    },
  ]);
  const before = (await f.read(chapter(1))).revision;
  let received = false;
  const tool = bookConsistencyTool(
    f.workspace,
    f.bookId,
    model((req) => {
      const { targets, related } = reviewFixture(req);
      assert.equal(targets.length, 1);
      const { key, body, type } = targets[0];
      if (type === 'clue') {
        assert(related.some((x) => x.id === chapter(1).id && x.excerpt.includes('harbor')));
        received = true;
      }
      return JSON.stringify({
        results: [
          { key, verdict: 'edit', edits: [{ quote: body, replacement: body + ' The harbor matters.' }] },
        ],
      });
    }),
    skills,
    f.maintenance,
  );
  const base = (await f.read(subject)).revision;
  await tool.execute({ scope: { documents: [subject] }, mode: 'check' }, f.ctx);
  assert.equal((await f.read(subject)).revision, base);
  await tool.execute({ scope: { documents: [subject] }, mode: 'repair' }, f.ctx);
  assert.notEqual((await f.read(subject)).revision, base);
  const clueResult = await tool.execute({ scope: { types: ['clue'] }, mode: 'repair' }, f.ctx);
  assert(received);
  assert.equal((await f.read(chapter(1))).revision, before);
  assert.equal((clueResult as { counts: { committed: number } }).counts.committed, 1);
});

test('one consistency invocation evaluates 100 distinct bodies, revisits an earlier issue and continues on conflict', async (t) => {
  const f = await fixture(t, 105);
  const old = (await f.read(chapter(5))).revision;
  await f.write([{ ...chapter(5), expect: old, fields: { title: 'Part 5', order: 5 }, body: '' }]);
  let revisited = false;
  let calls = 0;
  const chapterOne = targetKey({ ...chapter(1), part: 'body' });
  const tool = bookConsistencyTool(
    f.workspace,
    f.bookId,
    model(async (req) => {
      const { targets, related } = reviewFixture(req);
      calls++;
      const rows = [];
      for (const { key, id, type, body } of targets) {
        if (key === chapterOne) {
          if (related.some((doc) => doc.id === chapter(102).id && doc.excerpt.includes('harbor'))) {
            revisited = true;
            rows.push({
              key,
              verdict: 'edit',
              edits: [
                { quote: 'rain fell in regular sheets', replacement: 'a cold drizzle reached the pier' },
              ],
            });
          } else rows.push({ key, verdict: 'pending', note: 'Find the later harbor scene.' });
        } else if (type === 'body' && id === chapter(102).id)
          rows.push({ key, verdict: 'ok', revisit: [chapterOne] });
        else if (type === 'body' && id === chapter(7).id) {
          const doc = await f.read(chapter(7));
          if (!doc.body.includes('Author'))
            await f.write([{ ...doc, expect: doc.revision, body: body + 'Author changed the draft.' }]);
          rows.push({
            key,
            verdict: 'edit',
            edits: [{ quote: 'rain fell in regular sheets', replacement: 'rain came hard' }],
          });
        } else rows.push({ key, verdict: 'ok' });
      }
      return JSON.stringify({ results: rows });
    }),
    skills,
    f.maintenance,
  );
  const run = (await tool.execute({ scope: { wholeBook: true }, mode: 'repair' }, f.ctx)) as {
    taskId: string;
    chaptersCompleted: number;
    counts: Record<string, number>;
  };
  assert(calls > 2 && revisited);
  assert.equal(run.chaptersCompleted, 103);
  assert.equal(run.counts.skipped, 1);
  assert(run.counts.failed >= 1);
  assert.match((await f.read(chapter(7))).body, /Author changed/u);
  assert.match((await f.read(chapter(1))).body, /drizzle/u);
  const job = await f.maintenance.read(f.ctx.session, run.taskId);
  assert.equal(job.results.get(chapterOne)?.status, 'committed');
  assert.equal(job.summary().chaptersCompleted, 103);
  assert(f.rows.some((row) => row.event === 'book.maintenance.item'));
  assert.deepEqual(f.rejected, []);
});

test('journal recovers a durable write before its receipt and can reopen pending work', async (t) => {
  const f = await fixture(t, 2);
  const targets = [
    { ...chapter(1), part: 'body' as const },
    { ...chapter(2), part: 'body' as const },
  ];
  const job = await f.maintenance.create(f.ctx, { kind: 'humanization', targets });
  const doc = await f.read(chapter(1));
  const body = 'Recovered chapter body.\n';
  const revision = digest(renderDocument(doc, doc.fields, body));
  await job.intent(targets[0], doc.revision, revision);
  await f.write([{ ...doc, expect: doc.revision, body }]);
  const loaded = await new BookMaintenance(f.state).read(f.ctx.session, job.plan.id);
  assert.equal(loaded.summary().done, 0);
  await loaded.recover(f.workspace, f.makeContext());
  assert.equal(loaded.summary().chaptersCompleted, 1);
  assert.equal((await f.read(chapter(1))).body, body);
  assert.equal(loaded.summary().counts.unattempted, 1);
});

test('100 Humanizer results reuse frozen chapter prose even after editing the sample chapter', async (t) => {
  const f = await fixture(t, 100);
  const sample = draft(1).trim();
  let dispatched = 0;
  const tool = bookBatchHumanizerTool(
    f.workspace,
    f.bookId,
    model((req) => {
      assert(req.system.includes('## Voice'));
      const { voiceSample, source } = JSON.parse(text(req));
      assert.equal(voiceSample, sample);
      dispatched++;
      return dispatched === 1 ? 'Scene 1 began at the edge of the harbor.' : source;
    }),
    skills,
    f.voice,
    f.maintenance,
  );
  const result = (await tool.execute(
    { scope: {}, sample: { source: 'chapter', chapterId: chapter(1).id } },
    f.ctx,
  )) as { chaptersCompleted: number; complete: boolean; counts: Record<string, number> };
  assert.equal(result.chaptersCompleted, 100);
  assert.equal(result.complete, true);
  assert.equal(result.counts.committed, 1);
  assert.equal(result.counts.unchanged, 99);
  assert.equal(dispatched, 100);
  assert.match((await f.read(chapter(1))).body, /edge/u);
  assert.deepEqual(f.rejected, []);
});

test('pasted history supplies Humanizer voice and attachment restores the exact sample by byte range', async (t) => {
  const f = await fixture(t, 3);
  const filename = join(f.root, 'voice.txt');
  const prose = '屋门一响，她抬头看见人进来，桌上的茶还冒着一阵薄汽。';
  // The multibyte paragraph starts at a chunk boundary. The preceding long line is not selected.
  const filler = 'A'.repeat(65_533);
  await writeFile(filename, filler + '\r\n' + (prose + '\r\n\r\n').repeat(12), 'utf8');
  const sampled = await sampleTextFile(filename, f.ctx.signal);
  assert.equal(sampled.ranges[0][0], 65_535);
  assert.equal(sampled.text.split('\n\n')[0], prose);
  const excerpt = 'Under the eaves, rain tapped twice before Nora opened the door.';
  const messageCtx: RunContext = {
    ...f.ctx,
    authorLine: 5,
    history: {
      lines: [{ role: 'user', text: 'Style copy:\n' + excerpt }],
      receipts: [],
      async save() {},
    },
  };
  await bookHumanizerTool(
    f.workspace,
    f.bookId,
    model((req) => {
      const data = JSON.parse(text(req));
      assert.equal(data.voiceSample, excerpt);
      return data.source;
    }),
    skills,
    f.voice,
  ).execute(
    { chapterId: chapter(1).id, sample: { source: 'message', authorLine: 0, excerpt } },
    messageCtx,
  );
  const attachmentId = randomUUID();
  f.voice.current.attachments = [{ id: attachmentId, name: 'voice.txt', path: filename }];
  const cancel = new AbortController();
  let attempts = 0;
  const provider = model((req) => {
    const data = JSON.parse(text(req));
    assert.equal(data.voiceSample, sampled.text);
    if (++attempts === 2) cancel.abort();
    return data.source;
  });
  const tool = bookBatchHumanizerTool(f.workspace, f.bookId, provider, skills, f.voice, f.maintenance);
  await assert.rejects(
    tool.execute(
      { scope: {}, sample: { source: 'attachment', attachmentId } },
      f.makeContext(cancel.signal),
    ),
  );
  const [job] = await f.maintenance.list(f.ctx.session);
  assert.equal(job.summary().chaptersCompleted, 1);
  await tool.execute({ taskId: job.plan.id }, f.makeContext());
  assert.equal((await f.maintenance.read(f.ctx.session, job.plan.id)).summary().chaptersCompleted, 3);
  assert.equal(attempts, 4);
  await unlink(filename);
  await assert.rejects(tool.execute({ taskId: job.plan.id }, f.makeContext()), /样文附件不可读取/u);
});

for (const maintenanceFirst of [true, false]) {
  test(`independent maintenance conflict survives catalog delivery (maintenance first: ${maintenanceFirst})`, async (t) => {
    const f = await fixture(t, 2);
    const runs = new RunManager(f.state, new Journal(() => {}));
    await runs.init();
    const { id } = f.ctx.session;
    const outcomes: string[] = [];
    runs.start(id, '核对前两章，创建第三章目录。', async (ctx) => {
      const book = new BookWork(f.workspace, f.bookId);
      await book.tool().execute({ summary: '准备三章目录', delivery: 'catalog', chapters: 3 }, ctx);
      await book
        .observe(bookApplyChangesTool(f.workspace, f.bookId))
        .execute(
          { operations: [{ ...chapter(3), action: 'create', fields: { order: 3, title: 'End' } }] },
          ctx,
        );
      const targets = [chapter(1), chapter(2)].map((doc) => ({ ...doc, part: 'body' as const }));
      const job = await f.maintenance.create(ctx, { kind: 'consistency', targets });
      await job.record(
        ctx,
        { ...targets[0], status: 'checked', revision: (await f.read(targets[0])).revision },
        { ...targets[1], status: 'failed', reason: 'conflict' },
      );
      if (maintenanceFirst) job.finish(ctx);
      await book.finish(ctx);
      if (!maintenanceFirst) job.finish(ctx);
      outcomes.push(runs.get(id).run!.taskOutcome!);
      await job.record(ctx, {
        ...targets[1],
        status: 'checked',
        revision: (await f.read(targets[1])).revision,
      });
      job.finish(ctx);
      outcomes.push(runs.get(id).run!.taskOutcome!);
    });
    await runs.wait(id);
    assert.equal(
      runs.get(id).run?.status,
      'completed',
      runs.get(id).run?.error ?? 'Run did not complete',
    );
    const reopened = new RunManager(f.state, new Journal(() => {}));
    await reopened.init();
    assert.deepEqual(
      [...outcomes, reopened.get(id).run?.taskOutcome],
      ['partial', 'fulfilled', 'fulfilled'],
    );
  });
}

for (const order of ['write first', 'maintenance first'] as const) {
  test(`a successful independent write without a work note is not lost (${order})`, async (t) => {
    const f = await fixture(t, 1);
    const runs = new RunManager(f.state, new Journal(() => {}));
    await runs.init();
    const { id } = f.ctx.session;
    runs.start(id, '再建一章目录，并检查第一章。', async (ctx) => {
      const work = new BookWork(f.workspace, f.bookId);
      const target = { ...chapter(1), part: 'body' as const };
      const job = await f.maintenance.create(ctx, { kind: 'consistency', targets: [target] });
      await job.record(ctx, { ...target, status: 'failed', reason: 'conflict' });
      if (order === 'maintenance first') job.finish(ctx);
      await work
        .observe(bookApplyChangesTool(f.workspace, f.bookId))
        .execute(
          { operations: [{ ...chapter(2), action: 'create', fields: { title: 'Next', order: 2 } }] },
          ctx,
        );
      await work.finish(ctx);
      if (order === 'write first') {
        assert.equal(runs.get(id).run?.taskOutcome, undefined);
        job.finish(ctx);
      }
    });
    await runs.wait(id);
    assert.equal(
      runs.get(id).run?.status,
      'completed',
      runs.get(id).run?.error ?? 'Run did not complete',
    );
    assert.equal((await f.read(chapter(2))).fields.order, 2);
    assert.equal(runs.get(id).run?.taskOutcome, 'partial');
  });
}

test('a repaired revision with a separate pending issue is partial, not a complete target', async (t) => {
  const f = await fixture(t, 1);
  const target = { ...chapter(1), part: 'body' as const };
  const job = await f.maintenance.create(f.ctx, { kind: 'consistency', targets: [target] });
  const before = await f.read(target);
  await f.write([{ ...before, expect: before.revision, body: 'updated' }]);
  const after = await f.read(target);
  await job.record(f.ctx, {
    ...target,
    base: before.revision,
    revision: after.revision,
    status: 'pending',
  });
  let outcome: string | undefined;
  const result = job.finish({
    ...f.ctx,
    taskOutcome: (value) => {
      outcome = value;
    },
  });
  assert.equal(result.counts.pending, 1);
  assert.equal(result.done, 0);
  assert.equal(outcome, 'partial');
});
