import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { ModelCatalog, RuntimeView } from '../../shared/contracts.js';
import type { EditReviewSnapshot } from '../../shared/edit-review.js';
import { chapterCheckpoints } from '../../electron/agent/chapter-checkpoint.js';
import type { ToolReceipt } from '../../electron/agent/tool-receipts.js';
import { book, chapter, chapterFile, hash, paths, prose, seedBook, session } from './fixtures.js';
import {
  differences,
  identities,
  trace,
  type Metrics,
  type Scenario,
  type Trace,
} from './observations.js';

type Diagnostic = {
  event: string;
  fields: {
    spanId?: string;
    originalSpanId?: string;
    runId?: string;
    callId?: string;
    headersMs?: number;
    firstPayloadMs?: number;
    lane?: string;
    recovery?: string;
  };
};
function host(root: string, observe: (message: Diagnostic) => void, replaced: () => void) {
  const child = fork(
    join(import.meta.dirname, 'worker-host.ts'),
    [join(root, 'library'), join(root, 'state'), root, 'test', join(process.cwd(), 'skills')],
    {
      execArgv: [],
      env: { ...process.env, FW_E2E_READ_PROBE: '1' },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'advanced',
    },
  );
  const exit = once(child, 'exit'),
    ready = Promise.withResolvers<void>();
  let ticket = 0;
  const pending = new Map<number, ReturnType<typeof Promise.withResolvers<unknown>>>();
  child.on(
    'message',
    (
      data: Diagnostic & {
        id?: number;
        result?: unknown;
        error?: unknown;
        ready?: boolean;
        replacement?: boolean;
      },
    ) => {
      if (data.ready) return ready.resolve();
      if (data.replacement) return replaced();
      if (data.event) return observe(data);
      if (!data.id) return;
      const row = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) row?.reject(Error('rpc'));
      else row?.resolve(data.result);
    },
  );
  child.once('exit', () => {
    ready.reject(Error('startup'));
    for (const deferred of pending.values()) deferred.reject(Error('exit'));
  });
  async function rpc<T = unknown>(method: string, args: object = {}): Promise<T> {
    await ready.promise;
    const id = ++ticket,
      deferred = Promise.withResolvers<unknown>();
    pending.set(id, deferred);
    child.send({ id, method, args });
    return deferred.promise as Promise<T>;
  }
  return {
    rpc,
    async close(crash = false) {
      if (crash) {
        child.send({ id: ++ticket, method: 'test.crash', args: {} });
        assert.equal((await exit)[0], 23);
      } else {
        await rpc('shutdown');
        child.disconnect();
        assert.equal((await exit)[0], 0);
      }
    },
    kill() {
      if (child.exitCode === null) child.kill();
    },
  };
}
async function until(condition: () => Promise<boolean>) {
  const deadline = performance.now() + 30_000;
  while (!(await condition())) {
    if (performance.now() > deadline) throw Error('condition');
    await wait(10);
  }
}
const target = chapter(36);
const text = prose(36),
  rewrite = '船工掉转船头，离开了水闸。';
const manual = chapterFile(36, '作者自行改成了渡口。');
async function trial(root: string, action: string, log: Trace, metrics: Metrics) {
  const crash = action !== 'normal';
  const sessions = join(root, 'state', 'sessions'),
    history = join(sessions, session + '.jsonl');
  const file = join(root, 'library', book, 'chapters', 'ch-36.md');
  const input = await seedBook(join(root, 'library'), 36, (i) => (i === 36 ? '' : prose(i)));
  await mkdir(sessions, { recursive: true });
  await writeFile(
    history,
    JSON.stringify({
      session: { id: session, bookId: book, cwd: '.', label: '恢复', updated: '2026-01-01T00:00:00Z' },
    }) + '\n',
  );
  const receipts = async () =>
    (await readFile(history, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        const record = JSON.parse(line) as { toolReceipt?: ToolReceipt };
        return record.toolReceipt ? [record.toolReceipt] : [];
      });
  const drafts = chapterCheckpoints(sessions, session, book, new AbortController().signal);
  const alias = identities();
  let writes = 0,
    posts = 0,
    dispatches = 0,
    draftsSent = 0,
    stage = 0,
    reopened = false,
    retry = false,
    failed = false;
  let revision = '',
    start = 0;
  let replayBody: Buffer | undefined;
  const elapsed = () => performance.now() - start;
  const server = createServer(async (req, res) => {
    try {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part);
      const bytes = Buffer.concat(parts);
      const wire = JSON.parse(bytes.toString()) as {
        tools?: { function: { name: string } }[];
        messages: { role: string; tool_call_id?: string }[];
      };
      const names = wire.tools?.map((t) => t.function.name) ?? [];
      posts++;
      log.request.push({ action, reopened, wire });
      let delta: object,
        reason = 'stop';
      if (!names.length) {
        draftsSent++;
        delta = { content: reopened ? rewrite : text };
      } else {
        log.capability.push({ action, names });
        for (const name of [
          'book_generate_chapter',
          'book_patch_chapter',
          'book_get_context',
          'book_search_text',
          'start_task',
        ])
          assert.ok(names.includes(name));
        const id = reopened ? 'follow' : 'original';
        if (stage++ === 0) {
          const args =
            reopened && action === 'rewrite'
              ? { chapterId: target.id, mode: 'replace', revision }
              : { chapterId: target.id, mode: 'draft', ...(reopened && { resume: true }) };
          delta = {
            tool_calls: [
              {
                index: 0,
                id,
                function: { name: 'book_generate_chapter', arguments: JSON.stringify(args) },
              },
            ],
          };
          reason = 'tool_calls';
        } else {
          assert.ok(wire.messages.some((m) => m.role === 'tool' && m.tool_call_id === id));
          // Drop the first post-commit request before headers, not the tool itself.
          if (!crash && !retry) {
            retry = true;
            replayBody = bytes;
            req.socket.destroy();
            return;
          }
          if (replayBody) assert.ok(replayBody.equals(bytes));
          delta = { content: '核对结束。' };
        }
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`,
      );
    } catch {
      failed = true;
      res.writeHead(500);
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  function launch() {
    return host(
      root,
      ({ event, fields }) => {
        const { spanId, originalSpanId, runId, callId, headersMs, firstPayloadMs, ...data } = fields;
        if (event === 'model.budget_dispatched') {
          dispatches++;
          metrics[action + '.dispatchMs'] ??= elapsed();
        }
        if (event === 'chapter.preview') metrics[action + '.previewMs'] ??= elapsed();
        if (data.lane === 'draft' && headersMs !== undefined)
          metrics[action + '.headersMs'] ??= headersMs;
        if (data.lane === 'draft' && firstPayloadMs !== undefined)
          metrics[action + '.payloadMs'] ??= firstPayloadMs;
        log.execution.push({
          action,
          event,
          ...data,
          span: alias('span', spanId),
          original: alias('span', originalSpanId),
          run: alias('run', runId),
          call: alias('call', callId),
        });
      },
      () => {
        writes++;
        metrics[action + '.commitMs'] ??= elapsed();
        log.replacement.push({ action, reopened, writes });
      },
    );
  }
  let worker = launch();
  const status = async () =>
    (await worker.rpc<RuntimeView>('runtime.snapshot')).sessions.find(
      (row) => row.session.id === session,
    )?.run;
  const review = async () => {
    const snapshot = await worker.rpc<EditReviewSnapshot>('review.snapshot', {
      bookId: book,
      sessionId: session,
    });
    // A prepared but unconfirmed review is intentionally incomplete on recovery.
    assert.equal(!!snapshot.unavailable, crash);
    return snapshot.runs.map(({ runId, sessionId, bookId, pending, pendingDocuments }) => {
      assert.equal(bookId, book);
      assert.equal(sessionId, session);
      return { run: alias('run', runId), pending, pendingDocuments };
    });
  };
  try {
    const catalog = await worker.rpc<ModelCatalog>('profiles.save', {
      name: 'local',
      protocol: 'chat',
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      cipher: 'synthetic',
      models: [{ model: 'fixture' }],
    });
    const connection = catalog.profiles[0],
      model = { profileId: connection.id, modelEntryId: connection.models[0].id };
    await worker.rpc('profiles.activate', { id: connection.id });
    if (crash) await worker.rpc('test.readProbe', { hold: 'afterReplace' });
    const begin = async (prompt: string) => {
      stage = 0;
      start = performance.now();
      return (await worker.rpc<{ runId: string }>('session.start', { id: session, model, prompt }))
        .runId;
    };
    const firstRun = await begin('写第36章，船工过闸。');
    if (crash) {
      await until(async () => {
        const stats = await worker.rpc<Record<string, number>>('test.readProbe');
        if (stats['paused:afterReplace'] === 1) return true;
        assert.equal((await status())?.status, 'running');
        return false;
      });
    } else {
      await until(async () => (await status())?.status !== 'running');
      assert.equal((await status())?.status, 'completed');
      assert.ok(retry && stage === 3);
    }
    const saved = await readFile(file, 'utf8');
    revision = hash(saved);
    assert.ok(saved.endsWith(text));
    assert.equal(writes, 1);
    assert.equal(draftsSent, 1);
    const original = await receipts();
    if (crash) {
      assert.equal(original.length, 0);
      const checkpoint = await drafts.load(target.id, 'draft');
      assert.equal(checkpoint?.publish?.revision, revision);
      assert.equal(checkpoint?.runId, firstRun);
    } else {
      assert.equal(original.length, 1);
      assert.equal(original[0].commits[0].revision, revision);
      assert.equal(await drafts.load(target.id, 'draft'), undefined);
    }
    await worker.close(crash);
    const before = posts;
    if (action === 'external') await writeFile(file, manual);
    reopened = true;
    worker = launch();
    await worker.rpc('ping');
    const previous = await status();
    assert.equal(previous?.id, firstRun);
    assert.equal(previous?.status, crash ? 'interrupted' : 'completed');
    const restored = await review();
    assert.equal(restored.length, 1);
    assert.equal(restored[0].run, alias('run', firstRun));
    assert.equal(restored[0].pending > 0, !crash);
    assert.deepEqual(await receipts(), original);
    assert.equal(posts, before);
    assert.equal(dispatches, before);
    assert.equal(writes, 1);
    log.result.push({ action, restored, revision, status: previous.status });
    if (crash && action !== 'reopen') {
      const follow = await begin(
        action === 'rewrite' ? '把第36章重写为离开水闸。' : '继续上次第36章的任务。',
      );
      assert.notEqual(follow, firstRun);
      await until(async () => (await status())?.status !== 'running');
      assert.equal((await status())?.status, 'completed');
      const rows = await receipts();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].runId, follow);
      assert.equal(rows[0].outcome, action === 'external' ? 'failed' : 'ok');
      assert.equal(rows[0].commitCount, Number(action === 'rewrite'));
      if (action === 'external') assert.equal(rows[0].reason, 'conflict');
      if (action === 'rewrite') assert.equal(rows[0].commits[0].revision, hash(await readFile(file)));
    }
    const final = await readFile(file, 'utf8');
    if (action === 'rewrite') assert.ok(final.endsWith(rewrite) && hash(final) !== revision);
    else assert.equal(final, action === 'external' ? manual : saved);
    for (const { runId, ...receipt } of await receipts())
      log.receipt.push({ action, run: alias('run', runId), receipt });
    log.result.push({ action, final, review: await review() });
    await worker.close();
    assert.equal(failed, false);
    assert.equal(writes, action === 'rewrite' ? 2 : 1);
    assert.equal(draftsSent, writes);
    assert.equal(posts, dispatches);
    metrics[action + '.dispatch'] = dispatches;
    metrics[action + '.writes'] = writes;
    metrics[action + '.draft'] = draftsSent;
    return input;
  } finally {
    worker.kill();
    server.closeAllConnections();
    server.close();
  }
}
export const recovery: Scenario = async (root) => {
  const log = trace(),
    metrics: Metrics = {},
    inputs: string[] = [];
  for (const action of paths.recover) inputs.push(await trial(join(root, action), action, log, metrics));
  const altered = structuredClone(log);
  altered.request.shift();
  altered.replacement.push(altered.replacement[1]);
  altered.execution.push({ event: 'model.budget_dispatched', action: 'reopen' });
  assert.deepEqual(
    differences(log, altered).map((row) => row.layer),
    ['request', 'execution', 'replacement'],
  );
  return { trace: log, metrics, input: hash(JSON.stringify(inputs)) };
};
