import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { inputEstimate } from '../electron/agent/context-budget.js';
import { ToolFailure } from '../electron/agent/local-tool.js';
import { runAgent } from '../electron/agent/loop.js';
import type { ModelRequest } from '../electron/agent/model.js';
import { RunManager, type RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider, type Script } from '../electron/agent/scripted.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { TaskFindings } from '../electron/agent/task-findings.js';
import { ToolExecutionFacts } from '../electron/agent/tool-execution.js';
import type { CommitReceipt } from '../electron/agent/tool-receipts.js';
import { DocumentOccupancy } from '../electron/document-occupancy.js';
import { renderDocument } from '../electron/documents.js';
import { feedbackOf } from '../electron/feedback.js';
import { Journal } from '../electron/journal.js';
import { WritingGuideStore } from '../electron/writing-guide-store.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { DocRef, Fields, InvalidReference } from '../shared/contracts.js';
import type { FeedbackMessage } from '../shared/feedback.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

type Batch = {
  results: (DocRef & {
    status: string;
    reason?: string;
    error?: string;
    invalidReferences?: InvalidReference[];
  })[];
  committed: (DocRef & { revision: string })[];
  pending: DocRef[];
};

const source = '[档案](<https://harbor.example/record>)';
const clue = {
  type: 'clue',
  id: 'reading',
  action: 'create',
  fields: { title: '交接误测' },
  body: '## 可见线索\n两份读数不符。' + source + '\n\n## 回收真相\n揭示事实：交班记录有误。',
} as const;
const gauge = {
  type: 'subject',
  id: 'gauge',
  action: 'create',
  fields: { name: '测深尺', kind: 'item' },
  body: '北堤测深。' + source,
} as const;
const station = {
  type: 'subject',
  id: 'station',
  action: 'create',
  fields: { name: '灯塔', kind: 'scene' },
  body: '警示灯两短一长。' + source,
} as const;
const linked = { ...clue, fields: { ...clue.fields, subjectIds: [gauge.id] } };

async function fixture(t: TestContext, findings?: TaskFindings) {
  const root = await mkdtemp(join(tmpdir(), 'fw-material-write-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const occupancy = new DocumentOccupancy();
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library'), occupancy });
  await workspace.init();
  const { id } = await workspace.createBook({ title: '值班册', summary: '测试资料。' });
  const trace = collectDiagnostics();
  const commits: CommitReceipt[] = [];
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}), trace.report);
  await runs.init();
  const session = await runs.create({ cwd: workspace.bookRoot(id), bookId: id }, 'Test');
  const actual = bookApplyChangesTool(workspace, id, findings);
  const tool: typeof actual = {
    ...actual,
    async execute(args, ctx) {
      const execution = ctx.execution ?? new ToolExecutionFacts();
      try {
        return await actual.execute(args, { ...ctx, execution });
      } finally {
        for (const { fact } of execution.commits())
          commits.push({ ...fact.document, operation: fact.operation, revision: fact.revision });
      }
    },
  };
  const guides = new WritingGuideStore('skills', root);
  const catalog = new SkillCatalog('skills', guides);
  const run = async (work: (ctx: RunContext) => Promise<void>) => {
    runs.start(session.id, 'Save materials', work);
    await runs.wait(session.id);
    const result = runs.get(session.id).run;
    assert.equal(result?.status, 'completed', result?.error ?? 'Expected completed Run');
  };
  const save = async (operations: unknown[]) => {
    let value: unknown;
    let reason: string | undefined;
    await run(async (ctx) => {
      try {
        value = await tool.execute({ operations }, ctx);
      } catch (error) {
        if (!(error instanceof ToolFailure)) throw error;
        reason = error.diagnosticReason;
        value = error.value;
      }
    });
    assert.ok(value);
    return { reason, ...(value as Batch) };
  };
  const read = (ref: DocRef) => workspace.readDocument(id, ref);
  const checkSaved = async ({ type, id, fields, body }: DocRef & { fields: Fields; body: string }) => {
    const doc = await read({ type, id });
    assert.deepEqual(doc.fields, { ...fields, id });
    assert.equal(doc.body, body);
    assert.equal(doc.revision, commits.find((c) => c.type === type && c.id === id)?.revision);
    return { type, id, revision: doc.revision };
  };
  const script = async (...steps: Script[]) => {
    const requests: ModelRequest[] = [];
    const turns: Script[] = [...steps, () => ({ role: 'assistant', text: 'Done', calls: [] })];
    const provider = new ScriptedProvider(
      turns.map((step) => (request) => {
        requests.push(request);
        return step(request);
      }),
    );
    await run(async (ctx) => {
      await runAgent(
        ctx,
        provider,
        'Fixture',
        [],
        'Save materials',
        [...catalog.tools(), tool],
        undefined,
        {
          bootstrap: [tool.name],
          continueWindows: true,
        },
      );
    });
    assert.equal(requests.length, steps.length + 1);
    return requests;
  };
  const events = (name: string) =>
    trace.rows.filter((row) => row.event === name).map((row) => row.fields);
  const history = () => readFile(join(runs.directory, session.id + '.jsonl'), 'utf8');
  return {
    id,
    occupancy,
    session,
    tool,
    trace,
    commits,
    run,
    save,
    checkSaved,
    read,
    script,
    events,
    guides,
    history,
  };
}

for (const materials of [[clue], [gauge, station, clue]]) {
  test(`first material write saves an unscheduled clue with ${materials.length - 1} subjects`, async (t) => {
    const f = await fixture(t);
    const batch = await f.save(materials);
    assert.equal(batch.reason, undefined);
    assert.deepEqual(batch.pending, []);
    const saved = await Promise.all(materials.map(f.checkSaved));
    assert.deepEqual(batch.committed, saved);
    assert.deepEqual(
      batch.results,
      saved.map((doc) => ({ ...doc, status: 'committed' })),
    );
    assert.deepEqual(
      f.commits,
      saved.map((doc) => ({ ...doc, operation: 'write' })),
    );
  });
}

function call(operations: unknown[], id = 'save') {
  return {
    role: 'assistant' as const,
    text: '',
    calls: [{ id, name: 'book_apply_changes', args: JSON.stringify({ operations }) }],
  };
}
function lastResult(request: ModelRequest) {
  const row = request.history.at(-1);
  assert.ok(row?.role === 'tool');
  return row.result;
}

const titleError = { id: 'documentFieldRequired', params: { field: 'clueTitle' } } as const;
const fieldCases: [typeof clue | typeof gauge, Fields, FeedbackMessage, RegExp][] = [
  [clue, { name: '交接误测' }, titleError, /fields\.title.*非空/u],
  [clue, {}, titleError, /fields\.title.*非空/u],
  [clue, { title: '   ' }, titleError, /fields\.title.*非空/u],
  [
    gauge,
    { title: gauge.fields.name, kind: 'item' },
    { id: 'documentFieldRequired', params: { field: 'subjectName' } },
    /fields\.name.*非空/u,
  ],
  [
    gauge,
    { name: gauge.fields.name },
    { id: 'documentSubjectKindInvalid' },
    /fields\.kind.*character.*item.*scene/u,
  ],
  [
    clue,
    { ...clue.fields, subjectIds: ['invalid/id'] },
    { id: 'documentFieldIdList', params: { field: 'relatedSubjects' } },
    /fields\.subjectIds.*主体 ID/u,
  ],
  [
    clue,
    { ...clue.fields, setupBeatId: 'invalid/id' },
    { id: 'documentInvalidLink', params: { name: 'setupBeatId' } },
    /fields\.setupBeatId.*情节点 ID/u,
  ],
  [
    clue,
    { ...clue.fields, payoffChapterId: 'invalid/id' },
    { id: 'documentInvalidLink', params: { name: 'payoffChapterId' } },
    /fields\.payoffChapterId.*章节 ID/u,
  ],
  [
    clue,
    { ...clue.fields, setupChapterId: 'chapter', setupBeatId: 'beat' },
    { id: 'documentCluePlacementConflict' },
    /fields\.setupChapterId.*fields\.setupBeatId.*二选一/u,
  ],
  [
    clue,
    { ...clue.fields, payoffChapterId: 'chapter', payoffBeatId: 'beat' },
    { id: 'documentCluePlacementConflict' },
    /fields\.payoffChapterId.*fields\.payoffBeatId.*二选一/u,
  ],
];

test('material validation reports distinct document errors under the same input_validation category', async (t) => {
  for (const [op, fields, expected, hint] of fieldCases) {
    const f = await fixture(t);
    assert.throws(
      () => renderDocument(op, fields, op.body),
      (error: unknown) => {
        assert.deepEqual(feedbackOf(error), expected);
        return true;
      },
    );
    const batch = await f.save([{ ...op, fields }]);
    assert.equal(batch.reason, 'input_validation');
    assert.equal(batch.results[0].reason, 'input_validation');
    assert.equal(batch.results[0].status, 'failed');
    const message = batch.results[0].error ?? '';
    assert.match(message, hint);
    assert.ok(message.length <= 600);
    assert.doesNotMatch(message, /invalid\/id|交接误测|测深尺|harbor\.example/u);
    assert.deepEqual(batch.committed, []);
    assert.deepEqual(batch.pending, [{ type: op.type, id: op.id }]);
    await assert.rejects(f.read(op), { code: 'ENOENT' });
    assert.deepEqual(f.commits, []);
    if (expected.id === 'documentFieldRequired' || expected.id === 'documentSubjectKindInvalid') {
      const repaired = await f.save([op]);
      assert.equal(repaired.results[0].status, 'committed');
      await f.checkSaved(op);
    }
  }
});

test('schema rejection, invalid clue fields and missing references are different execution paths', async (t) => {
  const f = await fixture(t);
  const [, rejected, invalid, missing] = await f.script(
    () => call([{ type: 'clue', id: clue.id, fields: clue.fields }], 'incomplete'),
    () => call([{ ...clue, fields: { name: clue.fields.title } }], 'wrong-field'),
    () => call([linked], 'missing-subject'),
  );
  assert.equal(lastResult(rejected).ok, false);
  assert.equal(lastResult(rejected).value, undefined);
  assert.deepEqual(
    f.events('tool.rejected').map((x) => x.reason),
    ['invalid_arguments'],
  );
  assert.equal(f.events('tool.started').length, 2);
  assert.equal(lastResult(invalid).reason, 'input_validation');
  assert.equal(lastResult(missing).reason, 'invalid_references');
  const failed = (lastResult(missing).value as Batch).results[0];
  assert.equal(failed.invalidReferences?.[0].field, 'subjectIds');
  assert.deepEqual(failed.invalidReferences?.[0].target, { type: 'subject', id: gauge.id });
  assert.deepEqual(f.commits, []);
  await assert.rejects(f.read(clue), { code: 'ENOENT' });
});

test('a rejected clue candidate sends feedback, not item receipts, after two real commits', async (t) => {
  const f = await fixture(t);
  const joint = { ...clue, fields: { ...clue.fields, subjectIds: [gauge.id, station.id] } };
  const [, issuing, retry, final] = await f.script(
    () => call([gauge, station], 'cards'),
    (request) => {
      const { committed, pending } = lastResult(request).value as Batch;
      assert.deepEqual(
        committed.map((doc) => doc.id),
        [gauge.id, station.id],
      );
      assert.deepEqual(pending, []);
      return call(
        [{ type: joint.type, id: joint.id, fields: joint.fields, body: joint.body }],
        'incomplete',
      );
    },
    async (request) => {
      const feedback = lastResult(request);
      assert.equal(feedback.ok, false);
      assert.ok(feedback.error);
      assert.equal(feedback.value, undefined);
      await assert.rejects(f.read(joint), { code: 'ENOENT' });
      return call([joint], 'fixed');
    },
  );
  const rejected = f.events('tool.rejected');
  assert.equal(rejected.length, 1);
  const [{ callId, spanId, reason }] = rejected;
  assert.equal(spanId, issuing.spanId);
  assert.equal(reason, 'invalid_arguments');
  assert.ok(!f.events('tool.started').some((x) => x.callId === callId));
  assert.ok(f.events('tool.result_sent').some((x) => x.callId === callId && x.spanId === retry.spanId));
  assert.deepEqual(
    (lastResult(final).value as Batch).results.map((item) => item.id),
    [joint.id],
  );
  assert.deepEqual(
    f.commits.map((item) => item.id),
    [gauge.id, station.id, joint.id],
  );
  for (const op of [gauge, station, joint]) await f.checkSaved(op);
});

test('a linked clue can use a committed subject in the same or a previous call but not a later item', async (t) => {
  for (const order of ['forward', 'separate', 'reverse']) {
    const f = await fixture(t);
    if (order === 'separate') assert.equal((await f.save([gauge])).results[0].status, 'committed');
    const ops =
      order === 'separate'
        ? [linked, station]
        : order === 'forward'
          ? [gauge, linked, station]
          : [linked, gauge, station];
    const batch = await f.save(ops);
    const reverse = order === 'reverse';
    assert.equal(batch.reason, reverse ? 'partial_write' : undefined);
    assert.deepEqual(
      batch.results.map((r) => [r.id, r.reason ?? r.status]),
      ops.map((op) => [op.id, reverse && op === linked ? 'invalid_references' : 'committed']),
    );
    assert.deepEqual(batch.pending, reverse ? [{ type: clue.type, id: clue.id }] : []);
    const expected = reverse ? [gauge, station] : [gauge, linked, station];
    assert.deepEqual(
      f.commits.map((c) => c.id),
      expected.map((op) => op.id),
    );
    for (const op of expected) await f.checkSaved(op);
    if (reverse) await assert.rejects(f.read(clue), { code: 'ENOENT' });
  }
});

test('conflicting endpoints and missing links stay pending until valid references are supplied', async (t) => {
  const f = await fixture(t);
  const conflict = {
    ...clue,
    fields: { ...clue.fields, setupBeatId: 'beat', setupChapterId: 'chapter' },
  };
  const related = { ...linked, id: 'other' };
  const batch = await f.save([conflict, related]);
  assert.deepEqual(
    batch.results.map((x) => x.reason),
    ['input_validation', 'invalid_references'],
  );
  assert.match(batch.results[0].error!, /fields\.setupBeatId/u);
  assert.equal(batch.results[1].invalidReferences?.[0].target.id, gauge.id);
  assert.deepEqual(f.commits, []);
  const { revision } = await f.read({ type: 'outline', id: 'outline' });
  const scheduled = {
    ...clue,
    fields: { ...clue.fields, setupChapterId: 'chapter', payoffBeatId: 'beat' },
  };
  const repaired = await f.save([
    gauge,
    { type: 'chapter', id: 'chapter', action: 'create', fields: { title: '交接' } },
    { type: 'outline', id: 'outline', action: 'update', revision, append: '<!-- beat:beat -->\n回收。' },
    scheduled,
    related,
  ]);
  assert.deepEqual(repaired.pending, []);
  await f.checkSaved(scheduled);
  await f.checkSaved(related);
});

test('the first dispatched definition can create an unscheduled clue without loading a Skill or guides', async (t) => {
  for (const withFindings of [false, true]) {
    const f = await fixture(t, withFindings ? new TaskFindings() : undefined);
    await f.guides.toggle(false);
    let example: (DocRef & { fields: Fields; body: string }) | undefined;
    const [first, next] = await f.script(({ tools }) => {
      const spec = tools.find((x) => x.name === 'book_apply_changes');
      assert.ok(spec);
      assert.match(spec.description, /主体.*fields\.name.*fields\.kind.*伏笔.*fields\.title/u);
      assert.match(spec.description, /章节或情节点二选一.*未定可省略/u);
      const { operations } = spec.schema.properties as {
        operations: { items: { required: string[]; properties: Record<string, unknown> } };
      };
      assert.deepEqual(operations.items.required, ['type', 'id', 'action']);
      assert.equal(Object.hasOwn(operations.items.properties, 'taskFindings'), withFindings);
      if (!withFindings) assert.doesNotMatch(spec.description, /read_task_report|taskFindings|子任务/u);
      const json = spec.description.split('\n').find((line) => line.startsWith('{'));
      assert.ok(json);
      [example] = JSON.parse(json).operations;
      return call(withFindings ? [gauge, station, example] : [example]);
    });
    assert.equal(lastResult(next).ok, true);
    assert.deepEqual(
      f.events('tool.started').map((x) => x.tool),
      ['book_apply_changes'],
    );
    assert.equal(f.events('skill.loaded').length, 0);
    assert.equal(f.events('writing.guide').length, 0);
    assert.equal(f.commits.length, withFindings ? 3 : 1);
    assert.ok(example?.fields.title && example.body);
    assert.equal(example.type, 'clue');
    await f.checkSaved(example);
    t.diagnostic(
      JSON.stringify({
        withFindings,
        firstEstimate: inputEstimate(first.system, first.history, first.tools),
      }),
    );
  }
});

test('the same missing title in an existing file is not a create parameter error', async (t) => {
  const f = await fixture(t);
  const path = join(f.session.cwd, 'foreshadowing', clue.id + '.md');
  const previous = '---\nname: legacy\n---\nExisting prose.';
  await writeFile(path, previous);
  const batch = await f.save([clue]);
  assert.equal(batch.reason, 'input_validation');
  assert.doesNotMatch(batch.results[0].error!, /fields\.title/u);
  assert.equal(await readFile(path, 'utf8'), previous);
  assert.deepEqual(f.commits, []);
});

test('creation hints do not repair, overwrite, or relabel protected documents', async (t) => {
  const f = await fixture(t);
  const release = f.occupancy.reserve(f.id, 'other', [clue]);
  try {
    const busy = await f.save([clue]);
    assert.equal(busy.reason, 'document_busy');
    assert.doesNotMatch(busy.results[0].error!, /fields\.title/u);
  } finally {
    release();
  }
  await f.run(async (ctx) => {
    await assert.rejects(
      f.tool.execute({ operations: [clue] }, { ...ctx, signal: AbortSignal.abort() }),
      { name: 'AbortError' },
    );
  });
  assert.deepEqual(f.commits, []);
  const fields = { ...clue.fields, name: 'not a title' };
  const created = await f.save([{ ...clue, fields }]);
  const { revision } = created.committed[0];
  const batch = await f.save([
    { ...clue, fields: {} },
    { ...clue, action: 'update', revision: '0'.repeat(64), fields: { title: 'Another title' } },
    { ...clue, action: 'update', revision, fields: { title: ' ' } },
    { type: 'clue', id: clue.id, action: 'fill', revision, body: 'replacement' },
  ]);
  assert.deepEqual(
    batch.results.map((r) => r.reason ?? r.status),
    ['conflict', 'conflict', 'input_validation', 'unchanged'],
  );
  assert.doesNotMatch(JSON.stringify(batch), /fields\.title/u);
  assert.deepEqual(batch.committed, []);
  assert.equal(batch.pending.length, 3);
  assert.equal(f.commits.length, 1);
  const saved = await f.read(clue);
  assert.equal(saved.revision, revision);
  assert.deepEqual(saved.fields, { ...fields, id: clue.id });
  assert.equal(saved.body, clue.body);
});

test('the failure hint reaches the agent, not diagnostics or persistent receipts', async (t) => {
  const f = await fixture(t);
  const [, received] = await f.script(() =>
    call([{ ...clue, fields: { name: 'PRIVATE_NAME' }, body: 'PRIVATE_BODY' }]),
  );
  const result = lastResult(received);
  assert.equal(result.reason, 'input_validation');
  const batch = result.value as Batch;
  assert.match(batch.results[0].error!, /fields\.title/u);
  assert.doesNotMatch(JSON.stringify(batch), /PRIVATE_/u);
  assert.deepEqual(f.trace.rejected, []);
  const persisted = await f.history();
  assert.match(persisted, /"toolReceipt"/u);
  assert.doesNotMatch(JSON.stringify(f.trace.rows) + persisted, /PRIVATE_|fields\.title|伏笔名称必须/u);
});

test('the next parent turn can repair just the failed clue and retain both independent commits', async (t) => {
  const f = await fixture(t, new TaskFindings());
  const wrong = {
    ...linked,
    fields: { name: linked.fields.title, subjectIds: linked.fields.subjectIds },
  };
  const [first, repair, final] = await f.script(
    () => call([gauge, wrong, station]),
    async (request) => {
      const result = lastResult(request);
      assert.equal(result.ok, false);
      assert.equal(result.reason, 'partial_write');
      const { results, pending, committed } = result.value as Batch;
      assert.deepEqual(
        results.map((x) => [x.id, x.status]),
        [
          [gauge.id, 'committed'],
          [clue.id, 'failed'],
          [station.id, 'committed'],
        ],
      );
      assert.equal(results[1].reason, 'input_validation');
      assert.match(results[1].error!, /fields\.title/u);
      assert.deepEqual(pending, [{ type: clue.type, id: clue.id }]);
      assert.deepEqual(
        committed.map((x) => x.id),
        [gauge.id, station.id],
      );
      for (const item of committed) assert.equal((await f.read(item)).revision, item.revision);
      await assert.rejects(f.read(clue), { code: 'ENOENT' });
      return call([{ ...linked, ...pending[0] }], 'repair');
    },
  );
  const repaired = lastResult(final);
  assert.equal(repaired.ok, true);
  const before = lastResult(repair).value as Batch;
  const after = repaired.value as Batch;
  assert.deepEqual(after.pending, []);
  assert.deepEqual(
    after.committed.map((x) => x.id),
    [clue.id],
  );
  assert.deepEqual(
    f.events('tool.started').map((x) => x.spanId),
    [first.spanId, repair.spanId],
  );
  assert.deepEqual(
    f.events('tool.result_sent').map((x) => x.spanId),
    [repair.spanId, final.spanId],
  );
  const saved = [...before.committed, ...after.committed];
  assert.deepEqual(
    f.commits,
    saved.map((doc) => ({ ...doc, operation: 'write' })),
  );
  for (const op of [gauge, station, linked]) await f.checkSaved(op);
});

test('a committed sibling survives even when the partial result cannot reach another request', async (t) => {
  const f = await fixture(t);
  const provider = Object.assign(
    new ScriptedProvider([() => call([gauge, { ...clue, fields: {}, body: '测试'.repeat(2000) }])]),
    { inputTokenBudget: 4096 },
  );
  await f.run((ctx) =>
    assert.rejects(runAgent(ctx, provider, 'Fixture', [], 'Save materials', [f.tool]), {
      diagnosticReason: 'context_limit',
    }),
  );
  assert.equal(f.events('tool.finished')[0].reason, 'partial_write');
  assert.equal(f.events('tool.result_sent').length, 0);
  assert.equal(f.events('tool.result_omitted').length, 1);
  assert.equal(f.commits.length, 1);
  await f.checkSaved(gauge);
  await assert.rejects(f.read(clue), { code: 'ENOENT' });
});
