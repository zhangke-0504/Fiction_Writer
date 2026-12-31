// Usage: distribution.ts checkout commit setup archive|auto program-directory 7za.exe [--compare ... | --installed app]
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import asar from '@electron/asar';
import { hash } from '../../tests/optimization/fixtures.js';
import { releaseCheckout } from './environment.js';

import { fileChanges, incomparable, logicalManifest, measureInstalled } from './windows-comparison.js';
import { isWindowsX64 } from '../check-windows-package.js';
import { embeddedArchive, verifyPayload } from './windows-payload.js';

const options = { windowsHide: true, stdio: 'pipe' as const, maxBuffer: 512 * 1024 * 1024 };
function version(file: string) {
  const result = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$item=Get-Item -LiteralPath $env:FW_INSPECT_FILE; $item.VersionInfo.ProductVersion; (Get-AuthenticodeSignature -LiteralPath $item.FullName).Status.ToString()',
    ],
    { ...options, env: { ...process.env, FW_INSPECT_FILE: file } },
  )
    .toString()
    .trim()
    .split(/\r?\n/);
  if (!/^\d+\.\d+\.\d+(\.\d+)?$/.test(result[0]) || !/^[A-Za-z]+$/.test(result[1])) throw Error();
  return { version: result[0], signature: result[1] };
}
function audit(args: string[], tool: string, installed?: string) {
  const [dir, commit, installer, packed, folder] = args;
  const { inputs, root } = releaseCheckout(dir, commit);
  const expected = inputs.version;
  const setup = resolve(installer),
    app = resolve(folder),
    seven = resolve(tool);
  const exe = join(app, 'Fiction Writer.exe'),
    asarPath = join(app, 'resources', 'app.asar');
  const program = version(exe),
    bootstrap = version(setup);
  const bundled = JSON.parse(asar.extractFile(asarPath, 'package.json').toString());
  const image = readFileSync(exe);
  if (
    bundled.version !== expected ||
    ![expected, expected + '.0'].includes(program.version) ||
    ![expected, expected + '.0'].includes(bootstrap.version) ||
    !isWindowsX64(image)
  )
    throw Error('identity');
  const bytes = readFileSync(setup);
  const payload = embeddedArchive(bytes, packed === 'auto' ? undefined : readFileSync(packed));
  // Always inspect exactly the bytes found in the final Setup, even for a supplied archive.
  using temp = mkdtempDisposableSync(join(tmpdir(), 'fw-b6-'));
  const archive = join(temp.path, 'app-64.7z');
  writeFileSync(archive, payload, { flag: 'wx' });
  const listing = execFileSync(seven, ['l', '-slt', '-sccUTF-8', archive], options).toString();
  const { method, solid, groups, manifest } = verifyPayload(app, listing, (name) =>
    execFileSync(seven, ['x', '-so', '-spd', archive, name], options),
  );
  function check(path: string) {
    execFileSync(process.execPath, ['--import', 'tsx', 'scripts/check-windows-package.ts', path], {
      ...options,
      cwd: root,
    });
  }
  check(app);
  if (installed) check(resolve(installed));
  const logical = logicalManifest(asarPath, manifest);
  const report = {
    commit,
    inputs,
    arch: 'x64',
    program,
    setup: { ...bootstrap, bytes: bytes.length, sha256: hash(bytes) },
    archive: { method, solid, bytes: payload.length, sha256: hash(payload) },
    verifiedFiles: manifest.length,
    programBytes: manifest.reduce((sum, row) => sum + row.bytes, 0),
    groups,
    logicalFiles: logical.length,
    otherOnnxFiles: logical.filter((row) => row.group === 'otherOnnx').length,
    asarHeaderBytes: 8 + asar.getRawHeader(asarPath).headerSize,
    setupOverheadBytes: bytes.length - payload.length,
    archiveOverheadBytes:
      solid === '+'
        ? null
        : payload.length - Object.values(groups).reduce((n, group) => n + group.packed!, 0),
    installedTested: false,
    installedSnapshot: installed ? measureInstalled(resolve(installed), manifest) : null,
  };
  return { report, manifest, logical };
}

function main(args: string[]) {
  const [, , , , , tool, action, ...other] = args;
  if (
    args.length !== 6 &&
    !(action === '--installed' && other.length === 1) &&
    !(action === '--compare' && other.length === 5)
  )
    throw Error('arguments');
  const a = audit(args, tool, action === '--installed' ? other[0] : undefined);
  const b = action === '--compare' ? audit(other, tool) : undefined;
  const output = `test-results/optimization/distribution-${Date.now()}`;
  mkdirSync('test-results/optimization', { recursive: true });
  for (const side of b ? [a, b] : [a]) {
    const { report, manifest, logical } = side;
    writeFileSync(
      `${output}${side === b ? '-candidate' : ''}.json`,
      JSON.stringify({ ...report, manifest, logical }, null, 2) + '\n',
      { flag: 'wx' },
    );
    console.log(report);
  }
  if (b) {
    const reasons = incomparable(a.report, b.report);
    const changes = fileChanges(a.logical, b.logical);
    const comparison = {
      baseline: a.report.setup.sha256,
      candidate: b.report.setup.sha256,
      incomparable: reasons,
      // Observed totals, not a claim that every changed byte comes from ONNX.
      byteDelta: reasons.length
        ? null
        : {
            setup: b.report.setup.bytes - a.report.setup.bytes,
            archive: b.report.archive.bytes - a.report.archive.bytes,
            program: b.report.programBytes - a.report.programBytes,
            asarHeader: b.report.asarHeaderBytes - a.report.asarHeaderBytes,
            setupOverhead: b.report.setupOverheadBytes - a.report.setupOverheadBytes,
          },
    };
    writeFileSync(
      `${output}-comparison.json`,
      JSON.stringify({ ...comparison, changes }, null, 2) + '\n',
      { flag: 'wx' },
    );
    console.log({
      ...comparison,
      counts: Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, value.length])),
    });
    if (reasons.length) process.exitCode = 1;
  }
}
try {
  main(process.argv.slice(2));
} catch (error) {
  const reason = error instanceof Error ? error.message : '';
  console.error(
    'Unverified package:',
    [
      'arguments',
      'identity',
      'dependencies',
      'payload',
      'archive',
      'manifest',
      'member',
      'installed',
    ].includes(reason)
      ? reason
      : 'inspection failed',
  );
  process.exitCode = 1;
}
