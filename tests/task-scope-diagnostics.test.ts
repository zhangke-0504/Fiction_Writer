import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runAgent } from '../electron/agent/loop.js';
import { createProvider } from '../electron/agent/provider.js';
import type { RunContext } from '../electron/agent/runs.js';
import { BookTaskScope, type ScopeOperation } from '../electron/agent/task-scope.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import { classified } from '../electron/diagnostics/trace.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { ChatLine } from '../shared/contracts.js';
import { diagnosticScope } from '../shared/diagnostics.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const author = 'SCOPE_PRIVATE_AUTHOR 当前续接的写作请求';
const quote = 'SCOPE_PRIVATE_QUOTE';
const purpose = 'SCOPE_PRIVATE_ARGUMENT';
const candidate = 'scope-private-candidate';
const errorText = 'SCOPE_PRIVATE_ERROR';
const providerText = 'SCOPE_PRIVATE_PROVIDER';
const manuscript = 'SCOPE_PRIVATE_MANUSCRIPT';
const truncatedText = 'SCOPE_PRIVATE_TRUNCATED';

function assertSafe(trace: ReturnType<typeof collectDiagnostics>) {
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(JSON.stringify(trace.rows), /SCOPE_PRIVATE_|scope-private-candidate/);
  assert.equal(
    trace.rows.some((row) => row.event === 'workspace.document.committed'),
    false,
  );
}

function contextFixture(lines: ChatLine[] = []) {
  const trace = collectDiagnostics();
  const abort = new AbortController();
  const runId = randomUUID();
  const spanId = randomUUID();
  const callId = randomUUID();
  const ctx: RunContext = {
    id: runId,
    authorLine: 0,
    session: { id: randomUUID(), bookId: candidate, label: 'fixture', cwd: '.', updated: '' },
    continuation: {
      originalDirection: author,
      task: { chapterIds: ['one'], originalLine: 0, knownCatalog: ['one'], pendingReferences: [] },
    },
    diagnostic: diagnosticScope(trace.report, { runId, spanId, callId, turn: 1, lane: 'agent' }),
    history: { lines, receipts: [], async save() {} },
    signal: abort.signal,
    text() {},
    async line() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
  };
  const provider = createProvider(
    {
      id: 'scope-fixture',
      name: 'fixture',
      protocol: 'chat',
      model: 'fixture',
      baseUrl: 'http://127.0.0.1:1',
    },
    undefined,
    'low',
    100,
  );
  return { trace, abort, runId, spanId, callId, ctx, provider };
}

function scopeArgs(operation: ScopeOperation = 'novel.resume', sourceQuote?: string, id = candidate) {
  return { items: [{ operation, id, purpose }], ...(sourceQuote !== undefined && { sourceQuote }) };
}

function chatResponse(delta: object, finish_reason: string) {
  return new Response(
    `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\ndata: [DONE]\n\n`,
    {
      headers: { 'content-type': 'text/event-stream' },
    },
  );
}

function chatTool(name: string, args: object, content?: string, finish = 'tool_calls') {
  return chatResponse(
    {
      ...(content && { content }),
      tool_calls: [
        { index: 0, id: 'fixture-call', function: { name, arguments: JSON.stringify(args) } },
      ],
    },
    finish,
  );
}

function scopeResult(fixture: ReturnType<typeof contextFixture>, stage: string, decision: string) {
  const { trace, runId, spanId, callId } = fixture;
  const results = trace.rows.filter((row) => row.event === 'writing.task_scope_result');
  assert.equal(results.length, 1);
  const { fields } = results[0];
  assert.deepEqual([fields.stage, fields.decision], [stage, decision]);
  assert.deepEqual(
    [fields.runId, fields.spanId, fields.callId, fields.turn],
    [runId, spanId, callId, 1],
  );
  assertSafe(trace);
  return fields;
}

const prechecks = [
  { decision: 'binding_invalid', message: /必须绑定本轮作者消息和作品/u },
  { decision: 'book_mismatch', message: /整书动作不匹配当前作品或没有可续接记录/u },
  { decision: 'resume_goal_unavailable', message: /整书动作不匹配当前作品或没有可续接记录/u },
  { decision: 'quote_too_short', message: /找不到唯一的同会话引用/u, source: '短句', matches: 0 },
  { decision: 'quote_no_match', message: /找不到唯一的同会话引用/u, source: quote, matches: 0 },
  { decision: 'quote_ambiguous', message: /找不到唯一的同会话引用/u, source: quote, matches: 4 },
] as const;

for (const row of prechecks) {
  test(`scope diagnostics preserve the local ${row.decision} failure`, async (t) => {
    const quoteCase = 'source' in row;
    const history: ChatLine[] = [
      { role: 'user', text: author },
      ...(quoteCase
        ? Array.from({ length: 4 }, (_, i): ChatLine => ({
            role: 'assistant',
            text: i < row.matches ? `${quote} ${i}` : `synthetic prior line ${i}`,
          }))
        : []),
    ];
    const fixture = contextFixture(history);
    const { ctx, trace, provider } = fixture;
    if (row.decision === 'binding_invalid') ctx.authorLine = undefined;
    if (row.decision === 'resume_goal_unavailable') ctx.continuation = undefined;
    const transport = t.mock.method(globalThis, 'fetch', async () => {
      throw new Error(errorText);
    });
    const scope = new BookTaskScope(ctx, author, provider);
    const id = row.decision === 'book_mismatch' ? `${candidate}-other` : candidate;
    await assert.rejects(
      scope
        .tool(async () => [])
        .execute(scopeArgs('novel.resume', quoteCase ? row.source : undefined, id), ctx),
      { diagnosticReason: 'invalid_options', message: row.message },
    );
    const fields = scopeResult(fixture, 'precheck', row.decision);
    if (quoteCase) {
      assert.equal(fields.quotePresent, true);
      assert.equal(fields.quoteNonempty, true);
      assert.equal(fields.referenceHistory, 'recent_assistant');
      assert.equal(fields.eligibleLines, 4);
      assert.equal(fields.matchCount, Math.min(2, row.matches));
    }
    assert.equal(fields.verificationSpanId, undefined);
    assert.equal(
      trace.rows.some((x) => x.event.startsWith('model.') || x.event === 'writing.task_scope'),
      false,
    );
    assert.equal(transport.mock.callCount(), 0);
    assert.deepEqual(scope.items, []);
  });
}

test('scope diagnostics preserve a workspace load failure before any range checks', async () => {
  const fixture = contextFixture();
  const { provider, ctx, trace } = fixture;
  const failure = new Error(errorText);
  const scope = new BookTaskScope(ctx, author, provider);
  await assert.rejects(
    scope
      .tool(async () => {
        throw failure;
      })
      .execute(scopeArgs(), ctx),
    (error) => error === failure,
  );
  const fields = scopeResult(fixture, 'workspace', 'workspace_read_failed');
  assert.equal(fields.verificationSpanId, undefined);
  assert.equal(
    trace.rows.some((row) => row.event.startsWith('model.')),
    false,
  );
  assert.deepEqual(scope.items, []);
});

test('scope diagnostics measure the history branch used by a rebuilt whole-book registration', async (t) => {
  const fixture = contextFixture([
    { role: 'user', text: `${quote} original whole-book instruction` },
    ...Array.from({ length: 260 }, (_, i): ChatLine => ({
      role: 'user',
      text: `prior author line ${i}`,
    })),
    { role: 'assistant', text: `${quote} assistant mirror` },
    { role: 'assistant', text: `${quote} assistant mirror again` },
  ]);
  const { ctx, provider } = fixture;
  ctx.continuation = undefined;
  const transport = t.mock.method(globalThis, 'fetch', async () =>
    chatTool('check_book_scope', { allowed: true }),
  );
  const scope = new BookTaskScope(ctx, author, provider);
  await scope.tool(async () => []).execute(scopeArgs('novel.register', quote), ctx);
  const fields = scopeResult(fixture, 'registration', 'registered');
  assert.deepEqual(
    [fields.referenceHistory, fields.eligibleLines, fields.matchCount],
    ['original_author', 256, 1],
  );
  assert.equal(transport.mock.callCount(), 1);
  assert.equal(scope.whole?.sourceAuthorLine, 0);
});

const verificationCases = [
  {
    variant: 'budget',
    decision: 'verification_budget',
    reason: 'context_limit',
    started: false,
    dispatched: false,
  },
  {
    variant: 'request',
    decision: 'verifier_failed',
    reason: 'network',
    started: true,
    dispatched: true,
  },
  {
    variant: 'output-limit',
    decision: 'verifier_failed',
    reason: 'output_limit',
    started: true,
    dispatched: true,
  },
  { variant: 'timeout', decision: 'timeout', reason: 'timeout', started: true, dispatched: true },
  {
    variant: 'cancel-before-dispatch',
    decision: 'cancelled',
    reason: 'cancelled',
    started: true,
    dispatched: false,
  },
  {
    variant: 'cancel-after-dispatch',
    decision: 'cancelled',
    reason: 'cancelled',
    started: true,
    dispatched: true,
  },
  {
    variant: 'denied',
    decision: 'verifier_denied',
    reason: 'invalid_options',
    started: true,
    dispatched: true,
  },
  {
    variant: 'invalid',
    decision: 'verdict_invalid',
    reason: 'invalid_options',
    started: true,
    dispatched: true,
  },
  { variant: 'allowed', decision: 'registered', reason: undefined, started: true, dispatched: true },
] as const;

for (const row of verificationCases) {
  test(`scope diagnostics correlate the ${row.variant} verifier result`, async (t) => {
    const fixture = contextFixture([
      { role: 'user', text: author },
      { role: 'assistant', text: quote },
    ]);
    const { trace, abort, ctx, callId, provider, runId, spanId } = fixture;
    if (row.variant === 'budget') provider.inputTokenBudget = 1;
    if (row.variant === 'cancel-before-dispatch') {
      const turn = provider.turn.bind(provider);
      provider.turn = (request) => {
        abort.abort(new DOMException(errorText, 'AbortError'));
        return turn(request);
      };
    }
    const transport = t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      assert.deepEqual(
        body.tools.map(({ function: fn }: { function: { name: string } }) => fn.name),
        ['check_book_scope'],
      );
      assert.equal(body.max_tokens, 2_048);
      assert.match(JSON.stringify(body), /SCOPE_PRIVATE_AUTHOR/);
      if (row.variant === 'request') throw new Error(errorText);
      if (row.variant === 'cancel-after-dispatch') {
        await Promise.resolve();
        abort.abort(new DOMException(errorText, 'AbortError'));
        throw abort.signal.reason;
      }
      if (row.variant === 'timeout') {
        const signal = init.signal!;
        await new Promise<never>((_, reject) => {
          const timer = setTimeout(() => reject(new Error('fixture transport did not time out')), 1_000);
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(signal.reason);
            },
            { once: true },
          );
        });
      }
      return chatTool(
        'check_book_scope',
        row.variant === 'invalid'
          ? { allowed: true, replay: providerText }
          : { allowed: row.variant === 'allowed' || row.variant === 'output-limit' },
        providerText,
        row.variant === 'output-limit' ? 'length' : 'tool_calls',
      );
    });
    const scope = new BookTaskScope(ctx, author, provider);
    const pending = scope.tool(async () => []).execute(scopeArgs('novel.resume', quote), ctx);
    if (row.variant === 'allowed') {
      const result = (await pending) as { targets: unknown[] };
      assert.deepEqual(result.targets, [{ operation: 'novel.resume', id: candidate, part: undefined }]);
      assert.equal(scope.whole?.id, candidate);
    } else {
      await assert.rejects(pending, (error) => classified(error, ctx.signal) === row.reason);
      assert.deepEqual(scope.items, []);
    }
    const fields = scopeResult(
      fixture,
      row.variant === 'allowed' ? 'registration' : 'verification',
      row.decision,
    );
    assert.deepEqual(
      [
        fields.quotePresent,
        fields.quoteNonempty,
        fields.referenceHistory,
        fields.eligibleLines,
        fields.matchCount,
      ],
      [true, true, 'recent_assistant', 1, 1],
    );
    const started = trace.rows.filter((x) => x.event === 'model.started');
    const dispatched = trace.rows.filter((x) => x.event === 'model.budget_dispatched');
    assert.equal(started.length, Number(row.started));
    assert.equal(dispatched.length, Number(row.dispatched));
    assert.equal(transport.mock.callCount(), Number(row.dispatched));
    if (dispatched.length) {
      assert.equal(dispatched[0].fields.purpose, 'scope-verification');
      assert.equal(dispatched[0].fields.maxTokens, 2_048);
      assert.equal(dispatched[0].fields.effort, 'default');
    }
    if (row.variant === 'output-limit') {
      const finished = trace.rows.find(({ event }) => event === 'model.finished');
      assert.equal(finished?.fields.spanId, fields.verificationSpanId);
      assert.equal(finished?.fields.providerStop, 'output_limit');
      const rejected = trace.rows.find(({ event }) => event === 'tool.rejected');
      assert.equal(rejected?.fields.spanId, fields.verificationSpanId);
      assert.equal(rejected?.fields.tool, 'check_book_scope');
      assert.equal(rejected?.fields.reason, 'output_limit');
    }
    if (row.started) {
      assert.ok(fields.verificationSpanId);
      assert.notEqual(fields.verificationSpanId, spanId);
      for (const { fields: model } of [...started, ...dispatched])
        assert.deepEqual(
          [model.spanId, model.lane, model.runId, model.callId],
          [fields.verificationSpanId, 'readback', runId, callId],
        );
    } else assert.equal(fields.verificationSpanId, undefined);
    const legacy = trace.rows.filter((x) => x.event === 'writing.task_scope');
    assert.deepEqual(
      legacy.map(({ fields }) => fields.outcome),
      row.variant === 'allowed'
        ? ['ok']
        : row.variant === 'denied' || row.variant === 'invalid'
          ? ['failed']
          : [],
    );
  });
}

test('scope rejection remains traceable when first-round Chat recovery withholds the failed tool result', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'fw-scope-diagnostics-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: directory });
  await workspace.init();
  const book = await workspace.createBook({ title: 'Fixture', summary: 'Synthetic.' });
  const chapter = { type: 'chapter' as const, id: candidate };
  const seeded = await workspace.writeChanges(book.id, [
    { ...chapter, fields: { order: 1, title: 'Synthetic' }, expect: null, body: manuscript },
  ]);
  assert.equal(seeded.error, undefined);
  const original = await workspace.readDocument(book.id, chapter);
  const { provider, trace, ctx } = contextFixture([{ role: 'assistant', text: 'A prior reply.' }]);
  ctx.session.bookId = book.id;
  const receipts: ToolReceipt[] = [];
  ctx.recordTool = async (receipt) => {
    receipts.push(receipt);
  };
  let requests = 0;
  const transport = t.mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
    if (++requests === 1)
      return chatTool(
        'book_task_scope',
        scopeArgs('novel.resume', quote, book.id),
        truncatedText,
        'length',
      );
    assert.equal(requests, 2);
    assert.match(String(init.body), /输出触限后的控制阶段续接/u);
    assert.doesNotMatch(String(init.body), new RegExp(truncatedText));
    return chatTool('book_task_scope', scopeArgs('novel.resume', quote, book.id));
  });
  const scope = new BookTaskScope(ctx, author, provider);
  await assert.rejects(
    runAgent(
      ctx,
      provider,
      'Synthetic prompt',
      [],
      author,
      [scope.tool(async () => (await workspace.readAll(book.id)).documents)],
      {
        roundLimit: () => 5,
        budgetPurpose: () => 'standard',
        controlRecoveryStage: () => 'pre_scope',
      },
    ),
    {
      diagnosticReason: 'invalid_options',
      message: /找不到唯一的同会话引用/u,
      feedback: {
        id: 'runNarrowStopped',
        params: {
          reason: 'scopeRegistrationRefused',
          status: { text: '找不到唯一的同会话引用，请先核对所承接的内容。' },
        },
      },
    },
  );
  const [result, ...duplicates] = trace.rows.filter(
    ({ event }) => event === 'writing.task_scope_result',
  );
  assert.ok(result);
  assert.deepEqual(duplicates, []);
  assert.deepEqual(
    [result.fields.stage, result.fields.decision, result.fields.turn],
    ['precheck', 'quote_no_match', 1],
  );
  const retry = trace.rows.find(
    ({ event, fields }) => event === 'model.output_limit_recovery' && fields.recovery === 'dispatched',
  );
  const limit = trace.rows.find(
    ({ event, fields }) => event === 'model.finished' && fields.providerStop === 'output_limit',
  );
  const omitted = trace.rows.find(
    ({ event, fields }) => event === 'tool.result_omitted' && fields.tool === 'book_task_scope',
  );
  assert.ok(retry && limit && omitted);
  assert.equal(retry.fields.originalSpanId, limit.fields.spanId);
  assert.equal(retry.fields.spanId, result.fields.spanId);
  assert.equal(omitted.fields.callId, result.fields.callId);
  assert.equal(result.fields.verificationSpanId, undefined);
  assert.equal(transport.mock.callCount(), 2);
  assert.deepEqual(
    receipts.map(({ tool, outcome, reason, commitCount }) => [tool, outcome, reason, commitCount]),
    [['book_task_scope', 'failed', 'invalid_options', 0]],
  );
  assert.deepEqual(await workspace.readDocument(book.id, chapter), original);
  assertSafe(trace);
});
