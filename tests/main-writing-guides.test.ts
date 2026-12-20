import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { recentCycleLimit } from '../electron/agent/active-context.js';
import { bookReadTools } from '../electron/agent/book-read-tools.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { chapterContext } from '../electron/agent/chapter-context.js';
import { draftChapter } from '../electron/agent/draft.js';
import { chapterCheckpoints } from '../electron/agent/chapter-checkpoint.js';
import { runAgent } from '../electron/agent/loop.js';
import type { AssistantTurn, ModelRequest, ToolCall } from '../electron/agent/model.js';
import {
  createProvider,
  ProviderError,
  EmptyGenaiStreamError,
  ProviderOutputLimit,
} from '../electron/agent/provider.js';
import type { RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider, type Script } from '../electron/agent/scripted.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import type { DocumentPage } from '../electron/agent/tool-context.js';
import { WorkspaceService } from '../electron/workspace.js';
import { WritingGuideStore } from '../electron/writing-guide-store.js';
import { guideIds, outlineTemplateId, type GuideId } from '../shared/writing-guides.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import { diagnosticScope } from '../shared/diagnostics.js';

const marker = (id: GuideId) => `GUIDE_PRIVATE_${id}_END`;
const call = (name: string, args: object): ToolCall => ({
  id: randomUUID(),
  name,
  args: JSON.stringify(args),
});
const load = (name: string) => call('skill_load', { name });
const outline = { type: 'outline', id: 'outline' } as const;
const readOutline = (args = {}) =>
  call('book_get_context', {
    type: outline.type,
    documentId: outline.id,
    includeOutlineTemplate: true,
    ...args,
  });
const batch = (...calls: ToolCall[]): AssistantTurn => ({ role: 'assistant', text: '', calls });
const novel = 'generate-novel';

class MainProvider extends ScriptedProvider {
  override turn(request: ModelRequest) {
    // Mirror the transport handoff count used by empty-stream recovery.
    request.dispatchBudget?.recordDispatch();
    return super.turn(request);
  }
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-guide-request-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new WritingGuideStore('skills', root);
  for (const id of guideIds) await store.save(id, marker(id));
  const applied: string[] = [];
  const reads: GuideId[][] = [];
  const skills = new SkillCatalog('skills', {
    readGuides(ids) {
      reads.push([...ids]);
      return store.readGuides(ids);
    },
  });
  const tools = skills.tools((name) => applied.push(name));
  const trace = collectDiagnostics();
  const saved: unknown[] = [];
  const context: RunContext = {
    id: randomUUID(),
    session: { id: randomUUID(), label: 'fixture', cwd: root, updated: '', bookId: 'book' },
    signal: new AbortController().signal,
    diagnostic: trace.report,
    text() {},
    async line(line) {
      saved.push(line);
    },
    preview() {},
    progress(value) {
      saved.push(value);
    },
    async saveNovelTask(task) {
      saved.push(task);
    },
    async recordTool(receipt) {
      saved.push(receipt);
    },
  };
  const run = (steps: Script[], budget?: number) =>
    runAgent(context, new MainProvider(steps), 'system', [], '规划整书及素材', tools, budget, {
      continueWindows: true,
      bootstrap: ['book_apply_changes', 'book_get_context'],
    });
  t.after(() => {
    assert.deepEqual(trace.rejected, []);
    assert.doesNotMatch(JSON.stringify([trace.rows, saved]), /GUIDE_PRIVATE_/);
  });
  const withBook = async (pageBudget?: number) => {
    const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
    await workspace.init();
    const { id } = await workspace.createBook({ title: 'Test', summary: 'Test' });
    context.session.bookId = id;
    context.session.cwd = workspace.bookRoot(id);
    tools.push(
      bookApplyChangesTool(workspace, id),
      ...bookReadTools(workspace, id, undefined, pageBudget, skills.guides),
    );
    return { workspace, id };
  };
  const events = () =>
    trace.rows.filter(({ event }) => event === 'writing.guide').map(({ fields }) => fields);
  return { root, store, applied, reads, tools, trace, context, run, withBook, events };
}

function expectTemplate({ system, history, tools }: ModelRequest, included = false) {
  assert.doesNotMatch(JSON.stringify([history, tools]), /GUIDE_PRIVATE_/);
  for (const id of guideIds)
    assert.equal(system.split(marker(id)).length - 1, Number(included && id === outlineTemplateId), id);
}

const step =
  (include: boolean, ...calls: ToolCall[]): Script =>
  (request) => {
    expectTemplate(request, include);
    return batch(...calls);
  };

test('only the main turn following a whole-book Skill handoff receives the template', async (t) => {
  const { run, reads, trace, applied, tools, events } = await fixture(t);
  const schema = tools.find(({ name }) => name === 'skill_load')!.schema;
  assert.deepEqual(Object.keys(schema.properties as object), ['name']);
  const result = await run([
    step(false, call('skill_search', { query: '整书' })),
    step(false, load(novel)),
    step(true, load('story-consistency')),
    step(false, load('write-chapter'), load('../generate-novel')),
    step(false),
  ]);
  assert.doesNotMatch(JSON.stringify(result), /GUIDE_PRIVATE_/);
  assert.deepEqual(reads, [[outlineTemplateId]]);
  assert.deepEqual(applied, [novel, 'story-consistency', 'write-chapter']);
  assert.equal(events().length, 1);
  for (const fields of events()) {
    assert.equal(fields.status, 'dispatched');
    assert.equal(fields.guide, outlineTemplateId);
    assert.ok(
      trace.rows.some(
        ({ event, fields: skill }) =>
          event === 'skill.applied' && skill.callId === fields.callId && skill.spanId === fields.spanId,
      ),
    );
  }
});

function lastPage(request: ModelRequest) {
  const turn = request.history.at(-1);
  assert.ok(turn?.role === 'tool' && turn.result.ok);
  return turn.result.value as DocumentPage;
}

test('a direct outline read can prepare an empty book and later expand it without any Skill', async (t) => {
  const { run, withBook, tools, reads, applied, events } = await fixture(t);
  tools.length = 0;
  const { workspace, id } = await withBook();
  const save = (revision: string, append: string) =>
    call('book_apply_changes', {
      operations: [{ ...outline, action: 'update', revision, append }],
    });
  const initial = await workspace.readDocument(id, outline);
  await run([
    step(false, readOutline()),
    (request) => {
      expectTemplate(request, true);
      const page = lastPage(request);
      assert.equal(page.document.body, '');
      assert.equal(page.document.revision, initial.revision);
      assert.deepEqual(page.range, [0, 0]);
      assert.equal(page.pageState, 'complete');
      return batch(save(page.document.revision, '## 返航'));
    },
    step(false, readOutline()),
    (request) => {
      expectTemplate(request, true);
      const page = lastPage(request);
      assert.equal(page.document.body, '## 返航');
      assert.notEqual(page.document.revision, initial.revision);
      return batch(save(page.document.revision, '他决定回家。'));
    },
    step(false),
  ]);
  assert.equal((await workspace.readDocument(id, outline)).body, '## 返航\n\n他决定回家。');
  assert.deepEqual((await workspace.readIndexed(id)).documents.map((doc) => doc.type).sort(), [
    'book',
    'outline',
  ]);
  assert.deepEqual(applied, []);
  assert.deepEqual(reads, [[outlineTemplateId], [outlineTemplateId]]);
  assert.deepEqual(
    events().map(({ status }) => status),
    ['dispatched', 'dispatched'],
  );
});

test('planning signals deduplicate by actual handoff, including a projected partial outline', async (t) => {
  const { run, withBook, trace, events, reads } = await fixture(t);
  // The tool can return a wider page than the main request's one-result budget.
  const { workspace, id } = await withBook(16_384);
  const initial = await workspace.readDocument(id, outline);
  const body = '写'.repeat(5_500);
  const saved = await workspace.writeChanges(id, [{ ...initial, expect: initial.revision, body }]);
  assert.equal(saved.error, undefined);
  await run([
    step(false, readOutline()),
    (request) => {
      expectTemplate(request, true);
      const page = lastPage(request);
      assert.equal(page.pageState, 'partial');
      assert.ok(page.document.body && page.document.body.length < body.length);
      return batch(readOutline({ offset: page.nextOffset, includeOutlineTemplate: false }));
    },
    step(false, readOutline({ revision: initial.revision }), readOutline(), load(novel), readOutline()),
    step(true),
  ]);
  assert.deepEqual(reads, [[outlineTemplateId], [outlineTemplateId]]);
  assert.equal(events().length, 2);
  for (const fields of events()) {
    assert.ok(
      trace.rows.some(
        ({ event, fields: read }) =>
          event === 'tool.result_sent' &&
          read.delivery === 'projected' &&
          read.callId === fields.callId &&
          read.spanId === fields.spanId,
      ),
    );
  }
});

test('an outline expansion preserves beat and chapter links and withholds a future reveal', async (t) => {
  const { run, withBook } = await fixture(t);
  const { workspace, id } = await withBook();
  const initial = await workspace.readDocument(id, outline);
  const first = { type: 'chapter', id: 'first' } as const;
  const seed = '<!-- beat:arrival -->\n\nAT_HARBOR\n\n<!-- chapter:first -->\n\nAT_GATE';
  const addition = 'A_BROKEN_LOCK\n\n<!-- reveal:key -->\n\nSECRET_KEY_OWNER';
  const saved = await workspace.writeChanges(id, [
    { ...initial, expect: initial.revision, body: seed },
    { ...first, expect: null, fields: { title: 'First', order: 1, beatIds: ['arrival'] }, body: '' },
    { type: 'chapter', id: 'later', expect: null, fields: { title: 'Later', order: 2 }, body: '' },
    {
      type: 'clue',
      id: 'key',
      expect: null,
      fields: { title: 'Key', setupChapterId: 'first', payoffChapterId: 'later' },
      body: '## 可见线索\n锈迹。\n\n## 回收真相\n开锁。',
    },
  ]);
  assert.equal(saved.error, undefined);
  const before = await workspace.readDocument(id, first);
  await run([
    step(false, readOutline()),
    (request) => {
      expectTemplate(request, true);
      const { document } = lastPage(request);
      assert.equal(document.body, seed);
      return batch(
        call('book_apply_changes', {
          operations: [{ ...outline, revision: document.revision, action: 'update', append: addition }],
        }),
      );
    },
    step(false),
  ]);
  assert.equal((await workspace.readDocument(id, outline)).body, seed + '\n\n' + addition);
  assert.deepEqual(await workspace.readDocument(id, first), before);
  const { documents } = await workspace.readAll(id);
  const data = JSON.stringify(chapterContext(documents, before).blocks);
  assert.match(data, /AT_HARBOR/);
  assert.match(data, /AT_GATE/);
  assert.match(data, /A_BROKEN_LOCK/);
  assert.doesNotMatch(data, /SECRET_KEY_OWNER|GUIDE_PRIVATE_/);
});

test('an unavailable, empty, disabled or oversized template leaves the original outline request intact', async (t) => {
  const { run, root, withBook, store, events } = await fixture(t);
  await withBook();
  const check = async () =>
    run([
      step(false, readOutline()),
      (request) => {
        expectTemplate(request);
        assert.equal(request.system, 'system');
        assert.equal(lastPage(request).document.body, '');
        return batch();
      },
    ]);
  await store.toggle(false, outlineTemplateId);
  await check();
  await store.toggle(true, outlineTemplateId);
  await store.save(outlineTemplateId, '   ');
  await check();
  await store.save(outlineTemplateId, marker(outlineTemplateId) + '字'.repeat(50_000));
  await check();
  await writeFile(
    join(root, 'writing-guides', 'overrides', outlineTemplateId + '.md'),
    Buffer.from([0x80]),
  );
  await check();
  assert.deepEqual(
    events().map(({ status }) => status),
    ['disabled', 'empty', 'budget', 'unavailable'],
  );
});

test('an index, list, unselected, changed or failed read never opts in, even alongside other reads', async (t) => {
  const { run, withBook, reads } = await fixture(t);
  await withBook();
  await run([
    step(
      false,
      readOutline({ index: 'summary' }),
      readOutline({ index: 'beats' }),
      readOutline({ documentId: undefined, includeBodies: true }),
      readOutline({ type: undefined }),
      readOutline({ includeOutlineTemplate: false }),
      readOutline({ includeOutlineTemplate: undefined }),
      readOutline({ type: 'book', documentId: 'book' }),
      readOutline({ documentId: 'missing' }),
      readOutline({ revision: 'f'.repeat(64) }),
    ),
    step(false),
  ]);
  assert.deepEqual(reads, []);
});

test('a deferred or reference-only page is not a blank outline', async (t) => {
  const { run, withBook, tools, reads } = await fixture(t);
  await withBook(0);
  const reader = tools.find(({ name }) => name === 'book_get_context')!;
  await run([
    step(false, readOutline()),
    (request) => {
      expectTemplate(request);
      const page = lastPage(request);
      assert.equal(page.pageState, 'deferred');
      assert.equal(
        reader.selectsOutlineTemplate?.(JSON.parse(readOutline().args), {
          ...page,
          pageState: 'reference',
        }),
        false,
      );
      return batch();
    },
  ]);
  assert.deepEqual(reads, []);
});

test('an undispatched Skill result never reads guide files', async (t) => {
  const { run, reads, trace } = await fixture(t);
  await assert.rejects(run([() => batch(load(novel))], 1), /往返上限/);
  assert.deepEqual(reads, []);
  assert.ok(trace.rows.some(({ event }) => event === 'tool.result_omitted'));
  assert.ok(!trace.rows.some(({ event }) => event === 'writing.guide'));
});

test('cancellation before planning dispatch does not record a template handoff', async (t) => {
  const { run, tools, context, events } = await fixture(t);
  const controller = new AbortController();
  context.signal = controller.signal;
  const skill = tools.find(({ name }) => name === 'skill_load')!;
  const read = skill.readGuides!;
  skill.readGuides = async (ids) => {
    const snapshot = await read(ids);
    controller.abort();
    return snapshot;
  };
  await assert.rejects(run([step(false, load(novel))]), { name: 'AbortError' });
  assert.deepEqual(events(), []);
});

test('a connection retry resends the same planning template, with a dispatch for each span', async (t) => {
  const { context, tools, store, events, applied, reads } = await fixture(t);
  const provider = createProvider(
    {
      id: 'retry',
      model: 'fixture',
      protocol: 'chat',
      name: 'Retry',
      baseUrl: 'http://127.0.0.1:1/v1',
    },
    undefined,
  );
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const attempt = requests.push(String(init.body));
    if (attempt === 2) {
      await store.toggle(false);
      throw new TypeError('Interrupted', {
        cause: Object.assign(new Error(), { code: 'UND_ERR_SOCKET' }),
      });
    }
    const delta =
      attempt === 1
        ? {
            tool_calls: [
              {
                index: 0,
                id: 'load',
                type: 'function',
                function: { name: 'skill_load', arguments: JSON.stringify({ name: novel }) },
              },
            ],
          }
        : { content: 'Done' };
    const choices = [{ index: 0, delta, finish_reason: attempt === 1 ? 'tool_calls' : 'stop' }];
    return new Response(`data: ${JSON.stringify({ choices })}\n\ndata: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  await runAgent(context, provider, 'system', [], '整书规划', tools);
  assert.equal(requests.length, 3);
  assert.equal(requests[1], requests[2]);
  assert.equal(requests[1].split(marker(outlineTemplateId)).length, 2);
  assert.deepEqual(applied, [novel]);
  assert.equal(reads.length, 1);
  assert.deepEqual(
    events().map(({ status }) => status),
    ['dispatched', 'dispatched'],
  );
  assert.equal(events()[0].callId, events()[1].callId);
  assert.notEqual(events()[0].spanId, events()[1].spanId);
});

test('a read-only delegated task cannot inherit its parent’s selected guide', async (t) => {
  const { context, run, tools, reads } = await fixture(t);
  let childRequests = 0;
  const delegation = createTaskTools(
    context,
    new MainProvider([
      (request) => {
        childRequests++;
        expectTemplate(request);
        assert.ok(!request.tools.some(({ name }) => name === 'skill_load'));
        return batch(
          call('task_report', {
            status: 'completed',
            summary: 'Read only.',
            references: [],
            unresolved: [],
          }),
        );
      },
    ]),
    [],
  );
  tools.push(...delegation.tools);
  try {
    await run([
      () => batch(load(novel), call('tool_search', { query: 'start_task wait_tasks' })),
      (request) => {
        expectTemplate(request, true);
        return batch(call('start_task', { brief: 'Check one detail.', deliverable: 'Report it.' }));
      },
      (request) => {
        expectTemplate(request);
        const turn = request.history.at(-1);
        assert.ok(turn?.role === 'tool' && turn.result.ok);
        const { taskId } = turn.result.value as { taskId: string };
        return batch(call('wait_tasks', { taskIds: [taskId], waitMs: 1000 }));
      },
      (request) => {
        expectTemplate(request);
        assert.match(JSON.stringify(request.history.at(-1)), /Read only\./);
        return batch();
      },
    ]);
  } finally {
    await delegation.close();
  }
  assert.equal(childRequests, 1);
  assert.deepEqual(reads, [[outlineTemplateId]]);
});

test('a smaller recovery budget refits the original selection without rereading settings', async (t) => {
  const { context, tools, store, reads, trace } = await fixture(t);
  await store.save(outlineTemplateId, marker(outlineTemplateId) + '字'.repeat(10_000));
  const provider = Object.assign(
    new MainProvider([
      () => batch(load(novel)),
      async (request) => {
        expectTemplate(request, true);
        await store.toggle(false);
        throw new ProviderOutputLimit('chat_length');
      },
      (request) => {
        assert.equal(request.budgetPurpose, 'output-limit-recovery');
        expectTemplate(request);
        return batch();
      },
    ]),
    { capabilities: { contextWindow: 76_000, maxOutputTokens: 65_536, source: 'provider' as const } },
  );
  await runAgent(context, provider, 'system', [], '准备', tools);
  assert.equal(reads.length, 1);
  assert.deepEqual(
    trace.rows.filter(({ event }) => event === 'writing.guide').map(({ fields }) => fields.status),
    ['dispatched', 'budget'],
  );
});

test('a whole-book task can save materials directly, cross a window and disable subsequent guides', async (t) => {
  const { withBook, store, run, trace } = await fixture(t);
  const { workspace, id } = await withBook();
  const save = (subject: string) =>
    call('book_apply_changes', {
      operations: [
        {
          type: 'subject',
          id: subject,
          action: 'create',
          fields: { name: subject, kind: 'character' },
          body: subject,
        },
      ],
    });
  await run(
    [
      step(false, save('first')),
      step(false, load(novel)),
      async (request) => {
        expectTemplate(request, true);
        await store.toggle(false);
        return batch(save('second'), load(novel));
      },
      step(false, save('third')),
      step(false),
    ],
    2,
  );
  for (const subject of ['first', 'second', 'third'])
    assert.equal((await workspace.readDocument(id, { type: 'subject', id: subject })).body, subject);
  assert.equal(trace.rows.filter(({ event }) => event === 'loop.window.started').length, 3);
  assert.deepEqual(
    trace.rows.filter(({ event }) => event === 'writing.guide').map(({ fields }) => fields.status),
    ['dispatched', 'global_disabled'],
  );
});

test('editing or disabling guides leaves the first request, history checkpoint and later summaries intact', async (t) => {
  const { context, run, store, trace } = await fixture(t);
  const first: unknown[] = [];
  const checkpoints: unknown[] = [];
  context.history = {
    lines: [{ role: 'user', text: '往事'.repeat(6000) }],
    receipts: [],
    async save(summary) {
      checkpoints.push(summary);
    },
  };
  await store.save(outlineTemplateId, marker(outlineTemplateId) + '长'.repeat(18_000));
  for (const enabled of [true, false]) {
    await store.toggle(enabled);
    await run([
      (request) => {
        assert.equal(request.budgetPurpose, 'compaction');
        expectTemplate(request);
        return { ...batch(), text: 'previous summary' };
      },
      (request) => {
        expectTemplate(request);
        first.push([request.system, request.history, request.tools]);
        return batch(load(novel));
      },
      (request) => {
        expectTemplate(request, enabled);
        return batch(call('skill_search', { query: '伏笔' }));
      },
      ...Array.from({ length: recentCycleLimit }, (): Script => (request) => {
        expectTemplate(request);
        return batch(call('skill_search', { query: '伏笔' }));
      }),
      (request) => {
        assert.match(request.system, /本轮已加载的 Skill/);
        expectTemplate(request);
        return batch();
      },
    ]);
  }
  assert.deepEqual(first[0], first[1]);
  assert.equal(checkpoints.length, 2);
  assert.deepEqual(checkpoints[0], checkpoints[1]);
  assert.doesNotMatch(JSON.stringify(checkpoints), /GUIDE_PRIVATE_/);
  assert.ok(trace.rows.some(({ event }) => event === 'context.compacted'));
});

for (const kind of ['replay', 'recovery'] as const) {
  test(`main ${kind} retains guide versions and only later selections see edits`, async (t) => {
    const { run, store, reads, applied, trace } = await fixture(t);
    let first: ModelRequest;
    await run([
      () => batch(load(novel)),
      async (request) => {
        expectTemplate(request, true);
        first = request;
        await store.save(outlineTemplateId, 'GUIDE_PRIVATE_EDITED');
        if (kind === 'replay') throw new EmptyGenaiStreamError(performance.now() + 10_000);
        throw new ProviderOutputLimit('chat_length');
      },
      (request) => {
        expectTemplate(request, true);
        assert.notEqual(request.spanId, first.spanId);
        assert.deepEqual(request.history, first.history);
        if (kind === 'replay') assert.equal(request.system, first.system);
        else assert.equal(request.budgetPurpose, 'output-limit-recovery');
        return batch(load(novel));
      },
      (request) => {
        expectTemplate(request);
        assert.match(request.system, /GUIDE_PRIVATE_EDITED/);
        return batch();
      },
    ]);
    assert.equal(reads.length, 2);
    assert.deepEqual(applied, [novel, novel]);
    const spans = trace.rows
      .filter(({ event }) => event === 'writing.guide')
      .map(({ fields }) => fields.spanId);
    assert.equal(new Set(spans).size, 3);
  });
}

for (const enabled of [false, true])
  test(`serialized planning and prose honor the same chapter boundary (guides ${enabled})`, async (t) => {
    const { withBook, tools, store, context, trace } = await fixture(t);
    const { workspace, id } = await withBook();
    await store.toggle(enabled);
    const initial = await workspace.readDocument(id, outline);
    const body = [
      '## 章节规划',
      '',
      '| 章节 | 标题 | 核心事件 |',
      '| --- | --- | --- |',
      '| 第1章 | 雨夜 | SAFE_EVENT <!-- reveal:stamp --> HIDDEN_CELL |',
      '| 第2章 | 浅滩 | LATER_EVENT |',
      '',
      '## 全书悬念线',
      '',
      '终极揭秘：HIDDEN_END',
    ].join('\n');
    const result = await workspace.writeChanges(id, [
      { ...initial, expect: initial.revision, body },
      { type: 'chapter', id: 'rain', expect: null, fields: { title: '雨夜', order: 1 }, body: '' },
      { type: 'chapter', id: 'shore', expect: null, fields: { title: '浅滩', order: 2 }, body: '' },
      {
        type: 'clue',
        id: 'stamp',
        expect: null,
        fields: { title: '印记', setupChapterId: 'rain', payoffChapterId: 'shore' },
        body: '## 可见线索\nSAFE_CUE\n\n## 回收真相\n揭示事实：SECRET_ROUTE',
      },
    ]);
    assert.equal(result.error, undefined);
    const provider = createProvider(
      {
        id: 'local',
        model: 'fixture',
        protocol: 'chat',
        name: 'Local',
        baseUrl: 'http://127.0.0.1:1/v1',
      },
      undefined,
    );
    const sent: string[] = [];
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      const i = sent.push(String(init.body));
      const delta =
        i === 1
          ? {
              tool_calls: [
                {
                  index: 0,
                  id: 'read',
                  type: 'function',
                  function: { name: 'book_get_context', arguments: readOutline().args },
                },
              ],
            }
          : { content: '窗外响起了雨声。' };
      const choices = [{ index: 0, delta, finish_reason: i === 1 ? 'tool_calls' : 'stop' }];
      return new Response(`data: ${JSON.stringify({ choices })}\n\ndata: [DONE]\n\n`, {
        headers: { 'content-type': 'text/event-stream' },
      });
    });
    await runAgent(context, provider, 'system', [], '单独扩写大纲', tools, undefined, {
      bootstrap: ['book_get_context', 'book_apply_changes'],
    });
    assert.equal(sent.length, 2);
    assert.equal(sent[1].includes(marker(outlineTemplateId)), enabled);
    assert.match(sent[0], /## 可见线索/);
    await draftChapter(
      workspace,
      {
        ...context,
        diagnostic: diagnosticScope(trace.report, { runId: context.id, callId: randomUUID() }),
      },
      provider,
      'rain',
      'draft',
      { currentAuthor: '写雨夜', arrangement: 'SAFE_DIRECTION\n\n<!-- reveal:stamp -->\nSECRET_ROUTE' },
      { agentDirected: true, guides: store },
    );
    assert.equal(sent.length, 3);
    const wire = sent[2];
    assert.match(wire, /SAFE_DIRECTION/);
    assert.match(wire, /SAFE_EVENT/);
    assert.match(wire, /SAFE_CUE/);
    assert.doesNotMatch(wire, /HIDDEN_CELL|LATER_EVENT|SECRET_ROUTE|HIDDEN_END/);
    for (const guide of guideIds)
      assert.equal(wire.split(marker(guide)).length - 1, Number(enabled && guide !== outlineTemplateId));
    const kinds = trace.rows
      .filter(({ event, fields }) => event === 'writing.context.plan' && fields.stage === 'dispatched')
      .map(({ fields }) => fields.kind);
    assert.ok(kinds.includes('legacy') && kinds.includes('visible'));
    assert.doesNotMatch(JSON.stringify(trace.rows), /SAFE_EVENT|SECRET_ROUTE|HIDDEN_CELL|clue\/stamp/);
  });

test('split planning and a later resumed unit cannot restore protected directions', async (t) => {
  const { root, context, store, trace, withBook } = await fixture(t);
  const { workspace, id } = await withBook();
  const initial = await workspace.readDocument(id, outline);
  const saved = await workspace.writeChanges(id, [
    {
      ...initial,
      expect: initial.revision,
      body: '<!-- chapter:rain -->\n## 第1章 雨夜\nSAFE_PLAN\n\n<!-- chapter:shore -->\n## 第2章 浅滩\nSECRET_PLAN',
    },
    { type: 'chapter', id: 'rain', expect: null, fields: { title: '雨夜', order: 1 }, body: '' },
    { type: 'chapter', id: 'shore', expect: null, fields: { title: '浅滩', order: 2 }, body: '' },
    {
      type: 'clue',
      id: 'stamp',
      expect: null,
      fields: { title: '印记', setupChapterId: 'rain', payoffChapterId: 'shore' },
      body: '## 可见线索\nVISIBLE_MARK\n\n## 回收真相\n揭示事实：SECRET_FACT',
    },
  ]);
  assert.equal(saved.error, undefined);
  const checkpoint = chapterCheckpoints(root, context.session.id, id, context.signal);
  const run = (steps: Script[], resumeCheckpoint?: string) => {
    const runId = randomUUID();
    const ctx = {
      ...context,
      id: runId,
      chapterDrafts: checkpoint,
      diagnostic: diagnosticScope(trace.report, { runId, callId: randomUUID() }),
    };
    return draftChapter(
      workspace,
      ctx,
      new ScriptedProvider(steps),
      'rain',
      'draft',
      { currentAuthor: '写雨夜', arrangement: '坐车。\n\n<!-- reveal:stamp -->\nSECRET_DIRECTION' },
      { agentDirected: true, guides: store, resumeCheckpoint },
    );
  };
  const inspect = (r: ModelRequest) => {
    const wire = JSON.stringify([r.system, r.history]);
    assert.match(wire, /SAFE_PLAN/);
    assert.match(wire, /VISIBLE_MARK/);
    assert.doesNotMatch(wire, /SECRET_|GUIDE_PRIVATE_outline-template/);
  };
  await assert.rejects(
    run([
      (r) => {
        inspect(r);
        throw new ProviderOutputLimit('chat_length');
      },
      (r) => {
        inspect(r);
        assert.equal(r.tools[0].name, 'submit_chapter_beats');
        return batch(
          call('submit_chapter_beats', {
            first: '过闸。\n\n<!-- reveal:stamp -->\nSECRET_FIRST',
            second: '找座。SECRET_FACT。',
          }),
        );
      },
      (r) => {
        inspect(r);
        assert.match(r.system, /过闸/);
        return { ...batch(), text: '我走过闸机。' };
      },
      (r) => {
        inspect(r);
        throw new ProviderError('Temporary failure', 'network');
      },
    ]),
    /Temporary failure/,
  );
  const state = await checkpoint.load('rain', 'draft');
  assert.ok(state);
  assert.doesNotMatch(JSON.stringify(state), /SECRET_/);
  await store.toggle(false);
  const final = await run(
    [
      (r) => {
        inspect(r);
        assert.match(r.system, /找座/);
        assert.doesNotMatch(r.system, /GUIDE_PRIVATE/);
        return { ...batch(), text: '我找到了座位。' };
      },
    ],
    state.id,
  );
  assert.equal(final.body, '我走过闸机。\n\n我找到了座位。');
  const sent = trace.rows.filter(
    ({ event, fields }) =>
      event === 'writing.context.plan' && fields.kind === 'chapter' && fields.stage === 'dispatched',
  );
  assert.equal(new Set(sent.map((row) => row.fields.spanId)).size, 5);
});
