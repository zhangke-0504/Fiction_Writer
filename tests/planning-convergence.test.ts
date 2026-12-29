import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import type { ReadHandoff } from '../electron/agent/active-book-evidence.js';
import { recentCycleLimit } from '../electron/agent/active-context.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { inputEstimate } from '../electron/agent/context-budget.js';
import { runAgent } from '../electron/agent/loop.js';
import type { ModelRequest, ModelProvider } from '../electron/agent/model.js';
import type { RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider, type Script } from '../electron/agent/scripted.js';
import { isPlanningFindingsPage, PlanningResearch } from '../electron/agent/task-planning.js';
import { isPlanningPage, projectPlanningPage } from '../electron/agent/task-sources.js';
import { fitTaskUpdates } from '../electron/agent/task-context.js';
import type { PlanningFinding } from '../electron/agent/task-planning.js';
import type { TaskWaitResult } from '../electron/agent/task-result.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import { webResearchTools } from '../electron/agent/web-research.js';
import { diagnosticScope } from '../shared/diagnostics.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import { call, lastTool, planningBook, reply } from './planning-fixture.js';

const url = 'https://publisher.example/lamp';
const version = '海港版';
const brief = {
  question: '潮汐灯的设定',
  use: '主体卡：潮汐灯',
  sourceScope: version,
  officialHosts: ['publisher.example'],
  required: [
    { key: 'owner', need: '持有者' },
    { key: 'limit', need: '使用次数和重置条件' },
  ],
};
const entry = '海港版：潮汐灯归守塔人所有，能照出暗礁。';
const reset = '海港版：仅在退潮后重置次数。';
const heading = '海港版：潮汐灯';
const uses = '海港版：潮汐灯只可启用两次。';
const wrong = '山城版：每夜重置，冬至停用。';
// Reviewed, exact passages in this synthetic archive only. A heading cannot establish
// the effect; a different edition cannot supply either the reset or the retirement date.
const support = { owner: [entry], effect: [entry], limit: [uses, reset], retirement: [] };
type Point = keyof typeof support;
type Frame = { visible: string[]; canReport: boolean };

function firstSufficient(frames: Frame[], point: Point) {
  const needed = support[point];
  const seen = new Set<string>();
  for (const [i, frame] of frames.entries()) {
    for (const text of frame.visible) seen.add(text);
    if (frame.canReport && needed.length && needed.every((text) => seen.has(text))) return i;
  }
  return null;
}

const owner = {
  point: 'owner',
  version,
  applicability: 'direct',
  claim: '归守塔人所有',
  url,
  excerpt: entry,
};

function page(task: PlanningResearch, address = url, text = entry): ReadHandoff {
  const value = task.sources.prepare({ url: address, text, citation: '[来源](<' + address + '>)' });
  return { tool: 'web_fetch', result: { ok: true, value } };
}

function withCandidate() {
  const task = new PlanningResearch(brief);
  const first = page(task);
  task.preview([first]).commit();
  task.observeWeb(first.result);
  const saved = task.accept({ evidence: [owner] }, 'progress');
  assert.equal(saved.qualifiedCount, 1);
  return task;
}

const failed = { tool: 'web_fetch', result: { ok: false } };
const search = (results: unknown[], limited = false): ReadHandoff => ({
  tool: 'web_search',
  result: { ok: true, value: { results, limited } },
});

test('a saved candidate must not hide the outcome of the projected batch', () => {
  const task = withCandidate();
  const target = page(task, url + '/reset', reset);
  const cases: [ReadHandoff, RegExp][] = [
    [target, /目标站有新原文/u],
    [search([{ url }], true), /搜索候选.*定位/u],
    [search([], true), /未装入搜索候选/u],
    [search([]), /搜索无匹配/u],
    [{ tool: 'web_search', result: { ok: false, reason: 'http_error' } }, /搜索失败/u],
    [failed, /抓取失败/u],
  ];
  for (const [input, expected] of cases) {
    const { hint } = task.preview([input]).data;
    assert.match(hint, expected);
    assert.match(hint, /answers.*findingId/u);
  }
  for (const batch of [
    [target, failed],
    [failed, target],
  ]) {
    const { hint } = task.preview(batch).data;
    assert.match(hint, /目标站有新原文/u);
    assert.match(hint, /抓取失败/u);
    assert.match(hint, /answers.*findingId/u);
  }
  assert.equal(task.preview([]).data.distinctSources, 1, 'uncommitted previews are disposable');
});

test('a new lead and a repeated target are not a new first-party source', () => {
  const task = withCandidate();
  const lead = page(task, 'https://other.example/lamp');
  const batch = [page(task), lead];
  for (const inputs of [batch, [...batch].reverse()]) {
    const { hint } = task.preview(inputs).data;
    assert.match(hint, /重复/u);
    assert.match(hint, /线索/u);
    assert.doesNotMatch(hint, /目标站有新原文/u);
    assert.match(hint, /findingId/u);
  }
});

test('fixture: scope sufficiency by point, edition, visible prefix and report opportunity', () => {
  const frame = (...visible: string[]) => ({ visible, canReport: true });
  const archive = [frame(heading), frame(entry, uses, wrong)];
  assert.equal(firstSufficient(archive.slice(0, 1), 'effect'), null);
  assert.equal(firstSufficient(archive, 'owner'), 1);
  assert.equal(firstSufficient(archive, 'effect'), 1, 'same passage, independent fact');
  assert.equal(firstSufficient(archive, 'limit'), null, 'only one necessary condition');
  assert.equal(firstSufficient(archive, 'retirement'), null, 'wrong edition only');
  const later = [...archive, ...Array.from({ length: 21 }, () => frame()), frame(reset)];
  assert.equal(firstSufficient(later, 'owner'), 1, 'the earlier observation survives compaction');
  assert.equal(firstSufficient(later, 'limit'), later.length - 1);
  assert.equal(firstSufficient([{ visible: [entry], canReport: false }, frame()], 'effect'), 1);
});

test('point advice does not treat missing, old or task-wide gaps as decisions', () => {
  const task = new PlanningResearch({
    ...brief,
    required: [...brief.required, ...['a', 'b', 'c', 'd'].map((key) => ({ key, need: key }))],
  });
  const first = page(task);
  task.observeWeb(first.result);
  const lead = { ...owner, point: 'a', applicability: 'wrong_version' };
  task.accept({ evidence: [lead] }, 'progress');
  assert.match(task.preview([]).data.hint, /线索.*不能确认/u);
  task.observeWeb(page(task, url + '/uses', uses).result);
  const count = { ...owner, point: 'limit', claim: '启用两次', url: url + '/uses', excerpt: uses };
  const saved = task.accept(
    { evidence: [owner, { ...count, gap: '缺重置条件' }], gap: '总备注' },
    'progress',
  );
  task.observeWeb(page(task, url + '/reset', reset).result);
  const condition = { ...count, claim: '退潮后重置', url: url + '/reset', excerpt: reset };
  task.accept({ evidence: [condition] }, 'progress');
  const { points, morePoints, hint, pendingCount } = task.preview([]).data;
  assert.equal(points.length, 4);
  assert.equal(morePoints, 2);
  assert.equal(pendingCount, 6);
  assert.equal(points.find((p) => p.point === 'limit')?.gap, '缺重置条件');
  assert.equal(points.find((p) => p.point === 'owner')?.gap, undefined);
  assert.equal(points.find((p) => p.point === 'owner')?.findingId, saved.recorded[0].findingId);
  assert.match(hint, /任务备注.*复核.*gap.*条件齐.*findingId/u);
  assert.doesNotMatch(hint, /缺重置条件|总备注|归守塔人/u);
  task.accept({ evidence: ['a', 'b', 'c', 'd'].map((point) => ({ ...lead, point })) }, 'progress');
  const view = task.pointPage(0, 1, 'limit');
  const targeted = task.preview([{ tool: 'read_task_source', result: { ok: true, value: view } }]).data;
  assert.ok(!targeted.points.some((row) => row.point === 'limit'));
  assert.match(targeted.hint, /复核.*gap.*findingId/u);
  const unknown = new PlanningResearch({ ...brief, officialHosts: [] });
  assert.match(unknown.preview([]).data.hint, /未指明第一方目标.*线索.*unverified/u);
});

test('batch advice is bounded, covers more than the six recent results and does not replay failures', () => {
  const task = new PlanningResearch(brief);
  const target = page(task);
  const inputs = [
    target,
    { tool: 'web_fetch', result: { ok: true, value: { projection: 'reference' } } },
    ...Array<ReadHandoff>(10).fill(failed),
  ];
  const batch = task.preview(inputs);
  assert.match(batch.data.hint, /立即 task_report.*仅有引用.*抓取失败.*evidence/u);
  assert.equal(batch.data.hint, task.preview([...inputs, ...inputs.slice(1)]).data.hint);
  assert.deepEqual(batch.data.recent, Array(6).fill('fetchFailed'));
  batch.commit();
  const after = task.preview([{ tool: 'task_report', result: { ok: true } }]).data;
  assert.deepEqual(after.recent, batch.data.recent);
  assert.doesNotMatch(after.hint, /抓取失败|目标站有新原文/u);
  assert.equal(task.count(), 0);
});

test('only visible point rows guide a decision; a lookup does not change the web trail or points', () => {
  const task = withCandidate();
  task.preview([search([])]).commit();
  const view = task.pointPage(0, 1, 'owner');
  const before = task.preview([]).data;
  for (const [value, expected] of [
    [view, /刚展示的必查点/u],
    [task.pointPage(1, 1, 'owner'), /空页/u],
    [projectPlanningPage(view, 0).value, /未装入必查点/u],
    [{ pageState: 'unavailable' }, /回看不可用/u],
  ] as const) {
    const preview = task.preview([{ tool: 'read_task_source', result: { ok: true, value } }]);
    const { hint } = preview.data;
    assert.match(hint, expected);
    assert.match(hint, /answers.*findingId/u);
    assert.doesNotMatch(hint, /搜索无匹配|view=points/u);
    if (value !== view) assert.doesNotMatch(hint, /刚展示/u);
    preview.commit();
    assert.deepEqual(task.preview([]).data, before);
    assert.equal(task.count(), 1);
  }
});

// D: only the two named entries in this directory lead to evidence. The directory itself
// never satisfies a point. The lamp's paragraphs 2 and 3 plus the separate reset are needed.
const listing = [
  '[PRIVATE_INDEX_LAMP](' + url + ')',
  '[Conditions](' + url + '/reset)',
  ...Array.from({ length: 80 }, (_, i) => '[Other archive item ' + i + '](' + url + '/other-' + i + ')'),
].join('\n');
const fetchLamp = () => reply(call('lamp', 'web_fetch', { url }));
const report = (id: string, items: object) =>
  reply(call(id, 'task_report', { status: 'progress', ...items }));
const single = [brief.required[0]];

async function startChild(
  t: TestContext,
  required: typeof brief.required,
  steps: Script[],
  options: {
    inputTokenBudget?: number;
    cancelAfter?: number;
    roundLimit?: number;
    bookId?: string;
    cwd?: string;
    boundary?: unknown;
    beforeReset?: () => Promise<void>;
  } = {},
) {
  const trace = collectDiagnostics();
  const controller = new AbortController();
  const finished = Promise.withResolvers<string>();
  const persisted: unknown[] = [];
  const ctx: RunContext = {
    id: randomUUID(),
    signal: AbortSignal.any([t.signal, controller.signal]),
    session: {
      id: randomUUID(),
      cwd: options.cwd ?? '.',
      bookId: options.bookId ?? 'fixture',
      label: 'fixture',
      updated: '',
    },
    text() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
    async recordTool(row) {
      persisted.push(row);
    },
    async line(row) {
      persisted.push(row);
    },
    diagnostic(event, fields) {
      trace.report(event, fields);
      if (event === 'task.finished') finished.resolve(String(fields?.taskStatus));
    },
  };
  const wires: ModelRequest[] = [];
  const parentSpans: string[] = [];
  const actions = new Map<string, { tool: string; noEntryNavigation: boolean }[]>();
  const noEntry = new Set<string>();
  const fetches: string[] = [];
  const scripted = new ScriptedProvider([...steps]);
  let failure: unknown;
  const provider: ModelProvider = {
    effort: 'default',
    inputTokenBudget: options.inputTokenBudget,
    async turn(request) {
      if (wires.length === options.cancelAfter) controller.abort();
      request.signal.throwIfAborted();
      try {
        const answer = await scripted.turn({
          ...request,
          onDispatch(span) {
            request.onDispatch?.(span);
            wires.push(request);
            for (const row of currentResults(request)) {
              const page = row.result.value;
              if (!isPlanningPage(page) || page.kind !== 'planning-source' || page.offset !== undefined)
                continue;
              if (page.linkHint === 'noneVisible') noEntry.add(page.url);
              else noEntry.delete(page.url);
            }
          },
        });
        actions.set(
          request.spanId!,
          answer.calls.map((c) => {
            const args = JSON.parse(c.args);
            return {
              tool: c.name,
              noEntryNavigation:
                c.name === 'web_fetch' && args.view === 'links' && noEntry.has(args.url),
            };
          }),
        );
        return answer;
      } catch (error) {
        failure = error;
        throw error;
      }
    },
  };
  const tasks = createTaskTools(
    ctx,
    provider,
    webResearchTools(async (input) => {
      fetches.push(String(input));
      if (String(input) === url + '/catalog') return new Response(listing);
      if (String(input) === url + '/nav')
        return new Response(
          '<nav><a href="' + condition.url + '">复位附录</a></nav><main>' + uses + '</main>',
          { headers: { 'content-type': 'text/html' } },
        );
      if (String(input) === url)
        return new Response([heading, entry, uses, 'PRIVATE_SURPLUS'].join('\n'));
      if (String(input) === url + '/reset') {
        await options.beforeReset?.();
        return new Response(reset);
      }
      if (String(input) === url + '/old') return new Response(wrong);
      if (String(input) === fullRule.url) return new Response(fullRule.excerpt);
      if (String(input) === longCount.url) return new Response(uses);
      return new Response('', { status: 404 });
    }),
    options.roundLimit,
  );
  t.after(() => tasks.close());
  const { taskId } = (await tasks.tools[0].execute(
    {
      brief: 'lamp',
      deliverable: 'facts',
      planningResearch: { ...brief, required, boundary: options.boundary },
    },
    {
      ...ctx,
      diagnostic: diagnosticScope(trace.report, { runId: ctx.id, callId: randomUUID() }),
    },
  )) as { taskId: string };
  const active = {
    trace,
    ctx,
    tasks,
    taskId,
    persisted,
    wires,
    fetches,
    required,
    actions,
    parentSpans,
  };
  return {
    ...active,
    finish: async () => {
      const status = await finished.promise;
      if (failure) throw failure;
      assert.deepEqual(trace.rejected, []);
      assert.doesNotMatch(
        JSON.stringify([trace.rows, persisted]),
        /PRIVATE_SURPLUS|PRIVATE_INDEX_LAMP|investigation|潮汐灯|publisher\.example/u,
      );
      return { ...active, status };
    },
  };
}

async function runChild(...args: Parameters<typeof startChild>) {
  return (await startChild(...args)).finish();
}

test(
  'after compaction the child can act on the viewed candidate without another lookup',
  { timeout: 8000 },
  async (t) => {
    const steps: Script[] = [
      fetchLamp,
      () => report('early', { evidence: [owner] }),
      () => reply(call('discover', 'tool_search', { query: 'read_task_source' })),
      ...Array.from(
        { length: recentCycleLimit },
        (_, i) => () => reply(call('index' + i, 'read_task_source', {})),
      ),
      () => reply(call('points', 'read_task_source', { point: 'owner' })),
      (request) => {
        const last = lastTool(request);
        const page = last.value;
        assert.ok(isPlanningPage(page) && page.kind === 'planning-points');
        const [{ point, findingId, findings }] = page.points;
        assert.ok(findingId && findings[0].claim === owner.claim);
        assert.match(last.investigation!.hint, /刚展示.*answers.*findingId/u);
        assert.doesNotMatch(
          JSON.stringify(request.history.slice(0, -1)),
          /"early"|归守塔人所有|"investigation"/u,
        );
        return report('answer', { answers: [{ point, findingId }] });
      },
    ];
    // Deliberately exercise projection beyond the production planning window.
    const trial = await runChild(t, single, steps, { roundLimit: steps.length });
    const { wires, status, trace, fetches, persisted } = trial;
    assert.equal(status, 'completed');
    assert.deepEqual(fetches, [url]);
    assert.equal(wires.length, steps.length);
    assert.match(wires[0].system, /逐点.*unverified.*partial/u);
    const tool = wires[0].tools.find((row) => row.name === 'task_report')!;
    assert.match(tool.description, /progress.*answers.*evidence.*unverified.*partial.*整个任务/u);
    assert.match(tool.description, /同轮先报.*再 web_fetch.*收到后才可引用.*一次答完/u);
    assert.match(wires[0].system, /代表 ID 不等于已答.*先 task_report.*再定向读.*不预引/u);
    assert.match(tool.description, /原档已证次数.*保留原 ID.*只写重置.*两项才可合写/u);
    assert.match(JSON.stringify(tool.schema), /本条连续原文直接支持.*不借其他出处/u);
    assert.deepEqual(tool.schema.required, ['status']);
    assert.equal(trace.rows.filter((row) => row.event === 'task.finding_ready').length, 1);
    assert.equal(trace.rows.filter((row) => row.event === 'web.source_dispatched').length, 1);
    assert.deepEqual(persisted, []);
    assert.deepEqual(measure(trial, [{}, { owner: 'answered' }])?.combined, {
      requests: steps.length - 2,
      search: 0,
      fetch: 0,
      local: recentCycleLimit + 1,
    });
  },
);

test(
  'a small budget drops only the hint; cancellation before dispatch exposes no new source',
  { timeout: 8000 },
  async (t) => {
    const steps = [fetchLamp, () => report('answer', { answers: [owner] })];
    const boundary = { mode: 'listed', entries: [url] };
    const normal = await runChild(t, single, steps, { boundary });
    assert.match(lastTool(normal.wires[1]).investigation!.hint, /完整实读.*仅限清单/u);
    const { system, history, tools } = normal.wires[1];
    assert.ok(lastTool(normal.wires[1]).investigation);
    // Fit the complete original tool result, but leave no space for the optional annotation.
    const bare = history.map((row) =>
      row.role !== 'tool' ? row : { ...row, result: { ...row.result, investigation: undefined } },
    );
    const inputTokenBudget = inputEstimate(system, bare, tools);
    const tight = await runChild(t, single, steps, { inputTokenBudget, boundary });
    assert.equal(tight.status, 'completed');
    assert.equal(tight.wires.length, 2);
    assert.equal(lastTool(tight.wires[1]).investigation, undefined);
    assert.match(JSON.stringify(lastTool(tight.wires[1]).value), /PRIVATE_SURPLUS/u);
    const cancelled = await runChild(t, single, steps, { cancelAfter: 1 });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.wires.length, 1);
    assert.deepEqual(cancelled.fetches, [url]);
    assert.ok(
      !cancelled.trace.rows.some((row) =>
        ['web.source_dispatched', 'task.finding_ready'].includes(row.event),
      ),
    );
  },
);

const effect = { ...owner, point: 'effect', claim: '能照出暗礁' };
const count = { ...owner, point: 'limit', excerpt: uses, claim: '只可启用两次' };
// The original URL and its citation exceed one automatic notice but fit a targeted read.
const longCount = { ...count, url: (url + '/original/').padEnd(2048, 'a') };
const condition = { ...count, url: url + '/reset', excerpt: reset, claim: '仅在退潮后重置次数' };
const fullRule = {
  ...count,
  claim: '只可启用两次，且仅在退潮后重置次数',
  excerpt: '海港版：潮汐灯只可启用两次，且仅在退潮后重置次数。',
  url: url + '/full',
};
// P1: the two independent facts can be reported as soon as the lamp page arrives.
// E1: the count and reset need different sources. E2: one passage proves both.
const earlyPoints = [...brief.required, { key: 'effect', need: '能照出什么' }];
test('P1/E1/E2: distinguish a reportable fact from all conditions being available', () => {
  const first = { visible: [entry, uses], canReport: true };
  const late = { visible: [reset], canReport: true };
  assert.deepEqual(
    earlyPoints.map((p) => firstSufficient([first, late], p.key as Point)),
    [0, 1, 0],
  );
  assert.equal(firstSufficient([first], 'limit'), null);
  assert.ok(!condition.excerpt.includes(count.claim));
  assert.ok(fullRule.excerpt.includes(count.claim) && fullRule.excerpt.includes(condition.claim));
});

const retirement = {
  ...owner,
  url: url + '/old',
  excerpt: wrong,
  point: 'retirement',
  claim: '冬至停用',
  applicability: 'wrong_version',
  version: '山城版',
};
const missing = { point: 'retirement', reason: '只有山城版记载停用日期，海港版无可核对的出处' };

// G: the same edition's supplement arrives late. The old edition cannot prove retirement.
async function resolveLamp(t: TestContext, partial: boolean, book?: { bookId: string; cwd: string }) {
  const required = [...earlyPoints];
  if (partial) required.push({ key: 'retirement', need: '停用日期' });
  const steps: Script[] = [
    () =>
      reply(
        call('lamp', 'web_fetch', { url }),
        call('old', 'web_fetch', { url: retirement.url }),
        ...(partial ? [call('tools', 'tool_search', { query: 'read_task_source' })] : []),
      ),
    () => report('first', { evidence: [owner], answers: partial ? [retirement] : [] }),
    (request) => {
      const { recorded, pending } = lastTool(request).value as {
        recorded: { findingId: string }[];
        pending: string[];
      };
      assert.deepEqual(
        pending,
        required.map((p) => p.key),
        'neither a title nor a wrong edition closes a point',
      );
      return report('mix', {
        answers: [{ point: 'owner', findingId: recorded[0].findingId }, effect],
        evidence: [{ ...count, gap: '重置条件' }],
        unverified: partial ? [missing] : [],
      });
    },
    (request) => {
      const receipt = lastTool(request).value as { pending: string[]; unverified: unknown[] };
      assert.deepEqual(receipt.pending, ['limit']);
      assert.deepEqual(receipt.unverified, partial ? [missing] : []);
      return reply(
        ...(partial ? [call('recover', 'read_task_source', { view: 'findings', point: 'limit' })] : []),
        call('locate', 'web_search', { query: '潮汐灯 重置' }),
      );
    },
    (request) => {
      if (partial) {
        const read = request.history.at(-2);
        assert.equal(read?.role, 'tool');
        const view = read.result.value;
        assert.ok(isPlanningPage(view) && view.kind === 'planning-point-findings');
        assert.deepEqual(
          view.rows.map((item) => item.excerpt),
          [uses],
        );
      }
      assert.match(lastTool(request).investigation!.hint, /搜索失败.*复核.*gap/u);
      return reply(
        call('reset', 'web_fetch', { url: condition.url }),
        call('missing', 'web_fetch', { url: url + '/other' }),
      );
    },
    (request) => {
      assert.match(lastTool(request).investigation!.hint, /目标站有新原文.*抓取失败.*findingId/u);
      return report('last', { answers: [condition] });
    },
  ];
  const trial = await runChild(t, required, steps, book);
  assert.equal(trial.wires.length, steps.length);
  assert.equal(trial.fetches.length, 5);
  assert.equal(trial.status, partial ? 'partial' : 'completed');
  const reports = trial.trace.rows.filter((row) => row.event === 'task.research_report');
  assert.deepEqual(
    reports.map(({ fields: f }) => [
      f.answeredCount,
      f.pendingCount,
      f.unverifiedCount,
      f.newFindingCount,
    ]),
    [
      [0, required.length, 0, partial ? 2 : 1],
      [2, 1, Number(partial), 2],
      [3, 0, Number(partial), 1],
    ],
  );
  return trial;
}

test(
  'a later necessary condition can still finish the task on the answering turn',
  { timeout: 8000 },
  async (t) => {
    await resolveLamp(t, false);
  },
);

const privateViews =
  /PRIVATE_SURPLUS|PRIVATE_INDEX_LAMP|planning-links|planning-search|planning-point-findings|"investigation"|"linkHint"|"boundary"|"coverage"/u;

async function saveLamp(
  trial: Omit<Trial, 'status'> & { status?: string },
  { workspace, bookId }: Awaited<ReturnType<typeof planningBook>>,
  supported: (typeof owner)[],
  mode: 'read' | 'notice' | 'point' = 'read',
) {
  const { ctx, tasks, taskId, trace, persisted } = trial;
  const write = bookApplyChangesTool(workspace, bookId, tasks.findings);
  let committed: unknown;
  function save(entries: PlanningFinding[]) {
    const facts = supported.map(({ claim, excerpt, url }) => {
      const item = entries.find((f) => f.claim === claim);
      assert.ok(item?.qualified && item.version === version);
      assert.equal(item.url, url);
      assert.equal(item.excerpt, excerpt);
      assert.ok(item.excerpt.includes(claim));
      return item;
    });
    return reply(
      call('save', write.name, {
        operations: [
          {
            action: 'create',
            type: 'subject',
            id: 'lamp',
            fields: { name: '潮汐灯', kind: 'item' },
            body: facts.map((f) => f.claim + ' ' + f.citation).join('\n\n'),
            taskFindings: facts.map((f) => ({ findingId: f.findingId, quote: f.claim })),
          },
        ],
      }),
    );
  }
  const parent = new ScriptedProvider([
    ({ tools, history }) => {
      if (mode !== 'read') {
        const user = history.find((row) => row.role === 'user')!;
        const update = JSON.parse(user.text.split('\n').at(-1)!);
        assert.equal(update.taskId, taskId);
        assert.equal(update.status, trial.status ?? 'running');
        assert.doesNotMatch(JSON.stringify(history), privateViews);
        if (mode === 'point') {
          assert.deepEqual(
            update.report.findings.map((f: PlanningFinding) => f.excerpt),
            [reset],
          );
          assert.ok(!user.text.includes(uses));
          return reply(call('gap', 'read_task_report', { taskId, point: 'limit', limit: 8192 }));
        }
        if (!trial.status) assert.equal(update.report.planning.pendingCount, 1);
        return save(update.report.findings);
      }
      const start = tools.find((tool) => tool.name === 'start_task')!;
      assert.deepEqual(start.schema.required, ['brief', 'deliverable']);
      assert.match(JSON.stringify(start.schema), /使用次数和重置条件/u);
      return reply(call('read', 'read_task_report', { taskId, view: 'findings', limit: 8192 }));
    },
    ...(mode !== 'notice'
      ? [
          (request: ModelRequest) => {
            const page = lastTool(request).value;
            assert.ok(isPlanningFindingsPage(page));
            assert.doesNotMatch(JSON.stringify(request.history), privateViews);
            if (mode === 'point') {
              assert.deepEqual(
                page.entries.map((f) => f.excerpt),
                [uses, reset],
              );
              assert.deepEqual(supportReview(page.entries, page.entries[1]), {
                own: true,
                anchor: false,
                joint: true,
              });
            }
            if (trial.status === 'partial')
              assert.equal(page.entries.find((item) => item.point === 'retirement')?.qualified, false);
            return save(page.entries);
          },
        ]
      : []),
    (request) => {
      assert.doesNotMatch(JSON.stringify(request.history), privateViews);
      const receipt = lastTool(request);
      assert.ok(receipt.ok);
      committed = (receipt.value as { committed: unknown }).committed;
      return reply();
    },
  ]);
  const history = await runAgent(
    ctx,
    {
      effort: parent.effort,
      turn: (request) =>
        parent.turn({
          ...request,
          onDispatch(span) {
            request.onDispatch?.(span);
            trial.parentSpans.push(span);
          },
        }),
    },
    'fixture',
    [],
    'Prepare a card',
    [...tasks.tools, write],
    undefined,
    {
      bootstrap: ['start_task', 'read_task_report', write.name],
      taskHandoff: tasks.handoff,
      continueWindows: true,
    },
  );
  assert.doesNotMatch(JSON.stringify([history, persisted, trace.rows]), privateViews);
  assert.doesNotMatch(
    JSON.stringify([trace.rows, persisted]),
    /PRIVATE_SURPLUS|潮汐灯|publisher\.example|investigation/u,
  );
  const saved = await workspace.readDocument(bookId, { type: 'subject', id: 'lamp' });
  assert.equal(saved.body, supported.map((f) => f.claim + ' [来源网页](<' + f.url + '>)').join('\n\n'));
  const commit = trace.rows.find((row) => row.event === 'workspace.document.committed');
  // Diagnostics carry salted revision fingerprints; only the write receipt has the full revision.
  assert.ok(commit?.fields.revision);
  assert.deepEqual(committed, [{ type: 'subject', id: 'lamp', revision: saved.revision }]);
  const credits = trace.rows.filter((row) => row.event === 'task.finding_committed');
  assert.equal(new Set(credits.map((row) => row.fields.findingId)).size, supported.length);
  for (const { fields } of credits) {
    assert.equal(fields.revision, commit.fields.revision);
    assert.ok(
      trace.rows.some(
        (row) => row.event === 'task.finding_dispatch' && row.fields.findingId === fields.findingId,
      ),
    );
  }
}

test(
  'mixed progress preserves a partial answer and hands independent facts to a real saved revision',
  { timeout: 8000 },
  async (t) => {
    const book = await planningBook(t);
    await saveLamp(await resolveLamp(t, true, book), book, [owner, effect, count, condition]);
  },
);

// Offline fixture annotations, not a semantic judge. Labels describe the first correct
// disposition at each observed report, not the number of ID references in its input.
type Decision = 'answered' | 'explicitUnverified' | 'terminalFallback';
type Trial = Awaited<ReturnType<typeof runChild>>;
function currentResults({ history }: Pick<ModelRequest, 'history'>) {
  return history
    .slice(history.findLastIndex((row) => row.role === 'assistant') + 1)
    .filter((row) => row.role === 'tool')
    .filter((row) => row.result.ok);
}

function visibleFrames(wires: ModelRequest[]): Frame[] {
  return wires.map(({ history, tools }) => {
    const visible = currentResults({ history }).flatMap((row) => {
      const page = row.result.value;
      return isPlanningPage(page) &&
        page.kind === 'planning-source' &&
        page.sourceKind === 'target' &&
        page.offset === undefined
        ? page.paragraphs.map((p) => p.text.trim())
        : [];
    });
    return { visible, canReport: tools.some((tool) => tool.name === 'task_report') };
  });
}

// Scripted dispatch counts describe the test protocol only, not real model behavior or savings.
function measure(trial: Trial, reviews: readonly Partial<Record<Point, Decision>>[]) {
  const { taskId, wires, status } = trial;
  const rows = trial.trace.rows.filter((r) => r.fields.taskId === taskId);
  const reports = rows.filter((r) => r.event === 'task.research_report');
  if (!rows.some((r) => r.event === 'task.finished') || reports.length !== reviews.length) return null;
  const indices = wires.map((_, i) => i);
  const intervals = new Set<number>();
  const frames = visibleFrames(wires);
  const work = (indices: number[]) => {
    const spans = new Set(indices.map((i) => wires[i].spanId));
    const started = rows.filter((r) => r.event === 'tool.started' && spans.has(String(r.fields.spanId)));
    const calls = (tool: string) =>
      new Set(started.filter((r) => r.fields.tool === tool).map((r) => r.fields.callId)).size;
    return {
      requests: indices.length,
      search: calls('web_search'),
      fetch: calls('web_fetch'),
      local: calls('read_task_source'),
    };
  };
  const resolved = new Map<Point, { decision: Decision; at: number }>();
  let last: number | undefined;
  for (const [i, { fields }] of reports.entries()) {
    const at = wires.findIndex((r) => r.spanId === fields.spanId);
    if (at < 0) return null;
    if (Number(fields.newFindingCount) > 0) last = at;
    for (const [name, decision] of Object.entries(reviews[i])) {
      const point = name as Point;
      if (resolved.has(point)) continue;
      resolved.set(point, { decision, at });
      if (decision !== 'terminalFallback') last = at;
    }
    const answered = [...resolved.values()].filter((r) => r.decision === 'answered').length;
    assert.equal(fields.answeredCount, answered);
    assert.equal(fields.unverifiedCount, resolved.size - answered);
  }
  const points = trial.required.map(({ key }) => {
    const point = key as Point;
    const start = firstSufficient(frames, point);
    const resolvedPoint = resolved.get(point);
    const outcome = resolvedPoint?.decision ?? (status === 'cancelled' ? 'cancelled' : 'pending');
    if (!resolvedPoint || start === null || outcome !== 'answered')
      return { point, outcome, work: null };
    assert.ok(start <= resolvedPoint.at, 'a later page cannot justify an earlier answer');
    const range = indices.slice(start, resolvedPoint.at);
    for (const i of range) intervals.add(i);
    return { point, outcome, work: work(range) };
  });
  return {
    points,
    combined: points.some((p) => p.work) ? work([...intervals]) : null,
    tail: last === undefined ? null : work(indices.slice(last + 1)),
  };
}

test('reviewed intervals count overlapping requests once and omit unknown or unproved intervals', async (t) => {
  const trial = await resolveLamp(t, true);
  const reviews = [
    {},
    { owner: 'answered', effect: 'answered', retirement: 'explicitUnverified' },
    { limit: 'answered' },
  ] as const;
  const result = measure(trial, reviews);
  assert.ok(result);
  const zero = { requests: 0, search: 0, fetch: 0, local: 0 };
  const one = { ...zero, requests: 1 };
  assert.deepEqual(result.points, [
    { point: 'owner', outcome: 'answered', work: one },
    { point: 'limit', outcome: 'answered', work: zero },
    { point: 'effect', outcome: 'answered', work: one },
    { point: 'retirement', outcome: 'explicitUnverified', work: null },
  ]);
  assert.deepEqual(result.combined, one);
  assert.deepEqual(result.tail, zero);
  assert.equal(
    measure(
      {
        ...trial,
        trace: { ...trial.trace, rows: trial.trace.rows.filter((r) => r.event !== 'task.finished') },
      },
      reviews,
    ),
    null,
  );
  const stop = await runChild(t, brief.required, [
    fetchLamp,
    () => report('stop', { status: 'partial', answers: [owner] }),
  ]);
  assert.deepEqual(measure(stop, [{ owner: 'answered', limit: 'terminalFallback' }])?.points[1], {
    point: 'limit',
    outcome: 'terminalFallback',
    work: null,
  });
  const pending = await runChild(t, single, [
    fetchLamp,
    () => report('first', { evidence: [owner] }),
    () => reply(),
  ]);
  assert.deepEqual(measure(pending, [{}])?.points[0], {
    point: 'owner',
    outcome: 'pending',
    work: null,
  });
});

test('a cancelled investigation retains work after the last useful report, not a duplicate', async (t) => {
  const progress = () => report('saved', { evidence: [owner] });
  const trial = await runChild(
    t,
    single,
    [
      fetchLamp,
      progress,
      () => reply(call('catalog', 'tool_search', { query: 'read_task_source' })),
      () =>
        reply(
          call('index', 'read_task_source', {}),
          call('search', 'web_search', { query: '潮汐灯' }),
          call('reset', 'web_fetch', { url: condition.url }),
        ),
      () => report('duplicate', { evidence: [owner] }),
    ],
    { cancelAfter: 5 },
  );
  assert.equal(trial.status, 'cancelled');
  assert.deepEqual(measure(trial, [{}, {}]), {
    points: [{ point: 'owner', outcome: 'cancelled', work: null }],
    combined: null,
    tail: { requests: 3, search: 1, fetch: 1, local: 1 },
  });
});

// Hold edition, supported facts and the handoff opportunity fixed. Counts below are
// observed on the scripted provider, not an estimate of a live model's behaviour.
async function directoryTrial(
  t: TestContext,
  mode: 'source' | 'links',
  book?: { bookId: string; cwd: string },
) {
  const compact = mode === 'links';
  let listingBytes = 0,
    candidates = 0,
    localHits = 0;
  const catalog = url + '/catalog';
  const steps: Script[] = [
    ({ tools }) => {
      assert.match(JSON.stringify(tools.find((row) => row.name === 'web_fetch')!.schema), /"links"/u);
      return reply(call('directory', 'web_fetch', { url: catalog, ...(compact && { view: 'links' }) }));
    },
    (request) => {
      const { value, investigation } = lastTool(request);
      listingBytes = Buffer.byteLength(JSON.stringify(value));
      assert.ok(isPlanningPage(value));
      let destinations: string[];
      if (compact) {
        assert.ok(value.kind === 'planning-links' && value.limited);
        assert.ok(!('sourceId' in value || 'paragraphs' in value || 'text' in value));
        assert.match(investigation!.hint, /入口.*定位/u);
        candidates = value.links.length;
        destinations = value.links
          .filter((item) => item.target && !item.alreadyRead)
          .slice(0, 2)
          .map((item) => item.url);
      } else {
        assert.ok(value.kind === 'planning-source');
        const text = value.paragraphs.map((p) => p.text).join('');
        destinations = [...text.matchAll(/\]\(([^)]+)\)/gu)].slice(0, 2).map((match) => match[1]);
      }
      assert.deepEqual(destinations, [url, condition.url]);
      return reply(
        call('original', 'web_fetch', { url: destinations[0] }),
        call('late', 'web_fetch', { url: destinations[1] }),
        call('discover', 'tool_search', { query: 'read_task_source' }),
      );
    },
    ({ history }) => {
      const snapshots = history.slice(-3, -1).map((wire) => {
        assert.equal(wire.role, 'tool');
        const page = wire.result.value;
        assert.ok(
          isPlanningPage(page) && page.kind === 'planning-source' && page.sourceKind === 'target',
        );
        return page.sourceId;
      });
      assert.equal(new Set(snapshots).size, 2);
      if (compact)
        return reply(
          call('local', 'read_task_source', { view: 'search', scope: 'target', literal: version }),
        );
      return reply(
        ...snapshots.map((sourceId, i) =>
          call('local' + i, 'read_task_source', { sourceId, literal: version }),
        ),
      );
    },
    (request) => {
      const hits = request.history.slice(compact ? -1 : -2).flatMap((wire) => {
        assert.equal(wire.role, 'tool');
        const page = wire.result.value;
        assert.ok(isPlanningPage(page));
        if (compact) {
          assert.ok(page.kind === 'planning-search' && page.searched === 2 && !page.incomplete);
          return page.rows.filter((row) => row.match).map((row) => row.text.trim());
        }
        assert.ok(page.kind === 'planning-source');
        return page.paragraphs.filter((row) => row.match).map((row) => row.text.trim());
      });
      assert.deepEqual(hits, [heading, entry, uses, reset]);
      localHits = hits.length;
      assert.match(lastTool(request).investigation!.hint, /已显示的命中/u);
      return report('first', { answers: [owner], evidence: [count] });
    },
    (request) => {
      const receipt = lastTool(request).value as { pending: string[] };
      assert.deepEqual(receipt.pending, ['limit']);
      return report('final', { answers: [condition] });
    },
  ];
  const trial = await runChild(t, brief.required, steps, book);
  assert.equal(trial.status, 'completed');
  assert.equal(trial.wires.length, steps.length);
  assert.deepEqual(trial.fetches, [catalog, url, condition.url]);
  const lookups = trial.trace.rows.filter(
    (r) => r.event === 'web.lookup_finished' && r.fields.kind === 'readable',
  );
  const bodies = trial.trace.rows.filter((r) => r.event === 'web.source_dispatched');
  assert.equal(lookups.length, 3);
  assert.equal(bodies.length, compact ? 2 : 3);
  assert.equal(
    bodies.some((row) => row.fields.callId === lookups[0].fields.callId),
    !compact,
  );
  assert.equal(trial.trace.rows.filter((r) => r.event === 'task.finding_ready').length, 3);
  const review = measure(trial, [{ owner: 'answered' }, { limit: 'answered' }]);
  assert.ok(review);
  const estimate = trial.wires.reduce(
    (total, r) => total + inputEstimate(r.system, r.history, r.tools),
    0,
  );
  const hints = trial.wires.slice(1).filter((request) => lastTool(request).investigation).length;
  return {
    trial,
    stats: {
      requests: trial.wires.length,
      listingBytes,
      estimate,
      candidates,
      localHits,
      hints,
      lookups: lookups.length,
      bodies: bodies.length,
      perPoint: review.points.map((p) => p.work),
      work: review.combined,
      tail: review.tail,
    },
  };
}

test(
  'paired directory paths deliver the same evidence to final cards with fewer bytes and one scoped lookup',
  { timeout: 10000 },
  async (t) => {
    const byPage = await planningBook(t);
    const byScope = await planningBook(t);
    const control = await directoryTrial(t, 'source', byPage);
    const navigation = await directoryTrial(t, 'links', byScope);
    await saveLamp(control.trial, byPage, [owner, count, condition]);
    await saveLamp(navigation.trial, byScope, [owner, count, condition]);
    const { stats: baseline } = control,
      { stats: compact } = navigation;
    assert.ok(compact.candidates >= 2 && compact.listingBytes < baseline.listingBytes);
    assert.ok(compact.estimate < baseline.estimate);
    for (const stats of [baseline, compact]) {
      assert.equal(stats.localHits, 4);
      assert.equal(stats.requests, 5);
      assert.equal(stats.hints, 4);
      const local = stats === baseline ? 2 : 1;
      const first = { requests: 1, search: 0, fetch: 0, local };
      assert.deepEqual(stats.perPoint, [first, { ...first, requests: 2 }]);
      assert.deepEqual(stats.work, { ...first, requests: 2 });
      assert.deepEqual(stats.tail, { requests: 0, search: 0, fetch: 0, local: 0 });
    }
    t.diagnostic(JSON.stringify({ baseline, compact }));
  },
);

test('an oversized optional list keeps the declared boundary and the original brief budget', async (t) => {
  const entries = Array.from({ length: 8 }, (_, n) => url + n + '/PRIVATE_LIMIT_' + 'x'.repeat(1300));
  const trial = await runChild(
    t,
    single,
    [
      (request) => {
        assert.match(request.system, /listed.*linked.*open.*网页不能扩大/u);
        const prompt = request.history.find((r) => r.role === 'user')!;
        assert.deepEqual(JSON.parse(prompt.text).planningResearch.boundary, { mode: 'listed' });
        assert.doesNotMatch(prompt.text, /PRIVATE_LIMIT/u);
        return report('unknown', { unverified: [{ point: 'owner', reason: '未取得指定资料' }] });
      },
    ],
    { boundary: { mode: 'listed', entries } },
  );
  assert.equal(trial.status, 'partial');
  assert.equal(trial.fetches.length, 0);
});

test('N1/N2 on the wire: reuse plain text; an explicit navigation read can find the skipped appendix', async (t) => {
  const plain = await runChild(t, single, [
    fetchLamp,
    (request) => {
      assert.match(lastTool(request).investigation!.hint, /未见入口.*不默认重抓/u);
      assert.match(
        request.tools.find((x) => x.name === 'web_fetch')!.description,
        /noneVisible.*unknown/u,
      );
      return report('now', { answers: [owner] });
    },
  ]);
  assert.deepEqual(plain.fetches, [url]);
  const nav = url + '/nav';
  const linked = await runChild(
    t,
    [brief.required[1]],
    [
      () => reply(call('body', 'web_fetch', { url: nav })),
      (request) => {
        const { value, investigation } = lastTool(request);
        assert.ok(
          isPlanningPage(value) && value.kind === 'planning-source' && value.linkHint === 'unknown',
        );
        assert.match(investigation!.hint, /入口不明.*导航区/u);
        return reply(call('links', 'web_fetch', { url: nav, view: 'links' }));
      },
      (request) => {
        const links = lastTool(request).value;
        assert.ok(isPlanningPage(links) && links.kind === 'planning-links');
        assert.ok(links.links[0].target && !links.links[0].alreadyRead);
        return reply(call('follow', 'web_fetch', { url: links.links[0].url }));
      },
      (request) => {
        assert.match(JSON.stringify(lastTool(request).value), /仅在退潮后/u);
        return report('ready', { evidence: [{ ...count, url: nav }], answers: [condition] });
      },
    ],
    { boundary: { mode: 'linked', entries: [nav] } },
  );
  assert.equal(linked.status, 'completed');
  assert.deepEqual(linked.fetches, [nav, nav, condition.url]);
  assert.equal(linked.trace.rows.filter((r) => r.event === 'web.source_dispatched').length, 2);
});

const lampBoundary = { mode: 'listed', entries: [url, condition.url] };
function earlySteps(): Script[] {
  return [
    fetchLamp,
    (request) => {
      const { value, investigation } = lastTool(request);
      assert.ok(isPlanningPage(value) && value.kind === 'planning-source');
      assert.match(investigation!.hint, /同轮先报已读事实再查.*未实读/u);
      assert.ok(!JSON.stringify(value).includes(reset));
      return reply(
        call('early', 'task_report', {
          status: 'progress',
          answers: [owner, effect],
          evidence: [{ ...count, gap: '缺复位条件' }],
        }),
        call('late', 'web_fetch', { url: condition.url }),
      );
    },
    (request) => {
      const receipt = request.history.at(-2);
      assert.equal(receipt?.role, 'tool');
      const { status, pending, recorded } = receipt.result.value as {
        status: string;
        pending: string[];
        recorded: unknown[];
      };
      assert.equal(status, 'progress');
      assert.deepEqual(pending, ['limit']);
      assert.equal(recorded.length, 3);
      const { value, investigation } = lastTool(request);
      assert.ok(isPlanningPage(value) && value.kind === 'planning-source');
      assert.equal(value.paragraphs[0].text, reset);
      assert.match(investigation!.hint, /复核.*旧 gap.*完整实读/u);
      return reply(
        call('done', 'task_report', { status: 'progress', answers: [condition] }),
        call('after-terminal', 'web_fetch', { url: url + '/never' }),
      );
    },
  ];
}

test('P1: progress and directed fetch share a turn; completion suppresses the trailing read', async (t) => {
  const trial = await runChild(t, earlyPoints, earlySteps(), { boundary: lampBoundary });
  assert.equal(trial.status, 'completed');
  assert.equal(trial.wires.length, 3);
  assert.deepEqual(trial.fetches, [url, condition.url]);
  const events = trial.trace.rows;
  const reports = events.filter((r) => r.event === 'task.research_report');
  assert.deepEqual(
    reports.map(({ fields: f }) => [f.answeredCount, f.pendingCount, f.newFindingCount, f.taskStatus]),
    [
      [2, 1, 3, 'running'],
      [3, 0, 1, 'completed'],
    ],
  );
  const calls = events.filter(
    (r) => r.event === 'tool.started' && r.fields.spanId === trial.wires[1].spanId,
  );
  assert.deepEqual(
    calls.map((r) => r.fields.tool),
    ['task_report', 'web_fetch'],
  );
  assert.ok(events.indexOf(reports[0]) < events.indexOf(calls[1]));
  const body = events.find(
    (r) => r.event === 'web.source_dispatched' && r.fields.callId === calls[1].fields.callId,
  );
  assert.equal(body?.fields.spanId, trial.wires[2].spanId);
  assert.deepEqual(
    measure(trial, [{ owner: 'answered', effect: 'answered' }, { limit: 'answered' }])?.combined,
    { requests: 0, fetch: 0, search: 0, local: 0 },
  );
});

test('even a successful fetch earlier in the same response is not dispatched evidence yet', async (t) => {
  const trial = await runChild(t, single, [
    () =>
      reply(
        call('get', 'web_fetch', { url }),
        call('guess', 'task_report', { status: 'progress', answers: [owner] }),
      ),
    (request) => {
      const receipt = lastTool(request).value as { unmatched: string[]; pending: string[] };
      assert.deepEqual(receipt.unmatched, ['owner']);
      assert.deepEqual(receipt.pending, ['owner']);
      return report('after-dispatch', { answers: [owner] });
    },
  ]);
  assert.equal(trial.status, 'completed');
  assert.equal(trial.wires.length, 2);
  assert.deepEqual(
    trial.trace.rows
      .filter((r) => r.event === 'task.research_report')
      .map((r) => r.fields.newFindingCount),
    [0, 1],
  );
});

test(
  'P1: an existing parent request receives and saves only independent facts before the supplement',
  { timeout: 8000 },
  async (t) => {
    const book = await planningBook(t);
    const pending = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    t.signal.addEventListener('abort', () => release.resolve(), { once: true });
    const active = await startChild(t, earlyPoints, earlySteps(), {
      ...book,
      boundary: lampBoundary,
      beforeReset: () => {
        pending.resolve();
        return release.promise;
      },
    });
    const events = active.trace.rows;
    const finished = active.finish();
    try {
      assert.equal(
        await Promise.race([pending.promise.then(() => true), finished.then(() => false)]),
        true,
        'expected a pending read',
      );
      const updates = active.tasks.handoff!.pending();
      assert.equal(updates.length, 1);
      assert.equal(updates[0].status, 'running');
      const empty = fitTaskUpdates(
        { system: '', history: [{ role: 'user', text: 'busy' }], tools: [] },
        0,
        0,
        updates,
        [],
        0,
      );
      assert.deepEqual(empty.updates, []);
      assert.equal(events.filter((row) => row.event === 'task.finding_dispatch').length, 0);
      await saveLamp(active, book, [owner, effect], 'notice');
      assert.equal(
        events.some((row) => row.event === 'task.finished'),
        false,
      );
      assert.deepEqual(
        events.filter((row) => row.event === 'task.summary_dispatch').map((row) => row.fields.delivery),
        ['progress'],
      );
      assert.equal(events.filter((row) => row.event === 'task.finding_dispatch').length, 3);
      assert.ok(events.every((r) => r.event !== 'task.wait_finished'));
    } finally {
      release.resolve();
    }
    const trial = await finished;
    assert.equal(trial.status, 'completed');
    const delivery = deliveryReview(trial);
    assert.ok(delivery);
    assert.equal(delivery.firstUsable, 2);
    assert.equal(delivery.untilAccepted, 0);
    assert.equal(delivery.intermediate, 1);
    assert.equal(delivery.terminalOnly, false);
    assert.equal(delivery.firstReceived, 1);
    assert.equal(delivery.firstAdopted, 1);
    assert.equal(delivery.noEntryRefetch, 0);
    assert.equal(delivery.outsideSearch, 0);
    t.diagnostic(JSON.stringify({ scriptedDelivery: delivery }));
    const order = (name: string) => events.findIndex((row) => row.event === name);
    assert.ok(order('task.finding_ready') < order('task.finding_dispatch'));
    assert.ok(order('task.finding_dispatch') < order('workspace.document.committed'));
    assert.ok(order('workspace.document.committed') < order('task.finished'));
    assert.equal(events.filter((r) => r.event === 'task.finding_committed').length, 2);
  },
);

test('confirming a saved ID and repeating a fact do not trigger new progress before cancellation', async (t) => {
  const trial = await runChild(
    t,
    brief.required,
    [
      fetchLamp,
      () => report('early', { evidence: [owner] }),
      (request) => {
        const { recorded } = lastTool(request).value as { recorded: unknown[] };
        return report('reuse', { answers: recorded });
      },
      () => report('repeat', { evidence: [owner] }),
    ],
    { cancelAfter: 4, boundary: lampBoundary },
  );
  assert.equal(trial.status, 'cancelled');
  const rows = trial.trace.rows;
  assert.deepEqual(
    rows
      .filter((r) => r.event === 'task.research_report')
      .map((r) => [r.fields.newFindingCount, r.fields.answeredCount]),
    [
      [1, 0],
      [0, 1],
      [0, 1],
    ],
  );
  assert.equal(
    rows.filter((r) => r.event === 'task.summary_ready' && r.fields.kind === 'progress').length,
    1,
  );
  assert.equal(rows.filter((r) => r.event === 'task.finding_ready').length, 1);
  assert.equal(rows.filter((r) => r.event === 'task.finding_dispatch').length, 0);
  assert.deepEqual(trial.tasks.handoff!.pending(), []);
  const delivery = deliveryReview(trial);
  assert.equal(delivery?.intermediate, 1);
  assert.equal(delivery?.firstReceived, null);
  assert.equal(delivery?.firstAdopted, null);
});

// Exact annotations for this fixture, not a product-side semantic validator.
function supportReview(facts: PlanningFinding[], anchor: PlanningFinding) {
  const samePoint = facts.filter(
    (f) => f.point === anchor.point && f.qualified && f.version === version,
  );
  const clauses = [count.claim, condition.claim];
  return {
    own: samePoint.every((f) => clauses.every((s) => !f.claim.includes(s) || f.excerpt.includes(s))),
    anchor: clauses.every((s) => anchor.excerpt.includes(s)),
    joint: clauses.every((s) => samePoint.some((f) => f.excerpt.includes(s))),
  };
}

test('E1/E2: accepted is not the same as supported by one passage or by the whole point', () => {
  for (const combined of [false, true]) {
    const task = new PlanningResearch(brief);
    task.observeWeb(page(task, url, uses).result);
    const old = task.accept({ evidence: [count] }, 'progress').added[0];
    task.observeWeb(page(task, condition.url, reset).result);
    const submitted = combined ? { ...condition, claim: fullRule.claim } : condition;
    const next = task.accept({ answers: [submitted] }, 'progress');
    assert.equal(next.counts.answeredCount, 1);
    assert.deepEqual(task.select(old.findingId), [old]);
    assert.deepEqual(supportReview(task.select(), next.added[0]), {
      own: !combined,
      anchor: false,
      joint: true,
    });
  }
  const task = new PlanningResearch(brief);
  task.observeWeb(page(task, fullRule.url, fullRule.excerpt).result);
  const single = task.accept({ answers: [fullRule] }, 'progress');
  assert.deepEqual(supportReview(task.select(), single.added[0]), {
    own: true,
    anchor: true,
    joint: true,
  });
  assert.equal(task.findingCount(), 1);
});

test(
  'E1: recover a missing original by point and commit each clause with its own citation',
  { timeout: 8000 },
  async (t) => {
    const book = await planningBook(t);
    const trial = await runChild(
      t,
      [brief.required[1]],
      [
        () => reply(call('count', 'web_fetch', { url: longCount.url })),
        () =>
          reply(
            call('early', 'task_report', {
              status: 'progress',
              evidence: [{ ...longCount, gap: '缺重置条件' }],
            }),
            call('late', 'web_fetch', { url: condition.url }),
          ),
        () => report('rule', { answers: [condition] }),
      ],
      book,
    );
    assert.equal(trial.status, 'completed');
    await saveLamp(trial, book, [longCount, condition], 'point');
    assert.deepEqual(
      trial.trace.rows.filter((r) => r.event === 'task.finding_dispatch').map((r) => r.fields.source),
      ['notice', 'read'],
    );
    assert.deepEqual(trial.fetches, [longCount.url, condition.url]);
  },
);

test(
  'E2: one complete passage needs no extra read; a missing source only supports narrower copy',
  { timeout: 8000 },
  async (t) => {
    for (const only of [fullRule, condition]) {
      const book = await planningBook(t);
      const trial = await runChild(
        t,
        [brief.required[1]],
        [
          () => reply(call('one', 'web_fetch', { url: only.url })),
          () =>
            report(
              'rule',
              only === fullRule
                ? { answers: [only] }
                : { evidence: [only], unverified: [{ point: 'limit', reason: '原档未取得，次数未证' }] },
            ),
        ],
        book,
      );
      assert.equal(trial.status, only === fullRule ? 'completed' : 'partial');
      await saveLamp(trial, book, [only], 'notice');
      assert.deepEqual(trial.fetches, [only.url]);
      assert.equal(
        trial.trace.rows.filter(
          (r) => r.event === 'tool.started' && r.fields.tool === 'read_task_report',
        ).length,
        0,
      );
    }
  },
);

// For these annotated lamp cases only. Keep child and parent request ordinals separate.
// A provider may supply final numeric usage independently; a missing field is not zero.
type Usage = Partial<
  Record<
    'input_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens' | 'output_tokens',
    number
  >
>;
function deliveryReview(trial: Trial, usage: ReadonlyMap<string, Usage> = new Map()) {
  const { taskId, trace, wires, parentSpans, actions } = trial;
  const events = trace.rows.filter((r) => r.fields.taskId === taskId);
  const by = (name: string) => events.filter((r) => r.event === name);
  if (!by('task.finished').length) return null;
  const firstFact = visibleFrames(wires).findIndex(
    (f) =>
      f.canReport &&
      trial.required.some(({ key }) => support[key as Point].some((text) => f.visible.includes(text))),
  );
  const accepted = by('task.finding_ready').find((r) => r.fields.qualified === true);
  const when = (spans: (string | undefined)[], id: unknown) => {
    const n = spans.findIndex((span) => span !== undefined && span === id);
    return n < 0 ? null : n + 1;
  };
  const firstAccepted = when(
    wires.map((w) => w.spanId),
    accepted?.fields.spanId,
  );
  const received = by('task.finding_dispatch');
  const firstReceived = when(parentSpans, received[0]?.fields.spanId);
  const commits = trace.rows.filter((r) => r.event === 'workspace.document.committed');
  const adopted = by('task.finding_committed').filter(
    (r) =>
      received.some(
        (d) => d.fields.findingId === r.fields.findingId && events.indexOf(d) < events.indexOf(r),
      ) && commits.some((c) => c.fields.revision === r.fields.revision),
  );
  const reports = by('task.research_report');
  const meaningful = reports.filter(
    (r) => r.fields.taskStatus === 'running' && Number(r.fields.newFindingCount) > 0,
  );
  const starts = by('tool.started');
  const candidates = by('tool.requested');
  let noEntryRefetch = 0;
  for (const [span, choices] of actions) {
    const requests = candidates.filter((r) => r.fields.spanId === span);
    assert.deepEqual(
      requests.map((r) => r.fields.tool),
      choices.map((c) => c.tool),
    );
    for (const [i, c] of choices.entries())
      if (c.noEntryNavigation && starts.some((s) => s.fields.callId === requests[i].fields.callId))
        noEntryRefetch++;
  }
  const prompt = wires[0]?.history.find((r) => r.role === 'user');
  const listed = prompt && JSON.parse(prompt.text).planningResearch.boundary?.mode === 'listed';
  const sum = (key: keyof Usage) => {
    const values = wires.flatMap((w) => {
      const v = usage.get(w.spanId!)?.[key];
      return v === undefined ? [] : [v];
    });
    return values.length ? { observed: values.length, total: values.reduce((a, b) => a + b, 0) } : null;
  };
  return {
    firstUsable: firstFact < 0 ? null : firstFact + 1,
    firstAccepted,
    untilAccepted: firstFact < 0 || !firstAccepted ? null : firstAccepted - firstFact - 1,
    firstReceived,
    firstAdopted: when(parentSpans, adopted[0]?.fields.spanId),
    intermediate: meaningful.length,
    terminalOnly: reports.length === 1 && reports[0].fields.taskStatus !== 'running',
    requests: wires.length,
    candidates: candidates.length,
    started: starts.length,
    noEntryRefetch,
    // The listed fixture permits only these URLs, not discovery via web search.
    outsideSearch: listed ? starts.filter((r) => r.fields.tool === 'web_search').length : null,
    input: sum('input_tokens'),
    cacheRead: sum('cache_read_input_tokens'),
    cacheCreation: sum('cache_creation_input_tokens'),
    output: sum('output_tokens'),
  };
}

test('work accounting: count a real empty navigation and a search outside the fixture, not a blocked candidate', async (t) => {
  const trial = await runChild(
    t,
    single,
    [
      fetchLamp,
      () =>
        reply(
          call('unnecessary', 'web_fetch', { url, view: 'links' }),
          call('outside', 'web_search', { query: 'fixture' }),
        ),
      () =>
        reply(
          call('end', 'task_report', { status: 'progress', answers: [owner] }),
          call('blocked', 'web_fetch', { url, view: 'links' }),
        ),
    ],
    { boundary: lampBoundary },
  );
  const review = deliveryReview(trial);
  assert.deepEqual(review, {
    firstUsable: 2,
    firstAccepted: 3,
    untilAccepted: 1,
    firstReceived: null,
    firstAdopted: null,
    intermediate: 0,
    terminalOnly: true,
    requests: 3,
    candidates: 5,
    started: 4,
    noEntryRefetch: 1,
    outsideSearch: 1,
    input: null,
    cacheRead: null,
    cacheCreation: null,
    output: null,
  });
  const sample = deliveryReview(
    trial,
    new Map([[trial.wires[0].spanId!, { input_tokens: 17, cache_read_input_tokens: 0 }]]),
  );
  assert.deepEqual(sample?.input, { observed: 1, total: 17 });
  assert.deepEqual(sample?.cacheRead, { observed: 1, total: 0 });
  assert.equal(sample?.output, null);
  assert.equal(
    deliveryReview({ ...trial, trace: { ...trial.trace, rows: trial.trace.rows.slice(0, 1) } }),
    null,
  );
});

async function childStatus({ tasks, taskId, ctx }: Trial) {
  const wait = (await tasks.tools[1].execute({ taskIds: [taskId], waitMs: 0 }, ctx)) as TaskWaitResult;
  return wait.tasks[0];
}

for (const limit of [6, 8, 12]) {
  test(
    'a planning investigation stops after ' + limit + ' logical turns and preserves its last findings',
    async (t) => {
      const steps: Script[] = [
        ...Array.from({ length: limit - 1 }, () => fetchLamp),
        () =>
          reply(
            call('evidence', 'task_report', { status: 'progress', evidence: [owner] }),
            call('last', 'web_fetch', { url: url + '/reset' }),
          ),
      ];
      const trial = await runChild(t, brief.required, steps, {
        roundLimit: limit === 8 ? undefined : limit,
      });
      const { trace, tasks, taskId, ctx, wires, fetches } = trial;
      assert.equal(trial.status, 'partial');
      assert.equal(wires.length, limit);
      assert.equal(fetches.length, limit);
      assert.equal(trace.rows.filter((r) => r.event === 'loop.window.started').length, 1);
      const lastFetch = trace.rows.find(
        (r) => r.event === 'tool.started' && r.fields.tool === 'web_fetch' && r.fields.turn === limit,
      )!;
      assert(
        !trace.rows.some(
          (r) => r.event === 'web.source_dispatched' && r.fields.callId === lastFetch.fields.callId,
        ),
      );
      const row = await childStatus(trial);
      assert.equal(row.reason, 'task_budget');
      assert.match(row.report!.unresolved.join(' '), /待查.*limit/u);
      const item = row.report!.findings![0];
      assert.equal(item.point, 'owner');
      const page = await tasks.tools[2].execute(
        { taskId, view: 'findings', findingId: item.findingId },
        ctx,
      );
      assert.ok(
        isPlanningFindingsPage(page) && page.entries.length === 1 && page.entries[0].excerpt === entry,
      );
      assert.match(wires[0].system, new RegExp('最多' + limit + '轮'));
      const hints = wires.slice(-3).map((w) => lastTool(w).investigation!.hint);
      assert.match(hints[0], /先交/u);
      assert.match(hints[1], /下一轮/u);
      assert.match(hints[2], /末轮.*task_report/u);
      assert.doesNotMatch(hints[2], /再查缺口|定向补查/u);
      const last = trace.rows.find((r) => r.event === 'task.finished')!.fields;
      assert.equal(last.roundLimit, limit);
      assert.equal(last.roundsUsed, limit);
      assert.equal(last.reason, 'task_budget');
      assert.equal(trace.rows.find((r) => r.event === 'task.accepted')!.fields.roundLimit, limit);
    },
  );
}

test('last-round terminal answers take precedence over exhaustion, and unreported reads do not qualify', async (t) => {
  const done = await runChild(t, single, [fetchLamp, () => report('done', { answers: [owner] })], {
    roundLimit: 2,
  });
  assert.equal(done.status, 'completed');
  assert.equal(done.trace.rows.find((r) => r.event === 'task.finished')?.fields.reason, undefined);
  const unmatched = await runChild(t, single, [() => report('invalid', { answers: [owner] })], {
    roundLimit: 1,
  });
  assert.equal(unmatched.status, 'failed');
  assert.equal(unmatched.trace.rows.find((r) => r.event === 'task.finished')?.fields.hasReport, false);
  const empty = await runChild(t, single, [fetchLamp], { roundLimit: 1 });
  assert.equal(empty.status, 'failed');
  const terminal = empty.trace.rows.find((r) => r.event === 'task.finished')!.fields;
  assert.equal(terminal.reason, 'task_budget');
  assert.equal(terminal.hasReport, false);
  assert.equal(empty.trace.rows.filter((r) => r.event === 'web.source_dispatched').length, 0);
  const partial = await runChild(
    t,
    brief.required,
    [fetchLamp, () => reply(call('early', 'task_report', { status: 'partial', answers: [owner] }))],
    { roundLimit: 2 },
  );
  assert.equal(partial.status, 'partial');
  assert.equal(partial.trace.rows.find((r) => r.event === 'task.finished')?.fields.reason, undefined);
});

test('an empty final progress report cannot erase useful compact results at the limit', async (t) => {
  const trial = await runChild(
    t,
    single,
    [
      () => report('early', { summary: 'edition identified', unresolved: ['check the archive'] }),
      () => report('unmatched', { answers: [owner] }),
    ],
    { roundLimit: 2 },
  );
  const row = await childStatus(trial);
  assert.equal(row.status, 'partial');
  assert.equal(row.reason, 'task_budget');
  assert.equal(row.report?.summary, 'edition identified');
  assert.ok(row.report.unresolved.includes('check the archive'));
  assert.equal(row.report.planning?.answeredCount, 0);
});

test('confirming a finding on the last turn clears its old gap even if another point is pending', async (t) => {
  const trial = await runChild(
    t,
    brief.required,
    [
      fetchLamp,
      () => report('early', { evidence: [{ ...owner, gap: 'check the archive' }] }),
      (request) => {
        const { recorded } = lastTool(request).value as { recorded: unknown[] };
        return report('confirmed', { answers: recorded });
      },
    ],
    { roundLimit: 3 },
  );
  const row = await childStatus(trial);
  assert.equal(row.reason, 'task_budget');
  assert.deepEqual(row.report?.planning, { answeredCount: 1, pendingCount: 1, unverifiedCount: 0 });
  assert.doesNotMatch(row.report!.unresolved.join(' '), /owner|check the archive/);
  assert.match(row.report!.unresolved.join(' '), /待查 limit/);
});

test('exhaustion distinguishes unanswered from unverified and makes long gaps pageable', async (t) => {
  const required = [
    ...brief.required,
    ...Array.from({ length: 10 }, (_, i) => ({ key: 'item' + i, need: 'PRIVATE_SURPLUS ' + i })),
  ];
  const trial = await runChild(
    t,
    required,
    [
      fetchLamp,
      () =>
        report('last', { answers: [owner], unverified: [{ point: 'limit', reason: 'wrong edition' }] }),
    ],
    { roundLimit: 2 },
  );
  const { tasks, taskId, ctx } = trial;
  const row = await childStatus(trial);
  assert.equal(row.reason, 'task_budget');
  assert.deepEqual(row.report?.planning, { answeredCount: 1, pendingCount: 10, unverifiedCount: 1 });
  assert.ok(row.reportRef?.length);
  const page = (await tasks.tools[2].execute({ taskId, offset: 0, limit: 4096 }, ctx)) as {
    text: string;
  };
  assert.match(page.text, /未证 limit：wrong edition/);
  assert.match(page.text, /待查 item9：PRIVATE_SURPLUS 9/);
  assert.doesNotMatch(page.text, /待查 owner/);
});

for (const n of [6, 8, 12]) {
  test('supplement read on turn N-1 can still close the remaining point on turn ' + n, async (t) => {
    const trial = await runChild(
      t,
      brief.required,
      [
        fetchLamp,
        () => report('early', { answers: [owner], evidence: [{ ...count, gap: '缺重置条件' }] }),
        ...Array.from({ length: n - 4 }, () => fetchLamp),
        () => reply(call('fetch-correction', 'web_fetch', { url: condition.url })),
        (q) => {
          assert(JSON.stringify(lastTool(q).value).includes(reset));
          assert.match(lastTool(q).investigation!.hint, /末轮/);
          return report('last', { answers: [condition] });
        },
      ],
      { roundLimit: n },
    );
    assert.equal(trial.status, 'completed');
    assert.equal(trial.wires.length, n);
    assert.equal(trial.trace.rows.filter((r) => r.event === 'task.finding_ready').length, 3);
    const end = trial.trace.rows.find((r) => r.event === 'task.finished')!.fields;
    assert.equal(end.roundsUsed, n);
    assert.equal(end.reason, undefined);
  });
}
