import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bookChapterTools } from '../../electron/agent/book-chapter-tools.js';
import { bookReadTools } from '../../electron/agent/book-read-tools.js';
import { bookApplyChangesTool } from '../../electron/agent/book-write-tools.js';
import { runAgent } from '../../electron/agent/loop.js';
import type { AssistantTurn, ModelRequest, ToolCall } from '../../electron/agent/model.js';
import { RunManager } from '../../electron/agent/runs.js';
import { Gate, ScriptedProvider } from '../../electron/agent/scripted.js';
import { SkillCatalog } from '../../electron/agent/skills.js';
import { createTaskTools } from '../../electron/agent/task-tools.js';
import { callRef, type ToolReceipt } from '../../electron/agent/tool-receipts.js';
import { Journal } from '../../electron/journal.js';
import { ReadProbe } from '../../electron/read-probe.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { book, chapter, hash, opening, passage, paths, prompt, prose, seedBook } from './fixtures.js';
import { identities, trace, type Scenario, type Trial } from './observations.js';

const call = (id: string, name: string, args: object): ToolCall => ({
  id,
  name,
  args: JSON.stringify(args),
});
const read = (id: string, index: number, offset: number, length: number) =>
  call(id, 'book_get_context', { type: 'chapter', documentId: chapter(index).id, offset, length });
const answer = (text: string, ...calls: ToolCall[]): AssistantTurn => ({
  role: 'assistant',
  text,
  calls,
});
const reveal = '船工就是失踪的守灯人';
const payoff = { queries: ['铜铃'], scope: { from: 100, to: 100 } };
type Route = 'payoff' | 'direct' | 'investigate' | 'material' | 'window' | 'chapters';

function script(route: Route, revision: string, n: number): ToolCall[] {
  const patch = call('patch', 'book_patch_chapter', {
    chapterId: chapter(1).id,
    revision,
    blocks: [{ from: 2, to: 2, replacement: '银铃响了。' }],
  });
  switch (route) {
    case 'direct':
      return [patch];
    case 'investigate':
      return [
        read('read', 1, 0, 40),
        call('search', 'book_search_text', { queries: ['铜铃', '潮汐'], scope: { from: 1, to: 2 } }),
        ...Array.from({ length: 21 }, (_, i) => read(`neighbor-${i}`, 2, i * 32, 64)),
        read('reread', 1, 0, 40),
        read('expand', 1, 0, 160),
        patch,
      ];
    case 'payoff':
      return [
        read('first', 1, 0, 40),
        call('later', 'book_search_text', payoff),
        call('continue', 'book_search_text', { ...payoff, offset: 8 }),
        call('wider', 'book_search_text', { queries: ['铜铃'], scope: { from: 1, to: 100 } }),
        read('verify', 100, 0, 40),
        read('again', 1, 0, 160),
        call('rewrite', 'book_generate_chapter', {
          chapterId: chapter(1).id,
          mode: 'replace',
          revision,
        }),
      ];
    case 'material':
      return [
        call('discover', 'tool_search', { query: 'book_patch_asset' }),
        call('start', 'start_task', { brief: '查找第二章中潮汐的原文', deliverable: '返回原文位置' }),
        call('save', 'book_apply_changes', {
          operations: [
            {
              type: 'subject',
              id: 'pilot',
              action: 'create',
              fields: { name: '船工', kind: 'character' },
              body: '掌舵人。',
            },
          ],
        }),
      ];
    case 'window':
      return [...Array.from({ length: 199 }, (_, i) => read(`page-${i}`, 2, i * 10, 50)), patch];
    case 'chapters':
      return Array.from({ length: n }, (_, i) =>
        call(`draft-${i + 1}`, 'book_generate_chapter', {
          chapterId: chapter(i + 1).id,
          mode: 'draft',
          direction: '写船过闸。',
        }),
      );
  }
}

export async function replay(root: string, route: Route, n = 3, check = true): Promise<Trial> {
  const libraryRoot = join(root, 'library');
  const drafting = route === 'chapters';
  const inspectPayoff = route === 'payoff';
  const author = inspectPayoff
    ? '当前选中第一章，核查第一百章的铜铃回收，重新写第一章，不提前揭示真相。'
    : drafting
      ? '依次起草各章的过闸情节。'
      : route === 'material'
        ? '调查潮汐，先保存船工资料，未完成可以说明。'
        : prompt;
  const log = trace(),
    alias = identities();
  let start = 0,
    main = 0,
    draft = 0,
    windows = 0,
    compactions = 0,
    handed = 0,
    previewMs: number | undefined,
    commitMs: number | undefined;
  let taskId: string | undefined,
    childStarted = false,
    childDone = false;
  const probe = new (class extends ReadProbe {
    override pause(point: string, signal?: AbortSignal) {
      if (point === 'afterReplace') {
        commitMs ??= performance.now() - start;
        log.replacement.push({ main, draft });
      }
      return super.pause(point, signal);
    }
  })();
  const ws = new WorkspaceService({ libraryRoot, probe: check ? probe : undefined });
  await ws.init();
  const base = await seedBook(libraryRoot, inspectPayoff ? 100 : drafting ? n : 2, (i) =>
    drafting
      ? ''
      : i === 1
        ? opening
        : !inspectPayoff
          ? passage(i, 3000)
          : i === 100
            ? ('铜铃。' + reveal + '。\n\n' + '潮'.repeat(420) + '\n\n').repeat(12)
            : '',
  );
  const initial = await ws.readDocument(book, chapter(1));
  const scriptCalls = script(route, initial.revision, n);
  const input = hash(JSON.stringify([base, author, scriptCalls]));
  const received: ToolReceipt[] = [];
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}));
  await runs.init();
  const session = await runs.create({ cwd: ws.bookRoot(book), bookId: book }, '合成会话');
  const skills = new SkillCatalog('skills');
  const ready = Promise.withResolvers<void>();
  const gate = new Gate();
  const model = new ScriptedProvider(
    scriptCalls
      .map((row) => async (req: ModelRequest) => {
        if (row.id === 'save') {
          await ready.promise;
          assert.ok(
            childStarted && !childDone && req.tools.some((tool) => tool.name === 'book_patch_asset'),
          );
        }
        return answer('', row);
      })
      .concat([async () => answer(route === 'material' ? '已保存船工资料，调查尚未完成。' : '完成。')]),
  );
  const reply = model.turn.bind(model);
  const childModel = new ScriptedProvider([
    async (req) => {
      childStarted = true;
      ready.resolve();
      try {
        await gate.wait(req.signal);
        return answer('');
      } finally {
        childDone = true;
      }
    },
  ]);
  const writer = new ScriptedProvider(
    Array.from({ length: n }, (_, i) => (req: ModelRequest) => {
      const text = prose(i + 1);
      req.onText(text);
      return answer(text);
    }),
  );
  model.turn = async (req) => {
    const child = req.tools.some((t) => t.name === 'task_report');
    const writing = req.tools.length === 0;
    if (writing) draft++;
    else if (!child) main++;
    const lane = child ? 'task' : writing ? 'draft' : 'main';
    const handoff = req.onDispatch;
    const observed: ModelRequest = {
      ...req,
      onDispatch: (span) => {
        handed++;
        if (check) {
          const history = structuredClone(req.history);
          for (const turn of history) {
            if (turn.role !== 'tool' || turn.id !== 'start' || !turn.result.ok) continue;
            const value = turn.result.value as { taskId: string };
            assert.ok(taskId && value.taskId === taskId);
            value.taskId = alias('task', value.taskId)!;
          }
          log.capability.push({
            lane,
            tools: structuredClone(req.tools),
            effort: model.effort,
            budget: req.budgetPurpose,
            output: req.outputTarget,
          });
          log.request.push({ lane, span: alias('span', span), system: req.system, history });
        }
        handoff?.(span);
      },
    };
    if (child) return childModel.turn(observed);
    if (inspectPayoff && writing) {
      assert.ok(!JSON.stringify([req.system, req.history]).includes(reveal));
    }
    if (writing) return writer.turn(observed);
    if (inspectPayoff && main >= 3 && main <= 7) {
      const last = req.history.at(-1);
      assert.ok(last?.role === 'tool' && last.result.ok);
      const page = last.result.value as {
        nextOffset?: number;
        offset?: number;
        search?: { scanned: number };
        document?: { revision: string };
      };
      if (main === 3) assert.equal(page.nextOffset, 8);
      if (main === 4) assert.equal(page.offset, 8);
      if (main === 5) assert.equal(page.search?.scanned, 100);
      if (main === 6) assert.ok(JSON.stringify(page).includes(reveal));
      if (main === 7) assert.equal(page.document?.revision, initial.revision);
    }
    if (main === 1) assert.ok(req.tools.some((t) => t.name === 'book_patch_chapter'));
    if (route === 'investigate' && (main === 25 || main === 26)) {
      const prior = req.history.at(-1);
      assert.ok(compactions > 0 && prior?.role === 'tool' && prior.result.ok);
      const page = prior.result.value as {
        range: number[];
        document: { revision: string; body?: string; numberedBody?: string };
      };
      assert.deepEqual(page.range, [0, main === 25 ? 40 : 160]);
      assert.equal(page.document.revision, initial.revision);
      assert.ok((page.document.body ?? page.document.numberedBody)?.includes('铜铃'));
    }
    if (route === 'window' && main === 201) {
      assert.equal(windows, 2);
      assert.ok(req.history.some((t) => t.role === 'user' && t.text.includes(author)));
      assert.ok(req.history.some((t) => t.role === 'tool' && t.id === 'patch' && t.result.ok));
    }
    if (route === 'material' && main === 4)
      assert.ok(childStarted && !childDone && received.at(-1)?.commitCount === 1);
    return reply(observed);
  };
  let failure: unknown;
  start = performance.now();
  const run = runs.start(
    session.id,
    author,
    async (ctx) => {
      const tasks =
        route === 'material' ? createTaskTools(ctx, model, bookReadTools(ws, book)) : undefined;
      try {
        await runAgent(
          {
            ...ctx,
            preview(value) {
              if (value?.content) previewMs ??= performance.now() - start;
              ctx.preview(value);
            },
            async recordTool(row) {
              await ctx.recordTool!(row);
              received.push(row);
            },
          },
          model,
          drafting || route === 'material'
            ? '离线对照。'
            : `当前第一章修订：${initial.revision}，目标为第 2 段。`,
          [],
          author,
          [
            ...bookReadTools(ws, book),
            bookApplyChangesTool(ws, book),
            ...bookChapterTools(ws, book, model, skills, author),
            ...(tasks?.tools ?? []),
          ],
          undefined,
          {
            bootstrap: [
              'book_get_context',
              'book_search_text',
              'book_patch_chapter',
              'book_apply_changes',
              'book_generate_chapter',
              'start_task',
            ],
            continueWindows: true,
            taskHandoff: tasks?.handoff,
          },
        );
      } catch (error) {
        failure = error;
        throw error;
      } finally {
        await tasks?.close();
      }
    },
    'high',
    (event, f) => {
      if (event === 'task.accepted' && typeof f?.taskId === 'string') taskId = f.taskId;
      if (event === 'loop.window.started' && f?.lane === 'agent') windows++;
      if (event === 'context.compacted') compactions++;
      if (
        check &&
        [
          'tool.started',
          'tool.result_sent',
          'tool.result_omitted',
          'loop.window.started',
          'task.accepted',
        ].includes(event)
      ) {
        log.execution.push({
          event,
          run: alias('run', f?.runId as string),
          call: alias('call', f?.callId as string),
          task: alias('task', f?.taskId as string),
          span: alias('span', f?.spanId as string),
          tool: f?.tool,
          turn: f?.turn,
          window: f?.window,
          delivery: f?.delivery,
        });
      }
    },
  );
  await runs.wait(session.id);
  const ms = performance.now() - start;
  if (failure) throw failure;
  assert.equal(runs.get(session.id).run?.status, 'completed');
  assert.equal(main, scriptCalls.length + 1);
  assert.equal(draft, drafting ? n : Number(inspectPayoff));
  assert.equal(handed, main + draft + Number(route === 'material'));
  if (check) assert.equal(log.replacement.length, drafting ? n : 1);
  assert.equal(received.length, scriptCalls.length);
  for (const [i, row] of received.entries()) {
    assert.equal(row.runId, run.runId);
    assert.equal(row.callRef, callRef(scriptCalls[i].id));
    assert.equal(row.outcome, 'ok');
    if (check) log.receipt.push({ ...row, runId: alias('run', row.runId) });
  }
  const commits = received.flatMap((r) => r.commits);
  assert.equal(commits.length, drafting ? n : 1);
  for (const [i, commit] of commits.entries()) {
    const material = route === 'material';
    assert.equal(commit.id, material ? 'pilot' : chapter(i + 1).id);
    const bytes = await readFile(
      join(ws.bookRoot(book), material ? 'subjects' : 'chapters', commit.id + '.md'),
    );
    assert.equal(hash(bytes), commit.revision);
    const saved = await ws.readDocument(book, commit);
    assert.equal(
      saved.body,
      material ? '掌舵人。' : drafting || inspectPayoff ? prose(i + 1) : opening.replace('铜铃', '银铃'),
    );
    if (!material) assert.equal(saved.fields.order, i + 1);
    log.result.push(bytes);
  }
  return {
    input,
    trace: log,
    metrics: {
      ms,
      main,
      draft,
      windows,
      compactions,
      handoffs: handed,
      receipts: received.length,
      writes: commits.length,
      peakRss: process.resourceUsage().maxRSS * 1024,
      ...(previewMs !== undefined && { previewMs }),
      ...(commitMs !== undefined && { commitMs }),
    },
  };
}
export const choices: Scenario = async (root, check) => {
  const combined: Trial = { input: hash(JSON.stringify(paths)), metrics: {}, trace: trace() };
  for (const route of ['direct', 'investigate', 'payoff', 'material'] as const) {
    const trial = await replay(join(root, route), route, 3, check);
    combined.input = hash(combined.input + trial.input);
    for (const [key, value] of Object.entries(trial.metrics))
      combined.metrics[`${route}.${key}`] = value;
    for (const layer of Object.keys(trial.trace) as (keyof typeof trial.trace)[])
      combined.trace[layer].push({ route, rows: trial.trace[layer] });
  }
  return combined;
};
export const chapters: Scenario = (root, check, size) => replay(root, 'chapters', size ? 20 : 3, check);
export const windowRun: Scenario = (root, check) => replay(root, 'window', 3, check);
