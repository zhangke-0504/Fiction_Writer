import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { getEventListeners, once } from 'node:events';
import test from 'node:test';
import { ActiveContext } from '../electron/agent/active-context.js';
import { runAgent, runTaskAgent } from '../electron/agent/loop.js';
import type { LocalTool, ReadToolContext } from '../electron/agent/local-tool.js';
import type { ModelProvider, ModelRequest, Turn } from '../electron/agent/model.js';
import { MalformedMessagesArguments, MessagesOutputLimit } from '../electron/agent/provider.js';
import { RunTasks } from '../electron/agent/run-tasks.js';
import type { RunContext } from '../electron/agent/runs.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import { taskReportBudget, type TaskWaitResult } from '../electron/agent/task-result.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import type { DiagnosticFields } from '../shared/diagnostics.js';

const call = (id: string, name: string, args: object) => ({ id, name, args: JSON.stringify(args) });
const reply = (...calls: ReturnType<typeof call>[]) => ({ role: 'assistant' as const, text: '', calls });
const brief = (label: string) => ({ brief: label, deliverable: 'find one excerpt' });
const evidence = (summary: string) => ({
  summary,
  references: [{ path: 'chapter.txt', line: 3 }],
  unresolved: [],
});
const noLog = () => {};
const session = { id: randomUUID(), cwd: '.', label: 'test', updated: '' };
const fail = () => {
  throw new Error('parent state reached');
};
const readContext = (signal: AbortSignal) => ({ session, signal });
const parentContext = (signal: AbortSignal): RunContext => ({
  ...readContext(signal),
  id: randomUUID(),
  diagnostic: noLog,
  text: fail,
  line: fail,
  progress: fail,
  preview: fail,
  saveNovelTask: fail,
  recordTool: fail,
  history: { lines: [{ role: 'user', text: 'PRIVATE_PARENT_HISTORY' }], receipts: [], save: fail },
});

test('task lanes keep separate requests, tool state, and parent callbacks', async () => {
  const controller = new AbortController();
  const all = new Map<string, number>();
  const parent = parentContext(controller.signal);
  const provider: ModelProvider = {
    effort: 'high',
    async turn(req) {
      const a = req.system === 'child-A';
      const label = a ? 'A' : 'B';
      const wire = JSON.stringify(req.history);
      assert.doesNotMatch(wire, /PRIVATE_PARENT_HISTORY/);
      assert.ok(!wire.includes(`${a ? 'B' : 'A'}_PRIVATE_DATA`));
      req.onText('unpublished');
      const count = all.get(label) ?? 0;
      all.set(label, count + 1);
      if (!count) return reply(call('lookup', 'tool_search', { query: 'read_file' }));
      if (count === 1) return reply(call('same-tool-id', 'read_file', { label }));
      assert.match(wire, new RegExp(`${label}_PRIVATE_DATA`));
      return reply();
    },
  };
  const tool: LocalTool<ReadToolContext> = {
    name: 'read_file',
    description: 'read files',
    schema: { type: 'object' },
    async execute({ label }, ctx) {
      assert.deepEqual(Object.keys(ctx).sort(), ['diagnostic', 'session', 'signal']);
      assert.deepEqual(Object.keys(ctx.session).sort(), ['bookId', 'cwd']);
      return { text: `${label}_PRIVATE_DATA` };
    },
  };
  const task = { beforeRequest: () => {}, finished: () => false };
  await Promise.all(
    ['A', 'B'].map((lane) =>
      runTaskAgent(parent, parent.id, provider, `child-${lane}`, 'delegated brief', [tool], task),
    ),
  );
  assert.deepEqual([...all.values()], [3, 3]);
});

test('child Agents use 200-round windows and novel windows continue only with new research progress', async () => {
  const signal = new AbortController().signal;
  let requests = 0;
  let searches = 0;
  let finished = false;
  let acceptedProgress = 0;
  const novelSearch: LocalTool<ReadToolContext> = {
    name: 'book_search_text',
    description: 'Search book evidence.',
    schema: { type: 'object' },
    async execute() {
      if (++searches === 200) acceptedProgress++;
      return { matches: [], page: searches };
    },
  };
  const report: LocalTool<ReadToolContext> = {
    name: 'task_report',
    description: 'Finish the task.',
    schema: { type: 'object' },
    async execute() {
      finished = true;
      return { accepted: true };
    },
  };
  const bookProvider: ModelProvider = {
    effort: 'default',
    async turn(request) {
      assert.equal(request.mainAgentTurn, true);
      requests++;
      return requests <= 201
        ? reply(call(`search-${requests}`, 'book_search_text', {}))
        : reply(call('final-report', 'task_report', {}));
    },
  };
  await runTaskAgent(
    { session: { cwd: '.', bookId: 'book' }, signal },
    randomUUID(),
    bookProvider,
    '',
    'search for evidence',
    [novelSearch, report],
    {
      beforeRequest() {},
      finished: () => finished,
      continueWindows: true,
      researchProgress: () => acceptedProgress,
    },
    ['book_search_text', 'task_report'],
  );
  assert.equal(requests, 202);
  assert.equal(searches, 201);

  let ordinaryRequests = 0;
  const ordinaryProvider: ModelProvider = {
    effort: 'default',
    async turn(request) {
      assert.equal(request.mainAgentTurn, false);
      ordinaryRequests++;
      return reply(call(`search-${ordinaryRequests}`, 'search_text', {}));
    },
  };
  const ordinarySearch: LocalTool<ReadToolContext> = {
    name: 'search_text',
    description: 'Search current directory.',
    schema: { type: 'object' },
    async execute() {
      return {};
    },
  };
  await assert.rejects(
    runTaskAgent(
      { session: { cwd: '.', bookId: undefined }, signal },
      randomUUID(),
      ordinaryProvider,
      '',
      'search for files',
      [ordinarySearch],
      { beforeRequest() {}, finished: () => false },
      ['search_text'],
    ),
    { diagnosticReason: 'iteration_limit' },
  );
  assert.equal(ordinaryRequests, 200);
});
test('bound-novel children use the main-Agent eligible same-round output recovery', async () => {
  const signal = new AbortController().signal;
  let calls = 0;
  const provider: ModelProvider = {
    effort: 'default',
    async turn(request) {
      calls++;
      assert.equal(request.mainAgentTurn, true);
      request.onDispatch?.(request.spanId!);
      if (calls === 1) throw new MessagesOutputLimit();
      assert.equal(request.compactRecovery, true);
      return reply();
    },
  };
  await runTaskAgent(
    { session: { cwd: '.', bookId: 'book' }, signal },
    randomUUID(),
    provider,
    '',
    'audit the bound book',
    [],
    { beforeRequest() {}, finished: () => false, continueWindows: true },
  );
  assert.equal(calls, 2);
});

test('ordinary-directory children keep the ordinary main-Agent output-stop path', async () => {
  const signal = new AbortController().signal;
  let calls = 0;
  const provider: ModelProvider = {
    effort: 'default',
    async turn(request) {
      calls++;
      assert.equal(request.mainAgentTurn, false);
      request.onDispatch?.(request.spanId!);
      throw new MessagesOutputLimit();
    },
  };
  await assert.rejects(
    runTaskAgent(
      { session: { cwd: '.', bookId: undefined }, signal },
      randomUUID(),
      provider,
      '',
      'audit current files',
      [],
      { beforeRequest() {}, finished: () => false },
    ),
    { diagnosticReason: 'output_limit' },
  );
  assert.equal(calls, 1);
});
test('task manager leaves task-specific count, read, time, and concurrency quotas to the main loop', async () => {
  const controller = new AbortController();
  let active = 0;
  let peak = 0;
  const tasks = new RunTasks(controller.signal, async ({ brief: label }, task) => {
    active++;
    peak = Math.max(peak, active);
    for (let i = 0; i < 8; i++) task.request();
    for (let i = 0; i < 14; i++) task.read();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await task.report(evidence(label), 'completed', `detail:${label}`);
    active--;
  });
  try {
    const ids = await Promise.all(
      Array.from({ length: 6 }, async (_, index) => (await tasks.start(brief(`task-${index}`))).taskId),
    );
    assert.equal(peak, 6);
    let result = await tasks.wait(ids, 1000);
    while (result.tasks.some(({ status }) => status === 'running')) {
      tasks.observeDispatch(result, noLog);
      result = await tasks.wait(ids, 1000);
    }
    assert.ok(result.tasks.every(({ status }) => status === 'completed'));
    assert.ok(result.tasks.every(({ reportRef }) => reportRef?.length === 13));
    const page = await tasks.readReport(ids[0], 0, 100, controller.signal);
    assert.equal(page?.text, 'detail:task-0');

    const later = tasks.start(brief('task-after-six')).taskId;
    assert.equal((await tasks.wait([later], 1000)).tasks[0].status, 'completed');
    const unknown = new RunTasks(controller.signal, async () => {});
    assert.equal((await unknown.wait([ids[0]], 0)).tasks[0].status, 'unknown');
    await unknown.close();
  } finally {
    await tasks.close();
  }
  assert.equal(
    await tasks.readReport('00000000-0000-0000-0000-000000000000', 0, 10, controller.signal),
    undefined,
  );
});

test('task runs remain alive after the former per-task and per-Run deadlines', async () => {
  const prototype = Object.getPrototypeOf(performance);
  const originalNow = prototype.now;
  let now = 1_000;
  prototype.now = () => now;
  const tasks = new RunTasks(new AbortController().signal, async (_brief, task) => {
    task.request();
    task.read();
    now += 181_000;
    task.request();
    task.read();
    now += 301_000;
    await task.report(evidence('after former deadlines'), 'completed');
  });
  try {
    const { taskId } = tasks.start(brief('long-lived task'));
    const result = await tasks.wait([taskId], 1000);
    assert.equal(result.tasks[0].status, 'completed');
    assert.equal(result.tasks[0].report?.summary, 'after former deadlines');
  } finally {
    await tasks.close();
    prototype.now = originalNow;
  }
});
test('novel children exceed former request and read quotas without report-only turns', async () => {
  const controller = new AbortController();
  const parent = parentContext(controller.signal);
  const bookContext: RunContext = {
    ...parent,
    session: { ...parent.session, bookId: 'fixture-book' },
  };
  const tools: string[][] = [];
  let reads = 0;
  const provider: ModelProvider = {
    effort: 'default',
    async turn(request) {
      const names = request.tools.map(({ name }) => name);
      tools.push(names);
      assert.ok(names.includes('book_search_text'));
      assert.ok(names.includes('task_report'));
      assert.match(request.system, /保存带出处的可用发现/u);
      assert.match(request.system, /交付目标已满足就提交 completed/u);
      if (tools.length <= 7 || tools.length === 9)
        return reply(
          call(`search-${tools.length}-a`, 'book_search_text', { query: 'character' }),
          call(`search-${tools.length}-b`, 'book_search_text', { query: 'clue' }),
        );
      if (tools.length === 8)
        return reply(
          call('progress-report', 'task_report', {
            status: 'progress',
            summary: 'Found one evidence group.',
            references: [],
            unresolved: ['Check the remaining target.'],
            content: 'Detailed ',
          }),
        );
      return reply(
        call('final-report', 'task_report', {
          status: 'partial',
          summary: 'Found evidence.',
          references: [],
          unresolved: ['Additional chapters remain unchecked.'],
          content: 'child report.',
        }),
      );
    },
  };
  const search: LocalTool<ReadToolContext> = {
    name: 'book_search_text',
    description: 'Search the current book.',
    schema: { type: 'object', properties: { query: { type: 'string' } } },
    async execute() {
      reads++;
      return { matches: [] };
    },
  };
  const tasks = createTaskTools(bookContext, provider, [search]);
  try {
    const started = (await tasks.tools[0].execute(
      { brief: 'Search one bounded chapter range.', deliverable: 'Report the findings.' },
      bookContext,
    )) as { taskId: string };
    const result = (await tasks.tools[1].execute(
      { taskIds: [started.taskId], waitMs: 1000 },
      bookContext,
    )) as TaskWaitResult;

    assert.equal(result.tasks[0].status, 'running');
    assert.equal(result.tasks[0].report?.summary, 'Found one evidence group.');
    tasks.tools[1].onResultSent?.({ ok: true, value: result }, noLog);
    const final = (await tasks.tools[1].execute(
      { taskIds: [started.taskId], waitMs: 1000 },
      bookContext,
    )) as TaskWaitResult;
    assert.equal(tools.length, 10);
    assert.equal(reads, 16);
    assert.equal(final.tasks[0].status, 'partial');
    assert.equal(final.tasks[0].report?.summary, 'Found evidence.');
    assert.equal(final.tasks[0].reportRef?.length, 'Detailed child report.'.length);
    const detail = (await tasks.tools[2].execute(
      { taskId: started.taskId, offset: 0, limit: 100 },
      bookContext,
    )) as { text: string };
    assert.equal(detail.text, 'Detailed child report.');
  } finally {
    await tasks.close();
  }
});

test('close waits for children to settle and parent abort cancels them', async () => {
  const ended = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const controller = new AbortController();
  const tasks = new RunTasks(controller.signal, async (_brief, task) => {
    entered.resolve();
    await once(task.signal, 'abort');
    await ended.promise;
  });
  const taskId = tasks.start(brief('long-running')).taskId;
  await entered.promise;
  const waiting = tasks.wait([taskId], 1000);
  const cancelled = assert.rejects(waiting, { name: 'AbortError' });
  controller.abort();
  const closing = tasks.close();
  let done = false;
  void closing.then(() => {
    done = true;
  });
  await cancelled;
  assert.equal(done, false);
  ended.resolve();
  await closing;
  assert.equal(done, true);
});
for (const mode of ['completed', 'partial', 'failed', 'timed_out'] as const) {
  test(`delegation returns ${mode} from complete tool turns only`, async () => {
    const controller = new AbortController();
    const ctx = parentContext(controller.signal);
    let requests = 0;
    const provider: ModelProvider = {
      effort: 'high',
      async turn(req: ModelRequest) {
        requests++;
        req.onText('UNPUBLISHED_CHILD_FRAGMENT');
        req.onDispatch?.(req.spanId!);
        if (mode === 'timed_out') throw new DOMException('test timeout', 'TimeoutError');
        if (mode === 'failed' || (mode === 'partial' && requests === 2)) throw new MessagesOutputLimit();
        return reply(
          call('report', 'task_report', {
            status: mode === 'partial' ? 'progress' : 'completed',
            ...evidence('complete phase'),
          }),
        );
      },
    };
    const delegation = createTaskTools(ctx, provider, []);
    try {
      const [start, wait] = delegation.tools;
      const { taskId } = (await start.execute(brief('isolated'), ctx)) as { taskId: string };
      const result = (await wait.execute({ taskIds: [taskId], waitMs: 1000 }, ctx)) as TaskWaitResult;
      assert.equal(result.tasks[0].status, mode);
      assert.equal(
        result.tasks[0].report?.summary,
        mode === 'completed' || mode === 'partial' ? 'complete phase' : undefined,
      );
      assert.equal(requests, mode === 'partial' ? 2 : 1);
    } finally {
      await delegation.close();
    }
  });
}

const toolResult = (history: Turn[], id: string) =>
  history.find((turn): turn is Extract<Turn, { role: 'tool' }> => turn.role === 'tool' && turn.id === id)
    ?.result;

test('a main agent discovers, starts, polls and merges a multi-round task without inheriting its work', async () => {
  const events: { event: string; fields?: DiagnosticFields }[] = [];
  const lines: unknown[] = [];
  const receipts: ToolReceipt[] = [];
  const parent = {
    ...parentContext(new AbortController().signal),
    history: undefined,
    text() {},
    async line(line: unknown) {
      lines.push(line);
    },
    async recordTool(receipt: ToolReceipt) {
      receipts.push(receipt);
    },
    diagnostic: (event: string, fields?: DiagnosticFields) => events.push({ event, fields }),
  };
  const release = Promise.withResolvers<void>();
  let parentRound = 0;
  let childRound = 0;
  let taskId = '';
  const waitArgs = () => ({ taskIds: [taskId], waitMs: 1000 });
  const reportMarker = 'PRIVATE_REPORT_MARKER';
  const provider: ModelProvider = {
    effort: 'high',
    async turn(req) {
      req.onDispatch?.(req.spanId!);
      if (req.system.includes('只读子任务')) {
        assert.doesNotMatch(JSON.stringify(req.history), /PRIVATE_PARENT_INPUT/);
        switch (++childRound) {
          case 1:
            await release.promise;
            return reply(call('search-child', 'tool_search', { query: 'search_text read_file' }));
          case 2:
            return reply(call('find', 'search_text', {}));
          case 3:
            assert.equal(toolResult(req.history, 'find')?.value, 'PRIVATE_CHILD_SEARCH');
            return reply(call('read', 'read_file', {}));
          case 4:
            assert.equal(toolResult(req.history, 'read')?.value, 'PRIVATE_CHILD_TEXT');
            return reply(
              call('report-child', 'task_report', { status: 'completed', ...evidence(reportMarker) }),
            );
          default:
            throw new Error('unexpected child request');
        }
      }
      assert.doesNotMatch(JSON.stringify(req.history), /PRIVATE_CHILD_(SEARCH|TEXT)/);
      switch (++parentRound) {
        case 1:
          assert.deepEqual(
            req.tools.map(({ name }) => name),
            ['tool_search'],
          );
          return reply(call('discover', 'tool_search', { query: 'start_task wait_tasks' }));
        case 2:
          assert.deepEqual(
            (
              toolResult(req.history, 'discover')?.value as { candidates: { access: string }[] }
            ).candidates.map(({ access }) => access),
            ['control', 'control'],
          );
          return reply(call('start', 'start_task', brief('specific task')));
        case 3:
          taskId = (toolResult(req.history, 'start')?.value as { taskId: string }).taskId;
          return reply(call('poll', 'wait_tasks', { ...waitArgs(), waitMs: 5 }));
        case 4:
          assert.equal((toolResult(req.history, 'poll')?.value as TaskWaitResult).waitTimedOut, true);
          release.resolve();
          return reply(
            call('first', 'wait_tasks', waitArgs()),
            call('duplicate', 'wait_tasks', waitArgs()),
          );
        case 5:
        case 6: {
          const first = toolResult(req.history, 'first')?.value as TaskWaitResult;
          const second = toolResult(req.history, 'duplicate')?.value as TaskWaitResult;
          assert.equal(first.tasks[0].report?.summary, reportMarker);
          assert.equal(second.tasks[0].report, undefined);
          if (parentRound === 5) throw new MalformedMessagesArguments();
          return reply(call('again', 'wait_tasks', waitArgs()));
        }
        case 7:
          assert.equal(
            (toolResult(req.history, 'again')?.value as TaskWaitResult).tasks[0].delivery,
            'sent',
          );
          return { ...reply(), text: 'Query complete.' };
        default:
          throw new Error('unexpected parent request');
      }
    },
  };
  const readTool = (name: string, value: string): LocalTool<ReadToolContext> => ({
    name,
    description: name,
    schema: { type: 'object' },
    async execute() {
      return value;
    },
  });
  const delegation = createTaskTools(parent, provider, [
    readTool('search_text', 'PRIVATE_CHILD_SEARCH'),
    readTool('read_file', 'PRIVATE_CHILD_TEXT'),
  ]);
  try {
    await runAgent(parent, provider, 'parent', [], 'PRIVATE_PARENT_INPUT', delegation.tools, 20, {});
  } finally {
    release.resolve();
    await delegation.close();
  }
  assert.equal(childRound, 4);
  assert.equal(
    events.filter(({ event, fields }) => event === 'task.report_dispatch' && fields?.delivery === 'full')
      .length,
    1,
  );
  assert.equal(events.filter(({ event }) => event === 'model.arguments_retry').length, 1);
  assert.ok(receipts.length > 2 && receipts.every(({ commitCount }) => commitCount === 0));
  assert.ok(receipts.every(({ tool }) => ['start_task', 'wait_tasks', 'tool_search'].includes(tool)));
  assert.doesNotMatch(JSON.stringify({ receipts, lines }), /PRIVATE_|task_report|specific task/u);
});

test('cancelling after assembling but before dispatching a report does not mark it sent', async () => {
  const parentAbort = new AbortController();
  const events: string[] = [];
  const parent: RunContext = {
    ...parentContext(parentAbort.signal),
    history: undefined,
    text() {},
    async line() {},
    recordTool: undefined,
    diagnostic: (event) => {
      events.push(event);
    },
  };
  let round = 0;
  const provider: ModelProvider = {
    effort: 'high',
    async turn(req) {
      if (req.system.includes('只读子任务'))
        return reply(
          call('report', 'task_report', { status: 'completed', ...evidence('abort marker') }),
        );
      if (++round === 1) {
        req.onDispatch?.(req.spanId!);
        return reply(call('start', 'start_task', brief('a')));
      }
      if (round === 2) {
        req.onDispatch?.(req.spanId!);
        const { taskId } = toolResult(req.history, 'start')!.value as { taskId: string };
        return reply(call('wait', 'wait_tasks', { taskIds: [taskId] }));
      }
      const report = toolResult(req.history, 'wait')!.value as TaskWaitResult;
      assert.equal(report.tasks[0].report?.summary, 'abort marker');
      parentAbort.abort();
      req.signal.throwIfAborted();
      throw new Error('expected abort');
    },
  };
  const delegation = createTaskTools(parent, provider, []);
  try {
    await assert.rejects(runAgent(parent, provider, 'parent', [], 'prompt', delegation.tools), {
      name: 'AbortError',
    });
  } finally {
    await delegation.close();
  }
  assert.ok(!events.includes('task.report_dispatch'));
  assert.ok(events.includes('tool.result_omitted'));
});

test(
  'pages read before terminal status complete delivery when the terminal summary arrives',
  { timeout: 5000 },
  async () => {
    const gate = Promise.withResolvers<void>();
    const saved = Promise.withResolvers<void>();
    const tasks = new RunTasks(new AbortController().signal, async (_brief, task) => {
      await task.report(evidence('progress'), 'progress', 'complete-before-terminal');
      saved.resolve();
      await gate.promise;
      await task.report(evidence('finished'), 'completed');
    });
    try {
      const { taskId } = tasks.start(brief('append before finishing'));
      await saved.promise;
      const page = await tasks.readReport(taskId, 0, 100, new AbortController().signal);
      assert.ok(page);
      const events: string[] = [];
      tasks.observeReportPageDispatch(page, (event, fields) =>
        events.push(event + ':' + fields?.delivery),
      );
      assert.deepEqual(events, ['task.report_dispatch:projected']);
      gate.resolve();
      const result = await tasks.wait([taskId], 1000);
      tasks.observeDispatch(result, (event, fields) => events.push(event + ':' + fields?.delivery));
      assert.equal((await tasks.wait([taskId], 0)).tasks[0].delivery, 'sent');
      assert.deepEqual(events, ['task.report_dispatch:projected', 'task.report_dispatch:full']);
    } finally {
      gate.resolve();
      await tasks.close();
    }
  },
);
test('detailed task reports are paged and marked delivered only after all actual ranges are sent', async () => {
  const controller = new AbortController();
  const tasks = new RunTasks(controller.signal, async (_brief, task) => {
    await task.report(evidence('compact summary'), 'completed', 'R'.repeat(6000));
  });
  const { taskId } = tasks.start(brief('retain a long report'));
  const events: string[] = [];
  try {
    const waiting = await tasks.wait([taskId], 1000);
    assert.equal(waiting.tasks[0].report?.summary, 'compact summary');
    assert.equal(waiting.tasks[0].reportRef?.length, 6000);
    tasks.observeDispatch(waiting, (event) => events.push(event));
    assert.equal(events.length, 0);

    let offset = 0;
    for (let pageCount = 0; offset < 6000 && pageCount < 20; pageCount++) {
      const page = (await tasks.readReport(taskId, offset, 4096, controller.signal))!;
      const context = new ActiveContext('parent', '', [], 'read one report page', []);
      context.append(
        reply(call(`page-${pageCount}`, 'read_task_report', { taskId, offset, limit: 4096 })),
        [{ role: 'tool', id: `page-${pageCount}`, result: { ok: true, value: page } }],
        [],
      );
      const wire = context.fit(1200);
      const sent = wire.latest.get(`page-${pageCount}`)!.value as {
        range: [number, number];
        text: string;
        nextOffset: number | null;
      };
      assert.equal(sent.range[0], offset);
      assert.ok(sent.range[1] > offset);
      assert.ok(sent.text.length > 0);
      tasks.observeReportPageDispatch(
        wire.latest.get(`page-${pageCount}`)!
          .value as import('../electron/agent/tool-context.js').ArtifactPage,
        (event, fields) => events.push(event + ':' + fields?.delivery),
      );
      offset = sent.nextOffset ?? sent.range[1];
    }
    assert.equal(offset, 6000);
    assert.ok(events.length > 1);
    assert.ok(events.slice(0, -1).every((event) => event.endsWith(':projected')));
    assert.equal(events.at(-1), 'task.report_dispatch:full');
    assert.equal((await tasks.wait([taskId], 0)).tasks[0].delivery, 'sent');
  } finally {
    await tasks.close();
  }
  assert.equal(await tasks.readReport(taskId, 0, 10, controller.signal), undefined);
});
test('delegated report budget preserves whole reports and shares separate history and batch caps', () => {
  const context = new ActiveContext('parent', '', [], 'brief', []);
  const append = (id: string) => {
    const value: TaskWaitResult = {
      tasks: Array.from({ length: 3 }, () => ({
        taskId: randomUUID(),
        status: 'completed',
        report: { ...evidence('R'.repeat(1700)), candidate: 'C'.repeat(1700) },
      })),
      runningIds: [],
      waitTimedOut: false,
    };
    context.append(
      reply(call(id, 'wait_tasks', {})),
      [{ role: 'tool', id, result: { ok: true, value } }],
      [],
    );
  };
  append('history');
  context.fit(40_000);
  append('latest');
  const { history, projection } = context.fit(40_000);
  for (const id of ['history', 'latest']) {
    const value = toolResult(history, id)?.value as TaskWaitResult;
    const carried = value.tasks.flatMap(({ report }) => report ?? []);
    assert.equal(carried.length, 2);
    assert.ok(carried.every(({ candidate }) => candidate?.length === 1700));
    assert.equal(value.tasks[2].delivery, 'deferred');
  }
  assert.ok(projection.newTaskEstimate! <= taskReportBudget.batch);
  assert.ok(projection.historicalTaskEstimate! <= taskReportBudget.history);
});

test('planning counts turns, not recovery requests or connection dispatches', async () => {
  const parent = parentContext(new AbortController().signal);
  parent.session = { ...parent.session, bookId: 'fixture' };
  const terminal = Promise.withResolvers<DiagnosticFields>();
  parent.diagnostic = (e, f) => {
    if (e === 'task.finished') terminal.resolve(f!);
  };
  let tries = 0,
    launches = 0;
  const provider: ModelProvider = {
    effort: 'high',
    async turn(q) {
      tries++;
      q.dispatchBudget!.recordDispatch();
      q.onDispatch?.(q.spanId!);
      launches++;
      if (tries === 1) {
        q.dispatchBudget!.recordDispatch();
        q.onDispatch?.(randomUUID());
        launches++;
        throw new MessagesOutputLimit();
      }
      return reply(
        call('a', 'tool_search', { query: 'task_report' }),
        call('b', 'tool_search', { query: 'task_report' }),
      );
    },
  };
  const suite = createTaskTools(parent, provider, [], 2);
  try {
    await suite.tools[0].execute(
      {
        ...brief('one'),
        planningResearch: {
          question: 'one',
          use: 'card',
          sourceScope: 'one',
          required: [{ key: 'a', need: 'a' }],
        },
      },
      parent,
    );
    const result = await terminal.promise;
    assert.equal(result.reason, 'task_budget');
    assert.equal(result.attemptedRequests, 3);
    assert.equal(result.roundsUsed, 2);
    assert.equal(launches, 4);
  } finally {
    await suite.close();
  }
});

for (const reason of ['timeout', 'cancelled', 'task_no_report'] as const) {
  test('planning preserves ' + reason + ' instead of reporting budget exhaustion', async () => {
    const stop = new AbortController();
    const ctx = parentContext(stop.signal);
    ctx.session = { ...ctx.session, bookId: 'fixture' };
    const terminal = Promise.withResolvers<DiagnosticFields>();
    ctx.diagnostic = (name, fields) => {
      if (name === 'task.finished') terminal.resolve(fields!);
    };
    const tasks = createTaskTools(
      ctx,
      {
        effort: 'default',
        async turn(request) {
          request.onDispatch?.(request.spanId!);
          if (reason === 'timeout') throw new DOMException('Timeout', 'TimeoutError');
          if (reason === 'cancelled') stop.abort();
          return reply();
        },
      },
      [],
      1,
    );
    try {
      await tasks.tools[0].execute(
        {
          ...brief('topic'),
          planningResearch: {
            question: 'q',
            use: 'c',
            sourceScope: 's',
            required: [{ key: 'fact', need: 'fact' }],
          },
        },
        ctx,
      );
      const end = await terminal.promise;
      assert.equal(end.reason, reason);
      assert.equal(end.roundsUsed, 1);
    } finally {
      await tasks.close();
    }
  });
}

test(
  'settled wait joins only the selected known children; progress wakes concurrent default waits',
  { timeout: 5000 },
  async () => {
    const stop = new AbortController();
    const gates = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
    const manager = new RunTasks(
      stop.signal,
      async (input, task) => {
        const i = Number(input.brief);
        await task.report(evidence('working'), 'progress');
        await gates[i].promise;
        if (i === 1) throw new Error('fixture');
        await task.report(evidence('done'), 'completed');
      },
      noLog,
      true,
    );
    try {
      const [a, b, c] = gates.map((_, i) => manager.start(brief(String(i))).taskId);
      const unknown = randomUUID();
      const listeners = () => getEventListeners(stop.signal, 'abort').length;
      const initial = listeners();
      let returned = false;
      const joined = manager.wait([a, b, a, unknown], 3000, noLog, 'settled').then((v) => {
        returned = true;
        return v;
      });
      const early = await manager.wait([a], 1000);
      assert.equal(early.tasks[0].status, 'running');
      assert.equal(early.tasks[0].report?.summary, 'working');
      assert.equal((await manager.wait([b], 0, noLog, 'settled')).waitTimedOut, false);
      const timeout = await manager.wait([b], 5, noLog, 'settled');
      assert(timeout.waitTimedOut && timeout.runningIds.includes(b));
      assert.equal(timeout.tasks[0].report?.summary, 'working');
      gates[0].resolve();
      const one = await manager.wait([a], 1000, noLog, 'settled');
      assert.equal(one.tasks[0].status, 'completed');
      assert.equal(returned, false);
      gates[1].resolve();
      const result = await joined;
      assert.deepEqual(
        result.tasks.map((x) => x.status),
        ['completed', 'partial', 'unknown'],
      );
      assert.deepEqual(result.runningIds, []);
      assert.equal(result.waitTimedOut, false);
      assert.equal(listeners(), initial);
      const cancelled = manager.wait([c], 3000, noLog, 'settled');
      assert.equal(listeners(), initial + 1);
      stop.abort();
      await assert.rejects(cancelled, { name: 'AbortError' });
      assert.equal(listeners(), initial);
    } finally {
      for (const g of gates) g.resolve();
      await manager.close();
    }
  },
);
