import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { fitTaskUpdates } from '../electron/agent/task-context.js';
import { tokens } from '../electron/agent/context-budget.js';
import { FileTools } from '../electron/agent/files.js';
import { runAgent } from '../electron/agent/loop.js';
import type { ModelProvider } from '../electron/agent/model.js';
import { RunTasks } from '../electron/agent/run-tasks.js';
import type { RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { webResearchTools } from '../electron/agent/web-research.js';
import { TaskFindings } from '../electron/agent/task-findings.js';
import {
  fitPlanningFindings,
  isPlanningFindingsPage,
  PlanningResearch,
  readPlanningResearch,
} from '../electron/agent/task-planning.js';
import { taskReadTools } from '../electron/agent/task-read-tools.js';
import { projectReadResult } from '../electron/agent/tool-context.js';
import { projectTaskReports, type TaskWaitResult } from '../electron/agent/task-result.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import { validateDiagnostic } from '../electron/diagnostics/contract.js';
import { WorkspaceService } from '../electron/workspace.js';
import { diagnosticScope, type DiagnosticFields } from '../shared/diagnostics.js';

const rootUrl = 'https://example.test';
const final = rootUrl + '/official-first';
const citation = '[Official source](<' + final + '>)';
const original = 'PRIVATE_EXCERPT: The council meets under the eastern arch.';
const surplus = 'PRIVATE_SURPLUS: This sentence is not part of the finding.';
const originalB = 'The illustrated edition shows that the rule applies at dawn.';
const savedClaim = 'PRIVATE_SAVED: 东门拱廊是议会的会址。';
const scope = {
  question: 'Where and when does the council meet?',
  use: 'outline: council scene',
  sourceScope: 'official archive, illustrated edition',
  officialHosts: ['example.test'],
  required: [
    { key: 'place', need: 'location' },
    { key: 'time', need: 'when' },
  ],
};
const a = {
  point: 'place',
  claim: 'The council uses the eastern arch',
  version: 'illustrated',
  applicability: 'direct',
  url: final,
  excerpt: original,
};
const b = {
  point: 'time',
  claim: 'The rule applies at dawn',
  version: 'illustrated',
  applicability: 'direct',
  url: rootUrl + '/second',
  excerpt: originalB,
};
const summary = { summary: 'planning fixture summary', references: [], unresolved: [] };
const ref = { type: 'outline', id: 'outline' } as const;
const response = (url: string, text: string, status = 200) => {
  const res = new Response(text, { status, headers: { 'content-type': 'text/plain' } });
  Object.defineProperty(res, 'url', { value: url });
  return res;
};
const call = (id: string, name: string, args: object) => ({ id, name, args: JSON.stringify(args) });
const reply = (...calls: ReturnType<typeof call>[]) => ({ role: 'assistant' as const, text: '', calls });
const events = () => {
  const rows: { event: string; fields?: DiagnosticFields }[] = [];
  return {
    rows,
    diagnostic: (event: string, fields?: DiagnosticFields) => rows.push({ event, fields }),
  };
};

test('planning answers bind to the exact dispatched fragment, not a URL or a projected gap', () => {
  assert.throws(() =>
    readPlanningResearch({ ...scope, required: [...scope.required, scope.required[0]] }),
  );
  const research = new PlanningResearch(scope);
  research.observeWeb({ ok: true, value: { url: final, citation, projection: 'reference' } });
  assert.deepEqual(research.accept({ answers: [a] }, 'progress').unmatched, ['place']);
  research.observeWeb({
    ok: true,
    value: { url: final, citation, projection: 'excerpt', text: original + '\n[…]\n' + surplus },
  });
  assert.deepEqual(
    research.accept({ answers: [{ ...a, excerpt: original + '\n[…]\n' + surplus }] }, 'progress')
      .unmatched,
    ['place'],
  );
  assert.deepEqual(
    research.accept({ answers: [{ ...a, excerpt: 'An invented source claim.' }] }, 'progress').unmatched,
    ['place'],
  );
  const progress = research.accept({ answers: [{ ...a, url: final + '#anchor' }] }, 'progress');
  assert.deepEqual(progress.pending, ['time']);
  assert.equal(progress.added[0].excerpt, original);
  assert.equal(progress.added[0].url, final);
  assert.equal(progress.added[0].citation, citation);
  assert.equal(research.accept({ answers: [a] }, 'progress').changed, false);
  const stopped = research.accept(
    { answers: [a], unverified: [{ point: 'time', reason: 'Official search failed' }] },
    'progress',
  );
  assert.equal(stopped.status, 'partial');
  assert.deepEqual(stopped.unverified, [{ point: 'time', reason: 'Official search failed' }]);
  research.releaseSourceText();
  assert.deepEqual(research.select(progress.added[0].findingId), progress.added);
  assert.equal(research.count(), 1);
});

const singlePoint = { ...scope, required: [scope.required[0]] };
const gap = 'PRIVATE_GAP: which edition records the condition?';

test('a single open point can publish evidence before the child declares the answer', () => {
  const task = new PlanningResearch(singlePoint);
  task.observeWeb({ ok: true, value: { url: final, text: original, citation } });
  const progress = task.accept({ evidence: [a], gap }, 'progress');
  assert.equal(progress.status, 'progress');
  assert.deepEqual(progress.pending, ['place']);
  assert.equal(progress.added.length, 1);
  assert.equal(progress.added[0].excerpt, original);
  const { findingId } = progress.added[0];
  const done = task.accept({ answers: [{ point: 'place', findingId }] }, 'progress');
  assert.equal(done.status, 'completed');
  assert.equal(done.added.length, 0);
  assert.equal(task.count(), 1);
});

test('a prior qualified finding cannot complete a conflicting answer', () => {
  const task = new PlanningResearch(singlePoint);
  const page = task.sources.prepare({ url: final, text: original, citation }) as { sourceId: string };
  task.observeWeb({ ok: true, value: page });
  const item = {
    point: a.point,
    sourceId: page.sourceId,
    paragraph: 1,
    claim: a.claim,
    version: a.version,
    applicability: 'direct',
  };
  const first = task.accept({ evidence: [item] }, 'progress');
  const id = { point: item.point, findingId: first.added[0].findingId };
  for (const applicability of ['wrong_version', 'background', 'secondary', 'unknown']) {
    for (const answer of [
      { ...item, applicability },
      { ...id, applicability },
    ]) {
      const result = task.accept({ answers: [answer] }, 'progress');
      assert.equal(result.status, 'progress', applicability);
      assert.deepEqual(result.pending, [item.point]);
      assert.equal(result.counts.answeredCount, 0);
      assert.equal(result.changed, false);
    }
  }
  assert.equal(
    task.accept({ answers: [{ ...item, applicability: undefined }] }, 'progress').status,
    'progress',
  );
  assert.equal(task.select(id.findingId)[0].applicability, 'direct');
  assert.equal(task.accept({ answers: [id] }, 'progress').status, 'completed');
  assert.equal(task.findingCount(), 1);
});

test('one snapshot can support two claims without counting alternate locators as new sources', () => {
  for (const legacyFirst of [true, false]) {
    const task = new PlanningResearch(singlePoint);
    const page = task.sources.prepare({ url: final, text: original + ' ' + originalB, citation }) as {
      sourceId: string;
    };
    task.observeWeb({ ok: true, value: page });
    const numbered = {
      point: a.point,
      claim: a.claim,
      version: a.version,
      applicability: 'direct',
      sourceId: page.sourceId,
      paragraph: 1,
    };
    const [first, other] = legacyFirst ? [a, numbered] : [numbered, a];
    const one = task.accept({ evidence: [first] }, 'progress');
    const two = task.accept({ evidence: [{ ...numbered, claim: b.claim }] }, 'progress');
    assert.equal(task.findingCount(), 2);
    assert.notEqual(one.recorded[0].findingId, two.recorded[0].findingId);
    for (const result of [one, two])
      assert.deepEqual(task.select(result.recorded[0].findingId), result.added);
    const repeat = task.accept(
      { evidence: [other, { ...other, claim: '  The council   uses the eastern arch  ' }] },
      'progress',
    );
    assert.deepEqual(repeat.recorded, one.recorded);
    assert.equal(repeat.duplicates, 2);
    assert.equal(repeat.changed, false);
    assert.equal(task.count(), 1);
    assert.deepEqual(
      task.select().map((x) => x.claim),
      [a.claim, b.claim],
    );
  }
});

test('mixed report references describe their own finding, not the latest lead for that point', () => {
  const task = new PlanningResearch(singlePoint);
  task.observeWeb({ ok: true, value: { url: final, text: original + ' ' + originalB, citation } });
  const result = task.accept(
    {
      evidence: [
        a,
        { ...a, claim: b.claim, excerpt: originalB, applicability: 'background' },
        { ...a, claim: 'A secondary account', applicability: 'secondary' },
      ],
    },
    'progress',
  );
  const [direct, background, secondary] = result.added;
  assert.deepEqual(result.recorded, [
    {
      point: a.point,
      findingId: direct.findingId,
      sourceKind: 'target',
      applicability: 'direct',
      qualified: true,
    },
    {
      point: a.point,
      findingId: background.findingId,
      sourceKind: 'target',
      applicability: 'background',
      qualified: false,
    },
    {
      point: a.point,
      findingId: secondary.findingId,
      sourceKind: 'secondary',
      applicability: 'secondary',
      qualified: false,
    },
  ]);
  const { points, recentFindings } = task.preview([]).data;
  assert.equal(points[0].findingId, direct.findingId);
  assert.equal(points[0].lastSource, 'target');
  assert.equal(points[0].lastFit, 'direct');
  assert.deepEqual(recentFindings, [result.recorded[0]]);
  const forged = { ...result.recorded[0], findingId: secondary.findingId };
  assert.equal(task.accept({ answers: [forged] }, 'progress').status, 'progress');
  assert.equal(task.accept({ answers: [result.recorded[0]] }, 'progress').status, 'completed');
});

test('pending delivery preserves every distinct fact for the same point in order', () => {
  const task = new PlanningResearch(singlePoint);
  task.observeWeb({ ok: true, value: { url: final, text: original + ' ' + originalB, citation } });
  const two = { ...a, claim: b.claim, excerpt: originalB };
  const done = task.accept({ answers: [a, two, a] }, 'completed');
  assert.equal(done.added.length, 2);
  assert.deepEqual([...task.pendingFindings()], done.added);
});

test('a planning child can recover an omitted middle fragment locally without re-fetching', async () => {
  let fetches = 0;
  const page = ['x'.repeat(3250), original, 'y'.repeat(3250)].join('\n');
  const trace = events();
  const ctx = {
    id: randomUUID(),
    session: { cwd: '.', bookId: 'book' },
    signal: new AbortController().signal,
    diagnostic: trace.diagnostic,
  } as unknown as RunContext;
  const wires: string[] = [];
  let paragraph: number | undefined;
  const provider = new ScriptedProvider([
    ({ tools }) => {
      assert.ok(!tools.some(({ name }) => name === 'read_task_source'));
      return reply(call('fetch', 'web_fetch', { url: final }));
    },
    ({ history }) => {
      wires.push(JSON.stringify(history));
      const result = history.at(-1);
      assert.ok(result?.role === 'tool' && result.result.ok);
      const { paragraphs } = result.result.value as {
        paragraphs?: { paragraph: number; text: string }[];
      };
      paragraph = paragraphs?.find((p) => p.text.includes(original))?.paragraph;
      return reply(call('discover', 'tool_search', { query: 'read_task_source' }));
    },
    ({ history }) => {
      wires.push(JSON.stringify(history));
      return reply(call('index', 'read_task_source', {}));
    },
    ({ history }) => {
      const result = history.at(-1);
      assert.ok(result?.role === 'tool' && result.result.ok);
      const { sources } = result.result.value as { sources: { sourceId: string }[] };
      return reply(call('local', 'read_task_source', { sourceId: sources[0].sourceId, paragraph }));
    },
    ({ history }) => {
      wires.push(JSON.stringify(history.at(-1)));
      return reply(call('finish', 'task_report', { ...summary, status: 'completed', answers: [a] }));
    },
  ]);
  const child = createTaskTools(
    ctx,
    provider,
    webResearchTools(async () => {
      fetches++;
      return response(final, page);
    }),
  );
  try {
    const { taskId } = (await child.tools
      .find((t) => t.name === 'start_task')!
      .execute(
        { brief: 'Locate a fact', deliverable: 'One fact', planningResearch: singlePoint },
        ctx,
      )) as { taskId: string };
    const result = (await child.tools
      .find((t) => t.name === 'wait_tasks')!
      .execute({ taskIds: [taskId], waitMs: 2000 }, ctx)) as { tasks: { status: string }[] };
    assert.match(wires[0], /PRIVATE_EXCERPT/u);
    assert.match(wires[0], /"distinctSources":1/u);
    assert.equal(wires[1].match(/"investigation":/gu)?.length, 1, 'the previous hint is not replayed');
    assert.equal(
      trace.rows.filter((r) => r.event === 'loop.round.started' && r.fields?.lane === 'task').length,
      5,
    );
    assert.doesNotMatch(wires[1], /PRIVATE_EXCERPT/u);
    assert.ok(paragraph, 'the dispatched middle needs a stable locator');
    assert.equal(fetches, 1);
    assert.equal(result.tasks[0].status, 'completed');
    assert.match(wires[2], /PRIVATE_EXCERPT/u);
    assert.equal(trace.rows.filter((r) => r.event === 'web.source_dispatched').length, 1);
  } finally {
    await child.close();
  }
});

test('source locators only expose the delivered version and continuous ranges to the same task', async () => {
  const task = new PlanningResearch(singlePoint);
  const sibling = new PlanningResearch(singlePoint);
  const page = { url: final, text: 'a'.repeat(440) + 'b'.repeat(440) + 'c'.repeat(440), citation };
  const prepared = task.sources.prepare(page) as { sourceId: string };
  const { sourceId } = prepared;
  assert.equal(task.sources.read(sourceId), undefined);
  const project = (budget: number) =>
    projectReadResult('web_fetch', { ok: true, value: prepared }, budget)!.value;
  task.observeWeb({ ok: true, value: project(0) });
  assert.equal(task.sources.read(sourceId), undefined);
  task.observeWeb({ ok: true, value: project(500) });
  assert.equal(task.sources.resolve(sourceId, 1)?.excerpt, 'a'.repeat(440));
  assert.equal(task.sources.resolve(sourceId, 2), undefined);
  assert.equal(task.sources.resolve(sourceId, 3)?.excerpt, 'c'.repeat(440));
  assert.equal(task.sources.match(final, 'aaaacccc'), undefined);
  assert.equal(task.sources.match(final, 'aaaabbbb'), undefined);
  assert.equal(task.sources.read(sourceId, 2), undefined);
  const other = sibling.sources.prepare(page) as { sourceId: string };
  sibling.observeWeb({ ok: true, value: other });
  assert.notEqual(other.sourceId, sourceId);
  assert.equal(sibling.sources.read(sourceId), undefined);
  const second = task.sources.prepare({ ...page, text: originalB }) as { sourceId: string };
  assert.notEqual(second.sourceId, sourceId);
  task.observeWeb({ ok: true, value: second });
  assert.equal(task.sources.resolve(sourceId, 1)?.excerpt, 'a'.repeat(440));
  assert.equal(task.sources.resolve(second.sourceId, 1)?.excerpt, originalB);
  assert.deepEqual(task.sources.prepare(page), prepared);
  const fragmentAlias = task.sources.prepare({ ...page, url: final + '#section' }) as {
    sourceId: string;
  };
  assert.equal(fragmentAlias.sourceId, sourceId);
  assert.equal(task.sources.read(undefined, undefined, 0, 1)?.nextOffset, 1);
  const aborted = AbortSignal.abort();
  await assert.rejects(
    task.sources.tool().execute({ sourceId }, { session: { cwd: '.' }, signal: aborted }),
    { name: 'AbortError' },
  );
  task.releaseSourceText();
  assert.equal(task.sources.read(sourceId), undefined);
});

test('one usable location survives mixed evidence, duplicate claims and partial closure', () => {
  const task = new PlanningResearch(singlePoint);
  const first = task.sources.prepare({ url: final, text: original, citation }) as { sourceId: string };
  const record = {
    point: 'place',
    claim: a.claim,
    version: a.version,
    applicability: a.applicability,
    sourceId: first.sourceId,
    paragraph: 1,
  };
  const before = task.accept({ evidence: [record] }, 'progress');
  assert.deepEqual(before.unmatched, ['place']);
  assert.equal(before.added.length, 0);
  assert.equal(task.count(), 0);
  task.observeWeb({ ok: true, value: first });
  const result = task.accept(
    {
      evidence: [
        { ...record, paragraph: 2 },
        record,
        { ...record, claim: a.claim.replaceAll(' ', '  ') },
      ],
      gap,
    },
    'progress',
  );
  assert.equal(result.status, 'progress');
  assert.deepEqual(result.pending, ['place']);
  assert.deepEqual(result.unmatched, ['place']);
  assert.equal(result.duplicates, 1);
  assert.equal(result.added.length, 1);
  assert.equal(result.gap, gap);
  const finding = result.added[0];
  assert.equal(finding.excerpt, original);
  assert.equal(finding.citation, citation);
  assert.equal(finding.url, final);
  assert.deepEqual(result.recorded, [
    {
      point: 'place',
      findingId: finding.findingId,
      sourceKind: 'target',
      applicability: 'direct',
      qualified: true,
    },
  ]);
  assert.equal(task.accept({ evidence: [record] }, 'progress').changed, false);
  const end = task.accept({}, 'partial');
  assert.equal(end.gap, gap);
  assert.equal(end.unverified.length, 1);
  assert.equal(task.count(), 1);
  task.releaseSourceText();
  assert.deepEqual(task.select(), result.added);
});

test('an answer must match its point and task; a direct locator can finish immediately', () => {
  const task = new PlanningResearch(scope);
  const sibling = new PlanningResearch(singlePoint);
  const page = task.sources.prepare({ url: final, text: original, citation }) as { sourceId: string };
  task.observeWeb({ ok: true, value: page });
  const item = {
    point: 'place',
    sourceId: page.sourceId,
    paragraph: 1,
    claim: a.claim,
    version: a.version,
    applicability: a.applicability,
  };
  const first = task.accept({ evidence: [item], gap }, 'progress');
  const [id] = first.recorded;
  const wrong = task.accept({ answers: [{ ...id, point: 'time' }] }, 'progress');
  assert.equal(wrong.counts.answeredCount, 0);
  assert.deepEqual(wrong.unmatched, ['time']);
  assert.equal(sibling.accept({ answers: [id] }, 'completed').status, 'partial');
  const exact = task.accept({ answers: [id] }, 'progress');
  assert.equal(exact.counts.answeredCount, 1);
  assert.equal(exact.changed, false);
  assert.deepEqual(exact.pending, ['time']);
  const page2 = task.sources.prepare({ url: final, text: originalB, citation }) as { sourceId: string };
  task.observeWeb({ ok: true, value: page2 });
  const done = task.accept(
    { answers: [{ ...item, sourceId: page2.sourceId, point: 'time', claim: b.claim }] },
    'progress',
  );
  assert.equal(done.status, 'completed');
  assert.equal(done.gap, undefined);
  assert.equal(done.added[0].excerpt, originalB);
  assert.equal(task.count(), 1, 'one URL cannot renew a window twice');
});

test('merged progress survives a child failure; a narrow wait confirms only its oldest whole finding', async () => {
  const trace = events();
  const ended = Promise.withResolvers<void>();
  const tasks = new RunTasks(
    new AbortController().signal,
    async (_, task) => {
      task.planning!.observeWeb({
        ok: true,
        value: { url: final, citation, text: original + ' ' + originalB },
      });
      for (const item of [a, { ...a, claim: b.claim, excerpt: originalB }, a])
        await task.report(summary, 'progress', undefined, { evidence: [item], gap });
      throw new Error('fixture child failed after delivery');
    },
    (event, fields) => {
      trace.diagnostic(event, fields);
      if (event === 'task.finished') ended.resolve();
    },
    true,
    new TaskFindings(),
  );
  try {
    const { taskId } = tasks.start({ brief: 'a', deliverable: 'fact', planningResearch: singlePoint });
    await ended.promise;
    assert.equal(
      trace.rows.filter((r) => r.event === 'task.summary_ready' && r.fields?.kind === 'progress').length,
      2,
    );
    const wait = await tasks.wait([taskId], 0);
    const row = wait.tasks[0];
    assert.equal(row.status, 'partial');
    assert.equal(row.findingCount, 2);
    const entries = row.report!.findings!;
    assert.deepEqual(
      entries.map((x) => x.excerpt),
      [original, originalB],
    );
    const onlyIndex = projectTaskReports(wait, 0, new Set()).value;
    tasks.observeDispatch(onlyIndex, trace.diagnostic);
    assert.equal(tasks.pendingUpdates().length, 1);
    const amount = tokens(JSON.stringify({ ...row.report, findings: entries.slice(0, 1) }));
    const narrow = projectTaskReports(wait, amount, new Set()).value;
    assert.deepEqual(narrow.tasks[0].report?.findings, [entries[0]]);
    const dispatched = () => trace.rows.filter((x) => x.event === 'task.finding_dispatch');
    assert.equal(dispatched().length, 0);
    tasks.observeDispatch(JSON.parse(JSON.stringify(narrow)), trace.diagnostic);
    assert.equal(dispatched().length, 1);
    assert.equal((await tasks.wait([taskId], 0)).tasks[0].delivery, 'deferred');
    assert.equal(tasks.pendingUpdates().length, 0);
    const remaining = tasks.readFindings(taskId, 0, 2048, entries[1].findingId)!;
    assert.deepEqual(remaining.entries, [entries[1]]);
    tasks.observeFindingDispatch(
      taskId,
      JSON.parse(JSON.stringify(remaining.entries)),
      trace.diagnostic,
      'read',
    );
    tasks.observeFindingDispatch(taskId, entries, trace.diagnostic, 'read');
    assert.equal(dispatched().length, 2);
    assert.equal((await tasks.wait([taskId], 0)).tasks[0].delivery, 'sent');
  } finally {
    await tasks.close();
  }
});

test('planning feedback distinguishes repeated dispatch, failed search, and a usable fact without new model turns', async () => {
  const task = new PlanningResearch(singlePoint);
  const value = task.sources.prepare({ url: final, citation, text: original });
  const read = { tool: 'web_fetch', result: { ok: true, value } };
  const failed = { tool: 'web_search', result: { ok: false, reason: 'http_error' } };
  const missed = task.preview([read]);
  assert.equal(missed.data.distinctSources, 1);
  assert.equal(task.preview([]).data.distinctSources, 0, 'preparing a cancelled request cannot count');
  const control = task.preview([failed, failed]);
  assert.match(control.data.hint, /优先回看/u);
  control.commit();
  const batch = task.preview([read, read, read]);
  assert.equal(batch.data.distinctSources, 1);
  assert.deepEqual(batch.data.recent, ['searchHttpError', 'searchHttpError', 'new', 'repeat', 'repeat']);
  batch.commit();
  assert.equal(task.count(), 0);
  assert.equal(task.preview([]).data.savedFindings, 0);
  task.observeWeb(read.result);
  const saved = task.accept({ evidence: [a], gap }, 'progress');
  assert.equal(saved.added.length, 1);
  const progress = task.preview([{ tool: 'read_task_source', result: { ok: true, value } }]).data;
  assert.equal(progress.savedFindings, 1);
  assert.deepEqual(progress.recentFindings, saved.recorded);
  assert.equal(progress.gap, gap);
  assert.deepEqual(progress.pending, ['place']);
  assert.deepEqual(progress.recent, batch.data.recent);
  assert.equal(task.count(), 1);
});

test('parent cancellation drops private source snapshots and makes previous task handles unavailable', async () => {
  const loaded = Promise.withResolvers<PlanningResearch>();
  const trace = events();
  const tasks = new RunTasks(
    new AbortController().signal,
    async (_, task) => {
      const planning = task.planning!;
      planning.observeWeb({
        ok: true,
        value: planning.sources.prepare({ url: final, citation, text: original }),
      });
      loaded.resolve(planning);
      await new Promise<void>((resolve) =>
        task.signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    },
    trace.diagnostic,
    true,
  );
  const { taskId } = tasks.start({ brief: 'a', deliverable: 'fact', planningResearch: singlePoint });
  const state = await loaded.promise;
  const index = state.sources.read();
  assert.ok(index?.kind === 'planning-index');
  const id = index.sources[0].sourceId;
  assert.equal(state.sources.resolve(id, 1)?.excerpt, original);
  await tasks.close();
  assert.equal(state.sources.read(id), undefined);
  assert.equal(tasks.readFindings(taskId, 0, 2048), undefined);
  assert.deepEqual(tasks.pendingUpdates(), []);
  assert.ok(trace.rows.some((x) => x.event === 'task.finished' && x.fields?.taskStatus === 'cancelled'));
  assert.equal(JSON.stringify(trace.rows).includes(id), false);
});

test('only an actually dispatched evidence item enables finding-ID attribution; reads and versions stay scoped', async () => {
  const findings = new TaskFindings();
  const trace = events();
  const id = randomUUID();
  const report = diagnosticScope(trace.diagnostic, {
    runId: id,
    spanId: randomUUID(),
    callId: randomUUID(),
  });
  const tasks = new RunTasks(
    new AbortController().signal,
    async (_, task) => {
      task.planning!.observeWeb({ ok: true, value: { url: final, text: original, citation } });
      await task.report(summary, 'progress', undefined, { answers: [a] });
      await task.report({ ...summary, summary: 'last report ' + '很长的说明'.repeat(210) }, 'partial');
    },
    report,
    true,
    findings,
  );
  try {
    const { taskId } = tasks.start(
      { brief: 'one task', deliverable: 'one finding', planningResearch: scope },
      report,
    );
    while ((await tasks.wait([taskId], 0)).runningIds.length)
      await new Promise((resolve) => setImmediate(resolve));
    const status = await tasks.wait([taskId], 0);
    assert.equal(status.tasks[0].status, 'partial');
    assert.match(status.tasks[0].report!.summary, /^last report/u);
    assert.ok(status.tasks[0].report!.summary.length < 300);
    assert.ok(status.tasks[0].report?.findings?.length);
    const detail = await tasks.readReport(taskId, 0, 2048, new AbortController().signal);
    assert.match(detail?.text ?? '', /很长的说明/u);
    const onlyIndex = projectTaskReports(status, 0, new Set()).value;
    assert.equal(onlyIndex.tasks[0].findingCount, 1);
    assert.equal(onlyIndex.tasks[0].report, undefined);
    tasks.observeDispatch(onlyIndex, report);
    assert.ok(tasks.canSend(status.tasks[0]));
    const actual = tasks.readFindings(taskId, 0, 2048, undefined, 'place')!;
    const findingId = actual.entries[0].findingId;
    assert.equal(tasks.readFindings(randomUUID(), 0, 2048, findingId), undefined);
    assert.equal(tasks.readFindings(taskId, 0, 2048, findingId, 'time')?.entries.length, 0);
    const projection = fitPlanningFindings(actual, 0).value;
    assert.equal(projection.nextFinding?.findingId, findingId);
    assert.equal(projection.nextOffset, 0);
    assert.equal(projection.entries.length, 0);
    tasks.observeFindingDispatch(taskId, projection.entries, report, 'read');
    const body = savedClaim + ' ' + citation;
    const revision = 'a'.repeat(64);
    const credit = () => trace.rows.filter((e) => e.event === 'task.finding_committed');
    const tag = [{ findingId, quote: savedClaim }];
    findings.observeCommit(ref, revision, '', body, tag, report);
    assert.equal(credit().length, 0);
    const [parsed] = JSON.parse(JSON.stringify(actual.entries)) as typeof actual.entries;
    tasks.observeFindingDispatch(taskId, [{ ...parsed, excerpt: '' }], report, 'read');
    assert.equal(trace.rows.filter((e) => e.event === 'task.finding_dispatch').length, 0);
    tasks.observeFindingDispatch(taskId, [parsed], report, 'read');
    tasks.observeFindingDispatch(taskId, actual.entries, report, 'read');
    assert.equal(trace.rows.filter((e) => e.event === 'task.finding_dispatch').length, 1);
    findings.observeCommit(ref, revision, '', body.replace(final, rootUrl), tag, report);
    assert.equal(credit().length, 0);
    findings.observeCommit(ref, revision, '', body, tag, report);
    assert.equal(credit().length, 1);
    assert.equal(credit()[0].fields?.findingId, findingId);
    findings.observeCommit(ref, 'b'.repeat(64), body, body + '\n\nOther plan.', undefined, report);
    assert.equal(credit().at(-1)?.fields?.revision, 'b'.repeat(64));
    findings.observeCommit(
      ref,
      'c'.repeat(64),
      body,
      'Replacement without the finding',
      undefined,
      report,
    );
    assert.equal(credit().length, 2);
    assert.doesNotMatch(
      JSON.stringify(trace.rows),
      /PRIVATE_|example\.test|illustrated|Official search/u,
    );
    const safe = trace.rows
      .filter(
        ({ event }) =>
          event === 'task.finding_ready' ||
          event === 'task.finding_dispatch' ||
          event === 'task.finding_committed',
      )
      .map((row) => validateDiagnostic('worker', row, new Uint8Array(32))?.fields.findingId);
    assert.equal(new Set(safe).size, 1);
    assert.match(String(safe[0]), /^[0-9a-f]{16}$/u);
  } finally {
    await tasks.close();
  }
});

test(
  'scoped children overlap the parent, stop in the last report, and an old finding reaches a real outline commit',
  { timeout: 8_000 },
  async (t) => {
    const libraryRoot = await mkdtemp(join(tmpdir(), 'fw-planning-research-'));
    const workspace = new WorkspaceService({ libraryRoot });
    const book = await workspace.createBook({ title: 'Outline fixture', summary: 'Research fixture' });
    const initial = await workspace.readDocument(book.id, ref);
    const runId = randomUUID();
    const ctrl = new AbortController();
    const trace = events();
    const ctx = {
      id: runId,
      signal: ctrl.signal,
      diagnostic: trace.diagnostic,
      session: { id: randomUUID(), cwd: libraryRoot, bookId: book.id },
      line: async () => {},
      text() {},
      progress() {},
      receipt: async () => {},
    } as unknown as RunContext;
    const peerStarted = Promise.withResolvers<void>();
    const parentStarted = Promise.withResolvers<void>();
    const firstReady = Promise.withResolvers<void>();
    const letFinish = Promise.withResolvers<void>();
    const release = () => {
      ctrl.abort();
      for (const barrier of [peerStarted, parentStarted, firstReady, letFinish]) barrier.resolve();
    };
    t.signal.addEventListener('abort', release, { once: true });
    const fetches: string[] = [];
    const reads = taskReadTools(
      workspace,
      new FileTools(workspace, libraryRoot),
      ctx.session,
      undefined,
      async (input) => {
        const url = String(input);
        fetches.push(url);
        if (url.endsWith('/first')) {
          await Promise.all([peerStarted.promise, parentStarted.promise]);
          return response(final, original + ' ' + surplus);
        }
        if (url.endsWith('/second')) {
          firstReady.resolve();
          await letFinish.promise;
          return response(url, originalB);
        }
        if (url.endsWith('/sign'))
          return response('https://en.wikipedia.org/sign', 'This is a readable community lead.');
        if (url.endsWith('/parent')) {
          parentStarted.resolve();
          await firstReady.promise;
          return response(url, 'Parent source for the independent planning point.');
        }
        if (url.includes('duckduckgo')) {
          peerStarted.resolve();
          await letFinish.promise;
          return response(url, 'Search is unavailable', 403);
        }
        assert.fail('A settled task must not issue an extra fetch');
      },
    );
    const phases = new Map<string, number>();
    let firstTask = '';
    let findingId = '';
    const report = (id: string, args: object, ...extra: ReturnType<typeof call>[]) =>
      reply(call(id, 'task_report', { ...summary, ...args }), ...extra);
    const provider: ModelProvider = {
      effort: 'default',
      async turn(request) {
        request.onDispatch?.(request.spanId!);
        const user = request.history.find((entry) => entry.role === 'user');
        assert.equal(user?.role, 'user');
        const label = request.system.includes('只读子任务') ? JSON.parse(user.text).brief : 'parent';
        const phase = phases.get(label) ?? 0;
        phases.set(label, phase + 1);
        const wire = JSON.stringify(request.history);
        if (label === 'A') {
          if (phase === 0) return reply(call('source-a', 'web_fetch', { url: rootUrl + '/first' }));
          if (phase === 1) return report('first-usable', { status: 'progress', answers: [a] });
          if (phase === 2) return reply(call('source-b', 'web_fetch', { url: b.url }));
          if (phase === 3)
            return report(
              'last-required',
              { status: 'progress', answers: [b] },
              call('overrun', 'web_fetch', { url: rootUrl + '/unnecessary' }),
            );
          assert.fail('No extra child request after all required points are answered');
        }
        if (label === 'B') {
          if (phase === 0)
            return reply(call('unavailable-search', 'web_search', { query: 'Official insignia' }));
          if (phase === 1) {
            assert.match(wire, /HTTP 403/u);
            return reply(call('read-sign', 'web_fetch', { url: rootUrl + '/sign' }));
          }
          if (phase === 2)
            return report('cannot-verify', {
              status: 'partial',
              answers: [
                {
                  ...b,
                  point: 'sign',
                  url: 'https://en.wikipedia.org/sign',
                  excerpt: 'This is a readable community lead.',
                },
              ],
              unverified: [{ point: 'sign', reason: 'Official search failed' }],
            });
          assert.fail('No extra child request after a partial result');
        }
        assert.doesNotMatch(wire, /PRIVATE_SURPLUS|"investigation":/u);
        if (phase === 0)
          return reply(
            call('start-A', 'start_task', {
              brief: 'A',
              deliverable: 'support scene',
              planningResearch: scope,
            }),
            call('start-B', 'start_task', {
              brief: 'B',
              deliverable: 'support card',
              planningResearch: {
                ...scope,
                question: 'Which insignia?',
                use: 'subject',
                required: [{ key: 'sign', need: 'appearance' }],
              },
            }),
            call('parent-reads', 'web_fetch', { url: rootUrl + '/parent' }),
          );
        if (phase === 1) {
          assert.match(wire, /PRIVATE_EXCERPT/u);
          assert.equal(phases.get('B'), 1);
          const update = JSON.parse(user.text.split('\n').at(-1)!);
          firstTask = update.taskId;
          findingId = update.report.findings[0].findingId;
          letFinish.resolve();
          return reply(call('needed-only', 'wait_tasks', { taskIds: [firstTask], waitMs: 1000 }));
        }
        if (phase === 2) {
          assert.match(wire, /illustrated edition shows/u);
          assert.doesNotMatch(wire, /PRIVATE_EXCERPT/u); // The old notice is not replayed.
          return reply(call('get-old-evidence', 'read_task_report', { taskId: firstTask, findingId }));
        }
        if (phase === 3) {
          assert.match(wire, /PRIVATE_EXCERPT/u);
          return reply(
            call('save-finding', 'book_apply_changes', {
              operations: [
                {
                  ...ref,
                  action: 'update',
                  revision: initial.revision,
                  body: savedClaim + ' ' + citation,
                  taskFindings: [{ findingId, quote: savedClaim }],
                },
              ],
            }),
          );
        }
        return reply();
      },
    };
    const tasks = createTaskTools(ctx, provider, reads);
    try {
      const write = bookApplyChangesTool(workspace, book.id, tasks.findings);
      await runAgent(
        ctx,
        provider,
        'planning fixture',
        [],
        'Prepare an outline and materials using official sources.',
        [...reads, ...tasks.tools, write],
        undefined,
        {
          bootstrap: ['start_task', 'wait_tasks', 'read_task_report', 'web_fetch', write.name],
          taskHandoff: tasks.handoff,
          continueWindows: true,
        },
      );
      const saved = await workspace.readDocument(book.id, ref);
      assert.match(saved.body, /PRIVATE_SAVED.*Official source/u);
      assert.equal(fetches.filter((url) => url.endsWith('/first')).length, 1);
      assert.equal(fetches.length, 5);
      const lookups = trace.rows.filter((row) => row.event === 'web.lookup_finished');
      assert.equal(lookups.length, fetches.length);
      assert.equal(new Set(lookups.map((row) => row.fields?.callId)).size, fetches.length);
      const tasksSeen = new Set<string>();
      for (const row of lookups) {
        const lookup = validateDiagnostic('worker', row, new Uint8Array(32))?.fields;
        assert.ok(lookup);
        const started = trace.rows.find(
          (r) => r.event === 'tool.started' && r.fields?.callId === lookup.callId,
        )?.fields;
        assert.equal(lookup.runId, runId);
        assert.equal(lookup.spanId, started?.spanId);
        assert.equal(lookup.taskId, started?.taskId);
        assert.equal(lookup.tool, started?.tool);
        if (lookup.lane === 'task') {
          assert.equal(typeof lookup.taskId, 'string');
          tasksSeen.add(String(lookup.taskId));
        }
        const search = lookup.tool === 'web_search';
        assert.equal(lookup.webStatus, search ? 403 : 200);
        assert.equal(lookup.kind, search ? 'http_status' : 'readable');
        const source = trace.rows.find(
          (r) => r.event === 'web.source_dispatched' && r.fields?.callId === lookup.callId,
        );
        assert.equal(!!source, !search);
      }
      assert.equal(tasksSeen.size, 2);
      assert.equal(phases.get('A'), 4);
      assert.equal(phases.get('B'), 3);
      assert.equal(phases.get('parent'), 5);
      assert.doesNotMatch(saved.body, /wikipedia/);
      assert.ok(
        trace.rows.some(
          ({ event, fields }) =>
            event === 'task.research_report' &&
            fields?.taskStatus === 'completed' &&
            fields.pendingCount === 0,
        ),
      );
      assert.ok(
        trace.rows.some(
          ({ event, fields }) =>
            event === 'task.research_report' &&
            fields?.taskStatus === 'partial' &&
            fields.qualifiedCount === 0 &&
            fields.unverifiedCount === 1,
        ),
      );
      assert.ok(
        trace.rows.some(
          ({ event, fields }) =>
            event === 'task.finding_committed' &&
            fields?.findingId === findingId &&
            fields.revision === saved.revision,
        ),
      );
      assert.doesNotMatch(JSON.stringify(trace.rows), /PRIVATE_|example\.test|Official source/u);
    } finally {
      release();
      await tasks.close();
      await rm(libraryRoot, { recursive: true, force: true });
    }
  },
);

test('official planning: only a delivered target with explicit edition support can resolve a point', () => {
  const targets = ['EXAMPLE.TEST.', 'marvel.fandom.com'];
  for (const [url, applicability, sourceKind, qualified] of [
    ['https://marvel.fandom.com/redirected', 'direct', 'secondary', false],
    ['https://en.wikipedia.org/article', 'direct', 'secondary', false],
    ['https://example.test.invalid/page', 'direct', 'unknown', false],
    ['https://sub.example.test/page', 'direct', 'unknown', false],
    [final, 'wrong_version', 'target', false],
    [final, 'background', 'target', false],
    [final, undefined, 'target', false],
    [final, 'direct', 'target', true],
  ] as const) {
    const task = new PlanningResearch(readPlanningResearch({ ...singlePoint, officialHosts: targets }));
    const page = task.sources.prepare({
      url,
      title: 'Official',
      text: original,
      citation: '[Source](<' + url + '>)',
    }) as { sourceId: string };
    task.observeWeb({ ok: true, value: page });
    const result = task.accept(
      {
        answers: [
          {
            point: a.point,
            version: a.version,
            claim: a.claim,
            applicability,
            sourceId: page.sourceId,
            paragraph: 1,
          },
        ],
      },
      'progress',
    );
    assert.equal(result.status, qualified ? 'completed' : 'progress', url);
    assert.equal(result.added[0].sourceKind, sourceKind);
    assert.equal(result.added[0].qualified, qualified);
    assert.equal(task.count(), Number(qualified));
    const byId = task.accept({ answers: result.recorded }, 'progress');
    assert.equal(byId.status, result.status);
    const replay = task.accept(
      { answers: [{ ...a, url, version: 'renamed', applicability: 'direct' }] },
      'completed',
    );
    assert.equal(replay.added.length, 0);
    assert.equal(replay.status, qualified ? 'completed' : 'partial');
  }
  const legacy = new PlanningResearch(
    readPlanningResearch({ ...singlePoint, officialHosts: undefined }),
  );
  legacy.observeWeb({ ok: true, value: { url: final, text: original, citation } });
  const old = legacy.accept({ answers: [a] }, 'completed');
  assert.equal(old.status, 'partial');
  assert.equal(old.added[0].sourceKind, 'unknown');
});

test('mixed official answers retain independent leads without promoting them on paging', () => {
  const task = new PlanningResearch(readPlanningResearch({ ...scope, officialHosts: ['example.test'] }));
  const other = 'https://en.wikipedia.org/story';
  for (const [url, text] of [
    [other, originalB],
    [final, original],
  ])
    task.observeWeb({ ok: true, value: { url, text, citation: '[Source](<' + url + '>)' } });
  const r = task.accept(
    {
      answers: [
        { ...b, url: other, applicability: 'direct' },
        { ...a, applicability: 'direct' },
      ],
    },
    'progress',
  );
  assert.deepEqual(r.pending, ['time']);
  assert.equal(task.count(), 1);
  assert.deepEqual(
    r.added.map((x) => x.qualified),
    [false, true],
  );
  const page = fitPlanningFindings(
    { kind: 'planning-findings', taskId: 'fixture', offset: 0, total: 2, entries: r.added },
    0,
  ).value;
  assert.equal(page.nextFinding?.sourceKind, 'secondary');
  assert.equal(task.select(page.nextFinding?.findingId)[0].qualified, false);
});

test('an apparent publisher fetch redirected to a community stays a lead', async () => {
  const destination = 'https://marvel.fandom.com/wiki/redirected';
  const [, fetchPage] = webResearchTools(async () => response(destination, original));
  const result = await fetchPage.execute(
    { url: final },
    { session: { cwd: '.' }, signal: new AbortController().signal },
  );
  const task = new PlanningResearch(
    readPlanningResearch({ ...singlePoint, officialHosts: ['example.test'] }),
  );
  task.observeWeb({ ok: true, value: task.sources.prepare(result) });
  const report = task.accept(
    { answers: [{ ...a, url: destination, applicability: 'direct' }] },
    'completed',
  );
  assert.equal(report.status, 'partial');
  assert.equal(report.added[0].url, destination);
  assert.equal(report.added[0].sourceKind, 'secondary');
  assert.equal(task.count(), 0);
});

test('point-local gaps and saved handles survive unrelated progress, compaction and local paging', async () => {
  const task = new PlanningResearch({
    ...scope,
    required: [
      ...scope.required,
      ...Array.from({ length: 9 }, (_, i) => ({ key: 'extra' + i, need: 'detail' })),
    ],
  });
  task.observeWeb({ ok: true, value: { url: final, text: original, citation } });
  const first = task.accept({ evidence: [{ ...a, gap: 'location gap' }] }, 'progress');
  for (let i = 0; i < 9; i++) {
    task.accept({ evidence: [{ ...a, point: 'extra' + i, gap: 'other gap' }] }, 'progress');
  }
  const feedback = task.preview([]).data;
  assert.equal(feedback.points.length, 4);
  assert.ok(feedback.morePoints > 0);
  const local = task.sources.tool(task.pointPage);
  const ctx = { signal: new AbortController().signal, session: { cwd: '.' } };
  const page = await local.execute({ view: 'points', limit: 2 }, ctx);
  assert.deepEqual(page, task.pointPage(0, 2));
  assert.equal(task.pointPage(0, 2).nextOffset, 2);
  const place = task.pointPage(0, 1, 'place').points[0];
  assert.equal(place.gap, 'location gap');
  assert.equal(place.findingId, first.recorded[0].findingId);
  assert.equal(task.pointPage(0, 1, 'extra7').points[0].gap, 'other gap');
  assert.equal(task.pointPage(0, 1, 'time').points[0].gap, undefined);
  assert.deepEqual(await local.execute({ point: 'place' }, ctx), task.pointPage(0, 1, 'place'));
  const projected = projectReadResult('read_task_source', { ok: true, value: page }, 0, false)!;
  assert.equal((projected.value as { nextOffset: number }).nextOffset, 0);
  assert.doesNotMatch(JSON.stringify(projected), /location gap/);
  assert.equal(task.accept({ answers: first.recorded }, 'progress').counts.answeredCount, 1);
  assert.equal(task.count(), 1);
});

test('mixed point resolution never regresses a confirmed point or marks an unresolved task completed', () => {
  const task = new PlanningResearch({
    ...scope,
    required: [...scope.required, { key: 'rule', need: 'special rule' }],
  });
  task.observeWeb({ ok: true, value: { url: final, text: original, citation } });
  const p = task.accept(
    {
      answers: [a],
      evidence: [{ ...a, point: 'time', gap: 'confirm time' }],
      unverified: [{ point: 'rule', reason: 'unknown' }],
    },
    'progress',
  );
  assert.deepEqual(p.counts, { answeredCount: 1, pendingCount: 1, unverifiedCount: 1 });
  const time = p.recorded.find((x) => x.point === 'time')!;
  const invalid = task.accept(
    { answers: [{ ...time, point: 'place' }], unverified: [{ point: 'place', reason: 'unrelated' }] },
    'progress',
  );
  assert.deepEqual(invalid.counts, p.counts);
  assert.deepEqual(invalid.unmatched, ['place']);
  assert.equal(task.pointPage(0, 1, 'time').points[0].gap, 'confirm time');
  const end = task.accept({ answers: [time] }, 'progress');
  assert.equal(end.status, 'partial');
  assert.deepEqual(end.counts, { answeredCount: 2, pendingCount: 0, unverifiedCount: 1 });
  assert.equal(end.added.length, 0);
});

for (const [outcome, name] of [
  ['matches', 'a search hit needs the actual publisher text before a planning answer'],
  [
    'http_status',
    'a failed search can go directly to a known publisher and answer without a summary turn',
  ],
  ['no_match', 'with no known entry, a child can report the unverified point without another lookup'],
] as const) {
  test(name, async (t) => {
    const trace = events();
    let acceptedAt: number | undefined, firstReadyMs: number | undefined;
    const ctx = {
      id: randomUUID(),
      session: { cwd: '.', bookId: 'test' },
      signal: new AbortController().signal,
      diagnostic(event: string, fields?: DiagnosticFields) {
        trace.diagnostic(event, fields);
        if (event === 'task.accepted') acceptedAt = performance.now();
        if (event === 'task.finding_ready' && fields?.qualified && acceptedAt !== undefined)
          firstReadyMs ??= Math.round(performance.now() - acceptedAt);
      },
    } as RunContext;
    const requests: string[] = [];
    const provider = new ScriptedProvider([
      () => reply(call('search', 'web_search', { query: 'public publisher' })),
      ({ history }) => {
        const wire = JSON.stringify(history.at(-1));
        if (outcome === 'no_match') {
          assert.match(wire, /搜索无匹配.*unverified/u);
          return reply(
            call('gap', 'task_report', {
              status: 'partial',
              unverified: [{ point: 'place', reason: 'No verified location' }],
            }),
          );
        }
        if (outcome === 'http_status') {
          assert.match(wire, /HTTP 403/u);
          assert.match(wire, /搜索失败.*第一方/u);
        } else assert.ok(wire.includes(final));
        assert.ok(!wire.includes(original));
        return reply(call('source', 'web_fetch', { url: final }));
      },
      ({ history }) => {
        const wire = JSON.stringify(history.at(-1));
        assert.ok(wire.includes(original));
        assert.match(wire, /"sourceKind":"target"/u);
        assert.match(wire, /立即 task_report/u);
        return reply(call('resolve', 'task_report', { status: 'progress', answers: [a] }));
      },
    ]);
    const reads = webResearchTools(async (input) => {
      const url = String(input);
      requests.push(url);
      if (url === final) return response(url, original);
      if (outcome === 'http_status') return response(url, 'unavailable', 403);
      const body =
        outcome === 'matches'
          ? `<a class="result__a" href="${final}">Publisher</a>`
          : '<div class="no-results__message">Nothing found</div>';
      return new Response(body, { headers: { 'content-type': 'text/html' } });
    });
    const tools = createTaskTools(ctx, provider, reads);
    t.after(() => tools.close());
    const { taskId } = (await tools.tools[0].execute(
      {
        brief: outcome === 'http_status' ? `Known archive: ${final}` : 'locate',
        deliverable: 'one item',
        planningResearch: singlePoint,
      },
      ctx,
    )) as { taskId: string };
    const result = (await tools.tools[1].execute(
      { taskIds: [taskId], waitMs: 2000 },
      ctx,
    )) as TaskWaitResult;
    const [{ status, report }] = result.tasks;
    const available = outcome !== 'no_match';
    assert.equal(status, available ? 'completed' : 'partial');
    assert.equal(report?.qualifiedCount, available ? 1 : 0);
    assert.equal(report?.planning?.unverifiedCount, available ? 0 : 1);
    if (available) {
      const item = report?.findings?.[0];
      assert.equal(item?.excerpt, original);
      assert.equal(item?.url, final);
      assert.ok(item?.citation.includes(final));
      assert.equal(item?.claim, a.claim);
    } else assert.equal(report?.findings, undefined);
    const by = (event: string) =>
      trace.rows.filter((row) => row.event === event && row.fields?.taskId === taskId);
    assert.equal(by('loop.round.started').length, available ? 3 : 2);
    const attempts = by('tool.started').filter((r) =>
      ['web_search', 'web_fetch'].includes(String(r.fields?.tool)),
    );
    const lookups = by('web.lookup_finished');
    const observed = new Set(lookups.map((r) => r.fields?.callId));
    const kinds = (tool: string) =>
      lookups.filter((r) => r.fields?.tool === tool).map((r) => r.fields?.kind);
    const metrics = {
      search: kinds('web_search'),
      fetch: kinds('web_fetch'),
      unobserved: attempts.filter((r) => !observed.has(r.fields?.callId)).length,
      repeated: requests.length - new Set(requests).size,
      dispatchedPages: by('web.source_dispatched').length,
      located: report?.findings?.some((item) => item.url === final) ?? false,
    };
    assert.equal(attempts.length, available ? 2 : 1);
    assert.equal(requests.length, attempts.length);
    assert.deepEqual(metrics, {
      search: [outcome],
      fetch: available ? ['readable'] : [],
      unobserved: 0,
      repeated: 0,
      dispatchedPages: available ? 1 : 0,
      located: available,
    });
    assert.equal(firstReadyMs !== undefined, available);
    t.diagnostic(`offline only: ${JSON.stringify({ ...metrics, firstReadyMs: firstReadyMs ?? null })}`);
  });
}

test('feedback distinguishes no matches, failed fetch and non-target reading without producing evidence', () => {
  const task = new PlanningResearch(singlePoint);
  const hint = (tool: string, ok: boolean, value?: unknown) =>
    task.preview([{ tool, result: { ok, value } }]).data.hint;
  assert.match(hint('web_search', true, { results: [] }), /无匹配/u);
  assert.match(hint('web_search', true, { limited: true, results: [] }), /未装入搜索候选/u);
  assert.match(hint('web_fetch', false), /抓取失败/u);
  assert.match(
    hint(
      'web_fetch',
      true,
      task.sources.prepare({ url: 'https://en.wikipedia.org/story', text: original, citation }),
    ),
    /二手/u,
  );
  assert.equal(task.count(), 0);
});

test('first excerpts survive a summary-only acknowledgement and compete by task, not bulk lead volume', async () => {
  const trace = events();
  const settled = Promise.withResolvers<void>();
  let n = 0;
  const tasks = new RunTasks(
    new AbortController().signal,
    async (_, task) => {
      const lead = 'https://en.wikipedia.org/start';
      for (const url of [lead, final, b.url])
        task.planning!.observeWeb({
          ok: true,
          value: { url, citation, text: url === b.url ? originalB : original },
        });
      await task.report(summary, 'completed', undefined, { answers: [{ ...a, url: lead }, a, b] });
    },
    (event) => {
      if (event === 'task.finished' && ++n === 2) settled.resolve();
    },
    true,
  );
  try {
    const ids = ['one', 'two'].map(
      (brief) => tasks.start({ brief, deliverable: brief, planningResearch: scope }).taskId,
    );
    await settled.promise;
    const wait = await tasks.wait(ids, 0);
    const one = wait.tasks[0];
    assert.equal(one.report?.findings?.[0].qualified, true);
    assert.deepEqual(
      one.report?.findings?.map((f) => f.point),
      ['place', 'time', 'place'],
    );
    const narrow = projectTaskReports(
      { ...wait, tasks: [one] },
      tokens(JSON.stringify({ ...one.report, findings: undefined })),
      new Set(),
    ).value;
    assert.ok(narrow.tasks[0].report);
    assert.equal(narrow.tasks[0].report?.findings, undefined);
    tasks.observeDispatch(narrow, trace.diagnostic);
    const pending = tasks.pendingUpdates();
    assert.equal(pending[0].report?.findingsOnly, true);
    assert.equal(pending[0].report?.summary, '');
    const request = { system: '', tools: [], history: [{ role: 'user' as const, text: 'prepare' }] };
    const notice = () => fitTaskUpdates(request, 0, 10000, tasks.pendingUpdates(), [], 0).updates;
    assert.equal(notice().length, 2, 'assembly without dispatch consumes nothing');
    const first = notice();
    assert.ok(first.every((x) => x.report?.findings?.length === 1 && x.report.findings[0].qualified));
    tasks.observeUpdates(JSON.parse(JSON.stringify(first)), trace.diagnostic, 'notice');
    const left = notice();
    assert.equal(left.length, 2);
    assert.ok(left.every((x) => x.report?.findingsOnly && x.report.findings?.[0].point === 'time'));
    const read = tasks.readFindings(ids[0], 0, 2048, undefined, 'time')!;
    const except = fitTaskUpdates(
      request,
      0,
      10000,
      tasks.pendingUpdates(),
      [],
      0,
      new Set(read.entries.map((f) => f.findingId)),
    ).updates;
    assert.equal(except.length, 1);
    tasks.observeFindingDispatch(ids[0], read.entries, trace.diagnostic, 'read');
    tasks.observeUpdates(left, trace.diagnostic, 'notice');
    assert.equal(notice().length, 0);
    assert.equal(trace.rows.filter((r) => r.event === 'task.summary_dispatch').length, 2);
    assert.equal(trace.rows.filter((r) => r.event === 'task.finding_dispatch').length, 4);
    assert.equal(tasks.readFindings(ids[0], 0, 4096)?.entries.filter((f) => !f.qualified).length, 1);
  } finally {
    await tasks.close();
  }
});

test(
  'during an in-flight main turn, deliver the first eligible excerpt next, read only the gap, and batch the two materials',
  { timeout: 10000 },
  async (t) => {
    const libraryRoot = await mkdtemp(join(tmpdir(), 'fw-planning-overlap-'));
    const workspace = new WorkspaceService({ libraryRoot });
    const book = await workspace.createBook({ title: 'Material fixture', summary: 'synthetic' });
    const initial = await workspace.readDocument(book.id, ref);
    const ctrl = new AbortController();
    const trace = events();
    const busy = Promise.withResolvers<void>(),
      settled = Promise.withResolvers<void>();
    const ctx = {
      id: randomUUID(),
      signal: ctrl.signal,
      diagnostic: (name: string, fields: DiagnosticFields) => {
        trace.diagnostic(name, fields);
        if (name === 'task.finished') settled.resolve();
      },
      session: { id: randomUUID(), cwd: libraryRoot, bookId: book.id },
      line: async () => {},
      text() {},
      progress() {},
      receipt: async () => {},
    } as unknown as RunContext;
    const stop = () => {
      busy.resolve();
      settled.resolve();
      ctrl.abort();
    };
    t.signal.addEventListener('abort', stop, { once: true });
    const calls: string[] = [];
    const reads = webResearchTools(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('duckduckgo')) {
        await busy.promise;
        return response(url, 'unavailable', 403);
      }
      return response(url, url === final ? original : originalB);
    });
    let child = 0,
      parent = 0,
      taskId = '';
    let first: { findingId: string; citation: string };
    const provider: ModelProvider = {
      effort: 'default',
      async turn(request) {
        request.onDispatch?.(request.spanId!);
        const user = request.history.find((r) => r.role === 'user');
        assert.equal(user?.role, 'user');
        const last = request.history.at(-1);
        if (request.system.includes('只读子任务')) {
          switch (child++) {
            case 0:
              return reply(call('search', 'web_search', { query: 'publisher' }));
            case 1:
              return reply(
                call('page-a', 'web_fetch', { url: final }),
                call('page-b', 'web_fetch', { url: b.url }),
              );
            case 2:
              return reply(
                call('answers', 'task_report', {
                  status: 'completed',
                  answers: [a, b].map((item) => ({
                    ...item,
                    claim: '证'.repeat(310),
                    version: '版'.repeat(110),
                  })),
                }),
              );
            default:
              assert.fail('no summary turn');
          }
        }
        switch (parent++) {
          case 0:
            return reply(
              call('launch', 'start_task', {
                brief: 'research',
                deliverable: 'findings',
                planningResearch: { ...scope, use: '景'.repeat(185) },
              }),
            );
          case 1: {
            const before = JSON.stringify(request.history);
            busy.resolve();
            await settled.promise;
            assert.equal(
              JSON.stringify(request.history),
              before,
              'never inject into the active request',
            );
            return reply(call('own', 'web_fetch', { url: rootUrl + '/independent' }));
          }
          case 2: {
            const update = JSON.parse(user.text.split('\n').at(-1)!);
            taskId = update.taskId;
            assert.equal(update.report.findings.length, 1);
            first = update.report.findings[0];
            assert.equal(update.report.findings[0].excerpt, original);
            assert.equal(update.report.findings[0].qualified, true);
            return reply(call('gap', 'read_task_report', { taskId, point: 'time' }));
          }
          case 3: {
            assert.equal(last?.role, 'tool');
            assert.ok(isPlanningFindingsPage(last.result.value));
            const [second] = last.result.value.entries;
            assert.equal(second.excerpt, originalB);
            assert.ok(!user.text.includes(second.findingId), 'no notice duplicate of an explicit read');
            const material = (f: typeof first, quote: string) => ({
              body: quote + ' ' + f.citation,
              taskFindings: [{ findingId: f.findingId, quote }],
            });
            return reply(
              call('batch', 'book_apply_changes', {
                operations: [
                  {
                    action: 'update',
                    ...ref,
                    revision: initial.revision,
                    ...material(first, savedClaim),
                  },
                  {
                    action: 'create',
                    type: 'subject',
                    id: 'dawn',
                    fields: { name: 'Dawn', kind: 'scene' },
                    ...material(second, 'At dawn the rule applies.'),
                  },
                ],
              }),
            );
          }
          default:
            return reply();
        }
      },
    };
    const tasks = createTaskTools(ctx, provider, reads);
    try {
      const write = bookApplyChangesTool(workspace, book.id, tasks.findings);
      await runAgent(
        ctx,
        provider,
        'fixture',
        [],
        'Plan two materials',
        [...reads, ...tasks.tools, write],
        undefined,
        {
          bootstrap: ['start_task', 'read_task_report', 'web_fetch', write.name],
          taskHandoff: tasks.handoff,
          continueWindows: true,
        },
      );
      const saved = (await workspace.readIndexed(book.id)).documents;
      assert.ok(
        saved
          .find((x) => x.type === 'outline')
          ?.body.includes(savedClaim + ' [来源网页](<' + final + '>)'),
      );
      assert.ok(
        saved
          .find((x) => x.type === 'subject')
          ?.body.includes('At dawn the rule applies. [来源网页](<' + b.url + '>)'),
      );
      assert.equal(saved.filter((x) => x.type === 'chapter').length, 0);
      assert.equal(parent, 5);
      assert.equal(child, 3);
      assert.equal(new Set(calls).size, 4);
      assert.equal(calls.length, 4);
      const by = (name: string) => trace.rows.filter((x) => x.event === name);
      assert.deepEqual(
        by('task.finding_dispatch').map((x) => x.fields?.source),
        ['notice', 'read'],
      );
      assert.equal(by('task.finding_committed').length, 2);
      assert.deepEqual(
        by('task.finding_offer').map((r) => r.fields?.stage),
        ['assembled', 'dispatched', 'assembled', 'dispatched'],
      );
      assert.equal(
        by('task.research_read').filter((r) => r.fields?.kind === 'searchHttpError').length,
        1,
      );
      for (const entry of trace.rows.filter((r) =>
        [
          'task.finding_ready',
          'task.finding_offer',
          'task.research_read',
          'task.research_report',
        ].includes(r.event),
      )) {
        const safe = validateDiagnostic('worker', entry, new Uint8Array(32));
        assert.ok(safe, entry.event);
        assert.doesNotMatch(JSON.stringify(safe), /PRIVATE|example.test|illustrated/u);
      }
      assert.equal(by('task.wait_finished').length, 0);
      assert.equal(by('tool.started').filter((x) => x.fields?.tool === 'book_apply_changes').length, 1);
      assert.equal(by('tool.started').filter((x) => x.fields?.tool === 'read_task_report').length, 1);
    } finally {
      stop();
      await tasks.close();
      await rm(libraryRoot, { recursive: true, force: true });
    }
  },
);

test('a shorter legacy quotation cannot upgrade the same wrong-edition paragraph', () => {
  const task = new PlanningResearch(singlePoint);
  const page = task.sources.prepare({ url: final, text: original, citation }) as { sourceId: string };
  task.observeWeb({ ok: true, value: page });
  const evidence = task.accept(
    {
      evidence: [
        {
          point: 'place',
          sourceId: page.sourceId,
          paragraph: 1,
          version: 'wrong',
          applicability: 'wrong_version',
          claim: a.claim,
        },
      ],
    },
    'progress',
  );
  const second = task.accept({ answers: [{ ...a, excerpt: 'under the eastern arch' }] }, 'progress');
  assert.deepEqual(second.recorded, evidence.recorded);
  assert.equal(second.status, 'progress');
  assert.equal(second.qualifiedCount, 0);
  assert.equal(task.preview([]).data.points[0].lastFit, 'wrong_version');
  const different = task.accept(
    { answers: [{ ...a, claim: 'A gathering at the arch', excerpt: 'under the eastern arch' }] },
    'progress',
  );
  assert.equal(different.status, 'progress');
  assert.equal(different.qualifiedCount, 0);
  assert.equal(different.added.length, 1);
  assert.notEqual(different.added[0].findingId, evidence.added[0].findingId);
  assert.equal(task.accept({ answers: different.recorded }, 'progress').status, 'progress');
  assert.equal(task.count(), 0);
});

test('an indexed 4132-unit finding reaches the parent on a larger targeted read', async (t) => {
  const trace = events();
  const ctx: RunContext = {
    id: randomUUID(),
    signal: t.signal,
    diagnostic: trace.diagnostic,
    session: { id: randomUUID(), cwd: '.', bookId: 'test', label: 'Test', updated: '' },
    async line() {},
    text() {},
    progress() {},
    preview() {},
    async saveNovelTask() {},
  };
  const url = (rootUrl + '/').padEnd(2048, 'x');
  const title = '标'.repeat(240),
    text = '原'.repeat(440);
  const fact = {
    point: 'fact',
    version: '版'.repeat(120),
    claim: '结'.repeat(320),
    applicability: 'direct',
  };
  const child = new ScriptedProvider([
    () => reply(call('fetch', 'web_fetch', { url })),
    ({ history }) => {
      const last = history.at(-1);
      assert.equal(last?.role, 'tool');
      const { sourceId } = last.result.value as { sourceId: string };
      return reply(
        call('answer', 'task_report', {
          status: 'progress',
          answers: [{ ...fact, sourceId, paragraph: 1 }],
        }),
      );
    },
  ]);
  const queries = webResearchTools(async () => {
    const page = response(url, '<title>' + title + '</title><main>' + text + '</main>');
    page.headers.set('content-type', 'text/html');
    return page;
  });
  const tasks = createTaskTools(ctx, child, queries);
  t.after(() => tasks.close());
  const [start, wait, read] = tasks.tools;
  const { taskId } = (await start.execute(
    {
      brief: 'one',
      deliverable: 'fact',
      planningResearch: {
        ...scope,
        use: '用'.repeat(200),
        required: [{ key: 'fact', need: 'where' }],
      },
    },
    ctx,
  )) as { taskId: string };
  await wait.execute({ taskIds: [taskId], waitMs: 2000 }, ctx);
  const [notice] = tasks.handoff!.pending();
  assert.equal(notice.status, 'completed');
  assert.equal(notice.report?.findings, undefined);
  const findingId = notice.findingIndex!.findingId;
  const sent = () => trace.rows.filter(({ event }) => event === 'task.finding_dispatch');
  const targeted = (id: string, limit: number) =>
    reply(call(id, read.name, { taskId, findingId, limit }));
  let turn = 0;
  const parent: ModelProvider = {
    effort: 'default',
    inputTokenBudget: 16_000,
    async turn(request) {
      assert.equal(sent().length, 0, 'assembly is not dispatch');
      request.onDispatch?.(request.spanId!);
      if (turn++ === 0) return targeted('small', 4096);
      const last = request.history.at(-1);
      assert.equal(last?.role, 'tool');
      const page = last.result.value;
      assert.ok(isPlanningFindingsPage(page));
      if (last.id === 'small' || last.id === 'projected') {
        assert.deepEqual(page.entries, []);
        assert.equal(page.nextFinding?.findingId, findingId);
        assert.equal(sent().length, 0);
        // Even an 8192-unit tool read can be reduced to an index by a busy parent request.
        if (last.id === 'small') {
          parent.inputTokenBudget = 3_500;
          return targeted('projected', 8192);
        }
        parent.inputTokenBudget = 16_000;
        return targeted('large', 8192);
      }
      assert.equal(last.id, 'large');
      const [entry] = page.entries;
      assert.equal(tokens(JSON.stringify(entry)) + 1, 4132);
      assert.deepEqual(entry, {
        ...fact,
        sourceKind: 'target',
        qualified: true,
        findingId,
        use: '用'.repeat(200),
        url,
        citation: '[' + title + '](<' + url + '>)',
        excerpt: text,
      });
      assert.equal(sent().length, 1);
      assert.equal(sent()[0].fields?.spanId, request.spanId);
      assert.equal(sent()[0].fields?.source, 'read');
      return reply();
    },
  };
  await runAgent(ctx, parent, 'fixture', [], 'Read one finding', [read], undefined, {
    bootstrap: [read.name],
    continueWindows: true,
    taskHandoff: tasks.handoff,
  });
  assert.equal(turn, 4);
  assert.equal(sent().length, 1);
  assert.equal(trace.rows.filter(({ event }) => event === 'task.accepted').length, 1);
  assert.equal(
    trace.rows.filter(({ event, fields }) => event === 'tool.started' && fields?.tool === 'web_fetch')
      .length,
    1,
  );
  await assert.rejects(read.execute({ taskId, limit: 4097 }, ctx), /请按工具定义/u);
  await assert.rejects(read.execute({ taskId, findingId, limit: 8193 }, ctx), /请按工具定义/u);
});

test('an oversize first finding stays pageable without empty notifications after the summary', async () => {
  const ended = Promise.withResolvers<void>();
  const url = rootUrl + '/' + 'x'.repeat(1800);
  const tasks = new RunTasks(
    new AbortController().signal,
    async (_, task) => {
      task.planning!.observeWeb({
        ok: true,
        value: { url, text: original, citation: '[Source](<' + url + '>)' },
      });
      await task.report(summary, 'completed', undefined, {
        answers: [{ ...a, url, claim: '例'.repeat(250) }],
      });
    },
    (event) => {
      if (event === 'task.finished') ended.resolve();
    },
    true,
  );
  try {
    const { taskId } = tasks.start({ brief: 'one', deliverable: 'one', planningResearch: singlePoint });
    await ended.promise;
    const notice = tasks.pendingUpdates();
    assert.equal(notice[0].report?.findings, undefined);
    const id = notice[0].findingIndex!.findingId;
    tasks.observeUpdates(notice, () => {}, 'notice');
    assert.equal(tasks.pendingUpdates().length, 0);
    assert.equal(tasks.readFindings(taskId, 0, 4096, id)?.entries[0].findingId, id);
  } finally {
    await tasks.close();
  }
});

test('planning overview includes unselected active tasks, not just pending notices or the wait subset', async () => {
  const stop = new AbortController();
  const release = Promise.withResolvers<void>();
  const manager = new RunTasks(
    stop.signal,
    async (input, task) => {
      if (input.brief === 'hold') await release.promise;
      if (input.brief === 'absent') return;
      await task.report(summary, 'partial');
    },
    () => {},
    true,
  );
  const start = (name: string) =>
    manager.start({ brief: name, deliverable: 'short', planningResearch: scope }).taskId;
  const active = Array.from({ length: 5 }, () => start('hold'));
  const done = start('reported'),
    missing = start('absent');
  try {
    const wait = await manager.wait([done, missing], 2000, undefined, 'settled');
    assert.deepEqual(wait.runningIds, []);
    const overview = manager.planningOverview()!;
    assert.equal(overview.running, 5);
    assert.deepEqual(overview.runningIds, active.slice(0, 4));
    assert.equal(overview.pendingTerminal, 2);
    assert.equal(overview.terminalSent, 0);
    const question = { system: '', tools: [], history: [{ role: 'user' as const, text: 'test' }] };
    const fit = (limit: number) =>
      fitTaskUpdates(
        question,
        0,
        limit,
        manager.pendingUpdates(),
        [],
        0,
        undefined,
        manager.planningOverview(),
      );
    assert.equal(fit(1).history, question.history);
    const view = fit(8000);
    assert.match(JSON.stringify(view.history), /全部规划调查/);
    assert.deepEqual(manager.planningOverview(), overview);
    const delivered: string[] = [];
    const trace = (event: string, f?: DiagnosticFields) => {
      if (event === 'task.summary_dispatch') delivered.push(String(f?.delivery));
    };
    manager.observeUpdates(
      wait.tasks.map((t) => ({ ...t, report: undefined })),
      trace,
      'wait',
    );
    assert.equal(manager.planningOverview()?.pendingTerminal, 1);
    assert.equal(manager.planningOverview()?.terminalSent, 1);
    manager.observeUpdates(view.updates, trace, 'notice');
    assert.deepEqual(delivered, ['status', 'status', 'terminal']);
    assert.equal(manager.planningOverview()?.terminalSent, 2);
    assert.equal(manager.pendingUpdates().length, 0);
    assert.match(JSON.stringify(fit(8000).history), /全部规划调查/);
    assert.doesNotMatch(JSON.stringify(fit(8000).history), /planning fixture summary/);
  } finally {
    release.resolve();
    await manager.close();
  }
  assert.equal(manager.planningOverview(), undefined);
});

test(
  'parallel follow-ups have fresh budgets and cannot answer from an older task ID',
  { timeout: 8000 },
  async (t) => {
    const trace = events();
    const ctx: RunContext = {
      id: randomUUID(),
      session: { id: randomUUID(), bookId: randomUUID(), label: 'fixture', updated: '', cwd: '.' },
      signal: t.signal,
      diagnostic: trace.diagnostic,
      text() {},
      async line() {},
      preview() {},
      progress() {},
      async saveNovelTask() {},
    };
    let oldId = '',
      arrivals = 0;
    const overlap = Promise.withResolvers<void>();
    const requests: string[] = [];
    const model: ModelProvider = {
      effort: 'default',
      async turn(q) {
        q.onDispatch?.(q.spanId!);
        const first = q.history[0];
        assert.equal(first.role, 'user');
        const job = JSON.parse(first.text).brief as string;
        assert(!q.tools.some((tool) => tool.name === 'start_task'));
        requests.push(job);
        if (q.history.length === 1) {
          if (job === 'original') return reply(call('source', 'web_fetch', { url: final }));
          assert.doesNotMatch(JSON.stringify(q.history), /PRIVATE_EXCERPT|original/);
          if (++arrivals === 2) overlap.resolve();
          await overlap.promise;
          return reply(
            call('old', 'task_report', {
              status: 'progress',
              answers: [{ point: 'place', findingId: oldId }],
            }),
          );
        }
        if (job === 'original')
          return reply(call('save', 'task_report', { status: 'progress', evidence: [a] }));
        return reply(
          call('end', 'task_report', {
            status: 'partial',
            unverified: [{ point: 'place', reason: 'no passage' }],
          }),
        );
      },
    };
    const suite = createTaskTools(
      ctx,
      model,
      webResearchTools(async () => response(final, original)),
      2,
    );
    const [start, wait, read] = suite.tools;
    const spawn = async (brief: string) =>
      (
        (await start.execute({ brief, deliverable: 'check', planningResearch: scope }, ctx)) as {
          taskId: string;
        }
      ).taskId;
    const collect = async (taskIds: string[]) =>
      (await wait.execute({ taskIds, until: 'settled', waitMs: 4000 }, ctx)) as TaskWaitResult;
    try {
      const root = await spawn('original');
      const result = await collect([root]);
      assert.equal(result.tasks[0].reason, 'task_budget');
      oldId = result.tasks[0].report!.findings![0].findingId;
      assert.deepEqual(requests, ['original', 'original']);
      const children = await Promise.all([spawn('correction'), spawn('review')]);
      assert.equal(new Set([...children, root]).size, 3);
      const last = await collect(children);
      assert.deepEqual(
        last.tasks.map((r) => [r.status, r.report?.planning?.answeredCount]),
        [
          ['partial', 0],
          ['partial', 0],
        ],
      );
      assert.equal(requests.length, 6);
      assert.equal(arrivals, 2);
      const old = await read.execute({ taskId: root, findingId: oldId }, ctx);
      assert.ok(isPlanningFindingsPage(old) && old.entries[0].excerpt === original);
      assert.deepEqual(
        trace.rows.filter((r) => r.event === 'task.finished').map((r) => r.fields?.roundsUsed),
        [2, 2, 2],
      );
    } finally {
      overlap.resolve();
      await suite.close();
    }
    const other = createTaskTools({ ...ctx, id: randomUUID() }, model, []);
    try {
      const oldTask = String(trace.rows.find((r) => r.event === 'task.finished')!.fields?.taskId);
      const readOld = await other.tools[2].execute({ taskId: oldTask, findingId: oldId }, ctx);
      assert.deepEqual(readOld, { taskId: oldTask, pageState: 'unavailable' });
    } finally {
      await other.close();
    }
  },
);
