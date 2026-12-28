import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposable, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { LocalTool } from '../electron/agent/local-tool.js';
import { object, runAgent, runTaskAgent } from '../electron/agent/loop.js';
import { createHarnessProvider, createProvider } from '../electron/agent/provider.js';
import { RunManager, type RunContext } from '../electron/agent/runs.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import { Journal } from '../electron/journal.js';
import type { ModelProfile } from '../shared/contracts.js';
import { diagnosticScope, type ReportDiagnostic } from '../shared/diagnostics.js';
import { DailyDiagnosticWriter } from '../electron/diagnostics/daily.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const streamHeaders = { 'content-type': 'text/event-stream' };
const prompt = 'SYNTHETIC_PRIVATE_PROMPT';
const finalText = 'SYNTHETIC_COMPLETE_REPLY';
const signatures = ['SYNTHETIC_SIGNATURE_ONE', 'SYNTHETIC_SIGNATURE_TWO'];
const frame = (value: object) => `data: ${JSON.stringify(value)}\n\n`;
const metadata = frame({ responseId: 'fixture-response' });
const done = 'data: [DONE]\n\n';
const candidate = (parts: object[], finishReason?: string) =>
  frame({ candidates: [{ index: 0, content: { role: 'model', parts }, finishReason }] });
const text = candidate([{ text: finalText }], 'STOP');
const limit = candidate([{ text: 'SYNTHETIC_PARTIAL_TEXT' }], 'MAX_TOKENS');
const functionCall = (name: string, id: string, thoughtSignature?: string) => ({
  functionCall: { name, id, args: {} },
  ...(thoughtSignature && { thoughtSignature }),
});
const response = (body: string) => new Response(body, { headers: streamHeaders });
const profile: ModelProfile = {
  id: 'genai-fixture',
  protocol: 'genai',
  model: 'genai-fixture',
  name: 'GenAI fixture',
  baseUrl: 'http://127.0.0.1:1/v1beta',
};

function context(diagnostic: ReportDiagnostic, signal = new AbortController().signal): RunContext {
  return {
    id: randomUUID(),
    session: { id: randomUUID(), bookId: randomUUID(), label: 'fixture', cwd: '.', updated: '' },
    signal,
    diagnostic,
    text() {},
    async line() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
  };
}

const recoveryEvent = 'model.empty_stream_recovery';
const neverExecute: LocalTool = {
  name: 'book_get_context',
  description: 'Fixture read',
  schema: object({}),
  async execute() {
    assert.fail('a failed model response must never execute a tool');
  },
};

test('a novel Run replays the exact signed GenAI request after two tool handoffs', async (t) => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-genai-replay-'));
  const firstParts = [
    { text: 'SYNTHETIC_THINKING', thought: true },
    functionCall('tool_search', 'find-1', signatures[0]),
    functionCall('book_get_context', 'read-1', signatures[1]),
  ];
  const script = [
    candidate(firstParts, 'STOP'),
    metadata + done,
    candidate([functionCall('book_search_text', 'read-2')], 'STOP'),
    text,
  ];
  const requests: string[] = [];
  const server = createServer(async (request, reply) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = script[requests.push(raw) - 1];
    if (body === undefined) {
      reply.writeHead(500).end();
      return;
    }
    reply.writeHead(200, streamHeaders).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const trace = collectDiagnostics();
  const journal = new Journal(() => {});
  const runs = new RunManager(root.path, journal, trace.report);
  await runs.init();
  const session = await runs.create({ cwd: root.path, bookId: randomUUID() }, 'GenAI fixture');
  const executions: string[] = [];
  const handoffs: string[] = [];
  const businessHandoffs: string[] = [];
  const tools: LocalTool[] = ['tool_search', 'book_get_context', 'book_search_text'].map((name) => ({
    name,
    description: 'Fixture read',
    schema: object({}),
    async execute() {
      executions.push(name);
      return { synthetic: name };
    },
    onResultDispatched() {
      handoffs.push(name);
    },
    onResultSent() {
      businessHandoffs.push(name);
    },
  }));
  const { runId } = runs.start(session.id, prompt, async (ctx) => {
    const provider = createHarnessProvider(
      { ...profile, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1beta` },
      undefined,
      'default',
    );
    await runAgent(ctx, provider, 'Fixture instruction', [], prompt, tools);
  });
  await runs.wait(session.id);

  const { run, messages, streaming } = runs.get(session.id);
  assert.equal(run?.status, 'completed', run?.error ?? 'Expected a completed Run');
  assert.equal(run.id, runId);
  assert.deepEqual(executions, ['tool_search', 'book_get_context', 'book_search_text']);
  assert.deepEqual(businessHandoffs, executions);
  assert.deepEqual(handoffs, [...executions.slice(0, 2), ...executions]);
  assert.equal(requests.length, script.length);
  assert.equal(requests[1], requests[2]);
  const contents = JSON.parse(requests[2]).contents;
  assert.deepEqual(contents.at(-2), { role: 'model', parts: firstParts });
  assert.deepEqual(contents.at(-1), {
    role: 'user',
    parts: [
      {
        functionResponse: {
          name: 'tool_search',
          id: 'find-1',
          response: { ok: true, value: { synthetic: 'tool_search' } },
        },
      },
      {
        functionResponse: {
          name: 'book_get_context',
          id: 'read-1',
          response: { ok: true, value: { synthetic: 'book_get_context' } },
        },
      },
    ],
  });
  assert.deepEqual(
    messages.filter(({ role }) => role === 'assistant').map(({ text }) => text),
    [finalText],
  );
  assert.equal(streaming, '');
  const saved = await readFile(join(runs.directory, `${session.id}.jsonl`), 'utf8');
  const receipts = saved
    .trim()
    .split(/\n+/)
    .flatMap((line) => {
      const record: { toolReceipt?: ToolReceipt } = JSON.parse(line);
      return record.toolReceipt ? [record.toolReceipt] : [];
    });
  assert.deepEqual(
    receipts.map(({ tool, outcome, commitCount }) => [tool, outcome, commitCount]),
    executions.map((tool) => [tool, 'ok', 0]),
  );
  const restored = new RunManager(root.path, journal);
  await restored.init();
  assert.deepEqual(restored.get(session.id).messages, messages);

  const terminal = trace.rows.find(
    ({ event, fields }) =>
      event === 'model.finished' && fields.turn === 2 && fields.reason === 'incomplete_stream',
  );
  assert.ok(terminal);
  assert.equal(terminal.fields.streamEnd, 'done');
  assert.equal(terminal.fields.genaiTerminal, 'missing');
  assert.equal(terminal.fields.genaiOutput, 'none');
  const recovery = trace.rows.find(
    ({ event, fields }) => event === recoveryEvent && fields.recovery === 'dispatched',
  );
  assert.ok(recovery);
  assert.equal(recovery.fields.originalSpanId, terminal.fields.spanId);
  assert.notEqual(recovery.fields.spanId, terminal.fields.spanId);
  assert.equal(recovery.fields.turn, 2);
  assert.equal(recovery.fields.runId, runId);
  assert.equal(trace.rows.filter(({ event }) => event === 'loop.round.started').length, 3);
  assert.deepEqual(
    trace.rows
      .filter(({ event, fields }) => event === 'tool.result_sent' && fields.nextTurn === 2)
      .map(({ fields }) => [fields.spanId, fields.tool]),
    [terminal.fields.spanId, recovery.fields.spanId].flatMap((spanId) => [
      [spanId, 'tool_search'],
      [spanId, 'book_get_context'],
    ]),
  );
  assert.equal(
    trace.rows.find(({ event, fields }) => event === 'tool.started' && fields.turn === 2)?.fields.spanId,
    recovery.fields.spanId,
  );
  assert.ok(!trace.rows.some(({ event }) => event === 'workspace.document.committed'));
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(JSON.stringify(trace.rows), /SYNTHETIC_/);
});

test('a novel main agent can replay an empty first GenAI response', async (t) => {
  const requests: (RequestInit['body'] | undefined)[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    requests.push(init.body);
    return response(requests.length === 1 ? metadata : text);
  });
  const trace = collectDiagnostics();
  const provider = createHarnessProvider(profile, undefined, 'default');
  const history = await runAgent(context(trace.report), provider, '', [], prompt, []);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  assert.equal(history.at(-1)?.role, 'assistant');
  const dispatches = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
  assert.deepEqual(
    dispatches.map(({ fields }) => fields.turn),
    [1, 1],
  );
  assert.equal(dispatches[0].fields.totalTimeoutMs, 1_200_000);
  assert.ok(Number(dispatches[1].fields.totalTimeoutMs) < Number(dispatches[0].fields.totalTimeoutMs));
  assert.equal(trace.rows.find(({ event }) => event === 'model.finished')?.fields.streamEnd, 'eof');
  assert.deepEqual(trace.rejected, []);
});

for (const variant of [
  { name: 'empty replay', script: [metadata, done], reason: 'incomplete_stream', recoveries: 1 },
  { name: 'explicit limit on replay', script: [metadata, limit], reason: 'output_limit', recoveries: 1 },
  {
    name: 'empty output-limit recovery',
    script: [limit, metadata],
    reason: 'incomplete_stream',
    recoveries: 0,
  },
  {
    name: 'partial tool candidate',
    script: [candidate([functionCall(neverExecute.name, 'partial', signatures[0])])],
    reason: 'incomplete_stream',
    recoveries: 0,
  },
] as const) {
  test(`the GenAI main agent cannot chain another recovery after ${variant.name}`, async (t) => {
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async () => response(variant.script[requests++] ?? text));
    const trace = collectDiagnostics();
    const transcript: string[] = [];
    const run = context(trace.report);
    run.line = async ({ role, text }) => {
      if (role === 'assistant') transcript.push(text);
    };
    await assert.rejects(
      runAgent(run, createHarnessProvider(profile, undefined, 'default'), '', [], prompt, [
        neverExecute,
      ]),
      { diagnosticReason: variant.reason },
    );
    assert.equal(requests, variant.script.length);
    assert.equal(
      trace.rows.filter(
        ({ event, fields }) => event === recoveryEvent && fields.recovery === 'dispatched',
      ).length,
      variant.recoveries,
    );
    assert.ok(
      !trace.rows.some(
        ({ event }) => event === 'tool.started' || event === 'workspace.document.committed',
      ),
    );
    assert.deepEqual(transcript, []);
    assert.deepEqual(trace.rejected, []);
    assert.doesNotMatch(JSON.stringify(trace.rows), /SYNTHETIC_/);
  });
}

for (const stop of ['cancelled', 'timeout'] as const) {
  test(`GenAI replay respects ${stop} during backoff without a new dispatch`, async (t) => {
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async () => {
      requests++;
      return response(metadata);
    });
    const trace = collectDiagnostics();
    const controller = new AbortController();
    const now = performance.now.bind(performance);
    let offset = 0;
    t.mock.method(performance, 'now', () => now() + offset);
    const run = context((event, fields) => {
      trace.report(event, fields);
      if (event === recoveryEvent && fields?.recovery === 'evaluated') {
        queueMicrotask(() => {
          if (stop === 'cancelled') controller.abort();
          else offset = 60_000;
        });
      }
    }, controller.signal);
    const provider = createProvider(profile, undefined, 'default', 60_000);
    await assert.rejects(
      runAgent(run, provider, '', [], prompt, [neverExecute]),
      stop === 'cancelled' ? { name: 'AbortError' } : { diagnosticReason: 'timeout' },
    );
    assert.equal(requests, 1);
    assert.equal(trace.rows.filter(({ event }) => event === 'model.budget_dispatched').length, 1);
    assert.ok(
      trace.rows.some(
        ({ event, fields }) =>
          event === recoveryEvent && fields.recovery === 'blocked' && fields.reason === stop,
      ),
    );
    assert.deepEqual(trace.rejected, []);
  });
}

test('a timeout recovery that returns an empty GenAI stream spends the only application recovery', async (t) => {
  const trace = collectDiagnostics();
  const now = performance.now.bind(performance);
  let offset = 0;
  t.mock.method(performance, 'now', () => now() + offset);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => response(++requests === 1 ? metadata : done));
  const run = context((event, fields) => {
    trace.report(event, fields);
    if (event === 'model.first_event' && requests === 1) offset = 60_000;
  });
  await assert.rejects(
    runAgent(run, createProvider(profile, undefined, 'default', 60_000), '', [], prompt, [neverExecute]),
    { diagnosticReason: 'incomplete_stream' },
  );
  assert.equal(requests, 2);
  assert.equal(
    trace.rows.filter(
      ({ event, fields }) => event === 'model.main_timeout_recovery' && fields.recovery === 'dispatched',
    ).length,
    1,
  );
  assert.ok(
    !trace.rows.some(({ event, fields }) => event === recoveryEvent && fields.recovery === 'dispatched'),
  );
  assert.deepEqual(trace.rejected, []);
});

for (const replayFits of [true, false]) {
  test(`GenAI stream and connection retries share six dispatches when replay ${replayFits ? 'fits' : 'is blocked'}`, async (t) => {
    const trace = collectDiagnostics();
    const bodies: (RequestInit['body'] | undefined)[] = [];
    const error = new TypeError('socket interrupted', { cause: { code: 'UND_ERR_SOCKET' } });
    const failedAttempt = replayFits ? 4 : 6;
    t.mock.method(Math, 'random', () => 0);
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      const n = bodies.push(init.body);
      if (n === failedAttempt) return response(metadata);
      if (replayFits && n >= 6) return response(text);
      throw error;
    });
    const run = context(trace.report);
    const operation = runAgent(
      run,
      createHarnessProvider(profile, undefined, 'default'),
      '',
      [],
      prompt,
      [],
    );
    if (replayFits) await operation;
    else await assert.rejects(operation, { diagnosticReason: 'incomplete_stream' });

    const attempts = trace.rows.filter(({ event }) => event === 'model.budget_dispatched');
    assert.equal(bodies.length, 6);
    assert.ok(bodies.every((body) => body === bodies[0]));
    assert.deepEqual(
      attempts.map(({ fields }) => fields.dispatchCount),
      [1, 2, 3, 4, 5, 6],
    );
    assert.equal(new Set(attempts.map(({ fields }) => fields.spanId)).size, attempts.length);
    const recovery = trace.rows.find(
      ({ event, fields }) =>
        event === recoveryEvent && fields.recovery === (replayFits ? 'dispatched' : 'blocked'),
    );
    assert.equal(recovery?.fields.originalSpanId, attempts[failedAttempt - 1].fields.spanId);
    if (replayFits) assert.equal(recovery?.fields.spanId, attempts[failedAttempt].fields.spanId);
    else assert.equal(recovery?.fields.reason, 'iteration_limit');
    assert.deepEqual(trace.rejected, []);
  });
}

for (const entry of ['ordinary', 'task', 'chat', 'utility'] as const) {
  test(`empty stream recovery keeps the existing ${entry} request boundary`, async (t) => {
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async () => {
      requests++;
      return response('');
    });
    const trace = collectDiagnostics();
    const run = context(trace.report);
    const provider = createProvider(
      entry === 'chat' ? { ...profile, protocol: 'chat' } : profile,
      undefined,
      'default',
    );
    if (entry === 'ordinary') delete run.session.bookId;
    const operation =
      entry === 'task'
        ? runTaskAgent(run, run.id, provider, '', prompt, [], {
            beforeRequest() {},
            finished: () => false,
          })
        : entry === 'utility'
          ? provider.turn({
              system: '',
              history: [],
              tools: [],
              signal: run.signal,
              diagnostic: trace.report,
              onText() {},
              budgetPurpose: 'inline-completion',
            })
          : runAgent(run, provider, '', [], prompt, []);
    await assert.rejects(operation);
    assert.equal(requests, entry === 'task' ? 2 : 1);
    assert.equal(
      trace.rows.some(({ event }) => event === 'model.empty_stream_recovery'),
      entry === 'task',
    );
    assert.deepEqual(trace.rejected, []);
  });
}

test('GenAI novel parent and child completions survive the full worker envelope', async (t) => {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-genai-events-'));
  const writer = new DailyDiagnosticWriter(root.path, {
    now: () => new Date(2026, 11, 28, 12),
    maintenanceMs: 0,
  });
  const workerId = randomUUID();
  const ctx = context(
    diagnosticScope(
      (event, fields) => {
        writer.accept('worker', { event, fields: { ...structuredClone(fields), workerId } });
      },
      { requestId: randomUUID(), sessionRef: randomUUID(), workspaceRef: randomUUID() },
    ),
  );
  const provider = createHarnessProvider(profile, undefined, 'default');
  const tasks = createTaskTools(ctx, provider, []);
  const script = [
    text,
    candidate(
      [
        {
          functionCall: {
            name: 'task_report',
            args: { summary: finalText, references: [], unresolved: [], status: 'completed' },
          },
        },
      ],
      'STOP',
    ),
  ];
  t.mock.method(globalThis, 'fetch', async () => response(script.shift() ?? ''));
  try {
    await runAgent(ctx, provider, '', [], prompt, [], undefined, { continueWindows: true });
    const started = (await tasks.tools[0].execute({ brief: prompt, deliverable: prompt }, ctx)) as {
      taskId: string;
    };
    const result = (await tasks.tools[1].execute({ taskIds: [started.taskId] }, ctx)) as {
      tasks: { status: string }[];
    };
    assert.equal(result.tasks[0].status, 'completed');
  } finally {
    await tasks.close();
    await writer.close();
  }
  const raw = await readFile(join(root.path, 'backend-2026-12-28.jsonl'), 'utf8');
  assert.doesNotMatch(raw, /SYNTHETIC_/);
  const rows = raw
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const dispatch = rows.filter((r) => r.event === 'model.budget_dispatched');
  assert.deepEqual(
    dispatch.map((r) => r.fields.lane),
    ['agent', 'task'],
  );
  for (const { fields } of dispatch) {
    const ends = rows.filter((r) => r.event === 'model.finished' && r.fields.spanId === fields.spanId);
    assert.equal(ends.length, 1, fields.lane);
    const end = ends[0].fields;
    assert.equal(end.workerId, workerId);
    assert.equal(end.taskId, fields.taskId);
    assert.equal(end.outcome, 'ok');
    assert.equal(end.genaiTerminal, 'stop');
    assert.equal(end.streamEnd, 'eof');
    assert.equal(end.textChars, undefined);
    if (end.lane === 'task') assert.ok(end.taskId && end.argumentDeltas > 0 && end.textDeltas === 0);
  }
});
