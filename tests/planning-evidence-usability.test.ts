import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { tokens } from '../electron/agent/context-budget.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { runAgent } from '../electron/agent/loop.js';
import type { AssistantTurn, ModelProvider, ModelRequest } from '../electron/agent/model.js';
import { RunManager, type RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import type { TaskWaitResult } from '../electron/agent/task-result.js';
import { isPlanningFindingsPage, PlanningResearch } from '../electron/agent/task-planning.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import { webResearchTools } from '../electron/agent/web-research.js';
import { validateDiagnostic } from '../electron/diagnostics/contract.js';
import { Journal } from '../electron/journal.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { Log } from './e2e/diagnostic-files.js';
import {
  finalFindingCredits,
  findingFileKey,
  planningCredits,
  type FindingProbeRow,
} from './e2e/delegated-finding-build.js';
import { planningEvidenceObservations } from './e2e/planning-evidence-observations.js';
import { isPlanningPage, projectPlanningPage } from '../electron/agent/task-sources.js';

const url = 'https://publisher.example/dial';
const citation = `[来源网页](<${url}>)`;
const heading = '星潮罗盘 · Tidal Dial';
const condition = '海港版第七期：星潮罗盘只在退潮时指向北门，每夜只能启用一次。';
const text = ['PRIVATE_ARCHIVE · 海港版', heading, condition].join('\n');
const otherEdition = text.replaceAll('海港版', '山城版').replace('退潮时指向北门', '日落时指向南门');
const facts = ['退潮时指向北门', '每夜只能启用一次'];
const brief = {
  question: '星潮罗盘如何运作？',
  use: '主体卡：星潮罗盘',
  sourceScope: '海港版第七期',
  officialHosts: ['publisher.example'],
  required: [{ key: 'dial', need: '方向、潮汐条件和次数' }],
};
const fact = { point: 'dial', version: brief.sourceScope, applicability: 'direct', claim: facts[0] };
const ctx = { session: { cwd: '.' }, signal: new AbortController().signal };
const hardCut = 'a'.repeat(435) + condition + 'b'.repeat(440);
const longLines = ['甲'.repeat(320) + '。' + '乙'.repeat(180), 'x'.repeat(300) + '. ' + 'y'.repeat(190)];

function prepare(task: PlanningResearch, body = text) {
  const value = task.sources.prepare({ url, citation, text: body });
  assert.ok(isPlanningPage(value) && value.kind === 'planning-source');
  return value;
}

function deliver(task: PlanningResearch, body = text) {
  const page = prepare(task, body);
  task.observeWeb({ ok: true, value: page });
  return page.sourceId;
}

// The expected edition and facts belong to this fixture, not a runtime semantic check.
const supports = (quote: string, claim: string) =>
  quote.includes(brief.sourceScope) && quote.includes(claim);

test('the same title locates two editions but only one passage supports both requested facts', () => {
  const task = new PlanningResearch(brief);
  const first = deliver(task);
  const other = deliver(task, otherEdition);
  assert.notEqual(first, other);
  for (const id of [first, other]) assert.equal(task.sources.resolve(id, 2)?.excerpt, heading);
  for (const claim of facts) {
    assert.ok(!supports(heading, claim));
    assert.ok(!supports(task.sources.resolve(other, 3)!.excerpt, claim));
    assert.ok(supports(task.sources.resolve(first, 3)!.excerpt, claim));
  }
  assert.ok(!supports(condition, '可以预测风暴'));
  for (const line of [...longLines, hardCut]) {
    const page = prepare(task, line);
    assert.equal(page.paragraphs.map((row) => row.text).join(''), line);
  }
});

test('legacy anchor reads are single-row; history projection cannot remove an earlier dispatch', async () => {
  const task = new PlanningResearch(brief);
  const page = prepare(task);
  const { sourceId } = page;
  task.observeWeb({ ok: true, value: page });
  const read = task.sources.tool(task.pointPage);
  const local = await read.execute({ sourceId, paragraph: 2, limit: 3 }, ctx);
  assert.ok(isPlanningPage(local) && local.kind === 'planning-source');
  assert.deepEqual(
    local.paragraphs.map((row) => row.paragraph),
    [2],
  );
  const { recorded } = task.accept({ evidence: [{ ...fact, sourceId, paragraph: 3 }] }, 'progress');
  assert.equal(recorded.length, 1);
  const { value } = projectPlanningPage(page, 0);
  assert.ok(value.kind === 'planning-source' && !value.paragraphs.length);
  assert.equal(task.pointPage(0, 1).points[0].findingId, recorded[0].findingId);
  assert.equal(task.sources.resolve(sourceId, 3)?.excerpt, condition);
  const partial = new PlanningResearch(brief);
  const headTail = projectPlanningPage(
    prepare(partial, 'a'.repeat(440) + 'b'.repeat(440) + 'c'.repeat(440)),
    500,
  ).value;
  assert.ok(headTail.kind === 'planning-source');
  assert.deepEqual(
    headTail.paragraphs.map((row) => row.paragraph),
    [1, 3],
  );
  partial.observeWeb({ ok: true, value: headTail });
  assert.equal(partial.sources.resolve(headTail.sourceId, 2), undefined);
});

test('source boundaries prefer newlines and real sentence endings, preserving every code unit', () => {
  const task = new PlanningResearch(brief);
  const decimal = 'a'.repeat(250) + '. ' + 'b'.repeat(150) + '2.75' + 'c'.repeat(90);
  const astral = 'd'.repeat(439) + '🌊' + 'e'.repeat(440);
  for (const [body, firstEnd, hard] of [
    [longLines[0], 321, false],
    [longLines[1], 301, false],
    [decimal, 251, false],
    ['名\n\n' + longLines[0], 3, false],
    [astral, 439, true],
    [hardCut, 440, true],
    ['x'.repeat(280) + '。' + 'y'.repeat(100) + '！' + 'z'.repeat(90), 382, false],
  ] as const) {
    const page = prepare(task, body);
    const [left, right] = page.paragraphs;
    assert.equal(left.text.length, firstEnd);
    assert.equal(!!left.hardCutAfter, hard);
    assert.equal(!!right.hardCutBefore, hard);
    assert.ok(page.paragraphs.every((p) => p.text.length <= 440 && !/[\uD800-\uDBFF]$/u.test(p.text)));
    assert.equal(page.paragraphs.map((row) => row.text).join(''), body);
    const small = projectPlanningPage(page, 260);
    assert.deepEqual(projectPlanningPage(prepare(task, body), 260), small);
    assert.deepEqual(prepare(task, body), page);
  }
});

test('dense short lines fit the existing tool envelope and a boundary newline is not a false continuation', () => {
  const task = new PlanningResearch(brief);
  const dense = 'a\n'.repeat(4000).trim();
  const page = prepare(task, dense);
  assert.ok(JSON.stringify({ ok: true, value: page }).length < 120_000);
  assert.equal(page.paragraphs.map((p) => p.text).join(''), dense);
  for (const line of ['a'.repeat(440) + '\n', 'a'.repeat(439) + '\r\n']) {
    const { paragraphs } = prepare(task, line + heading);
    assert.equal(paragraphs.length, 2);
    assert.equal(paragraphs[0].hardCutAfter, undefined);
    assert.equal(paragraphs[1].text.trim(), heading);
    assert.equal(paragraphs.map((p) => p.text).join(''), line + heading);
  }
});

async function recall(task: PlanningResearch, args: object) {
  const page = await task.sources.tool(task.pointPage).execute(args, ctx);
  assert.ok(isPlanningPage(page) && page.kind === 'planning-source');
  return page;
}

test('anchor and literal windows keep only actual hits marked and merge overlapping windows', async () => {
  const task = new PlanningResearch(brief);
  const sourceId = deliver(task);
  const byNumber = await recall(task, { sourceId, paragraph: 2, radius: 1 });
  assert.deepEqual(
    byNumber.paragraphs.map((p) => [p.paragraph, p.match]),
    [
      [1, false],
      [2, true],
      [3, false],
    ],
  );
  assert.deepEqual(await recall(task, { sourceId, literal: 'Tidal', radius: 1 }), byNumber);
  const both = await recall(task, { sourceId, literal: '星潮罗盘', radius: 1 });
  assert.deepEqual(
    both.paragraphs.map((p) => [p.paragraph, p.match]),
    [
      [1, false],
      [2, true],
      [3, true],
    ],
  );
  const across = await recall(task, { sourceId: deliver(task, hardCut), literal: '海港版第七期' });
  assert.deepEqual(
    across.paragraphs.map((p) => [p.paragraph, p.match]),
    [
      [1, true],
      [2, true],
    ],
  );
  assert.equal(across.paragraphs[0].nextAvailable, true);
  assert.equal(across.paragraphs[1].previousAvailable, true);
  for (const literal of ['tidal', '.*', '不存在']) {
    const absent = await recall(task, { sourceId, literal });
    assert.equal(absent.pageState, 'no_match');
    assert.deepEqual(absent.paragraphs, []);
  }
  const read = task.sources.tool(task.pointPage);
  for (const args of [
    { literal: heading },
    { sourceId, literal: ' ' },
    { sourceId, paragraph: 2, literal: heading },
    { sourceId, paragraph: 2, radius: 3 },
    { sourceId, radius: 1 },
    { sourceId, point: 'dial' },
  ]) {
    assert.equal(((await read.execute(args, ctx)) as { pageState: string }).pageState, 'unavailable');
  }
});

test('local cursors advance by whole projected rows, not by the requested limit', async () => {
  const task = new PlanningResearch(brief);
  const args = { sourceId: deliver(task), literal: heading, radius: 1 };
  const page = await recall(task, { ...args, limit: 2 });
  assert.equal(page.nextOffset, 2);
  const charge = tokens(JSON.stringify(page.paragraphs[0])) + 1;
  const first = projectPlanningPage(page, charge);
  assert.equal(first.cost, charge);
  assert.ok(first.value.kind === 'planning-source');
  assert.deepEqual(first.value.paragraphs, page.paragraphs.slice(0, 1));
  assert.equal(first.value.nextOffset, 1);
  const rest = await recall(task, { ...args, offset: first.value.nextOffset });
  const zero = projectPlanningPage(rest, 0).value;
  assert.ok(zero.kind === 'planning-source');
  assert.equal(zero.pageState, 'deferred');
  assert.equal(zero.nextOffset, 1);
  assert.deepEqual(zero.paragraphs, []);
  const retry = await recall(task, { ...args, offset: zero.nextOffset });
  assert.deepEqual(
    retry.paragraphs.map((p) => p.paragraph),
    [2, 3],
  );
  assert.equal(retry.nextOffset, undefined);
  assert.deepEqual(projectPlanningPage(retry, 2048).value, retry);
  const read = task.sources.tool();
  const deliveries: unknown[] = [];
  for (const value of [
    zero,
    await recall(task, { sourceId: args.sourceId, literal: 'absent' }),
    retry,
  ]) {
    read.onResultDispatched?.({ ok: true, value }, (event, fields) =>
      deliveries.push([event, fields?.delivery]),
    );
  }
  assert.deepEqual(
    deliveries,
    ['deferred', 'unavailable', 'text'].map((d) => ['task.source_recall', d]),
  );
});

test('a head/tail dispatch does not authorize adjacent context across the hole', async () => {
  const task = new PlanningResearch(brief);
  const page = prepare(task, 'a'.repeat(440) + 'b'.repeat(440) + 'c'.repeat(440));
  const { sourceId } = page;
  task.observeWeb({ ok: true, value: projectPlanningPage(page, 500).value });
  const left = await recall(task, { sourceId, paragraph: 1, radius: 2 });
  assert.equal(left.paragraphs.length, 1);
  assert.equal(left.paragraphs[0].hardCutAfter, true);
  assert.equal(left.paragraphs[0].nextAvailable, false);
  const right = await recall(task, { sourceId, literal: 'ccc', radius: 2 });
  assert.deepEqual(
    right.paragraphs.map((p) => p.paragraph),
    [3],
  );
  assert.equal(right.paragraphs[0].previousAvailable, false);
  for (const literal of ['aaaacccc', 'aaaabbbb', 'bbbbcccc']) {
    assert.equal((await recall(task, { sourceId, literal })).pageState, 'no_match');
  }
  task.observeWeb({ ok: true, value: page });
  const full = await recall(task, { sourceId, literal: 'aaaabbbb', radius: 1 });
  assert.deepEqual(
    full.paragraphs.map((p) => p.paragraph),
    [1, 2, 3],
  );
});

test('a short exact quote crosses a hard cut without attaching unrelated text or changing identity', () => {
  const task = new PlanningResearch(brief);
  const sourceId = deliver(task, hardCut);
  const entry = { ...fact, sourceId, excerpt: condition };
  const accepted = task.accept({ evidence: [entry] }, 'progress');
  const [first] = accepted.added;
  assert.equal(first.excerpt, condition);
  assert.equal(first.url, url);
  assert.equal(first.citation, citation);
  assert.equal(first.qualified, true);
  const legacy = task.accept(
    {
      evidence: [
        { ...fact, url, excerpt: condition },
        { ...fact, sourceId, paragraph: 2 },
      ],
    },
    'progress',
  );
  assert.equal(legacy.duplicates, 2);
  assert.deepEqual(legacy.recorded, accepted.recorded);
  assert.equal(legacy.changed, false);
  const notDirect = task.accept({ answers: [{ ...entry, applicability: 'wrong_version' }] }, 'progress');
  assert.equal(notDirect.counts.answeredCount, 0);
  const final = task.accept({ answers: [{ ...entry, claim: facts[1] }] }, 'progress');
  assert.equal(final.status, 'completed');
  assert.notEqual(final.added[0].findingId, first.findingId);
  assert.deepEqual(
    task.select().map((item) => item.excerpt),
    [condition, condition],
  );
  assert.equal(task.count(), 1);
});

test('specified snapshot cannot borrow a missing quote from a newer version or a sibling', async () => {
  const task = new PlanningResearch(brief);
  const old = deliver(task, otherEdition);
  const current = prepare(task, hardCut);
  const sibling = deliver(new PlanningResearch(brief), hardCut);
  const { sourceId } = current;
  const entry = { ...fact, sourceId, excerpt: condition, url };
  const read = task.sources.tool(task.pointPage);
  const unavailable = async (id: string) => {
    const result = (await read.execute({ sourceId: id, literal: heading }, ctx)) as {
      pageState: string;
    };
    assert.equal(result.pageState, 'unavailable');
  };
  await unavailable(sourceId);
  task.observeWeb({ ok: true, value: projectPlanningPage(current, 0).value });
  await unavailable(sourceId);
  task.observeWeb({
    ok: true,
    value: { ...current, paragraphs: [current.paragraphs[0], current.paragraphs[2]] },
  });
  const joined = current.paragraphs[0].text.slice(-5) + current.paragraphs[2].text.slice(0, 5);
  for (const excerpt of [joined, condition]) {
    const missing = task.accept({ answers: [{ ...entry, excerpt }] }, 'progress');
    assert.deepEqual(missing.unmatched, ['dial']);
    assert.equal(missing.counts.answeredCount, 0);
    assert.equal(missing.added.length, 0);
  }
  task.observeWeb({ ok: true, value: current });
  await unavailable(sibling);
  const mixed = task.accept(
    {
      answers: [
        { ...entry, sourceId: old },
        { ...entry, sourceId: sibling },
        { ...entry, paragraph: 99 },
        { ...entry, excerpt: 'a'.repeat(7) },
        { ...entry, excerpt: hardCut.slice(0, 501) },
      ],
      evidence: [entry],
    },
    'progress',
  );
  assert.deepEqual(mixed.unmatched, ['dial']);
  assert.equal(mixed.added.length, 1);
  assert.equal(mixed.duplicates, 0);
  assert.equal(mixed.counts.pendingCount, 1);
  const progress = task.count();
  await recall(task, { sourceId, literal: '海港版', radius: 1 });
  assert.equal(task.count(), progress);
  assert.equal(task.findingCount(), 1);
  await assert.rejects(
    read.execute({ sourceId, literal: '海港版' }, { ...ctx, signal: AbortSignal.abort() }),
    { name: 'AbortError' },
  );
  task.releaseSourceText();
  await unavailable(sourceId);
  assert.equal(task.sources.matchSnapshot(sourceId, condition), undefined);
  assert.deepEqual(task.select(), mixed.added);
});

test('point details bind each claim to its edition and classification, without bloating automatic hints', async () => {
  const task = new PlanningResearch({
    ...brief,
    required: [...brief.required, { key: 'owner', need: '身份' }],
  });
  const sourceId = deliver(task);
  const lead = {
    ...fact,
    claim: '山城版指向南门',
    sourceId: deliver(task, otherEdition),
    paragraph: 3,
    version: '山城版',
    applicability: 'wrong_version',
  };
  const saved = task.accept(
    {
      evidence: [
        { ...fact, sourceId, paragraph: 3, gap: '还缺次数' },
        lead,
        { ...lead, point: 'owner' },
      ],
    },
    'progress',
  );
  const [direct, other] = saved.added;
  const read = task.sources.tool(task.pointPage);
  const details = await read.execute({ view: 'points' }, ctx);
  assert.ok(isPlanningPage(details) && details.kind === 'planning-points');
  const [point, owner] = details.points;
  assert.equal(point.need, brief.required[0].need);
  assert.equal(point.gap, '还缺次数');
  assert.equal(point.findingId, direct.findingId);
  assert.deepEqual(
    point.findings,
    [direct, other].map(({ findingId, claim, version, sourceKind, applicability, qualified }) => ({
      findingId,
      claim,
      version,
      sourceKind,
      applicability,
      qualified,
    })),
  );
  assert.equal(owner.findingId, undefined);
  assert.equal(owner.findings[0].qualified, false);
  assert.equal(owner.gap, undefined);
  assert.deepEqual(await read.execute({ point: 'dial' }, ctx), task.pointPage(0, 1, 'dial'));
  const compact = JSON.stringify([task.preview([]).data, task.reportPoints()]);
  assert.doesNotMatch(compact, /"need"|"claim"|"version"|"findings"/u);
  const fitted = projectPlanningPage(details, tokens(JSON.stringify(point)) + 1).value;
  assert.ok(fitted.kind === 'planning-points');
  assert.deepEqual(fitted.points, [point]);
  assert.equal(fitted.nextOffset, 1);
  assert.equal(projectPlanningPage(details, 0).value.nextOffset, 0);
  assert.deepEqual(task.pointPage(1, 1).points, [owner]);
});

test('a targeted point survives unrelated updates and is confirmable only in its task and point', () => {
  const unrelated = Array.from({ length: 7 }, (_, i) => ({
    key: 'other' + i,
    need: 'another question',
  }));
  const task = new PlanningResearch({ ...brief, required: [...brief.required, ...unrelated] });
  const sourceId = deliver(task);
  const initial = task.accept(
    { evidence: facts.map((claim) => ({ ...fact, sourceId, paragraph: 3, claim })) },
    'progress',
  );
  const [early, latest] = initial.added;
  for (const { key } of unrelated) {
    task.accept(
      { evidence: [{ ...fact, sourceId, paragraph: 3, point: key, gap: key + ' gap' }] },
      'progress',
    );
  }
  task.accept(
    {
      evidence: [
        {
          ...fact,
          sourceId: deliver(task, otherEdition),
          paragraph: 3,
          version: '山城版',
          claim: '指向南门',
          applicability: 'wrong_version',
        },
      ],
    },
    'progress',
  );
  const [detail] = task.pointPage(0, 1, 'dial').points;
  assert.deepEqual(
    detail.findings.map((row) => row.findingId),
    [latest.findingId, early.findingId],
  );
  const answer = { point: 'dial', findingId: early.findingId };
  assert.equal(
    new PlanningResearch(brief).accept({ answers: [answer] }, 'progress').counts.answeredCount,
    0,
  );
  const wrong = task.accept({ answers: [{ ...answer, point: 'other1' }] }, 'progress');
  assert.equal(wrong.counts.answeredCount, 0);
  const saved = task.findingCount(),
    progress = task.count();
  const confirmed = task.accept({ answers: [answer] }, 'progress');
  assert.equal(confirmed.counts.answeredCount, 1);
  assert.equal(confirmed.changed, false);
  assert.deepEqual(confirmed.added, []);
  assert.equal(task.count(), progress);
  assert.equal(task.findingCount(), saved);
  assert.equal(task.pointPage(0, 1, 'dial').points[0].findingId, early.findingId);
  const again = task.accept(
    { answers: [{ ...answer, qualified: false }], unverified: [{ point: 'dial', reason: 'unrelated' }] },
    'progress',
  );
  assert.equal(again.counts.answeredCount, 1);
  assert.equal(task.pointPage(0, 1, 'other1').points[0].gap, 'other1 gap');
  assert.deepEqual(task.select(latest.findingId), [latest]);
});

const call = (id: string, name: string, args: object) => ({ id, name, args: JSON.stringify(args) });
const reply = (...calls: AssistantTurn['calls']): AssistantTurn => ({
  role: 'assistant',
  text: '',
  calls,
});

test('malformed child arguments never start, while an unmatched locator stays item-local', async (t) => {
  const rows: Log[] = [];
  const finished = Promise.withResolvers<void>();
  const bootId = randomUUID();
  const run = {
    id: randomUUID(),
    signal: t.signal,
    session: { cwd: '.', bookId: 'fixture' },
    diagnostic(event: string, fields?: Log['fields']) {
      if (event === 'task.finished') finished.resolve();
      const safe = validateDiagnostic('worker', { event, fields }, new Uint8Array(32));
      if (safe) rows.push({ ...safe, bootId, source: 'worker', logSeq: rows.length });
    },
  } as RunContext;
  let sourceId = '';
  const provider = new ScriptedProvider([
    () => reply(call('fetch', 'web_fetch', { url })),
    ({ history }) => {
      const last = history.at(-1);
      assert.equal(last?.role, 'tool');
      const page = last.result.value;
      assert.ok(isPlanningPage(page) && page.kind === 'planning-source');
      sourceId = page.sourceId;
      return reply(call('discover', 'tool_search', { query: 'read_task_source' }));
    },
    () =>
      reply(
        call('bad-read', 'read_task_source', { sourceId, paragraph: 2, radius: 3 }),
        call('bad-report', 'task_report', {
          status: 'progress',
          evidence: [{ point: 'dial', paragraph: 0 }],
        }),
      ),
    () => reply(call('read', 'read_task_source', { sourceId, literal: '海港版第七期', radius: 1 })),
    ({ history }) => {
      const last = history.at(-1);
      assert.equal(last?.role, 'tool');
      const page = last.result.value;
      assert.ok(isPlanningPage(page) && page.kind === 'planning-source');
      assert.deepEqual(
        page.paragraphs.filter((row) => row.match).map((row) => row.paragraph),
        [1, 2],
      );
      return reply(
        call('report', 'task_report', {
          status: 'progress',
          evidence: [
            { ...fact, sourceId, excerpt: 'not in this snapshot' },
            { ...fact, sourceId, excerpt: condition },
          ],
        }),
      );
    },
    ({ history }) => {
      const last = history.at(-1);
      assert.equal(last?.role, 'tool');
      const receipt = last.result.value as { unmatched: string[]; recorded: { findingId: string }[] };
      assert.deepEqual(receipt.unmatched, ['dial']);
      assert.equal(receipt.recorded.length, 1);
      return reply(call('confirm', 'task_report', { status: 'progress', answers: receipt.recorded }));
    },
  ]);
  const tasks = createTaskTools(
    run,
    provider,
    webResearchTools(async () => new Response(hardCut)),
  );
  t.after(() => tasks.close());
  const [start, wait] = tasks.tools;
  const { taskId } = (await start.execute(
    { brief: 'dial', deliverable: 'one fact', planningResearch: brief },
    run,
  )) as { taskId: string };
  await finished.promise;
  const result = (await wait.execute({ taskIds: [taskId], waitMs: 3000 }, run)) as TaskWaitResult;
  assert.equal(result.tasks[0].status, 'completed');
  assert.equal(result.tasks[0].report?.findings?.[0].excerpt, condition);
  for (const tool of ['read_task_source', 'task_report']) {
    const calls = rows.filter((r) => r.fields.taskId === taskId && r.fields.tool === tool);
    const rejected = calls.filter((r) => r.event === 'tool.rejected');
    assert.deepEqual(
      rejected.map((r) => r.fields.reason),
      ['invalid_arguments'],
    );
    const started = calls.filter((r) => r.event === 'tool.started');
    assert.equal(started.length, tool === 'task_report' ? 2 : 1);
    for (const call of started) {
      assert.notEqual(call.fields.callId, rejected[0].fields.callId);
      assert.ok(
        calls.some((r) => r.event === 'tool.finished' && r.fields.callId === call.fields.callId),
      );
    }
  }
  assert.equal(rows.filter((r) => r.event === 'task.finding_ready').length, 1);
  assert.ok(!rows.some((r) => r.event === 'workspace.document.committed'));
});

async function exercise(t: TestContext, useWindow: boolean) {
  const root = await mkdtemp(join(tmpdir(), 'fw-planning-source-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'library'));
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
  const book = await workspace.createBook({ title: 'Tide chart', summary: 'controlled' });
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}));
  await runs.init();
  const session = await runs.create({ cwd: root, bookId: book.id }, 'Fixture');
  const busy = Promise.withResolvers<void>(),
    settled = Promise.withResolvers<void>();
  const rows: Log[] = [];
  const bootId = randomUUID();
  const requests: string[] = [];
  const credits: FindingProbeRow[] = [];
  const rephrased = '每晚只可使用一次';
  let confirmation: string | undefined;
  let repeated = 0,
    reused = 0;
  const reads = webResearchTools(async (input) => {
    requests.push(String(input));
    await busy.promise;
    return new Response(text, { headers: { 'content-type': 'text/plain' } });
  });
  let sourceId = '',
    child = 0,
    parent = 0;
  function childTurn({ history, system, tools }: ModelRequest) {
    const last = history.at(-1);
    switch (child++) {
      case 0:
        assert.match(system, /标题不能证明效果.*缩小结论/u);
        assert.ok(!tools.some((tool) => tool.name === 'read_task_source'));
        assert.match(
          tools.find((tool) => tool.name === 'task_report')!.description,
          /连续逐字 excerpt/u,
        );
        return reply(call('get', 'web_fetch', { url }));
      case 1: {
        assert.equal(last?.role, 'tool');
        const page = last.result.value;
        assert.ok(isPlanningPage(page) && page.kind === 'planning-source');
        sourceId = page.sourceId;
        return reply(call('find', 'tool_search', { query: 'read_task_source' }));
      }
      case 2:
        assert.match(
          tools.find((tool) => tool.name === 'read_task_source')!.description,
          /literal.*radius.*match/u,
        );
        if (useWindow)
          return reply(call('window', 'read_task_source', { sourceId, literal: heading, radius: 1 }));
        return reply(
          ...[1, 2, 3].map((paragraph) =>
            call('p' + paragraph, 'read_task_source', { sourceId, paragraph }),
          ),
        );
      case 3: {
        const passages = history.slice(useWindow ? -1 : -3).flatMap((row) => {
          assert.equal(row.role, 'tool');
          const page = row.result.value;
          assert.ok(isPlanningPage(page) && page.kind === 'planning-source');
          return page.paragraphs;
        });
        assert.deepEqual(
          passages.map((p) => p.paragraph),
          [1, 2, 3],
        );
        assert.equal(passages[2].text, condition);
        const location = useWindow ? { excerpt: passages[2].text } : { paragraph: 3 };
        const evidence = facts.map((claim) => ({ ...fact, claim, sourceId, ...location }));
        return reply(call('usable', 'task_report', { status: 'progress', evidence }));
      }
      case 4:
        assert.equal(last?.role, 'tool');
        assert.doesNotMatch(JSON.stringify(last.result), /"need"|"claim"|"version"|"findings"/u);
        return reply(call('points', 'read_task_source', { point: 'dial' }));
      case 5: {
        assert.equal(last?.role, 'tool');
        const page = last.result.value;
        assert.ok(isPlanningPage(page) && page.kind === 'planning-points');
        assert.ok(page.points[0].findingId);
        assert.equal(page.points[0].need, brief.required[0].need);
        assert.deepEqual(
          page.points[0].findings.map((item) => item.claim),
          [facts[1], facts[0]],
        );
        if (useWindow) confirmation = page.points[0].findingId;
        const answer = useWindow
          ? { point: 'dial', findingId: page.points[0].findingId }
          : { ...fact, sourceId, paragraph: 3, claim: rephrased };
        return reply(call('answer', 'task_report', { status: 'progress', answers: [answer] }));
      }
      default:
        assert.fail('no child turn after resolution');
    }
  }
  async function parentTurn({ history, tools }: ModelRequest) {
    assert.ok(!tools.some((tool) => tool.name === 'read_task_source'));
    const last = history.at(-1);
    switch (parent++) {
      case 0:
        return reply(
          call('start', 'start_task', {
            brief: 'dial',
            deliverable: 'two facts',
            planningResearch: brief,
          }),
        );
      case 1: {
        assert.equal(last?.role, 'tool');
        const { taskId } = last.result.value as { taskId: string };
        busy.resolve();
        await settled.promise;
        return reply(call('read', 'read_task_report', { taskId, point: 'dial' }));
      }
      case 2: {
        assert.equal(last?.role, 'tool');
        const page = last.result.value;
        assert.ok(isPlanningFindingsPage(page));
        if (confirmation)
          assert.ok(page.entries.some((entry) => entry.findingId === confirmation && entry.qualified));
        // Only this scripted synonym is known to repeat an earlier fact.
        repeated = page.entries.filter((item) => item.claim === rephrased).length;
        const taskFindings = facts.map((quote) => {
          const entry = page.entries.find((item) => item.claim === quote);
          assert.ok(entry && entry.qualified && supports(entry.excerpt, quote));
          assert.equal(entry.citation, citation);
          assert.equal(entry.version, brief.sourceScope);
          assert.equal(entry.excerpt, condition);
          return { findingId: entry.findingId, quote };
        });
        return reply(
          call('save', 'book_apply_changes', {
            operations: [
              {
                action: 'create',
                type: 'subject',
                id: 'dial',
                fields: { name: heading, kind: 'item' },
                body: facts.join('，') + '。 ' + citation,
                taskFindings,
              },
            ],
          }),
        );
      }
      default:
        return reply();
    }
  }
  const provider: ModelProvider = {
    effort: 'default',
    async turn(request) {
      request.onDispatch?.(request.spanId!);
      // Timestamp only the calls made to this scripted provider, not inferred gateway requests.
      request.diagnostic?.('model.budget_dispatched');
      try {
        return request.system.includes('只读子任务') ? childTurn(request) : await parentTurn(request);
      } finally {
        request.diagnostic?.('model.finished');
      }
    },
  };
  runs.start(
    session.id,
    'Prepare a material',
    async (run) => {
      const tasks = createTaskTools(run, provider, reads);
      const write = bookApplyChangesTool(workspace, book.id, tasks.findings);
      try {
        await runAgent(
          run,
          provider,
          'fixture',
          [],
          'Prepare a material',
          [...tasks.tools, write],
          undefined,
          {
            bootstrap: ['start_task', 'read_task_report', write.name],
            taskHandoff: tasks.handoff,
            continueWindows: true,
          },
        );
      } finally {
        busy.resolve();
        await tasks.close();
      }
    },
    'default',
    (event, fields) => {
      if (event === 'task.finished') settled.resolve();
      if (event === 'task.finding_committed' && fields?.documentRef === 'subject/dial') {
        credits.push({
          event: 'credit',
          time: Date.now(),
          document: findingFileKey('subject', 'dial'),
          taskId: String(fields.taskId),
          callId: String(fields.callId),
          creditId: String(fields.creditId),
          revision: String(fields.revision),
          planningFinding: !!fields.findingId,
        });
      }
      if (
        confirmation &&
        event === 'task.research_report' &&
        fields?.taskStatus === 'completed' &&
        fields.answeredCount === 1 &&
        fields.newFindingCount === 0
      )
        reused++;
      const safe = validateDiagnostic('worker', { event, fields }, new Uint8Array(32));
      if (safe) {
        const row = {
          ...safe,
          source: 'worker',
          bootId,
          logSeq: rows.length,
          time: new Date().toISOString(),
        };
        rows.push(row);
      }
    },
  );
  await runs.wait(session.id);
  const view = runs.get(session.id);
  assert.equal(view.run?.status, 'completed', view.run?.error ?? 'scripted run did not finish');
  assert.deepEqual(requests, [url]);
  const saved = await workspace.readDocument(book.id, { type: 'subject', id: 'dial' });
  assert.equal(saved.body, facts.join('，') + '。 ' + citation);
  const sessionFile = await readFile(join(root, 'state', 'sessions', `${session.id}.jsonl`), 'utf8');
  assert.doesNotMatch(
    sessionFile + JSON.stringify(rows),
    /PRIVATE_ARCHIVE|星潮罗盘|退潮时|publisher\.example/u,
  );
  assert.ok(sourceId && !(sessionFile + JSON.stringify(rows)).includes(sourceId));
  assert.equal(rows.filter((r) => r.event === 'web.source_dispatched').length, 1);
  assert.deepEqual(
    rows.filter((r) => r.event === 'task.summary_ready').map((r) => r.fields.kind),
    ['progress', 'terminal'],
  );
  const [observation] = planningEvidenceObservations(rows);
  assert.equal(observation.terminal, 'completed');
  assert.equal(observation.firstQualifiedOutcome, 'dispatched');
  const documents = (await workspace.readIndexed(book.id)).documents;
  assert.deepEqual(
    documents.filter((d) => ['subject', 'clue', 'chapter'].includes(d.type)).map((d) => d.id),
    ['dial'],
  );
  const retained = planningCredits(finalFindingCredits(documents, rows, credits), rows);
  assert.equal(retained.length, 2);
  assert.ok(retained.every((item) => item.qualified));
  const quality = {
    repeated,
    reused,
    firstDispatches: observation.dispatched,
    retained: new Set(retained.map((item) => item.findingId)).size,
  };
  const firstSeq = rows.find((r) => r.event === 'task.finding_ready' && r.fields.qualified)?.logSeq;
  assert.ok(firstSeq !== undefined);
  const work = (before: boolean) => {
    const stats = before ? observation.beforeFirstQualified : observation.afterFirstQualified;
    assert.ok(stats);
    const period = rows.filter(
      (r) =>
        r.fields.taskId === observation.taskId && (before ? r.logSeq < firstSeq : r.logSeq > firstSeq),
    );
    const local = period.filter(
      (r) => r.event === 'tool.started' && r.fields.tool === 'read_task_source',
    );
    return {
      search: stats.searches,
      fetch: stats.fetches,
      repeats: stats.repeatSourceReads,
      local: stats.localCalls,
      localTurns: new Set(local.map((r) => r.fields.turn)).size,
      model: period.filter((r) => r.event === 'model.budget_dispatched').length,
    };
  };
  const { firstQualifiedReadyMs, firstQualifiedSentMs, inFlightMs, cancelledRequestMs } = observation;
  assert.ok(firstQualifiedReadyMs !== null && firstQualifiedSentMs !== null && inFlightMs !== null);
  assert.ok(firstQualifiedSentMs - firstQualifiedReadyMs >= inFlightMs);
  assert.equal(cancelledRequestMs, null);
  // A truncated trace does not provide a classified first-finding comparison.
  const [incomplete] = planningEvidenceObservations(rows.filter((r) => r.event !== 'run.finished'));
  assert.equal(incomplete.outcome, 'unknown');
  assert.equal(incomplete.beforeFirstQualified, null);
  const before = work(true),
    after = work(false);
  const parentRequests = rows.filter(
    (r) => r.event === 'model.budget_dispatched' && r.fields.lane === 'agent',
  ).length;
  assert.equal(parentRequests, 4);
  t.diagnostic(
    JSON.stringify({
      script: useWindow ? 'window' : 'single',
      quality,
      before,
      after,
      parentRequests,
      firstQualifiedReadyMs,
      firstQualifiedSentMs,
      inFlightMs,
      cancelledRequestMs,
    }),
  );
  return { quality, body: saved.body, before, after };
}

test(
  'equivalent saved facts: compare three single reads and rephrasing with a window and ID reuse',
  { timeout: 10000 },
  async (t) => {
    const baseline = await exercise(t, false);
    const windowed = await exercise(t, true);
    assert.equal(windowed.body, baseline.body);
    assert.deepEqual(baseline.quality, { repeated: 1, reused: 0, firstDispatches: 3, retained: 2 });
    assert.deepEqual(windowed.quality, { repeated: 0, reused: 1, firstDispatches: 2, retained: 2 });
    assert.deepEqual(baseline.before, {
      search: 0,
      fetch: 1,
      repeats: 0,
      local: 3,
      localTurns: 1,
      model: 4,
    });
    assert.deepEqual(windowed.before, { ...baseline.before, local: 1 });
    assert.deepEqual(baseline.after, {
      search: 0,
      fetch: 0,
      repeats: 0,
      local: 1,
      localTurns: 1,
      model: 2,
    });
    assert.deepEqual(windowed.after, baseline.after);
  },
);
