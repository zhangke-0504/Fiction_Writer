import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AigcDetectionError } from '../electron/agent/aigc-scoring.js';
import {
  aigcScoreFingerprint,
  aigcTool,
  aigcToolName,
  type AigcResult,
} from '../electron/agent/aigc-tool.js';
import { ToolFailure } from '../electron/agent/local-tool.js';
import { runAgent } from '../electron/agent/loop.js';
import type { AssistantTurn } from '../electron/agent/model.js';
import { RunManager } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { Journal } from '../electron/journal.js';
import type { Manuscript } from '../shared/contracts.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const chapter = (order: number, body = `Synthetic prose ${order}`): Manuscript => ({
  type: 'chapter',
  id: `chapter-${order}`,
  fields: { title: `Chapter ${order}`, order },
  body,
  revision: 'deadbeef',
});
const documents = Array.from({ length: 105 }, (_, i) => chapter(i + 1, i === 5 ? '   ' : undefined));
const workspace = { readIndexed: async () => ({ documents, diagnostics: [] }) };
const actualScore = (n: number) => n % 101;
const scriptedScorer = async (body: string) => actualScore(Number(body.split(' ').at(-1)));

const reply = (text: string, name?: string, args?: object): AssistantTurn => ({
  role: 'assistant',
  text,
  calls: name ? [{ id: `call_${name}`, name, args: JSON.stringify(args) }] : [],
});

test('aigc detector discovers as read-only and sends selected and whole-book scores to the Agent final', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-aigc-tool-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const trace = collectDiagnostics();
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}), trace.report);
  await runs.init();
  const tool = aigcTool(workspace, 'aigc-book', async () => ({ mode: 'local', score: scriptedScorer }));
  const all = documents.map(({ fields }) => fields.order!).filter((order) => order !== 6);

  for (const { prompt, args, wanted, empty } of [
    {
      prompt: '帮我看看第3章的AI率',
      args: { scope: 'range', first: 3, last: 3 },
      wanted: [3],
      empty: 0,
    },
    {
      prompt: '帮我查第5章和第2章的AI率',
      args: { scope: 'chapters', chapterIds: ['chapter-5', 'chapter-2'] },
      wanted: [2, 5],
      empty: 0,
    },
    { prompt: '查第5-7章的AI率', args: { scope: 'range', first: 5, last: 7 }, wanted: [5, 7], empty: 1 },
    { prompt: '整本书的AI率，每章列出', args: { scope: 'wholeBook' }, wanted: all, empty: 1 },
  ]) {
    const session = await runs.create({ cwd: root, bookId: 'aigc-book' }, 'Detection fixture');
    const scores = wanted.map((order): [number, number] => [order, actualScore(order)]);
    const final =
      scores.map(([order, score]) => `第${order}章 ${score}%`).join('\n') + `\n空章 ${empty}`;
    const provider = new ScriptedProvider([
      ({ tools }) => {
        assert.equal(
          tools.some(({ name }) => name === aigcToolName),
          false,
        );
        return reply('', 'tool_search', { query: '小说章节AI率' });
      },
      ({ history, tools }) => {
        const result = history.at(-1);
        assert.ok(result?.role === 'tool' && result.result.ok);
        assert.match(JSON.stringify(result.result.value), /"id":"aigc_text_detector".*"access":"read"/);
        assert.ok(tools.some(({ name }) => name === aigcToolName));
        return reply('', aigcToolName, args);
      },
      ({ history, onText }) => {
        const result = history.at(-1);
        assert.ok(result?.role === 'tool' && result.result.ok);
        const value = result.result.value as AigcResult;
        assert.deepEqual(value.scores, scores);
        assert.equal(value.emptyChapters, empty);
        assert.equal(value.remaining, 0);
        assert.doesNotMatch(JSON.stringify(value), /Synthetic prose/);
        onText(final);
        return reply(final);
      },
    ]);

    runs.start(session.id, prompt, async (ctx) => {
      await runAgent(ctx, provider, '', [], prompt, [tool], undefined, { bootstrap: [] });
    });
    await runs.wait(session.id);
    const view = runs.get(session.id);
    assert.equal(view.run?.status, 'completed', view.run?.error);
    assert.equal(view.messages.at(-1)?.text, final);
    const sent = trace.rows.findLast(({ event }) => event === 'aigc.result_dispatched');
    assert.equal(sent?.fields.fingerprint, aigcScoreFingerprint(scores));
  }
  assert.deepEqual(trace.rejected, []);
});

test('network exhaustion preserves completed chapters and counts chapters left unscored', async () => {
  let attempts = 0;
  const tool = aigcTool(workspace, 'aigc-book', async () => ({
    mode: 'api',
    score: async (body) => {
      if (++attempts === 2) throw new AigcDetectionError('network', 'API 因网络原因不可用');
      return scriptedScorer(body);
    },
  }));
  await assert.rejects(
    tool.execute(
      { scope: 'range', first: 1, last: 6 },
      {
        session: { cwd: '.', bookId: 'aigc-book' },
        signal: new AbortController().signal,
      },
    ),
    (error: unknown) => {
      assert.ok(error instanceof ToolFailure);
      assert.equal(error.diagnosticReason, 'network');
      assert.deepEqual(error.value, {
        mode: 'api',
        scores: [[1, 1]],
        emptyChapters: 1,
        emptyChapterNumbers: [6],
        failedChapter: 2,
        remaining: 3,
      });
      return true;
    },
  );
  assert.equal(attempts, 2);
});
