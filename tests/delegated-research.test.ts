import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FileTools } from '../electron/agent/files.js';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import { inputEstimate } from '../electron/agent/context-budget.js';
import { runAgent } from '../electron/agent/loop.js';
import type { ModelProvider } from '../electron/agent/model.js';
import type { RunContext } from '../electron/agent/runs.js';
import { RunTasks } from '../electron/agent/run-tasks.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { fitTaskUpdates } from '../electron/agent/task-context.js';
import { taskReadTools } from '../electron/agent/task-read-tools.js';
import { TaskResearch } from '../electron/agent/task-research.js';
import type { TaskReport, TaskStatus } from '../electron/agent/task-result.js';
import { createTaskTools } from '../electron/agent/task-tools.js';
import { WorkspaceService } from '../electron/workspace.js';
import { diagnosticScope, type DiagnosticFields } from '../shared/diagnostics.js';

const call = (id: string, name: string, args: object) => ({ id, name, args: JSON.stringify(args) });
const reply = (...calls: ReturnType<typeof call>[]) => ({ role: 'assistant' as const, text: '', calls });
const report = (summary: string): TaskReport => ({ summary, references: [], unresolved: [] });
const chapter = { type: 'chapter', id: 'first' } as const;
const revision = 'a'.repeat(64);
const fixtureResponse = (url: string, body: string) => {
  const response = new Response(body, { headers: { 'content-type': 'text/plain' } });
  Object.defineProperty(response, 'url', { value: url });
  return response;
};

test('only an accepted finding with new actual read coverage counts as child research progress', () => {
  const research = new TaskResearch();
  const ref = { ...chapter, revision, range: [0, 5] as [number, number] };
  const finding = { ...report('found original evidence'), references: [ref] };
  assert.equal(research.observeReport(finding), false);
  research.observeRead({
    tool: 'book_search_text',
    result: { ok: true, value: { matches: [{ ...ref, preview: 'abcde' }] } },
  });
  assert.equal(research.observeReport(finding), false);
  research.observeRead({
    tool: 'book_get_context',
    result: { ok: true, value: { document: { ...chapter, revision, body: 'abcde' }, range: ref.range } },
  });
  assert.equal(research.observeReport(finding), true);
  const overlap = { ...ref, range: [1, 5] as [number, number] };
  research.observeRead({
    tool: 'book_search_text',
    result: {
      ok: true,
      value: { matches: [{ ...overlap, excerpt: { range: overlap.range, text: 'bcde' } }] },
    },
  });
  assert.equal(research.observeReport({ ...report('a different query'), references: [overlap] }), false);
  assert.equal(
    research.observeReport({ ...finding, references: [{ ...ref, revision: 'b'.repeat(64) }] }),
    false,
  );
  assert.equal(research.count(), 1);

  const url = 'https://example.test/source';
  const value = {
    url,
    text: 'authoritative text',
    citation: '[Official](<https://example.test/source>)',
  };
  research.observeRead({ tool: 'web_search', result: { ok: true, value: { results: [value] } } });
  research.observeRead({
    tool: 'web_fetch',
    result: { ok: true, value: { ...value, text: undefined } },
  });
  assert.deepEqual(research.webReferences([url]), [{ kind: 'candidate', url }]);
  assert.equal(
    research.observeReport({ ...report('a link'), webSources: research.webReferences([url]) }),
    false,
  );
  research.observeRead({ tool: 'web_fetch', result: { ok: true, value } });
  const verified = research.webReferences([url + '#section']);
  assert.deepEqual(verified, [{ kind: 'read', url, citation: value.citation }]);
  assert.equal(research.observeReport({ ...report('uses the read page'), webSources: verified }), true);
  research.observeRead({
    tool: 'web_fetch',
    result: { ok: true, value: { ...value, text: 'same source' } },
  });
  assert.equal(research.observeReport({ ...report('repeated source'), webSources: verified }), false);
  assert.equal(research.count(), 2);
});

test('accepted progress wakes a targeted wait, projection does not acknowledge it, and detail stays pageable', async () => {
  const signal = new AbortController().signal;
  const release = Promise.withResolvers<void>();
  const events: string[] = [];
  const diagnostic = (event: string, f?: DiagnosticFields) => events.push(`${event}:${f?.delivery}`);
  const tasks = new RunTasks(
    signal,
    async (_, task) => {
      await task.report(report('progress is here'), 'progress', 'a private page');
      await release.promise;
      await task.report(report('progress is here'), 'progress');
      await task.report(report('complete result'), 'completed');
    },
    diagnostic,
    true,
  );
  try {
    const { taskId } = tasks.start({ brief: 'investigate', deliverable: 'evidence' });
    const waiting = await tasks.wait([taskId, randomUUID()], 3000);
    assert.equal(waiting.waitTimedOut, false);
    assert.equal(waiting.tasks[0].status, 'running');
    assert.equal(waiting.tasks[0].report?.summary, 'progress is here');
    assert.equal(waiting.tasks[1].status, 'unknown');
    const summary = tasks.pendingUpdates()[0];
    const request = {
      system: 'parent',
      history: [{ role: 'user' as const, text: 'author prompt' }],
      tools: [],
    };
    const floor = inputEstimate(request.system, request.history, request.tools);
    assert.deepEqual(fitTaskUpdates(request, 0, floor, [summary], [], 0).updates, []);
    assert.deepEqual(fitTaskUpdates(request, 0, floor + 2048, [summary], [summary], 0).updates, []);
    tasks.observeDispatch({ ...waiting, tasks: [{ ...summary, report: undefined }] }, diagnostic);
    assert.equal(tasks.pendingUpdates().length, 1);
    const fitted = fitTaskUpdates(request, 0, floor + 2048, [summary], [], 0);
    assert.match(JSON.stringify(fitted.history), /progress is here/u);
    assert.doesNotMatch(JSON.stringify(request.history), /progress is here/u);
    tasks.observeUpdates(fitted.updates, diagnostic, 'notice');
    tasks.observeUpdates(fitted.updates, diagnostic, 'notice');
    assert.equal(tasks.pendingUpdates().length, 0);
    release.resolve();
    const terminal = await tasks.wait([taskId], 3000);
    assert.equal(terminal.tasks[0].status, 'completed');
    assert.equal(terminal.tasks[0].update, 2);
    tasks.observeDispatch(terminal, diagnostic);
    assert.equal(events.filter((row) => row === 'task.summary_dispatch:progress').length, 1);
    assert.equal(events.filter((row) => row === 'task.summary_dispatch:terminal').length, 1);
    assert.ok(!events.includes('task.report_dispatch:full'));
    const page = await tasks.readReport(taskId, 0, 100, signal);
    assert.equal(page?.text, 'a private page');
    tasks.observeReportPageDispatch(page!, diagnostic);
    assert.ok(events.includes('task.report_dispatch:full'));
  } finally {
    release.resolve();
    await tasks.close();
  }
  assert.deepEqual(tasks.pendingUpdates(), []);
});

test('closing a parent joins a real in-flight web tool before clearing its task state', async () => {
  const controller = new AbortController();
  const entered = Promise.withResolvers<void>();
  let exited = false;
  const fetcher: typeof fetch = async (_url, request) => {
    const signal = request!.signal!;
    entered.resolve();
    try {
      return await new Promise<Response>((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    } finally {
      exited = true;
    }
  };
  const ws = new WorkspaceService({ libraryRoot: tmpdir() });
  const ctx = {
    id: randomUUID(),
    session: { id: randomUUID(), cwd: tmpdir(), bookId: 'book', label: 'Test', updated: '' },
    signal: controller.signal,
  };
  const tools = taskReadTools(ws, new FileTools(ws, tmpdir()), ctx.session, undefined, fetcher);
  const tasks = createTaskTools(
    ctx,
    {
      effort: 'default',
      async turn() {
        return reply(call('web', 'web_fetch', { url: 'https://example.test/public' }));
      },
    },
    tools,
  );
  try {
    await tasks.tools[0].execute(
      { brief: 'fetch a page', deliverable: 'the source' },
      ctx as RunContext,
    );
    await entered.promise;
  } finally {
    await tasks.close();
  }
  assert.equal(exited, true);
  assert.deepEqual(tasks.handoff?.pending(), []);
});

test(
  'main research overlaps two children, then uses a notified source and adds a task without copying private reads',
  { timeout: 6000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'fw-delegated-research-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const workspace = new WorkspaceService({ libraryRoot: root });
    const book = await workspace.createBook({ title: 'Fixture', summary: 'Research' });
    await workspace.writeChanges(book.id, [
      { ...chapter, expect: null, fields: { title: 'First', order: 66 }, body: 'The glove left Earth.' },
    ]);
    const saved = await workspace.readDocument(book.id, chapter);
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const ready = Promise.withResolvers<void>();
    const parentFetching = Promise.withResolvers<void>();
    const successor = Promise.withResolvers<void>();
    const controller = new AbortController();
    const events: { event: string; fields?: DiagnosticFields }[] = [];
    const ctx: RunContext = {
      id: randomUUID(),
      session: { id: randomUUID(), bookId: book.id, cwd: root, label: 'session', updated: '' },
      signal: controller.signal,
      diagnostic(event, fields) {
        events.push({ event, fields });
        if (event === 'task.summary_ready' && fields?.kind === 'progress') ready.resolve();
      },
      text() {},
      async line() {},
      progress() {},
      preview() {},
      saveNovelTask: async () => {},
      recordTool: async () => {},
    };
    const base = 'https://example.test';
    const final = base + '/official';
    const fetcher: typeof fetch = async (request) => {
      switch (new URL(String(request)).pathname) {
        case '/a':
          first.resolve();
          await Promise.all([parentFetching.promise, second.promise]);
          return fixtureResponse(final, 'PRIVATE_CHILD_READ');
        case '/b':
          second.resolve();
          await successor.promise;
          return fixtureResponse(base + '/b', 'PRIVATE_SIBLING_READ');
        default:
          parentFetching.resolve();
          await Promise.all([first.promise, second.promise, ready.promise]);
          return fixtureResponse(base + '/main', 'Main source');
      }
    };
    const reads = taskReadTools(
      workspace,
      new FileTools(workspace, root),
      ctx.session,
      undefined,
      fetcher,
    );
    const phases = new Map<string, number>();
    const finish = (id: string, summary: string, sources: string[] = [], status = 'completed') =>
      reply(
        call(id, 'task_report', {
          status,
          summary,
          references: [],
          unresolved: [],
          webSources: sources,
        }),
      );
    const provider: ModelProvider = {
      effort: 'default',
      async turn(request) {
        request.onDispatch?.(request.spanId!);
        const user = request.history.find((item) => item.role === 'user');
        const child = request.system.includes('只读子任务');
        const label = child && user?.role === 'user' ? JSON.parse(user.text).brief : 'parent';
        const phase = phases.get(label) ?? 0;
        phases.set(label, phase + 1);
        const wire = JSON.stringify(request.history);
        if (label === 'A') {
          if (!phase) return reply(call('child-a', 'web_fetch', { url: base + '/a' }));
          if (phase === 1) {
            assert.match(wire, /PRIVATE_CHILD_READ/u);
            return finish('progress-a', 'USEFUL_FINDING', [final, base + '/unread'], 'progress');
          }
          return finish('done-a', 'A complete', [final]);
        }
        if (label === 'B')
          return phase
            ? finish('done-b', 'B complete')
            : reply(call('child-b', 'web_fetch', { url: base + '/b' }));
        if (label === 'C') {
          assert.doesNotMatch(wire, /USEFUL_FINDING|PRIVATE_CHILD_READ/u);
          successor.resolve();
          return finish('done-c', 'C complete');
        }
        assert.doesNotMatch(wire, /PRIVATE_CHILD_READ|PRIVATE_SIBLING_READ/u);
        if (!phase) return reply(call('discover', 'tool_search', { query: 'start_task' }));
        if (phase === 1)
          return reply(
            ...['A', 'B'].map((brief) =>
              call('launch-' + brief, 'start_task', { brief, deliverable: 'find one source' }),
            ),
            call('main-web', 'web_fetch', { url: base + '/main' }),
          );
        if (phase === 2) {
          assert.match(wire, /USEFUL_FINDING|A complete/u);
          assert.match(wire, /example\.test\/official/u);
          assert.match(wire, /Main source/u);
          assert.equal(phases.get('B'), 1);
          return reply(
            call('launch-next', 'start_task', { brief: 'C', deliverable: 'next source' }),
            call('main-read', 'book_get_context', {
              type: 'chapter',
              documentId: saved.id,
              revision: saved.revision,
            }),
          );
        }
        assert.doesNotMatch(wire, /USEFUL_FINDING/u);
        if (phase === 3) {
          assert.match(wire, /The glove left Earth/u);
          return reply(
            call('patch', 'book_patch_chapter', {
              chapterId: saved.id,
              revision: saved.revision,
              blocks: [{ from: 1, to: 1, replacement: 'The glove stayed on Earth.' }],
            }),
          );
        }
        return reply();
      },
    };
    const tasks = createTaskTools(ctx, provider, reads);
    const stop = () => {
      controller.abort();
      for (const barrier of [first, second, ready, parentFetching, successor]) barrier.resolve();
    };
    t.signal.addEventListener('abort', stop, { once: true });
    try {
      await runAgent(
        ctx,
        provider,
        'main',
        [],
        'Find sources and correct one passage.',
        [
          ...reads,
          ...tasks.tools,
          ...bookChapterTools(workspace, book.id, provider, new SkillCatalog('skills'), ''),
        ],
        undefined,
        {
          bootstrap: ['web_fetch', 'book_get_context', 'book_patch_chapter'],
          taskHandoff: tasks.handoff,
        },
      );
      assert.equal(
        (await workspace.readDocument(book.id, chapter)).body.trim(),
        'The glove stayed on Earth.',
      );
      assert.equal(events.filter((row) => row.event === 'task.accepted').length, 3);
      assert.ok(
        events.some(
          (row) =>
            row.event === 'task.summary_dispatch' &&
            row.fields?.source === 'notice' &&
            !!row.fields?.spanId,
        ),
      );
      assert.ok(
        events.some(
          (row) => row.event === 'workspace.document.committed' && row.fields?.lane === 'agent',
        ),
      );
      assert.doesNotMatch(
        JSON.stringify(events),
        /USEFUL_FINDING|PRIVATE_CHILD_READ|example\.test|The glove/u,
      );
    } finally {
      stop();
      await tasks.close();
      t.signal.removeEventListener('abort', stop);
    }
  },
);
