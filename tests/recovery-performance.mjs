// Build each checkout first, then run the same script from that checkout's root.
// The Worker uses a local message port and synthetic files. No renderer or model is started.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = await mkdtemp(join(tmpdir(), 'fw-recovery-'));
const library = join(root, 'library');
const state = join(root, 'state');
const source = (file) => pathToFileURL(join(process.cwd(), 'dist-electron', 'electron', file)).href;
const elapsed = (at) => Math.round((performance.now() - at) * 100) / 100;
const bookId = 'book';
const folder = join(library, bookId);
const sessions = join(state, 'sessions');
const counts = {};
const reference = process.env.FW_RECOVERY_REFERENCE;

async function startup() {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'book.md'), '---\ntitle: 作品\n---\n简介');
  await writeFile(join(folder, 'outline.md'), '');
  await mkdir(sessions, { recursive: true });
  let bytes = 0;
  for (let i = 0; i < 100; i++) {
    const session = {
      id: randomUUID(),
      label: '合成历史',
      bookId,
      cwd: '.',
      updated: '2026-01-01T00:00:00Z',
    };
    const contents = Array.from({ length: 1000 }, (_, index) =>
      JSON.stringify({
        session,
        line: { role: index % 2 ? 'assistant' : 'user', text: '正文'.repeat(64) },
      }),
    ).join('\n');
    await writeFile(join(sessions, session.id + '.jsonl'), contents);
    bytes += Buffer.byteLength(contents);
  }
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'electron')
        return { url: 'data:text/javascript,export const net={}', shortCircuit: true };
      return next(specifier, context);
    },
  });
  process.argv.splice(2, Infinity, library, state, root, 'test', join(process.cwd(), 'skills'));
  process.env.FW_E2E_READ_PROBE = '1';
  const waiting = new Map();
  let send,
    id = 0;
  process.parentPort = {
    on(_, cb) {
      send = cb;
    },
    postMessage(data) {
      if (data.diagnostic?.event === 'worker.ready') counts.ready = elapsed(start);
      if (data.id) waiting.get(data.id)(data);
    },
  };
  async function request(method) {
    const ticket = ++id;
    const reply = await new Promise((resolve) => {
      waiting.set(ticket, resolve);
      send({ data: { id: ticket, method } });
    });
    waiting.delete(ticket);
    assert.equal(reply.error, undefined);
    return reply.result;
  }
  const start = performance.now();
  await import(source('worker.js'));
  counts.modules = elapsed(start);
  const list = await request('library.list');
  counts.list = elapsed(start);
  assert.deepEqual(
    list.books.map(({ id }) => id),
    [bookId],
  );
  await request('ping');
  const metrics = await request('test.readProbe');
  await request('shutdown');
  console.log(
    JSON.stringify({
      bytes,
      ...counts,
      phases: Object.fromEntries(
        Object.entries(metrics).filter(([key]) => key.startsWith('ms:startup')),
      ),
    }),
  );
}

async function review(documents, blocks) {
  const { EditReviewStore } = await import(source('edit-review.js'));
  const { WorkspaceService } = await import(source('workspace.js'));
  const { ReadProbe } = await import(source('read-probe.js'));
  const probe = new ReadProbe();
  const store = new EditReviewStore(state, undefined, undefined, probe);
  const workspace = new WorkspaceService({ libraryRoot: library, review: store });
  await workspace.init();
  await store.init();
  const { id } = await workspace.createBook({ title: '审阅', summary: '简介' });
  const run = { bookId: id, sessionId: randomUUID(), runId: randomUUID() };
  const body = (i, word) =>
    Array.from(
      { length: blocks / documents },
      (_, j) => word + i + '-' + j + '。\n段落' + i + '-' + j + '。\n',
    ).join('');
  const docs = Array.from({ length: documents }, (_, i) => ({
    type: 'chapter',
    id: 'c' + i,
    fields: { title: '章节' + i, order: i + 1 },
    body: body(i, '甲'),
    expect: null,
  }));
  assert.equal((await workspace.writeChanges(id, docs)).error, undefined);
  const next = await Promise.all(
    docs.map(async (doc, i) => ({
      ...doc,
      body: body(i, '乙'),
      expect: (await workspace.readDocument(id, doc)).revision,
    })),
  );
  const original = workspace.readSavedDocument.bind(workspace);
  let peak = 0,
    active = 0;
  workspace.readSavedDocument = async (...args) => {
    peak = Math.max(peak, ++active);
    try {
      return await original(...args);
    } finally {
      active--;
    }
  };
  // Count exact UTF-8 bytes at the snapshot serialization point on both builds.
  const writes = {};
  let phase;
  const stringify = JSON.stringify;
  JSON.stringify = (value, ...args) => {
    const before = performance.now();
    const text = stringify(value, ...args);
    if (phase && value?.run?.runId === run.runId && value.commits) {
      const m = (writes[phase] ??= { count: 0, bytes: 0, serialize: 0, ms: 0 });
      m.count++;
      m.bytes += Buffer.byteLength(text);
      m.serialize += performance.now() - before;
    }
    return text;
  };
  for (const name of ['prepare', 'confirm', 'finish', 'writeSnapshot']) {
    const original = store[name].bind(store);
    store[name] = async (...args) => {
      const previous = phase;
      if (name !== 'writeSnapshot') phase = name;
      const at = performance.now();
      try {
        return await original(...args);
      } finally {
        if (name === 'writeSnapshot' && writes[phase]) writes[phase].ms += performance.now() - at;
        phase = previous;
      }
    };
  }
  const report = await workspace.writeChanges(id, next, undefined, [], undefined, false, undefined, {
    origin: { ...run, callId: randomUUID() },
  });
  assert.equal(report.error, undefined);
  const firstTime = performance.now();
  const first = await store.detail(run, workspace);
  const cold = elapsed(firstTime);
  assert.equal(first.pending, blocks);
  const times = [];
  for (let i = 0; i < 30; i++) {
    const at = performance.now();
    const again = await store.detail(run, workspace);
    times.push(elapsed(at));
    assert.deepEqual(again, first);
  }
  times.sort((a, b) => a - b);
  const metrics = probe.inspect();
  const detailPeak = peak;
  if (documents > 1 && process.env.FW_RECOVERY_WIDTHS === '1') {
    // Interleave the same warm reads, changing only the scheduler in this disposable fixture.
    const { ReviewReads } = await import(source('review-reads.js'));
    const widths = [4, 8, 12];
    const samples = new Map(widths.map((width) => [width, []]));
    const normal = store.reads;
    for (let i = 0; i < 30; i++) {
      for (let j = 0; j < widths.length; j++) {
        const width = widths[(i + j) % widths.length];
        store.reads = new ReviewReads(probe, width);
        const start = performance.now();
        const result = await store.detail(run, workspace);
        samples.get(width).push(elapsed(start));
        assert.deepEqual(result, first);
      }
    }
    store.reads = normal;
    for (const [width, values] of samples) {
      values.sort((a, b) => a - b);
      console.log(JSON.stringify({ width, median: values[14], p95: values[28], max: values[29] }));
    }
  }
  for (const action of ['keep', 'undo']) {
    const current = await store.detail(run, workspace);
    phase = action;
    const decision = await store.decide(
      {
        ...run,
        action,
        reviewVersion: current.reviewVersion,
        unitId: current.documents[0].hunks[0].unitId,
      },
      workspace,
    );
    phase = undefined;
    assert.equal(decision.outcomes[0].status, action === 'keep' ? 'kept' : 'undone');
  }
  JSON.stringify = stringify;
  const restarted = new EditReviewStore(state);
  const recovery = performance.now();
  await restarted.init();
  await restarted.recover(workspace);
  const recovered = elapsed(recovery);
  const after = await restarted.detail(run, workspace);
  assert.equal(after.pending, blocks - 2);
  if (reference) {
    const snapshot = join(state, 'edit-review', run.runId + '.json');
    const before = await readFile(snapshot);
    const old = await import(
      pathToFileURL(join(reference, 'dist-electron', 'electron', 'edit-review.js')).href
    );
    const fallback = new old.EditReviewStore(state);
    await fallback.init();
    await fallback.recover(workspace);
    // The new renderer also checks live member revisions. These do not belong to the saved format.
    const { memberRevisions: _, ...existingFields } = after;
    assert.deepEqual(await fallback.detail(run, workspace), existingFields);
    assert.deepEqual(await readFile(snapshot), before);
  }
  await restarted.removeSession(run.sessionId);
  console.log(
    JSON.stringify({
      documents,
      blocks,
      peak: detailPeak,
      cold,
      median: times[14],
      p95: times[28],
      max: times[29],
      recovered,
      writes,
      metrics,
      fallback: !!reference,
    }),
  );
}

try {
  await startup();
  await review(1, 100);
  await review(20, 500);
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
