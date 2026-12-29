import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { runAgent } from '../electron/agent/loop.js';
import type { ModelRequest } from '../electron/agent/model.js';
import type { RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider, type Script } from '../electron/agent/scripted.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import { webResearchTools } from '../electron/agent/web-research.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import { call, lastTool, planningBook, reply } from './planning-fixture.js';

const url = 'https://press.example/site';
const fact = '海港版：灯塔的灯号为两短一长。';
const draft = call('draft', 'book_generate_chapter', { chapterId: 'c1', mode: 'draft' });
const chapter = { type: 'chapter', id: 'c1' } as const;
const setup = call('prepare', 'book_apply_changes', {
  operations: [{ ...chapter, action: 'create', fields: { title: '交接', order: 1 } }],
});
const save = call('save', 'book_apply_changes', {
  operations: [
    {
      type: 'subject',
      action: 'create',
      id: 'tower',
      fields: { kind: 'scene', name: '灯塔' },
      body: fact + '[档案](' + url + ')',
    },
  ],
});
const launch = (key: string) =>
  call(key, 'start_task', {
    brief: key,
    deliverable: '查证',
    planningResearch: {
      question: key,
      sourceScope: '海港版',
      officialHosts: ['press.example'],
      use: '第一章',
      required: [{ key, need: key }],
    },
  });
const prose = '值班人把灯罩推开一道缝。';

// Deliberately allow a non-compliant decision: this fixture observes ordering, not a write gate.
async function scenario(
  t: TestContext,
  steps: (
    ids: string[],
    release: () => void,
    arrived: Promise<void>,
    finished: Promise<void>,
  ) => Script[],
  optionalMissing = false,
) {
  const { workspace, bookId, cwd } = await planningBook(t);
  const trace = collectDiagnostics();
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const release = () => gates.forEach((g) => g.resolve());
  const arrived = Promise.withResolvers<void>(),
    finished = Promise.withResolvers<void>();
  const ids: string[] = [];
  const wires = new Map<string, { index: number; request: ModelRequest }>();
  let ended = 0,
    reading = 0;
  const ctx: RunContext = {
    id: randomUUID(),
    session: { id: randomUUID(), bookId, cwd, label: 'fixture', updated: '' },
    signal: t.signal,
    async line() {},
    text() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
    diagnostic(event, fields) {
      trace.report(event, fields);
      if (event === 'task.accepted') ids.push(String(fields?.taskId));
      if (event === 'task.finished' && ++ended === 2) finished.resolve();
    },
  };
  const web = webResearchTools(async () => new Response(fact));
  const tasks = createTaskTools(
    ctx,
    {
      effort: 'default',
      async turn(q) {
        q.onDispatch?.(q.spanId!);
        if (!q.history.some((x) => x.role === 'tool')) return reply(call('get', 'web_fetch', { url }));
        const gate = gates[reading++];
        if (reading === 2) arrived.resolve();
        q.signal.addEventListener('abort', () => gate.resolve(), { once: true });
        await gate.promise;
        q.signal.throwIfAborted();
        const key = q.history.some((x) => x.role === 'user' && x.text.includes('light'))
          ? 'light'
          : 'signal';
        if (optionalMissing && key === 'signal')
          return reply(
            call('partial', 'task_report', {
              status: 'partial',
              unverified: [{ point: key, reason: '无公开原文' }],
            }),
          );
        return reply(
          call('report', 'task_report', {
            status: 'completed',
            answers: [
              {
                point: key,
                url,
                version: '海港版',
                applicability: 'direct',
                claim: fact,
                excerpt: fact,
              },
            ],
          }),
        );
      },
    },
    web,
  );
  const author = '规划整书并写正文';
  const capture = (q: ModelRequest) => wires.set(q.spanId!, { index: trace.rows.length, request: q });
  const model = new ScriptedProvider([
    (q) => {
      capture(q);
      return { ...reply(), text: prose };
    },
  ]);
  const skills = new SkillCatalog(fileURLToPath(new URL('../skills', import.meta.url)));
  const tools = [
    ...tasks.tools,
    bookApplyChangesTool(workspace, bookId),
    ...bookChapterTools(workspace, bookId, model, skills, author),
  ];
  const script: Script[] = [
    () =>
      reply(
        setup,
        launch('light'),
        launch('signal'),
        call('search', 'tool_search', { query: 'wait_tasks' }),
      ),
    ...steps(ids, release, arrived.promise, finished.promise),
    () => reply(),
  ];
  const parent = new ScriptedProvider(
    script.map((step) => (q) => {
      capture(q);
      return step(q);
    }),
  );
  try {
    await runAgent(ctx, parent, 'fixture', [], author, tools, undefined, {
      bootstrap: ['book_apply_changes', 'book_generate_chapter', 'start_task'],
      continueWindows: true,
      taskHandoff: tasks.handoff,
    });
  } finally {
    release();
    await tasks.close();
  }
  assert.deepEqual(trace.rejected, []);
  const events = (name: string) => trace.rows.filter((r) => r.event === name);
  const started = events('tool.started').find((r) => r.fields.tool === 'book_generate_chapter')!;
  const decision = wires.get(String(started.fields.spanId))!;
  const generation = events('chapter.generation.started')[0];
  const written = await workspace.readDocument(bookId, chapter);
  assert.equal(written.body.trim(), prose);
  assert.equal(
    events('workspace.document.committed').filter((r) => r.fields.callId === started.fields.callId)
      .length,
    1,
  );
  assert(wires.get(String(generation.fields.spanId))!.index > decision.index);
  if (optionalMissing) {
    const clue = await workspace.readDocument(bookId, { type: 'clue', id: 'letter' });
    assert.deepEqual(clue.fields.subjectIds, ['tower']);
    assert(JSON.stringify(decision.request.history).includes(clue.revision));
  }
  const before = trace.rows.slice(0, decision.index);
  const endedBefore = ids.filter((id) =>
    before.some((x) => x.event === 'task.finished' && x.fields.taskId === id),
  );
  const delivered = ids.filter(
    (id) =>
      before.some(
        (x) =>
          x.event === 'task.summary_dispatch' &&
          x.fields.taskId === id &&
          x.fields.delivery === 'terminal',
      ) && before.some((x) => x.event === 'task.finding_dispatch' && x.fields.taskId === id),
  );
  const card = await workspace.readDocument(bookId, { type: 'subject', id: 'tower' });
  assert.equal(
    events('workspace.document.committed').filter((x) => x.fields.docType === 'subject').length,
    1,
  );
  const sawSave = decision.request.history.some(
    (x) =>
      x.role === 'tool' &&
      x.id === 'save' &&
      JSON.stringify(x.result.value ?? null).includes(card.revision),
  );
  return { ended: endedBefore.length, delivered: delivered.length, sawSave };
}

test(
  'two pending investigations and a same-response save are visible even if the draft commits',
  { timeout: 10000 },
  async (t) => {
    const atDecision = await scenario(t, (_ids, _release, arrived) => [
      async () => {
        await arrived;
        return reply(save, draft);
      },
    ]);
    assert.deepEqual(atDecision, { ended: 0, delivered: 0, sawSave: false });
  },
);

const waitAll = (ids: string[]) =>
  call('wait', 'wait_tasks', { taskIds: ids, until: 'settled', waitMs: 5000 });

test(
  'terminal corrections arriving during a parent decision cannot inform its same-response draft',
  { timeout: 10000 },
  async (t) => {
    const atDecision = await scenario(t, (ids, release, arrived, finished) => [
      () => reply(save),
      async (q) => {
        await arrived;
        const before = JSON.stringify(q.history);
        release();
        await finished;
        assert.equal(JSON.stringify(q.history), before);
        return reply(waitAll(ids), draft);
      },
    ]);
    assert.deepEqual(atDecision, { ended: 0, delivered: 0, sawSave: true });
  },
);

test(
  'the draft decision can follow the last dispatched evidence and matching item receipt',
  { timeout: 10000 },
  async (t) => {
    const atDecision = await scenario(t, (ids, release, arrived) => [
      async (q) => {
        await arrived;
        assert.match(JSON.stringify(q.history), /全部规划调查/u);
        release();
        return reply(waitAll(ids));
      },
      (q) => {
        assert.ok(JSON.stringify(q.history).includes(fact));
        return reply(save);
      },
      () => reply(draft),
    ]);
    assert.deepEqual(atDecision, { ended: 2, delivered: 2, sawSave: true });
  },
);

test(
  'an optional unresolved point does not erase a saved card; repair only the missing link before drafting',
  { timeout: 10000 },
  async (t) => {
    const clue = {
      type: 'clue',
      id: 'letter',
      action: 'create',
      fields: { title: '错信', subjectIds: ['tower'] },
      body: '误送。',
    };
    const state = await scenario(
      t,
      (ids, release, arrived) => [
        async () => {
          await arrived;
          release();
          return reply(waitAll(ids));
        },
        (q) => {
          const wait = lastTool(q).value as { tasks: { status: string }[] };
          assert.deepEqual(
            wait.tasks.map((x) => x.status),
            ['completed', 'partial'],
          );
          return reply(
            call('save', 'book_apply_changes', {
              operations: [JSON.parse(save.args).operations[0], { ...clue, fields: {} }],
            }),
          );
        },
        (q) => {
          const result = lastTool(q);
          assert.equal(result.reason, 'partial_write');
          const batch = result.value as { results: { status: string; revision?: string }[] };
          assert.deepEqual(
            batch.results.map((x) => x.status),
            ['committed', 'failed'],
          );
          return reply(
            call('repair', 'book_apply_changes', {
              operations: [
                {
                  type: 'subject',
                  id: 'tower',
                  action: 'fill',
                  revision: batch.results[0].revision,
                  body: 'not a replacement',
                },
                clue,
              ],
            }),
          );
        },
        (q) => {
          const batch = lastTool(q).value as {
            results: { status: string }[];
            committed: { id: string }[];
          };
          assert.deepEqual(
            batch.results.map((x) => x.status),
            ['unchanged', 'committed'],
          );
          assert.deepEqual(
            batch.committed.map((x) => x.id),
            ['letter'],
          );
          return reply(draft);
        },
      ],
      true,
    );
    assert.deepEqual(state, { ended: 2, delivered: 1, sawSave: true });
  },
);
