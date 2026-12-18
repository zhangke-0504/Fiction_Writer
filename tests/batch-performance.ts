// Offline benchmark. Run explicitly with node --expose-gc --import tsx tests/batch-performance.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';
import { recallBookMemory } from '../electron/agent/book-memory.js';
import { bookSearchTool } from '../electron/agent/book-read-tools.js';
import { bookSearchSources, type BookSearchPage } from '../electron/agent/tool-context.js';
import { renderDocument } from '../electron/documents.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';

const root = await mkdtemp(join(tmpdir(), 'fw-batch-'));
const probe = new ReadProbe();
class TimedWorkspace extends WorkspaceService {
  override updateBookMemory<T>(
    bookId: string,
    edit: (source?: string) => { value: T; replacement?: string },
    options?: Parameters<WorkspaceService['updateBookMemory']>[2],
  ) {
    const waitForIndex = probe.timer('batch.sidecar.waitAndRead');
    return super.updateBookMemory(
      bookId,
      (source) => {
        waitForIndex();
        const finish = probe.timer('batch.sidecar.process');
        try {
          return edit(source);
        } finally {
          finish();
        }
      },
      options,
    );
  }
}
const concurrency = Number(process.argv[4] ?? 4);
const workspace = new TimedWorkspace({ libraryRoot: root, probe, batch: { concurrency } });
const n = Number(process.argv[2] ?? 100);
const chars = Number(process.argv[3] ?? 5000);
const round = (value: number) => Math.round(value * 10) / 10;
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
const ref = (i: number) => ({ type: 'chapter' as const, id: 'ch-' + i });
const memory = () => process.memoryUsage().rss / 1024 / 1024;

async function fixture() {
  const { id } = await workspace.createBook({ title: '测试', summary: '合成样本' });
  for (let i = 1; i <= n; i++) {
    const block =
      '潮汐来过。' + '云层散开。'.repeat(62) + (i % 4 ? '银簪失踪。' : '灯光熄灭。') + '\r\n\r\n';
    const body = block.repeat(Math.ceil(chars / block.length)).slice(0, chars);
    await writeFile(
      join(workspace.bookRoot(id), 'chapters', ref(i).id + '.md'),
      renderDocument(ref(i), { title: '第' + i + '章', order: i }, body),
    );
  }
  return id;
}
const signal = new AbortController().signal;
const search = async (bookId: string, args: object, cancel = signal) => {
  const page = (await bookSearchTool(workspace, bookId).execute(args, {
    session: { bookId, cwd: root },
    signal: cancel,
  })) as BookSearchPage;
  return digest([page, page[bookSearchSources]]);
};
const recall = async (bookId: string, cancel = signal) =>
  digest(
    await recallBookMemory(workspace, bookId, {
      query: '银簪潮汐',
      chapterId: ref(n).id,
      signal: cancel,
    }),
  );
async function sample(name: string, id: string, work: () => Promise<unknown>, foreground = false) {
  global.gc?.();
  const before = probe.inspect();
  const loop = monitorEventLoopDelay({ resolution: 2 });
  const startRss = memory();
  let peak = startRss;
  let running = true;
  const sampler = setInterval(() => {
    peak = Math.max(peak, memory());
  }, 10);
  const waits: number[] = [];
  const lateness: number[] = [];
  const observe = async () => {
    let due = performance.now();
    while (running && foreground) {
      const start = performance.now();
      lateness.push(Math.max(0, start - due));
      await workspace.readDocument(id, ref(1), signal, true);
      waits.push(performance.now() - start);
      due = performance.now() + 12;
      await wait(12);
    }
  };
  loop.enable();
  await wait(5);
  const start = performance.now();
  const observer = observe();
  const result = await work();
  running = false;
  const elapsed = performance.now() - start;
  const current = probe.inspect();
  await observer;
  await wait(5);
  clearInterval(sampler);
  loop.disable();
  const counts = Object.fromEntries(
    Object.entries(current)
      .filter(
        ([key]) =>
          key.startsWith('batch.') ||
          key.startsWith('ms:batch.') ||
          key.endsWith(':full') ||
          key.endsWith(':bytes'),
      )
      .map(([key, count]) => [
        key,
        round(key.endsWith('.peak') || key.endsWith('.cacheBytes') ? count : count - (before[key] ?? 0)),
      ])
      .filter(([, value]) => value),
  );
  console.log(
    JSON.stringify({
      name,
      result,
      ms: round(elapsed),
      eventLoopMax: round(loop.max / 1e6),
      foreground: waits.length,
      foregroundMax: round(Math.max(0, ...waits)),
      lateMax: round(Math.max(0, ...lateness)),
      startRss: round(startRss),
      peakRss: round(peak),
      counts,
    }),
  );
  return result;
}

try {
  await workspace.init();
  const a = await fixture();
  const b = await fixture();
  console.log(JSON.stringify({ n, chars, node: process.version, concurrency }));
  const args = { queries: ['银簪', '潮汐'], scope: { from: 1, to: n } };
  const legacy = { query: '银簪', type: 'chapter', offset: 20 };
  const legacyDigest = await sample('legacy', a, () => search(a, legacy));
  assert.equal(await sample('legacy-repeat', a, () => search(a, legacy)), legacyDigest);
  const expanded = await sample('expanded', a, () => search(a, args));
  assert.equal(await sample('expanded-repeat', a, () => search(a, args)), expanded);
  const deep = await sample('deep', a, () => search(a, { ...args, offset: n * 4 }));
  const recalled = await sample('memory', a, () => recall(a));
  assert.equal(await sample('memory-repeat', a, () => recall(a)), recalled);
  const mixed = await sample(
    'mixed',
    a,
    () =>
      Promise.all([
        search(a, { ...args, offset: n * 4 }),
        recall(b),
        workspace.readDiagnostics(b, signal).then((value) => value.diagnostics.length),
      ]),
    true,
  );
  assert.deepEqual(mixed, [deep, recalled, 0]);
  workspace.discardIndex();
  const miss = () => search(a, { query: '未出现的暗号', type: 'chapter' });
  const absent = await sample('empty', a, miss);
  assert.equal(await sample('empty-repeat', a, miss), absent);
  for (const [kind, run] of [
    ['search', (cancel: AbortSignal) => search(a, args, cancel)],
    ['memory', (cancel: AbortSignal) => recall(b, cancel)],
  ] as const) {
    workspace.discardIndex();
    const ctrl = new AbortController();
    const start = performance.now();
    const pending = run(ctrl.signal);
    await wait(10);
    const stop = performance.now();
    const mark = probe.inspect();
    ctrl.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    const end = performance.now();
    await wait(10);
    const after = probe.inspect();
    console.log(
      JSON.stringify({
        name: 'cancel-' + kind,
        untilStop: round(stop - start),
        afterStop: round(end - stop),
        extraReads: (after['io:other:full'] ?? 0) - (mark['io:other:full'] ?? 0),
      }),
    );
  }
  global.gc?.();
  console.log(JSON.stringify({ name: 'released', rss: round(memory()) }));
} finally {
  await rm(root, { recursive: true, force: true });
}
