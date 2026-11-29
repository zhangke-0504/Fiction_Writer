import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ActiveContext } from '../electron/agent/active-context.js';
import { tokens } from '../electron/agent/context-budget.js';
import type { RunContext } from '../electron/agent/runs.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import type { TaskWaitResult } from '../electron/agent/task-result.js';
import {
  projectReadResult,
  readResultBudget,
  type ArtifactPage,
} from '../electron/agent/tool-context.js';
import { WritingArtifacts, type WritingArtifactRef } from '../electron/agent/writing-artifacts.js';

test('private artifacts remain pageable on reopen and are scoped to the book and Session', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-writing-artifacts-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new WritingArtifacts(root);
  const ctx: RunContext = {
    id: randomUUID(),
    session: { id: randomUUID(), bookId: 'harbor', label: 'fixture', cwd: root, updated: '' },
    signal: new AbortController().signal,
    text() {},
    async line() {},
    preview() {},
    progress() {},
    async saveNovelTask() {},
  };
  const text = '🌊渡口的船还在。\n'.repeat(1_000);
  const ref = await store.save(ctx.session, text, ctx.signal);
  assert.equal(ref.length, text.length);
  assert.ok(ref.preview.length <= 160);
  const { execute, name } = new WritingArtifacts(root).tool();
  const first = (await execute({ artifactId: ref.artifactId, limit: 4096 }, ctx)) as ArtifactPage;
  assert.ok(first.nextOffset! > 0);
  assert.ok(tokens(JSON.stringify(first.text)) <= readResultBudget.single);

  const projected = projectReadResult(name, { ok: true, value: first }, 50)!;
  const reduced = projected.value as ArtifactPage;
  assert.match(reduced.text, /^🌊渡口/u);
  assert.equal(reduced.nextOffset, reduced.text.length);
  assert.equal(reduced.text, text.slice(...reduced.range));
  assert.ok(projected.cost <= 50);
  const active = new ActiveContext('fixture', '', [], '补写指定章节', []);
  const call = { id: 'read-artifact', name, args: JSON.stringify({ artifactId: ref.artifactId }) };
  active.append(
    { role: 'assistant', text: '', calls: [call] },
    [{ id: call.id, role: 'tool', result: { ok: true, value: first } }],
    [],
  );
  const wire = active.fit(4_000);
  assert.equal(wire.history.find((row) => row.role === 'assistant')?.calls[0].id, call.id);
  assert.equal(wire.history.find((row) => row.role === 'tool')?.id, call.id);

  let complete = first.text;
  let next = first.nextOffset;
  while (next !== null) {
    const page = (await execute({ artifactId: ref.artifactId, offset: next }, ctx)) as ArtifactPage;
    assert.equal(page.range[0], next);
    complete += page.text;
    next = page.nextOffset;
  }
  assert.equal(complete, text);
  for (const session of [
    { ...ctx.session, id: randomUUID() },
    { ...ctx.session, bookId: 'another-book' },
  ])
    assert.deepEqual(await execute(ref, { ...ctx, session }), {
      artifactId: ref.artifactId,
      pageState: 'unavailable',
    });
  await store.removeSession(ctx.session.id);
  assert.deepEqual(await execute(ref, ctx), { artifactId: ref.artifactId, pageState: 'unavailable' });

  const summary = '有效的候选摘要'.repeat(120);
  const delegation = createTaskTools(
    ctx,
    {
      effort: 'low',
      async turn(req) {
        req.onDispatch?.(req.spanId!);
        return {
          role: 'assistant',
          text: '',
          calls: [
            {
              id: 'report',
              name: 'task_report',
              args: JSON.stringify({ status: 'completed', summary, references: [], unresolved: [] }),
            },
          ],
        };
      },
    },
    [],
    undefined,
    (run, text) => store.save(run.session, text, run.signal),
  );
  t.after(delegation.close);
  const [start, wait] = delegation.tools;
  const taskIds = await Promise.all(
    ['第一份', '第二份'].map(async (brief) => {
      const result = (await start.execute({ brief, deliverable: '续写资料' }, ctx)) as {
        taskId: string;
      };
      return result.taskId;
    }),
  );
  const normal = (await wait.execute({ taskIds }, ctx)) as TaskWaitResult & {
    artifact?: WritingArtifactRef;
  };
  assert.equal(normal.artifact, undefined);
  let retained: typeof normal | undefined;
  for (let count = 0; count < 3 && !retained?.artifact; count++)
    retained = (await wait.execute({ taskIds, retainForWriting: true }, ctx)) as typeof normal;
  assert.ok(retained?.artifact);
  assert.match(retained.artifact.preview, /有效的候选摘要/u);
  assert.ok(retained.tasks.every(({ report, delivery }) => !report && delivery === 'deferred'));
});
