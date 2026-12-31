import { ToolExecutionFacts } from '../electron/agent/tool-execution.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { WorkspaceService } from '../electron/workspace.js';
import { RunManager } from '../electron/agent/runs.js';
import { Journal } from '../electron/journal.js';
import {
  createProvider,
  ProviderDeadlineError,
  ProviderError,
  ProviderOutputLimit,
} from '../electron/agent/provider.js';
import { Gate, ScriptedProvider } from '../electron/agent/scripted.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { fileURLToPath } from 'node:url';
import { chapterContext } from '../electron/agent/chapter-context.js';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import { draftChapter } from '../electron/agent/draft.js';
import { chapterCheckpoints } from '../electron/agent/chapter-checkpoint.js';
import { inputEstimate, planModelBudget } from '../electron/agent/context-budget.js';
import type { ModelRequest } from '../electron/agent/model.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import type { Manuscript, ModelProfile } from '../shared/contracts.js';
const text = (value: string) => ({ role: 'assistant' as const, text: value, calls: [] });
const call = (id: string, name: string, args: unknown) => ({
  ...text(''),
  calls: [{ id, name, args: JSON.stringify(args) }],
});
async function fixture(t: import('node:test').TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-writing-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
  await workspace.init();
  const { id } = await workspace.createBook({ title: '雾中归航', summary: '寻找灯塔', style: '克制' });
  const journal = new Journal(() => {}),
    runs = new RunManager(join(root, 'state'), journal);
  await runs.init();
  const session = await runs.create({ cwd: workspace.bookRoot(id), bookId: id }, '测试');
  const skillsPath = fileURLToPath(new URL('../skills', import.meta.url));
  const catalog = new SkillCatalog(skillsPath);
  const skills = {
    chapter: await catalog.load('write-chapter'),
    consistency: await catalog.load('story-consistency'),
  };
  const outline = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
  const report = await workspace.writeChanges(id, [
    { ...outline, expect: outline.revision, body: '父亲留下 [钥匙](subjects/key.md)。' },
    {
      type: 'subject',
      id: 'key',
      expect: null,
      fields: { name: '钥匙', kind: 'item' },
      body: '父亲留下。',
    },
    {
      type: 'subject',
      id: 'town',
      expect: null,
      fields: { name: '海岬', kind: 'scene' },
      body: '一处无关的岸。',
    },
    {
      type: 'chapter',
      id: 'one',
      expect: null,
      fields: { title: '潮起', order: 1 },
      body: '月升后，远处有蓝光。',
    },
    {
      type: 'chapter',
      id: 'two',
      expect: null,
      fields: { title: '归航', order: 2 },
      body: '她推开小门。',
    },
    {
      type: 'clue',
      id: 'promise',
      expect: null,
      fields: {
        title: '钥匙的来历',
        subjectIds: ['key'],
        setupChapterId: 'one',
        payoffChapterId: 'two',
      },
      body: '父亲留下钥匙，约定重逢。',
    },
  ]);
  assert.equal(report.error, undefined);
  return { workspace, root, id, runs, session, skills, catalog };
}

test('chapter drafting uses prior prose, relevant clues, subject facts, and keeps continuation as an append', async (t) => {
  const { workspace, id, runs, session, skills, catalog } = await fixture(t);
  const provider = new ScriptedProvider([
    ({ history, system, onText }) => {
      const input = JSON.stringify(history);
      assert.match(input, /远处有蓝光/);
      assert.match(input, /钥匙的来历/);
      assert.match(input, /父亲留下/);
      assert.match(input, /小门/);
      assert.match(system, /不复述/);
      onText('看到了潮光。');
      return text('看到了潮光。');
    },
  ]);
  runs.start(session.id, '续写', (ctx) =>
    draftChapter(workspace, ctx, provider, 'two', 'append', '承接上一幕', {
      skill: skills.chapter,
    }).then(() => {}),
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
  assert.equal(
    (await workspace.readDocument(id, { type: 'chapter', id: 'two' })).body,
    '她推开小门。\n\n看到了潮光。',
  );
});

test('chapter retry will not generate again if the draft base changed after interruption', async (t) => {
  const { workspace, id, runs, session } = await fixture(t);
  const doc = await workspace.readDocument(id, { type: 'chapter', id: 'two' });
  const model = new ScriptedProvider([
    async ({ onText }) => {
      onText('未完成预览');
      assert.equal(
        (await workspace.writeDocument(id, { ...doc, body: '作者刚刚改写的文字' })).error,
        undefined,
      );
      throw new ProviderError('模拟断流', 'protocol', 'incomplete_stream');
    },
  ]);
  runs.start(session.id, '续写', async (ctx) => {
    await draftChapter(workspace, ctx, model, 'two', 'append', '', { retryIncomplete: true });
  });
  await runs.wait(session.id);
  assert.match(runs.get(session.id).run?.error ?? '', /已变化/);
  assert.equal(runs.get(session.id).run?.preview, undefined);
  assert.equal((await workspace.readDocument(id, doc)).body, '作者刚刚改写的文字');
});

test('long chapter context uses real excerpts with source IDs and prioritizes recent prose', () => {
  const make = (id: string, order: number, body: string): Manuscript => ({
    type: 'chapter',
    id,
    body,
    fields: { title: id, order },
    revision: 'r',
  });
  const early = make('early', 1, `较早的真相。\n\n${'中'.repeat(28000)}\n\n较早的结尾。`),
    last = make('latest', 2, '最新发生的具体事情。'),
    target = make('target', 3, '');
  const context = chapterContext([early, last, target], target, 3000);
  assert.equal(context.previous.at(-1)?.text, last.body);
  assert.match(context.previous[0].header, /chapters\/early\.md/);
  assert.match(context.previous[0].text, /开头与结尾摘录/);
  assert.match(context.previous[0].text, /较早的结尾/);
  assert.ok(context.previous[0].text.length < early.body.length);
});

test('long chapter generation can retrieve a missed passage before showing prose', async (t) => {
  const { workspace, id, runs, session, skills, catalog } = await fixture(t);
  const earlier = await workspace.readDocument(id, { type: 'chapter', id: 'one' });
  const fact = '潮汐誓言从不允许携火过桥。';
  const body = `开篇。\n\n${'甲'.repeat(32_000)}\n\n${fact}\n\n${'乙'.repeat(32_000)}\n\n结尾。`;
  assert.equal((await workspace.writeDocument(id, { ...earlier, body })).error, undefined);
  const provider = new ScriptedProvider([
    ({ history, tools, onText }) => {
      assert.deepEqual(
        tools.map((tool) => tool.name),
        ['book_read_chapter'],
      );
      assert.match(history[0].role === 'user' ? history[0].text : '', /"chapterId":"one"/);
      assert.ok(!JSON.stringify(history).includes(fact));
      onText('这段取材说明不是正文。');
      return call('lookup', 'book_read_chapter', { chapterId: 'one', query: '潮汐誓言' });
    },
    ({ history, tools, onText }) => {
      assert.deepEqual(tools, []);
      assert.equal(runs.get(session.id).run?.preview, undefined);
      assert.match(JSON.stringify(history), new RegExp(fact));
      assert.ok(!JSON.stringify(history).includes('这段取材说明不是正文'));
      onText('她放下火把才继续过桥。');
      assert.match(runs.get(session.id).run?.preview?.content ?? '', /放下火把/);
      return text('她放下火把才继续过桥。');
    },
  ]);
  runs.start(session.id, '续写', (ctx) =>
    draftChapter(workspace, ctx, provider, 'two', 'append', '核对前文的潮汐誓言', {
      skill: skills.chapter,
    }).then(() => {}),
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
  const saved = await workspace.readDocument(id, { type: 'chapter', id: 'two' });
  assert.equal(saved.body, '她推开小门。\n\n她放下火把才继续过桥。');
  assert.equal((await workspace.readDocument(id, earlier)).body, body);
});

for (const variant of ['saved', 'source-changed', 'auth', 'local'] as const) {
  test(`optional whole-book readback handles an output stop without bypassing evidence (${variant})`, async (t) => {
    const { workspace, id, runs, session } = await fixture(t);
    const earlier = await workspace.readDocument(id, { type: 'chapter', id: 'one' });
    assert.equal(
      (
        await workspace.writeDocument(id, {
          ...earlier,
          body: `开篇。\n\n${'甲'.repeat(60_000)}\n\n结尾。`,
        })
      ).error,
      undefined,
    );
    const ref = { type: 'chapter', id: 'two' } as const;
    const before = await workspace.readDocument(id, ref);
    const trace = collectDiagnostics();
    const source = { type: 'subject', id: 'key' } as const;
    let drafts = 0;
    const provider = new ScriptedProvider([
      async ({ chapterReadback, budgetPurpose, tools, onText }) => {
        assert.equal(!!chapterReadback, variant !== 'local');
        assert.equal(budgetPurpose, 'readback');
        assert.equal(tools[0].name, 'book_read_chapter');
        onText('TRUNCATED_OPTIONAL_SELECTION');
        if (variant === 'auth') throw new ProviderError('fixture authentication failed', 'auth');
        if (variant === 'source-changed') {
          const current = await workspace.readDocument(id, source);
          assert.equal(
            (await workspace.writeDocument(id, { ...current, body: '作者改正了钥匙的来源。' })).error,
            undefined,
          );
        }
        throw new ProviderOutputLimit('chat_length');
      },
      ({ history, tools, chapterReadback }) => {
        drafts++;
        assert.deepEqual(tools, []);
        assert.equal(chapterReadback, undefined);
        const wire = JSON.stringify(history);
        assert.match(wire, /父亲留下。/);
        assert.doesNotMatch(wire, /TRUNCATED_OPTIONAL_SELECTION|作者改正了钥匙的来源/);
        return text('她把父亲的钥匙收进怀里。');
      },
    ]);
    const prompt = '必须使用钥匙的既有设定继续写。';
    const whole = variant !== 'local';
    runs.start(
      session.id,
      prompt,
      async (ctx) => {
        await draftChapter(workspace, ctx, provider, 'two', 'append', prompt, {
          whole,
          budgetPurpose: whole ? 'long-writing' : undefined,
        });
      },
      undefined,
      trace.report,
    );
    await runs.wait(session.id);
    const run = runs.get(session.id).run;
    const saved = variant === 'saved';
    const expectedFallback = saved || variant === 'source-changed';
    assert.equal(run?.status, saved ? 'completed' : 'failed', run?.error);
    assert.equal(drafts, expectedFallback ? 1 : 0);
    assert.equal(
      (await workspace.readDocument(id, ref)).body,
      saved ? `${before.body}\n\n她把父亲的钥匙收进怀里。` : before.body,
    );
    const finished = trace.rows.find(({ event }) => event === 'chapter.readback.finished')?.fields;
    assert.equal(finished?.outcome, expectedFallback ? 'skipped' : 'failed');
    assert.equal(finished?.reason, variant === 'auth' ? 'auth' : 'output_limit');
    assert.equal(finished?.requested, 0);
    assert.ok(!trace.rows.some(({ event }) => event === 'chapter.readback.item'));
    if (expectedFallback)
      assert.ok(
        trace.rows.some(
          ({ event, fields }) =>
            event === 'writing.context.source' && fields.group === 'subject' && fields.required === true,
        ),
      );
    if (variant === 'source-changed')
      assert.equal(
        trace.rows.find(({ event }) => event === 'chapter.generation.finished')?.fields.reason,
        'conflict',
      );
    assert.equal(
      trace.rows.filter(({ event }) => event === 'workspace.document.committed').length,
      saved ? 1 : 0,
    );
    assert.doesNotMatch(JSON.stringify(trace.rows), /TRUNCATED_OPTIONAL_SELECTION/);
    assert.deepEqual(trace.rejected, []);
  });
}

test('writing based on a reread passage rejects a later change to that source', async (t) => {
  const { workspace, id, runs, session, skills, catalog } = await fixture(t);
  const original = await workspace.readDocument(id, { type: 'chapter', id: 'one' });
  assert.equal(
    (await workspace.writeDocument(id, { ...original, body: `${'甲'.repeat(60_000)}取材出处` })).error,
    undefined,
  );
  const before = await workspace.readDocument(id, { type: 'chapter', id: 'two' });
  const trace = collectDiagnostics();
  const provider = new ScriptedProvider([
    () => call('lookup', 'book_read_chapter', { chapterId: 'one', offset: 100, length: 100 }),
    async ({ onText }) => {
      onText('不应提交这一稿。');
      const current = await workspace.readDocument(id, original);
      assert.equal(
        (await workspace.writeDocument(id, { ...current, body: '作者修订了前章。' })).error,
        undefined,
      );
      return text('不应提交这一稿。');
    },
  ]);
  runs.start(
    session.id,
    '续写',
    (ctx) =>
      draftChapter(workspace, ctx, provider, 'two', 'append', '核对前章', {
        skill: skills.chapter,
      }).then(() => {}),
    'high',
    trace.report,
  );
  await runs.wait(session.id);
  const run = runs.get(session.id).run;
  assert.equal(run?.status, 'failed');
  assert.match(run?.error ?? '', /chapter\/one 已变化/);
  assert.equal(run?.preview, undefined);
  assert.deepEqual(trace.rejected, []);
  const conflict = trace.rows.find((e) => e.event === 'workspace.conflict')!;
  assert.equal(conflict.fields.step, 'guard');
  assert.notEqual(conflict.fields.expectedRevision, conflict.fields.actualRevision);
  assert.equal(
    trace.rows.find((e) => e.event === 'chapter.generation.finished')?.fields.outcome,
    'conflict',
  );
  assert.deepEqual(
    trace.rows.filter((e) => e.event === 'chapter.preview').map((e) => e.fields.outcome),
    ['started', 'cleared'],
  );
  assert.equal((await workspace.readDocument(id, before)).revision, before.revision);
});

test('stopping a direct chapter draft clears its preview and records no commit', async (t) => {
  const { workspace, id, runs, session, skills, catalog } = await fixture(t);
  const before = await workspace.readDocument(id, { type: 'chapter', id: 'two' });
  const trace = collectDiagnostics();
  let entered!: () => void;
  const previewed = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const provider = new ScriptedProvider([
    async ({ signal, onText }) => {
      onText('仅临时预览');
      entered();
      await new Promise<never>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
      throw new Error('unexpected');
    },
  ]);
  runs.start(
    session.id,
    '续写',
    async (ctx) => {
      await draftChapter(workspace, ctx, provider, 'two', 'append', 'fixture', {
        skill: skills.chapter,
      });
    },
    'high',
    trace.report,
  );
  await previewed;
  await runs.stop(session.id, trace.report);
  assert.equal(runs.get(session.id).run?.status, 'cancelled');
  assert.equal(runs.get(session.id).run?.preview, undefined);
  assert.equal((await workspace.readDocument(id, before)).revision, before.revision);
  assert.deepEqual(trace.rejected, []);
  assert.deepEqual(
    trace.rows.filter((e) => e.event === 'chapter.preview').map((e) => e.fields.outcome),
    ['started', 'cleared'],
  );
  assert.equal(
    trace.rows.find((e) => e.event === 'chapter.generation.finished')?.fields.outcome,
    'cancelled',
  );
  assert.ok(
    !trace.rows.some(
      (e) => e.event === 'workspace.document.committed' || e.event === 'loop.round.started',
    ),
  );
  assert.doesNotMatch(JSON.stringify(trace.rows), /仅临时预览/);
});

const chapterTwo = { type: 'chapter', id: 'two' } as const;
const plannedBeats = ({ tools }: ModelRequest) => {
  assert.deepEqual(
    tools.map(({ name }) => name),
    ['submit_chapter_beats'],
  );
  return call('scene-plan', 'submit_chapter_beats', {
    first: '她观察门外。',
    second: '她在潮水前离开。',
  });
};
const reachesLimit = ({ onText }: ModelRequest) => {
  onText('不得保存的截断结果');
  throw new ProviderOutputLimit('messages_max_tokens');
};

async function chapterTransport(
  t: import('node:test').TestContext,
  respond: (attempt: number, request: IncomingMessage, response: ServerResponse) => void,
  timeoutMs?: number,
) {
  const bodies: string[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    bodies.push(body);
    respond(bodies.length, request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const profile: ModelProfile = {
    id: 'draft-fixture',
    name: 'Draft fixture',
    model: 'fixture',
    protocol: 'chat',
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
  };
  return { bodies, provider: createProvider(profile, undefined, 'high', timeoutMs) };
}

function chapterReply(response: ServerResponse, prose: string, complete = true) {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const line = (delta: object, finish_reason: 'stop' | null) =>
    `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  response.write(line({ content: prose }, null));
  response.end(complete ? line({}, 'stop') + 'data: [DONE]\n\n' : undefined);
}

test('chapter incomplete stream recovery and connection retries share six actual dispatches', async (t) => {
  const { workspace, id, runs, session } = await fixture(t);
  const target = await workspace.readDocument(id, chapterTwo);
  const trace = collectDiagnostics();
  const transport = await chapterTransport(t, (attempt, request, response) => {
    if (attempt === 1) chapterReply(response, '中断的临时内容', false);
    else request.socket.destroy();
  });
  runs.start(
    session.id,
    '续写第二章',
    async (ctx) => {
      await draftChapter(workspace, ctx, transport.provider, 'two', 'append', '续写第二章', {
        retryIncomplete: true,
      });
    },
    undefined,
    trace.report,
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'failed');
  assert.equal(runs.get(session.id).run?.preview, undefined);
  assert.equal(transport.bodies.length, 6);
  assert.equal(new Set(transport.bodies).size, 1);
  assert.equal(trace.rows.filter(({ event }) => event === 'chapter.retry').length, 1);
  assert.equal(
    trace.rows.find(({ event }) => event === 'chapter.generation.finished')?.fields.reason,
    'network',
  );
  assert.equal((await workspace.readDocument(id, chapterTwo)).revision, target.revision);
  assert.ok(!trace.rows.some(({ event }) => event === 'workspace.document.committed'));
  assert.deepEqual(trace.rejected, []);
});

test('a whole-book draft stops when the connection retry reaches its deadline before headers', async (t) => {
  const { workspace, id, runs, session } = await fixture(t);
  const target = await workspace.readDocument(id, chapterTwo);
  const trace = collectDiagnostics();
  const transport = await chapterTransport(t, (_, request) => request.socket.destroy(), 150);
  const prompt = '续写第二章';
  runs.start(
    session.id,
    prompt,
    async (ctx) => {
      await draftChapter(workspace, ctx, transport.provider, 'two', 'append', prompt, {
        whole: true,
        budgetPurpose: 'long-writing',
        retryIncomplete: true,
      });
    },
    undefined,
    trace.report,
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'failed');
  assert.equal(transport.bodies.length, 1);
  assert.ok(
    trace.rows.some(
      ({ event, fields }) => event === 'model.connection_retry' && fields.recovery === 'deadline',
    ),
  );
  assert.ok(!trace.rows.some(({ event }) => event === 'chapter.timeout_recovery'));
  assert.equal((await workspace.readDocument(id, chapterTwo)).revision, target.revision);
  const pending = await chapterCheckpoints(
    runs.directory,
    session.id,
    id,
    new AbortController().signal,
  ).load('two', 'append');
  assert.equal(pending?.pending.length, 1);
  assert.deepEqual(pending?.fragments, []);
  assert.deepEqual(trace.rejected, []);
});

for (const changed of ['target', 'source', 'placement'] as const) {
  test(`chapter connection retry rechecks changed ${changed} before another dispatch`, async (t) => {
    const { workspace, id, runs, session } = await fixture(t);
    const target = await workspace.readDocument(id, chapterTwo);
    const source = await workspace.readDocument(id, { type: 'chapter', id: 'one' });
    let mutation: ReturnType<WorkspaceService['writeChanges']> | undefined;
    const transport = await chapterTransport(t, (attempt, request, response) => {
      if (attempt === 1) request.socket.destroy();
      else chapterReply(response, '这次正文不应派发');
    });
    const trace = collectDiagnostics();
    runs.start(
      session.id,
      '续写第二章',
      async (ctx) => {
        await draftChapter(workspace, ctx, transport.provider, 'two', 'append', '续写第二章');
      },
      undefined,
      (event, fields) => {
        trace.report(event, fields);
        if (event === 'model.connection_retry' && fields?.recovery === 'scheduled' && !mutation) {
          const revised = changed === 'target' ? target : source;
          mutation = workspace.writeChanges(id, [
            changed === 'placement'
              ? {
                  type: 'chapter',
                  id: 'new',
                  fields: { title: '下一章', order: 3 },
                  body: '',
                  expect: null,
                }
              : { ...revised, body: '作者修订。', expect: revised.revision },
          ]);
        }
      },
    );
    await runs.wait(session.id);
    assert.ok(mutation);
    assert.equal((await mutation).error, undefined);
    const run = runs.get(session.id).run;
    assert.equal(run?.status, 'failed');
    assert.equal(transport.bodies.length, 1);
    assert.equal(
      trace.rows.find(({ event }) => event === 'chapter.generation.finished')?.fields.reason,
      'conflict',
    );
    assert.ok(
      trace.rows.some(
        ({ event, fields }) => event === 'model.connection_retry' && fields.recovery === 'blocked',
      ),
    );
    assert.ok(!trace.rows.some(({ event }) => event === 'workspace.document.committed'));
    assert.equal(
      (await workspace.readDocument(id, chapterTwo)).body,
      changed === 'target' ? '作者修订。' : target.body,
    );
    assert.deepEqual(trace.rejected, []);
  });
}

for (const variant of ['saved', 'still-limited', 'source-changed'] as const) {
  test(`a minimum whole-book unit retries once after an eligible output limit (${variant})`, async (t) => {
    const { workspace, id, runs, session } = await fixture(t);
    const before = await workspace.readDocument(id, chapterTwo);
    const trace = collectDiagnostics();
    const firstFragment = '她握着钥匙走进门内。';
    const finalFragment = '门后的灯照见了潮痕。';
    const minimumRequests: ModelRequest[] = [];
    const eligibleStop = () => {
      const limit = new ProviderOutputLimit('chat_length');
      limit.retryMinimumProse = true;
      return limit;
    };
    const model = new ScriptedProvider([
      reachesLimit,
      plannedBeats,
      () => text(firstFragment),
      async (request) => {
        minimumRequests.push(request);
        assert.match(request.system, /约 120 字/);
        assert.ok(request.system.includes(firstFragment));
        request.onText('TRUNCATED_MINIMUM_UNIT');
        if (variant === 'source-changed') {
          const precedent = await workspace.readDocument(id, { type: 'chapter', id: 'one' });
          const result = await workspace.writeDocument(id, { ...precedent, body: '前章刚改了。' });
          assert.equal(result.error, undefined);
        }
        throw eligibleStop();
      },
      (request) => {
        minimumRequests.push(request);
        if (variant === 'still-limited') throw eligibleStop();
        return text(finalFragment);
      },
    ]);
    const prompt = '用 240 字续写第二章';
    runs.start(
      session.id,
      prompt,
      async (ctx) => {
        await draftChapter(workspace, ctx, model, 'two', 'append', prompt, {
          whole: true,
          budgetPurpose: 'long-writing',
          retryIncomplete: true,
        });
      },
      undefined,
      trace.report,
    );
    await runs.wait(session.id);
    const run = runs.get(session.id).run;
    const saved = variant === 'saved';
    assert.equal(run?.status, saved ? 'completed' : 'failed', run?.error);
    assert.equal(minimumRequests.length, variant === 'source-changed' ? 1 : 2);
    assert.equal(
      (await workspace.readDocument(id, chapterTwo)).body,
      saved ? [before.body, firstFragment, finalFragment].join('\n\n') : before.body,
    );
    if (minimumRequests.length > 1) {
      const [origin, retry] = minimumRequests;
      assert.notEqual(origin.spanId, retry.spanId);
      assert.equal(origin.system, retry.system);
      assert.deepEqual(origin.history, retry.history);
      assert.equal(origin.outputTarget, retry.outputTarget);
      assert.doesNotMatch(JSON.stringify(retry.history), /TRUNCATED_MINIMUM_UNIT/);
      const recovery = trace.rows.find(
        ({ event, fields }) => event === 'model.output_limit_recovery' && fields.spanId === retry.spanId,
      );
      assert.equal(recovery?.fields.recovery, 'dispatched');
      assert.equal(recovery?.fields.originalSpanId, origin.spanId);
    }
    if (!saved) {
      const checkpoint = await chapterCheckpoints(
        runs.directory,
        session.id,
        id,
        new AbortController().signal,
      ).load('two', 'append');
      assert.deepEqual(
        checkpoint?.fragments.map(({ text }) => text),
        [firstFragment],
      );
      assert.equal(
        trace.rows.find(({ event }) => event === 'chapter.generation.finished')?.fields.reason,
        variant === 'still-limited' ? 'output_limit' : 'conflict',
      );
    }
    assert.equal(
      trace.rows.filter(({ event }) => event === 'workspace.document.committed').length,
      saved ? 1 : 0,
    );
    assert.deepEqual(trace.rejected, []);
  });
}

test('a whole-book draft splits twice after provider deadlines and commits the chapter once', async (t) => {
  const { workspace, id, runs, session } = await fixture(t);
  const chapter = await workspace.readDocument(id, chapterTwo);
  assert.equal((await workspace.writeDocument(id, { ...chapter, body: '' })).error, undefined);
  const trace = collectDiagnostics();
  const fragmentText = [
    '她抬着灯，走到沙地上。沙地上有一串旧脚印。',
    '她沿着脚印走到潮线。',
    '水已经退到第一块礁石。',
  ];
  const planned = {
    first: '她把灯从旧屋里取出来。',
    second: '她走到沙地，发现脚印并决定去潮线。',
  };
  const requests: ModelRequest[] = [];
  const timedOut = (phase: 'total' | 'idle') => (request: ModelRequest) => {
    requests.push(request);
    request.onText('TIMED_OUT_PROVISIONAL_TEXT');
    throw new ProviderDeadlineError(phase);
  };
  const prose = (segment: number) => (request: ModelRequest) => {
    requests.push(request);
    assert.doesNotMatch(request.system, /TIMED_OUT_PROVISIONAL_TEXT|写完整的新章|1200–1800/);
    assert.match(request.system, /本次只写同一章的一个连续情节段/);
    if (segment) {
      assert.ok(request.system.includes(fragmentText[segment - 1]));
      assert.match(request.system, /实际已写到的位置优先于计划/);
    }
    return text(fragmentText[segment]);
  };
  const firstPlan = (request: ModelRequest) => {
    plannedBeats(request);
    return call('scene-plan', 'submit_chapter_beats', planned);
  };
  const secondPlan = (request: ModelRequest) => {
    assert.ok(request.system.includes(planned.second));
    assert.ok(request.system.includes(fragmentText[0]));
    assert.doesNotMatch(request.system, /TIMED_OUT_PROVISIONAL_TEXT|只交新增的 Markdown/);
    return plannedBeats(request);
  };
  const model = Object.assign(
    new ScriptedProvider([
      timedOut('total'),
      firstPlan,
      prose(0),
      timedOut('idle'),
      secondPlan,
      prose(1),
      prose(2),
    ]),
    { capabilities: { contextWindow: 100_000, maxOutputTokens: 65_536, source: 'provider' as const } },
  );
  const prompt = '用约 1600 字写第二章';
  runs.start(
    session.id,
    prompt,
    async (ctx) => {
      await draftChapter(workspace, ctx, model, 'two', 'draft', prompt, {
        whole: true,
        budgetPurpose: 'long-writing',
        retryIncomplete: true,
      });
    },
    undefined,
    trace.report,
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
  assert.equal((await workspace.readDocument(id, chapterTwo)).body, fragmentText.join('\n\n'));
  assert.equal(requests.length, 5);
  assert.ok(
    requests.every(
      ({ chapterDraftStream, budgetPurpose }) => chapterDraftStream && budgetPurpose === 'long-writing',
    ),
  );
  assert.equal(requests[0].outputTarget, undefined);
  assert.ok(requests[1].outputTarget && requests[1].outputTarget < 65_536);
  assert.ok(requests[3].outputTarget && requests[3].outputTarget < requests[1].outputTarget);
  const recovery = trace.rows.filter(({ event }) => event === 'chapter.timeout_recovery');
  assert.deepEqual(
    recovery.map(({ fields }) => [fields.recovery, fields.reason, fields.timeoutPhase]),
    [
      ['split', 'timeout', 'total'],
      ['dispatched', 'timeout', 'total'],
      ['split', 'timeout', 'idle'],
      ['dispatched', 'timeout', 'idle'],
    ],
  );
  assert.equal(recovery[1].fields.originalSpanId, requests[0].spanId);
  assert.equal(recovery[1].fields.spanId, requests[1].spanId);
  assert.equal(recovery[3].fields.originalSpanId, requests[2].spanId);
  assert.equal(recovery[3].fields.spanId, requests[3].spanId);
  assert.equal(trace.rows.filter(({ event }) => event === 'workspace.document.committed').length, 1);
  assert.ok(!trace.rows.some(({ event }) => event === 'model.output_limit_recovery'));
  assert.doesNotMatch(JSON.stringify(trace.rows), /TIMED_OUT_PROVISIONAL_TEXT/);
  assert.deepEqual(trace.rejected, []);
});

for (const scenario of ['idle-planned', 'first-payload-resume'] as const) {
  test(`the chapter tool only dispatches the remaining prose after recovery (${scenario})`, async (t) => {
    const { workspace, id, runs, session, catalog } = await fixture(t);
    const start = await workspace.readDocument(id, chapterTwo);
    assert.equal((await workspace.writeDocument(id, { ...start, body: '' })).error, undefined);
    const prior = await workspace.readDocument(id, { type: 'chapter', id: 'one' });
    const trace = collectDiagnostics();
    const prompt = '以她的第一人称写完整部约二十章的小说，另存全书大纲。';
    const direction = '沿已知线索找到沙地上的脚印；沿脚印去海边为本章终点。';
    const preview = 'UNFINISHED_STREAM_MARKER';
    const first = '我走上沙地。第一枚脚印陷在礁石旁。';
    const second = '我沿着印痕走到潮线，灯光映亮最远的石头。';
    const paused = scenario === 'first-payload-resume';
    const firstBeat = '离开小门，在沙地边停下。';
    const secondBeat = '在沙地上发现脚印，沿脚印走到潮线。';
    const rest = (request: ModelRequest) => {
      assert.deepEqual(request.tools, []);
      assert.match(request.system, /连续情节段（约 800 字）/);
      assert.match(request.system, /实际已写到的位置优先于计划/);
      assert.ok(request.system.includes(first));
      assert.doesNotMatch(request.system, /写完整的新章|UNFINISHED_STREAM_MARKER/);
      assert.match(JSON.stringify(request.history), /整章创作安排（情节走向参考/);
      assert.match(JSON.stringify(request.history), /第一人称/);
      assert.ok(request.system.includes(secondBeat) === !paused);
      return text(second);
    };
    const execute = (author: string, model: ScriptedProvider, resume = false) => {
      const tool = bookChapterTools(workspace, id, model, catalog, author).find(
        ({ name }) => name === 'book_generate_chapter',
      )!;
      runs.start(
        session.id,
        author,
        async (ctx) => {
          await tool.execute({ chapterId: 'two', mode: 'draft', direction, resume }, ctx);
        },
        undefined,
        trace.report,
      );
      return runs.wait(session.id);
    };
    await execute(
      prompt,
      new ScriptedProvider([
        (request) => {
          assert.match(request.system, /写完整的新章/);
          assert.ok(request.chapterDraftStream);
          if (!paused) request.onText(preview);
          throw new ProviderDeadlineError(paused ? 'first_payload' : 'idle');
        },
        (request) => {
          assert.deepEqual(
            request.tools.map(({ name }) => name),
            ['submit_chapter_beats'],
          );
          if (paused)
            throw new ProviderError('Planning stream interrupted', 'protocol', 'incomplete_stream');
          return call('scene-plan', 'submit_chapter_beats', { first: firstBeat, second: secondBeat });
        },
        ({ system }) => {
          assert.match(system, /连续情节段（约 800 字）/);
          assert.doesNotMatch(system, /写完整的新章|UNFINISHED_STREAM_MARKER/);
          assert.ok(system.includes(firstBeat) === !paused);
          return text(first);
        },
        paused
          ? () => {
              throw new ProviderError('Temporary failure', 'network');
            }
          : rest,
      ]),
    );
    if (paused) {
      assert.equal(runs.get(session.id).run?.status, 'failed');
      assert.equal((await workspace.readDocument(id, chapterTwo)).body, '');
      const checkpoint = await chapterCheckpoints(
        runs.directory,
        session.id,
        id,
        new AbortController().signal,
      ).load('two', 'draft');
      assert.deepEqual(
        checkpoint?.fragments.map(({ text }) => text),
        [first],
      );
      assert.deepEqual(
        checkpoint?.pending.map(({ path, beat }) => [path, beat]),
        [['1', undefined]],
      );
      await execute('继续', new ScriptedProvider([rest]), true);
      assert.ok(
        trace.rows.some(
          ({ event, fields }) => event === 'writing.task_resume' && fields.outcome === 'reused',
        ),
      );
    }
    assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
    assert.equal((await workspace.readDocument(id, chapterTwo)).body, `${first}\n\n${second}`);
    assert.deepEqual(await workspace.readDocument(id, prior), prior);
    assert.equal(trace.rows.filter(({ event }) => event === 'workspace.document.committed').length, 1);
    assert.equal(
      trace.rows.find(
        ({ event, fields }) => event === 'chapter.timeout_recovery' && fields.recovery === 'split',
      )?.fields.timeoutPhase,
      paused ? 'first_payload' : 'idle',
    );
    assert.doesNotMatch(JSON.stringify(trace.rows), /UNFINISHED_STREAM_MARKER/);
    assert.deepEqual(trace.rejected, []);
  });
}

for (const kind of ['headers', 'local', 'minimum', 'before-dispatch', 'changed-source'] as const) {
  test(`a draft keeps ${kind} timeout terminal without replaying the same unit`, async (t) => {
    const { workspace, id, runs, session } = await fixture(t);
    const original = await workspace.readDocument(id, chapterTwo);
    const trace = collectDiagnostics();
    let requests = 0;
    const attempt = async ({ chapterDraftStream }: ModelRequest) => {
      requests++;
      assert.equal(!!chapterDraftStream, kind !== 'local');
      if (kind === 'changed-source') {
        const previous = await workspace.readDocument(id, { type: 'chapter', id: 'one' });
        const save = await workspace.writeDocument(id, { ...previous, body: '前章刚改了。' });
        assert.equal(save.error, undefined);
      }
      throw new ProviderDeadlineError(kind === 'headers' ? 'headers' : 'idle');
    };
    const model =
      kind === 'before-dispatch'
        ? { effort: 'high' as const, turn: attempt }
        : new ScriptedProvider([attempt]);
    const prompt = `为第二章续写 ${kind === 'minimum' ? 120 : 1600} 字`;
    runs.start(
      session.id,
      prompt,
      async (ctx) => {
        await draftChapter(workspace, ctx, model, 'two', 'append', prompt, {
          whole: kind !== 'local',
          budgetPurpose: kind === 'local' ? undefined : 'long-writing',
          retryIncomplete: true,
        });
      },
      undefined,
      trace.report,
    );
    await runs.wait(session.id);
    assert.equal(runs.get(session.id).run?.status, 'failed');
    assert.deepEqual(await workspace.readDocument(id, chapterTwo), original);
    const finished = trace.rows.find(({ event }) => event === 'chapter.generation.finished');
    assert.equal(finished?.fields.reason, kind === 'changed-source' ? 'conflict' : 'timeout');
    assert.deepEqual(
      trace.rows
        .filter(({ event }) => event === 'chapter.timeout_recovery')
        .map(({ fields }) => fields.recovery),
      kind === 'minimum' ? ['blocked'] : [],
    );
    assert.equal(requests, 1);
    assert.ok(!trace.rows.some(({ event }) => event === 'workspace.document.committed'));
  });
}

for (const mode of ['draft', 'append', 'replace'] as const) {
  test(`a ${mode} divides repeated provider stops and publishes one ordered chapter`, async (t) => {
    const { workspace, id, runs, session } = await fixture(t);
    if (mode === 'draft') {
      const chapter = await workspace.readDocument(id, chapterTwo);
      assert.equal((await workspace.writeDocument(id, { ...chapter, body: '' })).error, undefined);
    }
    const prior = await workspace.readDocument(id, chapterTwo);
    const accepted = ['她在门缝里看见一点蓝。', '潮声越过空屋。', '她朝海岬走去。'];
    const trace = collectDiagnostics();
    const seen: string[] = [];
    const prose = accepted.map((line, i) => (request: ModelRequest) => {
      assert.equal(request.budgetPurpose, 'chapter-writing');
      assert.match(request.system, /本次只写同一章的一个连续情节段/);
      if (i) assert.match(request.system, new RegExp(accepted[i - 1]));
      assert.doesNotMatch(JSON.stringify(request.history), /不得保存的截断结果/);
      seen.push(line);
      return text(line);
    });
    const model = new ScriptedProvider([
      (request) => {
        assert.equal(request.budgetPurpose, 'chapter-writing');
        assert.doesNotMatch(request.system, /本次只写同一章的一个连续情节段/);
        assert.ok(
          inputEstimate(request.system, request.history, request.tools) <=
            planModelBudget(model, request.budgetPurpose, request.outputTarget).inputTokens,
        );
        return reachesLimit(request);
      },
      plannedBeats,
      reachesLimit,
      plannedBeats,
      ...prose,
    ]);
    runs.start(
      session.id,
      '用约 1600 字写第二章',
      async (ctx) => {
        await draftChapter(workspace, ctx, model, 'two', mode, '用约 1600 字写第二章');
      },
      undefined,
      trace.report,
    );
    await runs.wait(session.id);
    assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
    assert.deepEqual(seen, accepted);
    const saved = await workspace.readDocument(id, chapterTwo);
    assert.equal(saved.body, [...(mode === 'append' ? [prior.body] : []), ...accepted].join('\n\n'));
    assert.equal(trace.rows.filter(({ event }) => event === 'workspace.document.committed').length, 1);
    assert.equal(
      trace.rows.filter(
        ({ event, fields }) =>
          event === 'model.output_limit_recovery' && fields.recovery === 'dispatched',
      ).length,
      2,
    );
    assert.equal(
      await chapterCheckpoints(runs.directory, session.id, id, new AbortController().signal).load(
        'two',
        mode,
      ),
      undefined,
    );
    assert.doesNotMatch(JSON.stringify(trace.rows), /不得保存的截断结果|潮声越过空屋/);
  });
}

test('a minimum chapter unit that still hits the limit remains pending without retrying it', async (t) => {
  const { workspace, id, runs, session } = await fixture(t);
  const before = await workspace.readDocument(id, chapterTwo);
  const trace = collectDiagnostics();
  const model = new ScriptedProvider([reachesLimit]);
  runs.start(
    session.id,
    '用 120 字续写第二章',
    async (ctx) => {
      await draftChapter(workspace, ctx, model, 'two', 'append', '用 120 字续写第二章', {
        retryIncomplete: true,
      });
    },
    undefined,
    trace.report,
  );
  await runs.wait(session.id);
  const run = runs.get(session.id).run;
  assert.equal(run?.status, 'failed');
  assert.match(run?.error ?? '', /最小可写段仍触及模型输出上限/);
  assert.equal(run?.preview, undefined);
  assert.deepEqual(await workspace.readDocument(id, chapterTwo), before);
  const saved = await chapterCheckpoints(
    runs.directory,
    session.id,
    id,
    new AbortController().signal,
  ).load('two', 'append');
  assert.equal(saved?.fragments.length, 0);
  assert.equal(saved?.pending[0].length, 120);
  assert.equal(trace.rows.filter(({ event }) => event === 'chapter.retry').length, 0);
});

test('a changed source invalidates staged prose and resume regenerates from the current revision', async (t) => {
  const { workspace, id, runs, session } = await fixture(t);
  const prior = { type: 'chapter', id: 'one' } as const;
  const before = await workspace.readDocument(id, chapterTwo);
  const original = new ScriptedProvider([
    reachesLimit,
    plannedBeats,
    () => text('依据旧版的第一段。'),
    async () => {
      const doc = await workspace.readDocument(id, prior);
      const save = await workspace.writeDocument(id, { ...doc, body: '前章的新修订已写出红灯。' });
      assert.equal(save.error, undefined);
      return text('依据旧版的第二段。');
    },
  ]);
  runs.start(session.id, '续写第二章并承接前章的灯', async (ctx) => {
    await draftChapter(workspace, ctx, original, 'two', 'append', '续写第二章并承接前章的灯');
  });
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'failed');
  assert.deepEqual(await workspace.readDocument(id, chapterTwo), before);
  const checkpoint = await chapterCheckpoints(
    runs.directory,
    session.id,
    id,
    new AbortController().signal,
  ).load('two', 'append');
  assert.equal(checkpoint?.fragments.length, 2);
  const trace = collectDiagnostics();
  const current = new ScriptedProvider([
    ({ history, system }) => {
      assert.match(JSON.stringify(history), /前章的新修订已写出红灯/);
      assert.doesNotMatch(system, /依据旧版的第一段/);
      return text('她认出那是一盏红灯。');
    },
    ({ system }) => {
      assert.match(system, /她认出那是一盏红灯/);
      return text('她顺着红光走了过去。');
    },
  ]);
  runs.start(
    session.id,
    '按最新稿件接着写',
    async (ctx) => {
      await draftChapter(workspace, ctx, current, 'two', 'append', '按最新稿件接着写', {
        resumeCheckpoint: checkpoint?.id,
      });
    },
    undefined,
    trace.report,
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
  assert.equal(
    (await workspace.readDocument(id, chapterTwo)).body,
    before.body + '\n\n她认出那是一盏红灯。\n\n她顺着红光走了过去。',
  );
  assert.ok(
    trace.rows.some(
      ({ event, fields }) => event === 'writing.task_resume' && fields.outcome === 'invalidated',
    ),
  );
});

for (const action of ['complete', 'cancel', 'conflict'] as const) {
  test(`chapter tool handles interrupted second fragment after first-payload timeout: ${action}`, async (t) => {
    const { workspace, id, runs, session, catalog } = await fixture(t);
    const initial = await workspace.readDocument(id, chapterTwo);
    assert.equal((await workspace.writeDocument(id, { ...initial, body: '' })).error, undefined);
    const target = await workspace.readDocument(id, chapterTwo);
    const trace = collectDiagnostics();
    const first = '她拿到了灯。',
      second = '岸边的光亮了。';
    let stop: Promise<void> | undefined;
    const provider = new ScriptedProvider([
      () => {
        throw new ProviderDeadlineError('first_payload');
      },
      () => call('beats', 'submit_chapter_beats', { first: '取灯', second: '点灯' }),
      () => text(first),
      async ({ onText }) => {
        onText('TEMPORARY');
        if (action === 'cancel') {
          stop = runs.stop(session.id, trace.report);
          return text('LATE');
        }
        if (action === 'conflict') {
          const save = await workspace.writeDocument(id, { ...target, body: '作者的稿件' });
          assert.equal(save.error, undefined);
        }
        throw new ProviderError('fixture', 'protocol', 'incomplete_stream');
      },
      ({ system }) => {
        assert.ok(system.includes(first));
        assert.doesNotMatch(system, /TEMPORARY/);
        return text(second);
      },
    ]);
    const calls = t.mock.method(provider, 'turn');
    const prompt = '写第二章正文。';
    const tool = bookChapterTools(workspace, id, provider, catalog, prompt).find(
      (t) => t.name === 'book_generate_chapter',
    )!;
    const execution = new ToolExecutionFacts();
    runs.start(
      session.id,
      prompt,
      async (ctx) => {
        await tool.execute({ chapterId: 'two', mode: 'draft' }, { ...ctx, execution });
      },
      undefined,
      trace.report,
    );
    await runs.wait(session.id);
    await stop;
    assert.equal(execution.savedUnits.size, 1);
    assert.equal([...execution.commits()].length, action === 'complete' ? 1 : 0);
    const done = action === 'complete';
    assert.equal(calls.mock.callCount(), done ? 5 : 4);
    assert.equal(runs.get(session.id).run?.preview, undefined);
    assert.equal(
      trace.rows.find((e) => e.event === 'chapter.generation.finished')?.fields.outcome,
      done ? 'ok' : action === 'cancel' ? 'cancelled' : 'conflict',
    );
    assert.equal(
      trace.rows.filter((e) => e.event === 'workspace.document.committed').length,
      done ? 1 : 0,
    );
    assert.equal(
      (await workspace.readDocument(id, chapterTwo)).body,
      done ? `${first}\n\n${second}` : action === 'conflict' ? '作者的稿件' : '',
    );
    if (!done) {
      const checkpoint = await chapterCheckpoints(
        runs.directory,
        session.id,
        id,
        new AbortController().signal,
      ).load('two', 'draft');
      assert.deepEqual(
        checkpoint?.fragments.map((f) => f.text),
        [first],
      );
    }
  });
}

for (const mode of ['suppress', 'duplicate', 'save failure'] as const) {
  test(`only a confirmed complete private unit supplies progress (${mode})`, async (t) => {
    const { workspace, id, runs, session, catalog } = await fixture(t);
    const initial = await workspace.readDocument(id, chapterTwo);
    assert.equal((await workspace.writeDocument(id, { ...initial, body: '' })).error, undefined);
    const execution = new ToolExecutionFacts();
    let attempted = 0;
    const provider = new ScriptedProvider([
      () => {
        throw new ProviderDeadlineError('first_payload');
      },
      () => call('beats', 'submit_chapter_beats', { first: '取灯', second: '点灯' }),
      () => text('她拿到了灯。'),
      () => {
        throw new Error('stop before completing the second unit');
      },
    ]);
    const tool = bookChapterTools(workspace, id, provider, catalog, '写第二章').find(
      (tool) => tool.name === 'book_generate_chapter',
    )!;
    runs.start(session.id, '写第二章', async (ctx) => {
      const drafts = ctx.chapterDrafts!;
      await tool.execute(
        { chapterId: 'two', mode: 'draft' },
        {
          ...ctx,
          execution,
          chapterDrafts: {
            ...drafts,
            async save(value) {
              if (value.fragments.length) {
                attempted++;
                if (mode === 'save failure') throw new Error('checkpoint storage unavailable');
              }
              await drafts.save(value);
            },
          },
          diagnostic(event, fields) {
            if (event === 'writing.checkpoint') {
              if (mode === 'suppress') return;
              if (mode === 'duplicate') ctx.diagnostic?.(event, fields);
            }
            ctx.diagnostic?.(event, fields);
          },
        },
      );
    });
    await runs.wait(session.id);
    assert.equal(runs.get(session.id).run?.status, 'failed');
    assert.equal(attempted, 1);
    const saved = await chapterCheckpoints(
      runs.directory,
      session.id,
      id,
      new AbortController().signal,
    ).load('two', 'draft');
    assert.equal(saved?.fragments.length, mode === 'save failure' ? 0 : 1);
    assert.deepEqual(
      [...execution.savedUnits],
      saved?.fragments.map((part) => part.unit.id),
    );
    assert.deepEqual([...execution.commits()], []);
    assert.equal((await workspace.readDocument(id, chapterTwo)).body, '');
  });
}
