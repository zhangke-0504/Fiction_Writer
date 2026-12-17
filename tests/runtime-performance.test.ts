import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Journal } from '../electron/journal.js';
import { RunManager } from '../electron/agent/runs.js';
import type { RuntimeProjection, RuntimeQuery, RuntimeView } from '../shared/contracts.js';
import type { ProjectedRuntime } from '../shared/runtime-projection.js';

// This fixture also runs from an unmodified pre-projection checkout.
const measure = process.env.FW_RUNTIME_MEASURE === '1';
const oldText = '沉舟侧畔千帆过，病树前头万木春。'.repeat(4);
const piece = '风从山口吹来。';
const chunkCount = measure ? 30 : 5;
const interval = measure ? 24 : 0;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function metrics() {
  return {
    ms: 0,
    pulls: 0,
    snapshots: 0,
    superseded: 0,
    pushes: 0,
    bytes: 0,
    oldBytes: 0,
    clones: 0,
    clonedOldBytes: 0,
    cloneMs: 0,
  };
}

for (const sessions of [1, 10, 100]) {
  for (const lines of measure ? [24, 2000] : [3, 24]) {
    test(`runtime traffic for ${sessions} sessions with ${lines} confirmed messages each`, async (t) => {
      const root = await mkdtemp(join(tmpdir(), 'runtime-matrix-'));
      t.after(() => rm(root, { recursive: true, force: true }));
      const bookId = randomUUID(),
        chapterId = randomUUID(),
        sessionId = randomUUID();
      await mkdir(join(root, 'sessions'));
      for (let i = 0; i < sessions; i++) {
        const id = i ? randomUUID() : sessionId;
        const session = { bookId, id, label: '合成', cwd: root, updated: '2026-12-17' };
        const record = JSON.stringify({ session, line: { role: 'assistant', text: oldText } });
        await writeFile(join(root, 'sessions', id + '.jsonl'), (record + '\n').repeat(lines));
      }
      const first = metrics(),
        select = metrics(),
        startRun = metrics(),
        steady = metrics(),
        hidden = metrics(),
        recovery = metrics();
      let phase = first;
      const journal = new Journal(() => phase.pushes++);
      const runs = new RunManager(root, journal);
      const started = performance.now();
      await runs.init();
      const historyMs = performance.now() - started;
      const projection =
        typeof runs.project === 'function' ? await import('../shared/runtime-projection.js') : undefined;
      const book: RuntimeQuery = { bookId, chapterId, scope: 'book', protocol: 1 };
      const panel: RuntimeQuery = { bookId, scope: 'panel', protocol: 1 };
      const selected: RuntimeQuery = { ...panel, sessionId };
      const views = new Map<RuntimeQuery, ProjectedRuntime>();
      const clonePerRound: number[] = [];
      const historical = (value: unknown) => {
        if (!Array.isArray(value)) return 0;
        let count = 0;
        for (const row of value) {
          if (row.messages?.[0]?.text === oldText) count += lines;
          if (row.operation?.message?.line.text === oldText) count++;
        }
        return count * Buffer.byteLength(oldText);
      };
      const clone = globalThis.structuredClone;
      const read = (query: RuntimeQuery, reset = false) => {
        const previous = reset ? undefined : views.get(query);
        phase.pulls++;
        let result: RuntimeView | RuntimeProjection;
        // Scope the probe to this synchronous read. Mock call histories would retain whole snapshots.
        globalThis.structuredClone = (value, options) => {
          const before = performance.now();
          const copy = clone(value, options);
          phase.cloneMs += performance.now() - before;
          phase.clones++;
          phase.clonedOldBytes += historical(value);
          return copy;
        };
        try {
          if (projection) result = runs.project({ ...query, base: previous?.version });
          else {
            phase.snapshots++;
            result = runs.snapshot(bookId);
          }
        } finally {
          globalThis.structuredClone = clone;
        }
        phase.bytes += bytes(result);
        phase.oldBytes += historical(result.sessions ?? (result as RuntimeProjection).changes);
        if (result.cursor < journal.cursor) phase.superseded++;
        if (projection) {
          const current = projection.mergeRuntime(previous, result as RuntimeProjection);
          assert.ok(current);
          views.set(query, current);
          return current.sessions;
        }
        return (result as RuntimeView).sessions;
      };
      const pull = (query: RuntimeQuery, reset = false) => {
        const before = performance.now();
        const rows = read(query, reset);
        phase.ms += performance.now() - before;
        return rows;
      };
      assert.equal(pull(panel).length, sessions);
      if (projection) pull(book);
      phase = select;
      assert.equal(pull(selected).find((s) => s.session.id === sessionId)?.messages.length, lines);
      let dispatched = 0;
      phase = startRun;
      runs.start(sessionId, '合成测试', async (ctx) => {
        dispatched++;
        await ctx.line({ role: 'tool', text: '合成工具开始' });
        await ctx.line({ role: 'tool', text: '合成工具结束' });
        pull(selected);
        if (projection) pull(book);
        phase = steady;
        const start = performance.now();
        for (let i = 1; i <= chunkCount; i++) {
          if (interval) await delay(interval);
          const before = steady.cloneMs;
          ctx.text(piece);
          ctx.progress({ step: 'chapterHumanization', done: i, total: chunkCount });
          ctx.preview({ bookId, chapterId, content: piece.repeat(i), base: 'fixed' });
          const row = read(selected).find((s) => s.session.id === sessionId);
          assert.equal(row?.streaming, piece.repeat(i));
          assert.equal(row?.run?.progress?.done, i);
          const visible = projection ? read(book)[0] : row;
          assert.equal(visible?.run?.preview?.content, piece.repeat(i));
          clonePerRound.push(steady.cloneMs - before);
        }
        steady.ms = performance.now() - start;
        phase = hidden;
        ctx.text(piece);
        ctx.preview({ bookId, chapterId, content: piece.repeat(chunkCount + 1), base: 'fixed' });
        assert.equal(
          pull(book).find((s) => s.session.id === sessionId)?.run?.preview?.content,
          piece.repeat(chunkCount + 1),
        );
        await ctx.line({ role: 'assistant', text: piece.repeat(chunkCount + 1) });
      });
      await runs.wait(sessionId);
      phase = recovery;
      const final = pull(selected, true).find((row) => row.session.id === sessionId);
      assert.ok(final);
      assert.equal(final.run?.status, 'completed', final.run?.error ?? 'expected completed run');
      assert.equal(final.messages.length, lines + 4);
      assert.equal(final.messages.at(-1)?.text, piece.repeat(chunkCount + 1));
      assert.equal(dispatched, 1);
      if (projection) {
        for (const group of [first, startRun, steady, hidden]) {
          assert.equal(group.snapshots, 0);
          assert.equal(group.oldBytes, 0);
          assert.equal(group.clonedOldBytes, 0);
        }
        assert.equal(select.oldBytes, lines * Buffer.byteLength(oldText));
        assert.equal(recovery.oldBytes, select.oldBytes);
        assert.equal(steady.pulls, 2 * chunkCount);
        assert.equal(steady.pushes, 3 * chunkCount);
      }
      if (measure) {
        clonePerRound.sort((a, b) => a - b);
        const percentile = (p: number) => clonePerRound[Math.ceil(p * clonePerRound.length) - 1];
        t.diagnostic(
          JSON.stringify({
            sessions,
            lines,
            historyMs,
            first,
            select,
            startRun,
            steady,
            hidden,
            recovery,
            pushesPerSecond: (1000 * steady.pushes) / steady.ms,
            pullsPerSecond: (1000 * steady.pulls) / steady.ms,
            cloneMsPerRound: {
              count: clonePerRound.length,
              p50: percentile(0.5),
              p95: percentile(0.95),
              max: percentile(1),
            },
          }),
        );
      }
    });
  }
}
