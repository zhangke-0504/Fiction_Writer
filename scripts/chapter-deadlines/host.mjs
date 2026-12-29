import { app, safeStorage } from 'electron';
import { readFileSync, writeFileSync, realpathSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { tsImport } from 'tsx/esm/api';

// The parent owns and disposes this empty directory, including Local State, after Electron exits.
const stop = new AbortController();
const cancel = () => stop.abort();
process.on('SIGINT', cancel);
process.on('SIGTERM', cancel);

async function run() {
  const [flag, dir, phase] = process.argv.slice(2);
  if (
    !['--live', '--offline'].includes(flag) ||
    process.argv.length !== 5 ||
    !['headers', 'first_payload'].includes(phase) ||
    dirname(realpathSync(dir)) !== realpathSync(tmpdir()) ||
    !/^fw-chapter-host-\w{6}$/.test(basename(dir)) ||
    readdirSync(dir).length
  )
    throw new Error('Invalid host');
  app.setPath('userData', dir);
  app.disableHardwareAcceleration();
  if (flag === '--live') {
    const { os_crypt } = JSON.parse(
      readFileSync(join(app.getPath('appData'), 'fiction-writer', 'Local State'), 'utf8'),
    );
    if (!os_crypt) throw new Error('No encrypted storage');
    writeFileSync(join(dir, 'Local State'), JSON.stringify({ os_crypt }), { flag: 'wx', mode: 0o600 });
  }
  // Windows Electron GUI processes need not inherit stdin from the CLI.
  setInterval(() => {
    if (existsSync(join(dir, 'stop'))) cancel();
  }, 100).unref();
  await app.whenReady();
  const { execute } = await tsImport('./execute.ts', import.meta.url);
  return execute(
    stop.signal,
    phase,
    flag === '--live'
      ? async (cipher) => (await safeStorage.decryptStringAsync(Buffer.from(cipher, 'base64'))).result
      : undefined,
  );
}
run()
  .then((code) => app.exit(code))
  .catch(() => {
    console.error(
      'Chapter pilot host unavailable. Check the saved connection, model, and encrypted storage.',
    );
    app.exit(1);
  });
