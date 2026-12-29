import assert from 'node:assert/strict';
import { mkdtempDisposable, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import {
  chapterSessionProbe,
  sessionProbeFile,
  sessionSendLimit,
} from '../electron/chapter-session-probe.js';
import type { RunContext } from '../electron/agent/runs.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import type { WorkspaceService } from '../electron/workspace.js';

test('whole-book probe stops after persisting a matching first chapter, not a catalog or failed draft', async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-stop-'));
  const events: string[] = [];
  const probe = chapterSessionProbe('B', tmp.path, async () => {
    events.push('stop');
  });
  assert.equal(probe.provider.policy, 'headers');
  const ctx = {
    session: { bookId: 'novel' },
    recordTool: async () => {
      events.push('receipt');
    },
  } as unknown as RunContext;
  const workspace = {
    readSavedDocument: async () => {
      events.push('read');
      return { fields: { order: 1 }, revision: 'saved', body: 'private prose' };
    },
  } as unknown as WorkspaceService;
  probe.attach(ctx, workspace);
  const receipt: ToolReceipt = {
    runId: 'run',
    round: 1,
    callRef: 'call',
    tool: 'book_apply_changes',
    outcome: 'ok',
    commitCount: 1,
    commits: [{ id: 'c1', type: 'chapter', operation: 'write', revision: 'saved' }],
  };
  await ctx.recordTool!(receipt);
  await ctx.recordTool!({
    ...receipt,
    tool: 'book_generate_chapter',
    outcome: 'timeout',
    commitCount: 0,
    commits: [],
  });
  assert.deepEqual(events, ['receipt', 'receipt']);
  await ctx.recordTool!({ ...receipt, tool: 'book_generate_chapter' });
  assert.deepEqual(events, ['receipt', 'receipt', 'receipt', 'read', 'stop']);
  const saved = JSON.parse(await readFile(join(tmp.path, sessionProbeFile), 'utf8'));
  assert.deepEqual(saved, { reason: 'chapter', sends: 0 });
});

test('whole session cap covers every lane, keeps the last usage and never stores request data', async (t) => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-limit-'));
  const network = t.mock.method(globalThis, 'fetch', async () => new Response());
  const stop = t.mock.fn(async () => {});
  const trial = chapterSessionProbe('A', tmp.path, stop);
  assert.equal(trial.provider.policy, 'baseline');
  for (let i = 0; i < sessionSendLimit; i++)
    await trial.provider.send!('fixture-url', { body: 'private text' }, 's' + i);
  trial.provider.onUsage!('s0', 12);
  trial.provider.onUsage!('s0', 18);
  assert.throws(() => trial.provider.send!('fixture-url', {}, 'blocked'));
  trial.flush();
  const raw = await readFile(join(tmp.path, sessionProbeFile), 'utf8');
  assert.doesNotMatch(raw, /private text|fixture-url|blocked/);
  assert.equal(raw.match(/"usage"/g)?.length, 1);
  assert.match(raw, /"usage":18/);
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(network.mock.callCount(), sessionSendLimit);
});

test('ten chapter cutoff counts distinct written orders, not retries, repeated receipts or empty entries', async (t) => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), 'fw-ten-'));
  const stopped = t.mock.fn(async () => {});
  const probe = chapterSessionProbe('B', tmp.path, stopped, 10);
  const ctx = { session: { bookId: 'novel' }, recordTool: async () => {} } as unknown as RunContext;
  const workspace = {
    readSavedDocument: async (_book: string, { id }: { id: string }) => ({
      fields: { order: Number(id.slice(1)) },
      revision: 'v' + id,
      body: 'fixture prose',
    }),
  } as unknown as WorkspaceService;
  probe.attach(ctx, workspace);
  for (const order of [1, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10]) {
    assert.equal(stopped.mock.callCount(), 0);
    const id = 'c' + order,
      revision = 'v' + id;
    ctx.diagnostic!('workspace.document.committed', {
      lane: 'draft',
      docType: 'chapter',
      callId: 'dispatch' + order,
      documentRef: 'chapter/' + id,
      revision,
    });
    await ctx.recordTool!({
      runId: 'run',
      round: order,
      callRef: 'ref' + order,
      tool: 'book_generate_chapter',
      outcome: 'ok',
      commitCount: 1,
      commits: [{ type: 'chapter', id, revision, operation: 'write' }],
    });
  }
  assert.equal(stopped.mock.callCount(), 1);
  const events = (await readFile(join(tmp.path, sessionProbeFile), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(events.at(-1).reason, 'chapter');
  assert.deepEqual(events.at(-2), { order: 10, callId: 'dispatch10', callRef: 'ref10' });
  assert.ok(!JSON.stringify(events).includes('fixture prose'));
});
