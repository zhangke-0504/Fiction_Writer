import { writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { mkdtempDisposable, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expectedPolicy, limits, options, planFor } from './plan.js';

async function main() {
  const { mode: selected, phase } = options(process.argv.slice(2));
  if (selected === 'plan') {
    console.log(
      JSON.stringify(
        {
          mode: selected,
          phase,
          A: expectedPolicy(phase, 'A'),
          B: expectedPolicy(phase, 'B'),
          limits,
          plan: planFor(phase),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  try {
    if (selected === 'offline') return await (await import('./execute.js')).execute(stop.signal, phase);
    if (process.platform !== 'win32') throw new Error('Windows only');
    // Only the isolated Electron main process has access to safeStorage. No renderer or debugger.
    await using data = await mkdtempDisposable(join(await realpath(tmpdir()), 'fw-chapter-host-'));
    stop.signal.throwIfAborted();
    const child = spawn(
      createRequire(import.meta.url)('electron'),
      [resolve('scripts/chapter-deadlines/host.mjs'), '--live', data.path, phase],
      { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] },
    );
    stop.signal.addEventListener('abort', () => writeFileSync(join(data.path, 'stop'), ''), {
      once: true,
    });
    return await new Promise<number>((done, fail) => {
      child.once('error', fail);
      child.once('close', (code) => done(code ?? 1));
    });
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}
main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch(() => {
    console.error(
      'Chapter pilot unavailable. Check arguments, local prerequisites and the isolated report.',
    );
    process.exitCode = 1;
  });
