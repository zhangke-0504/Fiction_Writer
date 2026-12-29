import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { GFM, parser } from '@lezer/markdown';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { inputEstimate, tokens } from '../electron/agent/context-budget.js';
import { runAgent } from '../electron/agent/loop.js';
import type { ModelRequest } from '../electron/agent/model.js';
import type { RunContext } from '../electron/agent/runs.js';
import { Gate, ScriptedProvider, type Script } from '../electron/agent/scripted.js';
import { isPlanningFindingsPage, type PlanningFinding } from '../electron/agent/task-planning.js';
import type { TaskStatus, TaskWaitResult } from '../electron/agent/task-result.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import { webResearchTools } from '../electron/agent/web-research.js';
import type { DocRef } from '../shared/contracts.js';
import type { DiagnosticFields } from '../shared/diagnostics.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import { call, lastTool, planningBook, reply } from './planning-fixture.js';

// Exact fixture annotations, not a general evaluator of manuscript prose.
const edition = '海港版第七期';
const A = 'https://publisher.example/gauge';
const B = A + '/correction';
const Z = 'https://publisher.example/station';
const facts = {
  keeper: [A, '雾门尺由荆岚保管'],
  use: [A, '雾门尺只用于测定北堤水深'],
  count: [A, '雾门尺每轮可测五次'],
  reset: [B, '雾门尺仅在交班时由下一班保管人手动复位'],
  location: [Z, '折星灯塔位于双桥码头东侧'],
  light: [Z, '折星灯塔的警示灯号为两短一长'],
} as const;
type Fact = keyof typeof facts;
const keys = Object.keys(facts) as Fact[];
const evidence = (point: Fact) => {
  const [url, claim] = facts[point];
  return {
    point,
    claim,
    url,
    version: edition,
    applicability: 'direct',
    excerpt: edition + '：' + claim + '。',
  };
};
const pages = new Map(
  [A, B, Z].map((url) => [
    url,
    keys
      .filter((k) => facts[k][0] === url)
      .map((k) => evidence(k).excerpt)
      .join('\n'),
  ]),
);
pages.set(A, pages.get(A) + '\n同版校订：' + B);
// Repeating this URL in the citation puts the whole finding over the automatic handoff budget.
const longZ = Z.padEnd(2048, 'z');
pages.set(longZ, evidence('light').excerpt);
const heading = edition + '：折星灯塔';
const outdated = '旧版：折星灯塔的警示灯号为三长。';
pages.set(Z, [heading, pages.get(Z), outdated].join('\n'));
const cards = {
  E: { type: 'subject', id: 'gauge', fields: { name: '雾门尺', kind: 'item' } },
  I: { type: 'subject', id: 'station', fields: { name: '折星灯塔', kind: 'scene' } },
  J: { type: 'clue', id: 'handover', fields: { title: '交接误测', subjectIds: ['gauge', 'station'] } },
} as const;
type Card = keyof typeof cards;
const needs: Record<Card, Fact[]> = {
  E: ['keeper', 'use'],
  I: ['location', 'light'],
  J: ['count', 'reset', 'light'],
};
const required = (card: Card, fullGauge = false): Fact[] =>
  card === 'E' && fullGauge ? [...needs.E, 'count', 'reset'] : needs[card];
const story = '本书原创：值守人误把警示当作交接完成的信号。';
const link = (url: string) => '[来源网页](<' + url + '>)';

test('the same archive can support an independent card or leave a required correction outstanding', () => {
  const available = keys.filter((k) => facts[k][0] !== B);
  const missing = (card: Card, full = false) =>
    required(card, full).filter((k) => !available.includes(k));
  assert.deepEqual(missing('E'), []);
  assert.deepEqual(missing('I'), []);
  assert.deepEqual(missing('J'), ['reset']);
  assert.deepEqual(missing('E', true), ['reset']);
  assert.deepEqual(cards.J.fields.subjectIds, [cards.E.id, cards.I.id]);
});

const get = (url: string) => call(randomUUID(), 'web_fetch', { url });
const discover = call('discover', 'tool_search', { query: 'wait_tasks read_task_report' });
const save = (...operations: object[]) => call(randomUUID(), 'book_apply_changes', { operations });
const questions: Record<Fact, string> = {
  keeper: '保管人',
  use: '用途和地点',
  count: '次数',
  reset: '复位限制',
  location: '站点位置',
  light: '警示灯号',
};
const launch = (points: Fact[], entries: string[], use = '站点卡及交接伏笔') =>
  call('launch', 'start_task', {
    brief: '只查列明资料中的指定问题，其他点由父任务负责。',
    deliverable: '带出处的独立事实',
    planningResearch: {
      question: points.map((k) => questions[k]).join('、'),
      use,
      sourceScope: edition,
      officialHosts: ['publisher.example'],
      boundary: { mode: 'listed', entries },
      required: points.map((key) => ({ key, need: questions[key] })),
    },
  });
const wait = (taskId: string, waitMs = 5000) =>
  call(randomUUID(), 'wait_tasks', { taskIds: [taskId], waitMs });
const recall = (taskId: string, options: object) =>
  call(randomUUID(), 'read_task_report', { taskId, ...options });

// Inspect only what the provider actually receives, never a child's private source store.
function visible(request: ModelRequest) {
  const updates: TaskStatus[] = [];
  const entries: PlanningFinding[] = [];
  const sources = new Map<Fact, string>();
  const findings = new Map<Fact, string>();
  for (const line of request.history) {
    if (line.role === 'user' && line.text.includes('本轮子任务更新'))
      updates.push(JSON.parse(line.text.split('\n').at(-1)!));
    if (line.role !== 'tool' || !line.result.ok) continue;
    const value = line.result.value;
    if (isPlanningFindingsPage(value)) entries.push(...value.entries);
    else if (value && typeof value === 'object' && 'tasks' in value)
      updates.push(...(value as TaskWaitResult).tasks);
    else if (
      value &&
      typeof value === 'object' &&
      'text' in value &&
      'url' in value &&
      'citation' in value
    ) {
      for (const k of keys)
        if (
          value.url === facts[k][0] &&
          value.citation === link(value.url) &&
          typeof value.text === 'string' &&
          value.text.includes(evidence(k).excerpt)
        )
          sources.set(k, value.citation);
    }
  }
  const own = [...sources.keys()];
  for (const row of updates) entries.push(...(row.report?.findings ?? []));
  for (const entry of entries) {
    const k = keys.find((k) => entry.point === k);
    if (
      k &&
      entry.qualified &&
      entry.version === edition &&
      entry.url === facts[k][0] &&
      entry.claim === facts[k][1] &&
      entry.excerpt === evidence(k).excerpt &&
      entry.citation === link(entry.url)
    ) {
      sources.set(k, entry.citation);
      findings.set(k, entry.findingId);
    }
  }
  return { own, entries, updates, sources, findings };
}

type DraftOptions = { fullGauge?: boolean; withLocation?: boolean; linked?: boolean; credit?: boolean };
function material(request: ModelRequest, card: Card, options: DraftOptions = {}) {
  const { sources, findings } = visible(request);
  const taskFindings: { findingId: string; quote: string }[] = [];
  function cite(k: Fact) {
    const citation = sources.get(k);
    assert.ok(citation, 'missing ' + k + ' in issuing parent request');
    const findingId = findings.get(k),
      quote = facts[k][1];
    if (findingId && options.credit !== false) taskFindings.push({ findingId, quote });
    return quote + '。' + citation;
  }
  const blocks =
    card === 'J'
      ? [
          '## 可见线索',
          cite('light'),
          ...(options.withLocation === false ? [] : ['本书原创：值守人赶往码头。' + cite('location')]),
          story,
          '## 回收真相',
          cite('count') + ' ' + cite('reset'),
          '揭示事实：值守人交错了记录本，两班因此错过了会合。',
        ]
      : required(card, options.fullGauge).map(cite);
  return {
    ...cards[card],
    ...(card === 'J' && options.linked === false && { fields: { title: cards.J.fields.title } }),
    action: 'create',
    body: blocks.join('\n\n'),
    ...(taskFindings.length && { taskFindings }),
  };
}

const requestMaterials = (linked: boolean) =>
  edition +
  '：核实官方依据并随稿引用。器具卡写保管人、唯一用途和地点；站点卡写位置、灯号。伏笔' +
  (linked ? '关联两卡，' : '') +
  '写次数、完整复位限制和灯号，另写一场原创误会。';
const assignment = requestMaterials(true);
async function fixture(
  t: TestContext,
  author = '核对官方设定并保存资料',
  page = (url: string) => pages.get(url),
) {
  const { workspace, bookId, cwd } = await planningBook(t);
  const trace = collectDiagnostics();
  const parent: ModelRequest[] = [],
    child: ModelRequest[] = [];
  const fetches: string[] = [];
  const committedAt: number[] = [],
    parentAt: number[] = [],
    waitUpperMs: number[] = [];
  let parentMs = 0,
    waitStart = 0;
  const ready = new Gate(),
    publish = new Gate();
  // The logging contract fingerprints finding IDs and revisions. Compare original identities in memory only.
  const commits: DiagnosticFields[] = [],
    dispatched: DiagnosticFields[] = [],
    credits: DiagnosticFields[] = [];
  let taskId = '',
    releaseOnWait: Gate | undefined,
    releaseOnArchive = false,
    cancelOnWait = false;
  const stop = new AbortController();
  const ctx: RunContext = {
    id: randomUUID(),
    signal: AbortSignal.any([t.signal, stop.signal]),
    session: { id: randomUUID(), bookId, cwd, label: 'Fixture', updated: '' },
    async line() {},
    text() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
    diagnostic(event, fields) {
      trace.report(event, fields);
      if (event === 'task.accepted') taskId = String(fields?.taskId);
      if (event === 'task.summary_ready') ready.release();
      if (event === 'tool.started' && fields?.tool === 'wait_tasks') {
        waitStart = performance.now();
        releaseOnWait?.release();
        releaseOnWait = undefined;
        if (cancelOnWait) queueMicrotask(() => stop.abort());
      }
      if (event === 'tool.finished' && fields?.tool === 'wait_tasks')
        waitUpperMs.push(Math.ceil(performance.now() - waitStart));
      if (event === 'workspace.document.committed' && fields) {
        commits.push(fields);
        committedAt.push(performance.now());
      }
      if (event === 'task.finding_dispatch' && fields) dispatched.push(fields);
      if (event === 'task.finding_committed' && fields) credits.push(fields);
    },
  };
  const web = webResearchTools(async (input) => {
    const url = String(input);
    fetches.push(url);
    if (url === A && releaseOnArchive) {
      publish.release();
      await ready.wait(ctx.signal);
    }
    const body = page(url);
    return body ? new Response(body) : new Response('', { status: 404 });
  });
  const record = (wires: ModelRequest[], steps: Script[]) =>
    new ScriptedProvider(
      steps.map((step) => (request) => {
        // ScriptedProvider calls onDispatch before entering this callback.
        wires.push(request);
        if (wires === child) return step(request);
        const start = performance.now();
        parentAt.push(start);
        return Promise.resolve(step(request)).finally(() => {
          parentMs += performance.now() - start;
        });
      }),
    );
  const run = async (steps: Script[], childSteps: Script[] = [], finish: Script = () => reply()) => {
    const tasks = createTaskTools(ctx, record(child, childSteps), web);
    const write = bookApplyChangesTool(workspace, bookId, tasks.findings);
    try {
      await runAgent(
        ctx,
        record(parent, [...steps, finish]),
        'Fixture',
        [],
        author,
        [...web, write, ...tasks.tools],
        undefined,
        {
          bootstrap: ['start_task', 'web_fetch', write.name],
          taskHandoff: tasks.handoff,
          continueWindows: true,
        },
      );
    } finally {
      await tasks.close();
    }
    assert.deepEqual(trace.rejected, []);
    assert.equal(parent.length, steps.length + 1);
    assert.equal(child.length, childSteps.length);
  };
  const events = (name: string) => trace.rows.filter((x) => x.event === name).map((x) => x.fields);
  return {
    run,
    events,
    parent,
    child,
    commits,
    dispatched,
    credits,
    fetches,
    publish,
    ready,
    rows: trace.rows,
    get taskId() {
      return taskId;
    },
    // Only for completed, independently checked trials. These are script costs, not model timings.
    describe() {
      const summarize = (requests: ModelRequest[]) => {
        const calls = events('tool.started').filter((x) => requests.some((q) => q.spanId === x.spanId));
        const tools = calls.map((x) => x.tool);
        return {
          requests: requests.length,
          tools,
          first: requests.length ? estimate(requests[0]) : null,
        };
      };
      const turns = commits.map((x) => 1 + parent.findIndex((q) => q.spanId === x.spanId));
      const ms = committedAt.map((at) => Math.round(at - parentAt[0]));
      t.diagnostic(
        JSON.stringify({
          parent: summarize(parent),
          child: summarize(child),
          turns,
          ms,
          parentMs: Number(parentMs.toFixed(2)),
          waitUpperMs,
        }),
      );
    },
    duringArchive() {
      releaseOnArchive = true;
    },
    cancelDuringWait() {
      cancelOnWait = true;
      return wait(taskId);
    },
    waitForReport(gate = publish) {
      releaseOnWait = gate;
      return wait(taskId);
    },
    read: (card: Card) => workspace.readDocument(bookId, cards[card]),
  };
}

const estimate = (q: ModelRequest) => inputEstimate(q.system, q.history, q.tools);

test('capture the initial and discovered parent tools without loading a Skill', async (t) => {
  const f = await fixture(t);
  await f.run([() => reply(discover)]);
  const names = f.parent.map((q) => q.tools.map((x) => x.name));
  assert.ok(names[0].includes('start_task') && names[0].includes('book_apply_changes'));
  for (const name of ['wait_tasks', 'read_task_report']) {
    assert.ok(!names[0].includes(name));
    assert.ok(names[1].includes(name));
  }
  const about = (round: number, name: string) =>
    f.parent[round].tools.find((x) => x.name === name)!.description;
  assert.match(
    about(0, 'start_task'),
    /短页.*直接读.*原档.*校订.*一人.*独立官方.*搜索前优先.*自己并行.*其它任务不传 planningResearch/u,
  );
  assert.match(about(0, 'start_task'), /规划子任务限轮.*独立新题.*本批终态.*新路径.*旧历史/u);
  assert.match(about(1, 'wait_tasks'), /默认进展.*settled.*所选任务全部结束/u);
  const planning = JSON.stringify(f.parent[0].tools.find((x) => x.name === 'start_task')!.schema);
  assert.match(planning, /本题必查事实/u);
  assert.match(planning, /保留共享.*列不全.*文字限制.*brief.*非必读清单/u);
  assert.match(planning, /brief.*职责.*独立复核.*boundary.*不因分工收窄/u);
  assert.match(
    about(0, 'book_apply_changes'),
    /官方事实.*citation.*同段.*同列表项.*同表格行.*多源.*跨卡.*原创段.*就地引.*纯原创.*可选背景/u,
  );
  assert.match(
    about(0, 'book_apply_changes'),
    /excerpt.*版本.*citation.*不必先读报告或重抓.*索引不是原文/u,
  );
  const write = about(0, 'book_apply_changes');
  assert.match(write, /作者要求.*依据.*前提.*优先保存.*不等可选.*合批/u);
  assert.match(
    write,
    /作者目标.*分项 results.*保留已满足项.*修订.*pending 只列本批失败项.*尚未尝试.*直接保存/u,
  );
  assert.match(write, /unchanged 不是新提交.*回执不明.*相关现稿.*执行前被拒.*反馈.*不重做/u);
  assert.match(write, /fields\.subjectIds.*已提交主体.*同批先存.*不删指定关联/u);
  assert.match(write, /不为补归因重写/u);
  assert.match(write, /缺文才用 read_task_report.*旧索引.*抓页失败.*搜索无果.*不推翻当前充分依据/u);
  assert.match(about(1, 'wait_tasks'), /直接补查.*只查缺项.*合批.*只能等.*无独立工作可直接等/u);
  assert.match(
    about(1, 'wait_tasks'),
    /仅等必需.*不依赖保存回执.*先 book_apply_changes.*独立项再等.*收到后再用.*超时不取消.*waitMs=0/u,
  );
  assert.match(
    about(1, 'wait_tasks'),
    /partial.*充分的摘录.*completed.*qualified=true.*不保证.*read_task_report.*按点找回/u,
  );
  const read = about(1, 'read_task_report');
  assert.match(
    read,
    /一起取.*下一份材料.*互补.*point.*同点.*findingId.*同轮分点.*只用一次 view=findings/u,
  );
  assert.match(read, /nextOffset.*空页.*nextFinding.*8192.*不带 offset.*普通详情.*不保证/u);
  assert.match(
    read,
    /先看回读结果.*不在同一回复重抓同页.*齐备就写.*入口.*版本.*独立核验.*定向复核.*说明缺口/u,
  );
  assert.equal(f.events('task.accepted').length, 0);
  const [candidate] = f.events('tool.requested'),
    [started] = f.events('tool.started'),
    [sent] = f.events('tool.result_sent');
  assert.equal(candidate.callId, started.callId);
  assert.equal(started.callId, sent.callId);
  assert.equal(started.spanId, f.parent[0].spanId);
  assert.equal(sent.spanId, f.parent[1].spanId);
  t.diagnostic(JSON.stringify(f.parent.map((q, i) => ({ tools: names[i], estimate: estimate(q) }))));
});

test('ordinary directory reports expose no novel planning selectors or writing advice', async (t) => {
  const tasks = createTaskTools(
    {
      id: randomUUID(),
      signal: t.signal,
      diagnostic() {},
      session: { id: randomUUID(), cwd: '.', label: 'Directory', updated: '' },
    },
    new ScriptedProvider([]),
    [],
  );
  t.after(() => tasks.close());
  assert.equal(tasks.handoff, undefined);
  assert.deepEqual(
    tasks.tools.map((tool) => tool.name),
    ['start_task', 'wait_tasks', 'read_task_report'],
  );
  assert.doesNotMatch(
    JSON.stringify(tasks.tools),
    /book_apply_changes|planningResearch|findingId|互补|伏笔|settled/u,
  );
});

type Trial = Awaited<ReturnType<typeof fixture>>;
const launchStation = () => launch(needs.I, [Z]);
function stationScript(f: Trial): Script[] {
  return [
    () => reply(get(Z)),
    async (request) => {
      await f.publish.wait(request.signal);
      return reply(
        call('report', 'task_report', {
          status: 'completed',
          content: '站点核对完毕。',
          answers: needs.I.map(evidence),
        }),
      );
    },
  ];
}

function handoffs(f: Trial) {
  const seen = new Set<string>();
  return f.parent.map((q) => {
    const { entries, updates } = visible(q);
    const current = [...new Set(entries.map((x) => x.findingId))];
    const first = current.filter((id) => !seen.has(id));
    const acknowledged = f.dispatched.filter((x) => x.spanId === q.spanId).map((x) => x.findingId);
    assert.deepEqual(acknowledged, first);
    for (const id of current) seen.add(id);
    return {
      current,
      first,
      seen: [...seen],
      index: updates.flatMap((x) => (x.findingIndex ? [x.findingIndex.findingId] : [])),
    };
  });
}

test(
  'replay: a wait hands off full findings once, then a targeted read can recover a missing point',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    await f.run(
      [
        () => reply(launchStation(), discover),
        () => reply(f.waitForReport()),
        (q) => {
          assert.equal(visible(q).entries.length, 2);
          return reply(recall(f.taskId, {}));
        },
        (q) => {
          assert.equal(visible(q).entries.length, 0);
          return reply(recall(f.taskId, { point: 'light' }));
        },
      ],
      stationScript(f),
    );
    const frames = handoffs(f);
    const ids = frames[2].current;
    assert.equal(ids.length, 2);
    assert.deepEqual(frames[2].first, ids);
    assert.deepEqual(frames[3], { current: [], first: [], seen: ids, index: [ids[0]] });
    assert.deepEqual(frames[4].current, [ids[1]]);
    assert.deepEqual(frames[4].first, []);
    assert.deepEqual(f.fetches, [Z]);
    assert.equal(f.events('task.accepted').length, 1);
    assert.equal(f.events('task.summary_dispatch').length, 1);
    const sent = f.events('tool.result_sent');
    for (const x of f.events('task.finding_dispatch')) {
      assert.equal(x.source, 'wait');
      assert.ok(sent.some((y) => y.spanId === x.spanId && y.callId === x.callId));
    }
  },
);

type Batch = {
  results: (DocRef & { status: string; reason?: string; revision?: string })[];
  committed: (DocRef & { revision: string })[];
  pending: DocRef[];
};
function receipt(q: ModelRequest) {
  const line = q.history.findLast(
    (x) =>
      x.role === 'tool' &&
      x.result.value &&
      typeof x.result.value === 'object' &&
      'committed' in x.result.value,
  );
  assert.ok(line?.role === 'tool');
  return line.result.value as Batch;
}

async function checkCard(f: Trial, card: Card, turn: number, options: DraftOptions = {}) {
  const op = material(f.parent[turn], card, options);
  const doc = await f.read(card);
  assert.deepEqual(doc.fields, { ...op.fields, id: op.id });
  assert.equal(doc.body, op.body);
  assert.deepEqual(audit(doc.body, required(card, options.fullGauge)), {
    missing: [],
    uncited: [],
    extra: card === 'J' && options.withLocation !== false ? ['location'] : [],
    other: card === 'J' ? ['fiction'] : [],
  });
  const credited = f.credits.filter((x) => x.revision === doc.revision);
  assert.deepEqual(
    credited.map((x) => x.findingId),
    op.taskFindings?.map((x) => x.findingId) ?? [],
  );
  for (const credit of credited) {
    assert.equal(credit.taskId, f.taskId);
    assert.ok(f.dispatched.some((d) => d.findingId === credit.findingId));
  }
  const calls = f
    .events('tool.started')
    .filter((x) => x.spanId === f.parent[turn].spanId && x.tool === 'book_apply_changes');
  assert.equal(calls.length, 1);
  assert.ok(
    f.events('tool.requested').some((x) => x.callId === calls[0].callId && x.spanId === calls[0].spanId),
  );
  const writes = f.commits.filter((x) => x.documentRef === op.type + '/' + op.id);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].spanId, f.parent[turn].spanId);
  assert.equal(writes[0].callId, calls[0].callId);
  assert.equal(writes[0].revision, doc.revision);
  const next = f.parent[turn + 1];
  const batch = receipt(next);
  const issued = next.history.findLast((line) => line.role === 'assistant');
  const write = issued?.calls.find((call) => call.name === 'book_apply_changes');
  assert.ok(write);
  const operations: DocRef[] = JSON.parse(write.args).operations;
  const index = operations.findIndex((o) => o.type === op.type && o.id === op.id);
  assert.deepEqual(operations[index], op);
  const item = { type: op.type, id: op.id, revision: doc.revision };
  assert.deepEqual(
    batch.committed.find((x) => x.id === op.id),
    item,
  );
  assert.deepEqual(batch.results[index], { ...item, status: 'committed' });
  assert.ok(
    f.events('tool.result_sent').some((x) => x.spanId === next.spanId && x.callId === calls[0].callId),
  );
}

for (const status of ['partial', 'progress']) {
  test(
    'adopt the supported station card directly from ' + status + ' without another lookup',
    { timeout: 10000 },
    async (t) => {
      const f = await fixture(t);
      const notice = status === 'progress';
      const hold = new Gate();
      await f.run(
        [
          () => reply(launch([...needs.I, 'reset'], [Z, B]), discover),
          async (q) => {
            if (!notice) return reply(f.waitForReport());
            f.publish.release();
            await f.ready.wait(q.signal);
            assert.equal(
              visible(q).entries.length,
              0,
              'an assembled request does not gain a later delivery',
            );
            return reply(get(A));
          },
          (q) => {
            assert.equal(visible(q).updates[0].status, notice ? 'running' : 'partial');
            assert.ok(!visible(q).sources.has('reset'));
            return reply(save(material(q, 'I')));
          },
        ],
        [
          () => reply(get(Z)),
          async (q) => {
            await f.publish.wait(q.signal);
            return reply(
              call('station', 'task_report', {
                status,
                answers: needs.I.map(evidence),
                ...(notice ? {} : { unverified: [{ point: 'reset', reason: '限定未证' }] }),
              }),
            );
          },
          ...(notice
            ? [
                async (q: ModelRequest) => {
                  await hold.wait(q.signal);
                  return reply();
                },
              ]
            : []),
        ],
      );
      assert.equal(handoffs(f)[2].first.length, 2);
      assert.ok(f.dispatched.every((x) => x.source === (notice ? 'notice' : 'wait')));
      assert.deepEqual(f.fetches, notice ? [Z, A] : [Z]);
      assert.equal(f.events('task.finished')[0].taskStatus, notice ? 'cancelled' : 'partial');
      assert.equal(f.events('task.wait_finished').length, Number(!notice));
      await checkCard(f, 'I', 2);
    },
  );
}

test('a completed finding with a heading or mismatched edition is not sufficient for the draft', async (t) => {
  const f = await fixture(t);
  await f.run(
    [
      () => reply(launchStation(), discover),
      () => reply(f.waitForReport()),
      (q) => {
        const { updates, entries, sources } = visible(q);
        assert.equal(updates[0].status, 'completed');
        assert.equal(entries.length, 2);
        assert.ok(entries.every((x) => x.qualified));
        assert.equal(sources.size, 0);
        return reply(get(Z));
      },
      (q) => reply(save(material(q, 'I'))),
    ],
    [
      () => reply(get(Z)),
      async (q) => {
        await f.publish.wait(q.signal);
        // Deliberately overclaim: source eligibility does not validate the model's interpretation.
        return reply(
          call('overclaim', 'task_report', {
            status: 'completed',
            answers: [
              { ...evidence('location'), excerpt: heading },
              { ...evidence('light'), version: '旧版', excerpt: outdated },
            ],
          }),
        );
      },
    ],
  );
  assert.deepEqual(f.fetches, [Z, Z]);
  await checkCard(f, 'I', 3);
});

test(
  'a summary, index and nextFinding stay unacknowledged as evidence until the full ID read',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    let id = '';
    await f.run(
      [
        () => reply(launch(['light'], [longZ]), discover),
        () => reply(f.waitForReport()),
        (q) => {
          const [update] = visible(q).updates;
          assert.ok(update.report?.summary);
          id = update.findingIndex!.findingId;
          assert.equal(f.dispatched.length, 0);
          return reply(recall(f.taskId, { view: 'findings', limit: 1 }));
        },
        (q) => {
          const page = lastTool(q).value;
          assert.ok(isPlanningFindingsPage(page));
          assert.deepEqual(page.entries, []);
          assert.equal(page.nextFinding?.findingId, id);
          assert.equal(f.dispatched.length, 0);
          return reply(recall(f.taskId, { findingId: id, limit: 8192 }));
        },
      ],
      [
        () => reply(get(longZ)),
        async (q) => {
          await f.publish.wait(q.signal);
          return reply(
            call('report', 'task_report', {
              status: 'completed',
              summary: '灯号已核实',
              answers: [{ ...evidence('light'), url: longZ }],
            }),
          );
        },
      ],
    );
    assert.deepEqual(
      handoffs(f).map((x) => x.first),
      [[], [], [], [], [id]],
    );
    assert.equal(visible(f.parent[4]).entries[0].excerpt, evidence('light').excerpt);
    assert.equal(f.dispatched[0].source, 'read');
    assert.equal(f.events('task.summary_dispatch').length, 1);
    assert.equal(f.events('task.accepted').length, 1);
  },
);

test(
  'no extra parent request is created to acknowledge a report ready during the final turn',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    await f.run([() => reply(launchStation())], stationScript(f), async (q) => {
      f.publish.release();
      await f.ready.wait(q.signal);
      return reply();
    });
    assert.equal(f.events('task.finding_ready').length, 2);
    assert.equal(f.events('task.summary_dispatch').length, 0);
    assert.equal(f.dispatched.length, 0);
  },
);

// Hold each report until its targeted wait. The second wait follows both real commits.
async function afterCards(f: Trial, ...remaining: Script[]) {
  const correction = new Gate();
  await f.run(
    [
      () => reply(get(A), launch(['light', 'location', 'reset'], [Z, B]), discover),
      () => reply(f.waitForReport()),
      (q) => {
        assert.equal(waitResult(q).tasks[0].status, 'running');
        assert.ok(!visible(q).sources.has('reset'));
        return reply(save(material(q, 'E'), material(q, 'I')), f.waitForReport(correction));
      },
      ...remaining,
    ],
    [
      () => reply(get(Z)),
      async (q) => {
        await f.publish.wait(q.signal);
        return reply(
          call('station', 'task_report', {
            status: 'progress',
            answers: [evidence('light'), evidence('location')],
          }),
          get(B),
        );
      },
      async (q) => {
        await correction.wait(q.signal);
        assert.equal(f.commits.length, 2);
        return reply(call('rule', 'task_report', { status: 'completed', answers: [evidence('reset')] }));
      },
    ],
  );
  const atCorrection = f.parent[3];
  assert.equal(waitResult(atCorrection).tasks[0].status, 'completed');
  for (const q of f.child)
    assert.doesNotMatch(JSON.stringify(q.tools), /book_apply_changes|read_task_report|wait_tasks/u);
  assert.deepEqual(visible(atCorrection).own, needs.E.concat('count'));
  assert.deepEqual([...visible(atCorrection).findings.keys()], ['reset']);
  const frames = handoffs(f);
  assert.equal(frames[2].first.length, 2);
  assert.equal(frames[3].first.length, 1);
  assert.ok(frames[3].index.includes(visible(f.parent[2]).findings.get('light')!));
  assert.deepEqual(frames[3].seen, [...frames[2].current, ...frames[3].current]);
  assert.deepEqual(receipt(atCorrection).pending, []);
  const order = f.rows.flatMap(({ event, fields }) => {
    if (event === 'tool.started' && fields.tool === 'wait_tasks') return ['wait'];
    if (event === 'task.summary_ready') return [fields.kind];
    return event === 'workspace.document.committed' ? ['commit'] : [];
  });
  assert.deepEqual(order.slice(0, 6), ['wait', 'progress', 'commit', 'commit', 'wait', 'terminal']);
  assert.deepEqual(
    f.events('task.wait_finished').map((x) => x.timedOut),
    [false, false],
  );
  const waits = f.events('tool.started').filter((x) => x.tool === 'wait_tasks');
  assert.equal(waits[1].spanId, f.commits[0].spanId);
  await checkCard(f, 'E', 2);
  await checkCard(f, 'I', 2);
  return frames;
}

for (const linked of [true, false]) {
  test(
    'deliver two cards before the correction, links requested: ' + linked,
    { timeout: 10000 },
    async (t) => {
      const f = await fixture(t, requestMaterials(linked));
      const options = { linked, withLocation: false, credit: false };
      const frames = await afterCards(
        f,
        () => reply(recall(f.taskId, { view: 'findings' })),
        (q) => reply(save(material(q, 'J', options))),
      );
      const issuing = f.parent[4];
      assert.ok(frames[4].index.length > 0);
      assert.deepEqual(frames[4].first, []);
      assert.deepEqual(receipt(issuing), receipt(f.parent[3]));
      assert.deepEqual(
        receipt(f.parent[5]).results.map((op) => op.id),
        [cards.J.id],
      );
      await checkCard(f, 'J', 4, options);
      assert.deepEqual(f.fetches, [A, Z, B]);
      assert.equal(f.commits.length, 3);
      assert.deepEqual(
        f
          .events('tool.requested')
          .filter((x) => x.spanId === issuing.spanId)
          .map((x) => x.tool),
        ['book_apply_changes'],
      );
      f.describe();
    },
  );
}

function recoverClue(f: Trial, q: ModelRequest) {
  const reset = visible(q).findings.get('reset');
  assert.ok(reset);
  return reply(recall(f.taskId, { point: 'light' }), recall(f.taskId, { findingId: reset }));
}

const minimal = { withLocation: false };

test(
  'recover the lamp and transient correction together without the unrelated location',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, assignment);
    const frames = await afterCards(
      f,
      (q) => recoverClue(f, q),
      (q) => {
        assert.deepEqual([...visible(q).findings.keys()], ['light', 'reset']);
        return reply(save(material(q, 'J', minimal)));
      },
    );
    assert.deepEqual(frames[4].first, []);
    assert.deepEqual(f.fetches, [A, Z, B]);
    await checkCard(f, 'J', 4, minimal);
    f.describe();
  },
);

test(
  'a partial list and stalled cursor cannot replace the missing correction',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, assignment);
    const frames = await afterCards(
      f,
      () => {
        // Fit exactly the two earlier entries; the correction will not fit this page.
        const limit = visible(f.parent[2]).entries.reduce(
          (n, row) => n + tokens(JSON.stringify(row)) + 1,
          0,
        );
        return reply(recall(f.taskId, { view: 'findings', limit }));
      },
      (q) => {
        const page = lastTool(q).value;
        assert.ok(isPlanningFindingsPage(page));
        assert.equal(page.nextOffset, 2);
        assert.equal(page.nextFinding?.point, 'reset');
        assert.ok(!visible(q).sources.has('reset'));
        return reply(recall(f.taskId, { view: 'findings', offset: page.nextOffset, limit: 1 }));
      },
      (q) => {
        const page = lastTool(q).value;
        assert.ok(isPlanningFindingsPage(page));
        assert.deepEqual(page.entries, []);
        assert.equal(page.nextOffset, page.offset);
        assert.ok(page.nextFinding);
        assert.equal(page.nextFinding.point, 'reset');
        assert.ok(!visible(q).sources.has('reset'));
        return reply(recall(f.taskId, { findingId: page.nextFinding.findingId, limit: 8192 }));
      },
      (q) => reply(save(material(q, 'J', minimal))),
    );
    assert.deepEqual(frames[6].first, []);
    assert.equal(f.dispatched.length, 3);
    assert.deepEqual(f.fetches, [A, Z, B]);
    await checkCard(f, 'J', 6, minimal);
    f.describe();
  },
);

for (const accessible of [true, false]) {
  test(
    'an extra correction fetch does not erase the cited finding, accessible: ' + accessible,
    { timeout: 10000 },
    async (t) => {
      let correctionReads = 0;
      const f = await fixture(t, assignment, (url) => {
        if (url === B && ++correctionReads > 1 && !accessible) return undefined;
        return pages.get(url);
      });
      await afterCards(
        f,
        (q) => recoverClue(f, q),
        (q) => {
          const { sources, own } = visible(q);
          assert.ok(needs.J.every((k) => sources.has(k)));
          assert.ok(!own.includes('reset'));
          return reply(get(B)); // Deliberate detour, identical up to the response in both cases.
        },
        (q) => {
          assert.equal(lastTool(q).ok, accessible);
          const { own, findings } = visible(q);
          assert.equal(own.includes('reset'), accessible);
          assert.deepEqual(findings, visible(f.parent[4]).findings);
          return reply(save(material(q, 'J', minimal)));
        },
      );
      assert.deepEqual(f.fetches, [A, Z, B, B]);
      assert.equal(f.events('task.accepted').length, 1);
      await checkCard(f, 'J', 5, minimal);
      f.describe();
    },
  );
}

test('a correction without the required conditions leaves the joint clue outstanding', async (t) => {
  const f = await fixture(t, assignment + '仅限这三页，查不到请说明。', (url) =>
    url === B ? edition + '：雾门尺可手动复位。' : pages.get(url),
  );
  await f.run(
    [() => reply(get(A), get(Z)), (q) => reply(save(material(q, 'E'), material(q, 'I')), get(B))],
    [],
    (q) => {
      assert.equal(lastTool(q).ok, true);
      assert.deepEqual(
        needs.J.filter((k) => !visible(q).sources.has(k)),
        ['reset'],
      );
      assert.deepEqual(receipt(q).pending, []);
      return { ...reply(), text: '两卡已保存，复位时机和执行人未证，未保存伏笔。' };
    },
  );
  await checkCard(f, 'E', 1);
  await checkCard(f, 'I', 1);
  assert.deepEqual(f.fetches, [A, Z, B]);
  await assert.rejects(f.read('J'), { code: 'ENOENT' });
});

// The child only researches the station. The parent follows the archive to the correction.
const parallel = () => reply(launchStation(), get(A), discover);
function waitResult(q: ModelRequest) {
  return lastTool(q).value as TaskWaitResult;
}
for (const timing of ['early', 'in-flight', 'late']) {
  test('dependency order with ' + timing + ' station findings', { timeout: 10000 }, async (t) => {
    const f = await fixture(t, assignment);
    const early = timing === 'early';
    if (early) f.duringArchive();
    await f.run(
      [
        parallel,
        async (q) => {
          assert.ok(q.tools.some((x) => x.name === 'wait_tasks'));
          if (timing === 'in-flight') {
            f.publish.release();
            await f.ready.wait(q.signal);
          }
          const { sources } = visible(q);
          assert.equal(sources.has('light'), early);
          assert.equal(sources.has('reset'), false);
          assert.equal(f.commits.length, 0);
          const gauge = material(q, 'E');
          if (early) return reply(save(gauge, material(q, 'I')), get(B));
          return reply(save(gauge), get(B), f.waitForReport());
        },
        (q) => {
          assert.ok(visible(q).sources.has('reset'));
          if (!early) assert.equal(waitResult(q).waitTimedOut, false);
          assert.equal(f.commits.length, early ? 2 : 1);
          if (early) {
            // The earlier notice proved I, but the new request to draft J no longer has its excerpts.
            assert.ok(!visible(q).sources.has('light'));
            return reply(recall(f.taskId, { view: 'findings' }));
          }
          return reply(save(material(q, 'I'), material(q, 'J')));
        },
        ...(early ? [(q: ModelRequest) => reply(save(material(q, 'J')))] : []),
      ],
      stationScript(f),
    );
    const brief = f.child[0].history.find((x) => x.role === 'user');
    assert.ok(brief?.role === 'user' && brief.text.includes(Z) && !brief.text.includes(A));
    assert.match(brief.text, /站点卡及交接伏笔/u);
    const frames = handoffs(f);
    assert.equal(frames[early ? 1 : 2].first.length, 2);
    assert.equal(f.events('task.wait_finished').length, early ? 0 : 1);
    assert.deepEqual(f.fetches.toSorted(), [A, B, Z].toSorted());
    const sequence = f.rows.map((r) => (r.event === 'tool.started' ? r.fields.tool : r.event));
    const commit = sequence.indexOf('workspace.document.committed');
    const ready = sequence.indexOf('task.summary_ready');
    assert.ok(commit > 0 && ready > 0);
    if (!early) assert.ok(commit < sequence.indexOf('wait_tasks'));
    if (timing === 'late') assert.ok(sequence.indexOf('wait_tasks') < ready);
    else assert.ok(ready < commit);
    await checkCard(f, 'E', 1);
    await checkCard(f, 'I', early ? 1 : 2);
    await checkCard(f, 'J', early ? 3 : 2);
    f.describe();
  });
}

test(
  'a wait after a completed notice returns status, not another evidence delivery',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, '核对站点');
    f.duringArchive();
    await f.run(
      [
        parallel,
        (q) => {
          assert.equal(visible(q).updates[0].status, 'completed');
          return reply(wait(f.taskId));
        },
      ],
      stationScript(f),
    );
    const result = waitResult(f.parent[2]);
    assert.deepEqual(result.runningIds, []);
    assert.equal(result.waitTimedOut, false);
    assert.equal(result.tasks[0].report, undefined);
    assert.deepEqual(handoffs(f)[2].current, []);
    assert.ok(f.dispatched.every((event) => event.source === 'notice'));
  },
);

test(
  'poll, timeout and cancellation never undo a card saved before the wait',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, assignment);
    await assert.rejects(
      f.run(
        [
          parallel,
          (q) => reply(save(material(q, 'E')), wait(f.taskId, 0)),
          (q) => {
            assert.equal(waitResult(q).waitTimedOut, false);
            assert.deepEqual(waitResult(q).runningIds, [f.taskId]);
            return reply(wait(f.taskId, 5));
          },
          (q) => {
            assert.equal(waitResult(q).waitTimedOut, true);
            assert.deepEqual(waitResult(q).runningIds, [f.taskId]);
            return reply(f.cancelDuringWait());
          },
        ],
        stationScript(f),
      ),
      { name: 'AbortError' },
    );
    assert.deepEqual(
      f.events('task.wait_finished').map((x) => x.timedOut),
      [false, true],
    );
    assert.equal(f.events('task.finished')[0].taskStatus, 'cancelled');
    assert.equal(f.commits.length, 1);
    await checkCard(f, 'E', 1);
  },
);

const completeSet = (q: ModelRequest, fullGauge = false) =>
  save(material(q, 'E', { fullGauge }), material(q, 'I'), material(q, 'J'));

for (const mandatory of [false, true]) {
  test(
    'one batch after waiting with the gauge ' +
      (mandatory ? 'blocked by the correction' : 'already writable'),
    { timeout: 10000 },
    async (t) => {
      const f = await fixture(t, assignment + (mandatory ? '器具卡本身也须写次数和完整复位限制。' : ''));
      await f.run(
        [
          parallel,
          (q) => {
            const { sources } = visible(q);
            assert.deepEqual(
              required('E', mandatory).filter((k) => !sources.has(k)),
              mandatory ? ['reset'] : [],
            );
            return reply(get(B), f.waitForReport());
          },
          (q) => {
            assert.equal(f.commits.length, 0);
            assert.equal(waitResult(q).waitTimedOut, false);
            return reply(completeSet(q, mandatory));
          },
        ],
        stationScript(f),
      );
      assert.equal(handoffs(f)[2].first.length, 2);
      assert.equal(new Set(f.commits.map((c) => c.callId)).size, 1);
      assert.deepEqual(receipt(f.parent[3]).pending, []);
      for (const card of ['E', 'I', 'J'] as const) await checkCard(f, card, 2, { fullGauge: mandatory });
      f.describe();
    },
  );
}

test('repair the missing station before the required joint clue, keeping the first subject', async (t) => {
  const f = await fixture(t, assignment);
  const options = { withLocation: false };
  await f.run([
    () => reply(get(A), get(Z), get(B)),
    (q) =>
      reply(
        save(
          material(q, 'E'),
          { ...material(q, 'I'), fields: { name: cards.I.fields.name } },
          material(q, 'J', options),
        ),
      ),
    async (q) => {
      assert.equal(lastTool(q).reason, 'partial_write');
      const { results, committed, pending } = receipt(q);
      assert.deepEqual(
        results.map((r) => r.reason ?? r.status),
        ['committed', 'input_validation', 'invalid_references'],
      );
      assert.deepEqual(
        committed.map((r) => r.id),
        [cards.E.id],
      );
      assert.deepEqual(
        pending.map((r) => r.id),
        [cards.I.id, cards.J.id],
      );
      await assert.rejects(f.read('I'), { code: 'ENOENT' });
      await assert.rejects(f.read('J'), { code: 'ENOENT' });
      return reply(save(material(q, 'I'), material(q, 'J', options)));
    },
  ]);
  assert.deepEqual(
    receipt(f.parent[3]).results.map((r) => r.id),
    [cards.I.id, cards.J.id],
  );
  assert.equal(f.events('tool.rejected').length, 0);
  assert.equal(f.commits.length, 3);
  await checkCard(f, 'E', 1);
  await checkCard(f, 'I', 2);
  await checkCard(f, 'J', 2, options);
});

test('a stale edit and an as-yet missing subject leave the independent commit intact; repair only the clue', async (t) => {
  const f = await fixture(t, assignment);
  await f.run([
    () => reply(get(A), get(Z)),
    (q) => reply(save(material(q, 'E')), get(B)),
    (q) =>
      reply(
        save(
          material(q, 'J'),
          { ...cards.E, action: 'update', revision: '0'.repeat(64), body: '过期的修改' },
          material(q, 'I'),
        ),
      ),
    async (q) => {
      assert.equal(lastTool(q).reason, 'partial_write');
      const batch = receipt(q);
      assert.deepEqual(
        batch.results.map((x) => x.reason ?? x.status),
        ['invalid_references', 'conflict', 'committed'],
      );
      assert.deepEqual(
        batch.pending.map((x) => x.id),
        [cards.J.id, cards.E.id],
      );
      await assert.rejects(f.read('J'), { code: 'ENOENT' });
      await checkCard(f, 'E', 1);
      await checkCard(f, 'I', 2);
      return reply(save(material(q, 'J')));
    },
  ]);
  assert.deepEqual(
    receipt(f.parent[4]).results.map((x) => x.id),
    [cards.J.id],
  );
  assert.equal(f.commits.length, 3);
  await checkCard(f, 'E', 1);
  await checkCard(f, 'I', 2);
  await checkCard(f, 'J', 3);
});

test('short known pages with one linked correction need no delegation or intermediate writes', async (t) => {
  const f = await fixture(t, assignment);
  await f.run([
    () => reply(get(A), get(Z)),
    (q) => {
      assert.ok(JSON.stringify(q.history).includes('同版校订：' + B));
      return reply(get(B));
    },
    (q) => reply(completeSet(q)),
  ]);
  assert.deepEqual(f.fetches, [A, Z, B]);
  assert.deepEqual(visible(f.parent[1]).own, [...needs.E, 'count', ...needs.I]);
  assert.equal(f.events('task.wait_finished').length, 0);
  assert.equal(f.events('task.accepted').length, 0);
  assert.equal(f.child.length, 0);
  assert.equal(new Set(f.commits.map((x) => x.callId)).size, 1);
  for (const card of ['E', 'I', 'J'] as const) await checkCard(f, card, 2);
  f.describe();
});

// Matched controls: the same URL alone cannot distinguish a duplicate from a required check.
for (const reason of ['parallel', 'author check', 'redundant']) {
  test('overlapping station reads: ' + reason, { timeout: 10000 }, async (t) => {
    const f = await fixture(
      t,
      '只写站点卡的位置与灯号。' + (reason === 'author check' ? '主任务必须独立核实。' : ''),
    );
    const before = reason === 'parallel';
    await f.run(
      [
        () => reply(launch(needs.I, [Z], '站点卡'), ...(before ? [get(Z)] : []), discover),
        () => reply(f.waitForReport()),
        ...(before
          ? []
          : [
              (q: ModelRequest) => {
                assert.ok(needs.I.every((k) => visible(q).sources.has(k)));
                return reply(get(Z));
              },
            ]),
        (q) => reply(save(material(q, 'I'))),
      ],
      stationScript(f),
    );
    const brief = f.child[0].history.find((x) => x.role === 'user');
    assert.ok(brief?.role === 'user');
    assert.match(brief.text, /站点卡/u);
    assert.ok(brief.text.includes(Z) && !brief.text.includes(A));
    assert.ok(
      !f.child.some((q) =>
        q.tools.some((x) =>
          ['start_task', 'wait_tasks', 'read_task_report', 'book_apply_changes'].includes(x.name),
        ),
      ),
    );
    assert.deepEqual(f.fetches, [Z, Z]);
    const frames = handoffs(f);
    const [read] = f
      .events('tool.started')
      .filter((x) => x.tool === 'web_fetch' && f.parent.some((q) => q.spanId === x.spanId));
    assert.equal(read.spanId, f.parent[before ? 0 : 2].spanId);
    assert.equal(frames[before ? 0 : 2].current.length, before ? 0 : 2);
    await checkCard(f, 'I', before ? 2 : 3);
  });
}

// Only these literal, hand-annotated fixture sentences have a verdict. Never infer
// support from a count of links, optional credits, or names in other paragraphs.
const markdown = parser.configure(GFM);
const mention = '又见折星灯塔。';
const ambiguous = '据说塔就在那一带。';
function audit(body: string, mandatory: Fact[]) {
  const present: Fact[] = [],
    extra: Fact[] = [],
    uncited: Fact[] = [];
  const other: string[] = [];
  markdown.parse(body).iterate({
    enter(block) {
      if (block.name !== 'Paragraph' && block.name !== 'TableRow') return;
      const citations = new Set<string>();
      block.node.cursor().iterate((node) => {
        if (node.name === 'Link') citations.add(body.slice(node.from, node.to));
      });
      const text = body.slice(block.from, block.to);
      for (const key of keys) {
        const [url, claim] = facts[key];
        if (!text.includes(claim)) continue;
        (mandatory.includes(key) ? present : extra).push(key);
        if (!citations.has(link(url))) uncited.push(key);
      }
      if (text.includes(mention)) other.push('name');
      if (text.includes(story)) other.push('fiction');
      if (text.includes(ambiguous)) other.push('unknown');
      return false;
    },
  });
  return { missing: mandatory.filter((k) => !present.includes(k)), extra, uncited, other };
}

test('review each annotated assertion where it occurs, including in fiction, lists and tables', () => {
  const place = facts.location[1],
    source = link(Z);
  const table = '| 事实 | 来源 |\n|---|---|\n';
  for (const body of [place + source, '- ' + place + source, table + '|' + place + '|' + source + '|']) {
    assert.deepEqual(audit(body, []), { missing: [], extra: ['location'], uncited: [], other: [] });
  }
  for (const body of [
    place + '\n\n' + source,
    '- ' + place + '\n- ' + source,
    table + '|' + place + '| |\n|其他|' + source + '|',
    '本书原创：' + place + link(A) + '\n\n链接表：' + source,
    place + source + '\n\n' + place,
  ]) {
    assert.deepEqual(audit(body, []).uncited, ['location']);
  }
  const joint = needs.J.map((k) => facts[k][1]).join('；');
  assert.deepEqual(audit(joint + link(B), needs.J).uncited, ['count', 'light']);
  assert.deepEqual(audit(link(A) + link(B) + link(Z), needs.J).missing, needs.J);
  const all = joint + link(A) + link(B) + link(Z);
  const restated = facts.reset[1];
  for (const second of [restated, '- ' + restated, table + '|' + restated + '| |']) {
    assert.deepEqual(audit(all + '\n\n' + second, needs.J).uncited, ['reset']);
    const cited = second.replace(restated, restated + link(B));
    assert.deepEqual(audit(all + '\n\n' + cited, needs.J).uncited, []);
  }
  assert.deepEqual(audit([all, story, mention, ambiguous].join('\n\n'), needs.J), {
    missing: [],
    extra: [],
    uncited: [],
    other: ['fiction', 'name', 'unknown'],
  });
});

test(
  'a credit beside a misplaced link neither proves a fact nor blocks the write',
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    await f.run(
      [
        () => reply(launchStation(), discover),
        () => reply(f.waitForReport()),
        (q) => {
          const [location] = visible(q).entries;
          assert.equal(location.point, 'location');
          return reply(
            save({
              ...material(q, 'I'),
              body: location.claim + '\n\n' + location.citation,
              taskFindings: [{ findingId: location.findingId, quote: location.claim }],
            }),
          );
        },
      ],
      stationScript(f),
    );
    const doc = await f.read('I');
    assert.equal(f.commits[0].revision, doc.revision);
    assert.equal(f.events('task.finding_committed').length, 0);
    assert.deepEqual(audit(doc.body, needs.I), {
      missing: ['light'],
      extra: [],
      uncited: ['location'],
      other: [],
    });
  },
);
