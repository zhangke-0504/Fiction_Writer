import assert from 'node:assert/strict';
import { mkdtempDisposable, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { book, seedBook, passage } from './fixtures.js';
import { trace, type Case, type Scenario } from './observations.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { readBookContext } from '../../electron/agent/book-read-tools.js';

const smoke: Scenario = async (root) => {
  const input = await seedBook(root, 10, (i) => passage(i, 1000));
  const ws = new WorkspaceService({ libraryRoot: root });
  await ws.init();
  const start = performance.now();
  const { value } = await readBookContext(ws, book, { index: 'summary' }, new AbortController().signal);
  const ms = performance.now() - start;
  assert.ok('chapters' in value && value.chapters.withProse === 10);
  return { input, metrics: { ms }, trace: { ...trace(), result: [value] } };
};
async function run(name: Case, size: number, check: boolean) {
  const moduleFile = fileURLToPath(import.meta.resolve('../../electron/workspace.js'));
  assert.equal(
    await realpath(moduleFile),
    join(resolve(import.meta.dirname, '../..'), 'electron', 'workspace.js'),
  );
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-case-'));
  let execute: Scenario;
  switch (name) {
    case 'smoke':
      execute = smoke;
      break;
    case 'search':
    case 'summary':
    case 'recall':
    case 'snapshot':
      execute = (await import('./manuscript.js')).manuscript(name);
      break;
    case 'assembly':
      execute = (await import('./assembly.js')).assembly;
      break;
    case 'recovery':
      execute = (await import('./recovery.js')).recovery;
      break;
    case 'choices':
      execute = (await import('./harness.js')).choices;
      break;
    case 'chapters':
      execute = (await import('./harness.js')).chapters;
      break;
    case 'window':
      execute = (await import('./harness.js')).windowRun;
      break;
    default:
      throw Error('unknown scenario');
  }
  return await execute(temp.path, check, size);
}
const [, , name, size, mode] = process.argv;
try {
  const counters: Record<string, number> = {};
  const count = (key: string, n = 1) => {
    counters[key] = (counters[key] ?? 0) + n;
  };
  const sequence: Record<string, number> = {};
  let serializations = 0,
    bytes = 0;
  function begin(stage: string) {
    const key = stage + (sequence[stage] = (sequence[stage] ?? 0) + 1);
    const original = serializations,
      size = bytes,
      usage = process.cpuUsage(),
      start = performance.now();
    return () => {
      const ms = performance.now() - start,
        cpu = process.cpuUsage(usage);
      counters[key + '.ms'] = ms;
      counters[key + '.cpuMs'] = (cpu.user + cpu.system) / 1000;
      counters[key + '.rss'] = process.memoryUsage.rss();
      counters[key + '.serializations'] = serializations - original;
      counters[key + '.bytes'] = bytes - size;
    };
  }
  Object.assign(globalThis, {
    __fwCost: {
      count,
      start: begin,
      encode(group: string, ...args: Parameters<typeof JSON.stringify>) {
        const text = JSON.stringify(...args);
        serializations++;
        const length = text === undefined ? 0 : Buffer.byteLength(text);
        bytes += length;
        count(group + '.serializations');
        count(group + '.bytes', length);
        return text;
      },
    },
  });
  const trial = await run(name as Case, Number(size), mode === 'check');
  Object.assign(trial.metrics, counters);
  process.send?.({ outcome: 'ok', trial });
} catch (error) {
  const code = error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'failed';
  // No assertion values, messages or stack traces cross the boundary.
  const line =
    error instanceof Error ? Number(error.stack?.match(/optimization[\\/][\w-]+\.ts:(\d+)/)?.[1]) : NaN;
  process.send?.({ outcome: code, line });
  process.exitCode = 1;
}
