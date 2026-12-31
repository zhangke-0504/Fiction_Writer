import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { hash } from '../../tests/optimization/fixtures.js';

export const reference = '649564624605e2f5917656b231067e6476ad595c';
const exec = (cwd: string, file: string, args: string[]) =>
  execFileSync(file, args, {
    cwd,
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
export function environment() {
  let power: string | undefined;
  if (platform() === 'win32') {
    try {
      power = exec(process.cwd(), 'powercfg.exe', ['/getactivescheme']).match(/[a-f0-9-]{36}/i)?.[0];
    } catch {
      /* non-interactive account */
    }
  }
  return {
    os: platform(),
    release: release(),
    arch: arch(),
    cpu: cpus()[0]?.model.trim(),
    cores: cpus().length,
    memory: totalmem(),
    node: process.version,
    power: power ?? 'unknown',
    window: 'none',
    throttle: 'not-applicable',
  };
}
export function checkIdentity(
  expected: string,
  actual: string,
  clean: boolean,
  version: string,
  lockVersion: string,
) {
  if (
    !/^[0-9a-f]{40}$/.test(expected) ||
    expected !== actual ||
    !clean ||
    version !== lockVersion ||
    (actual === reference && version !== '1.0.9')
  )
    throw Error('identity');
}
export function checkout(dir: string, expected: string) {
  const root = realpathSync(dir);
  const git = (...args: string[]) => exec(root, 'git', args);
  const commit = git('rev-parse', 'HEAD');
  const status = git(
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    'electron',
    'shared',
    'skills',
    'package.json',
    'package-lock.json',
    'tsconfig.electron.json',
  );
  const json = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const lock = json('package-lock.json'),
    pkg = json('package.json');
  checkIdentity(
    expected,
    commit,
    !status && realpathSync(git('rev-parse', '--show-toplevel')) === root,
    pkg.version,
    lock.version,
  );
  const electron = json('node_modules/electron/package.json').version;
  if (
    electron !== lock.packages['node_modules/electron'].version ||
    realpathSync(join(root, 'node_modules')) !== join(root, 'node_modules')
  )
    throw Error('dependencies');
  return {
    root,
    commit,
    version: String(pkg.version),
    electron: String(electron),
    lock: hash(readFileSync(join(root, 'package-lock.json'))),
  };
}

// B6 runs in clean release checkouts, including the target checkout's own package checker.
// Do not impose this on the instrumented B1–B5 workspaces.
export function releaseCheckout(dir: string, expected: string) {
  const { root, ...identity } = checkout(dir, expected);
  if (exec(root, 'git', ['status', '--porcelain=v1', '--untracked-files=all'])) throw Error('identity');
  const read = (path: string) => readFileSync(join(root, path));
  const lock = JSON.parse(read('package-lock.json').toString());
  const version = (module: string) => {
    const path = `node_modules/${module}`;
    const actual: string = JSON.parse(read(`${path}/package.json`).toString()).version;
    if (!actual || actual !== lock.packages[path]?.version) throw Error('dependencies');
    return actual;
  };
  return {
    root,
    inputs: {
      ...identity,
      builder: version('electron-builder'),
      onnx: version('onnxruntime-node'),
      config: hash(read('electron-builder.yml')),
      installer: hash(read('installer/windows.nsi')),
      checker: hash(read('scripts/check-windows-package.ts')),
    },
  };
}

export function fingerprint(dir: string) {
  return hash(
    JSON.stringify(
      readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => {
          const file = join(d.parentPath, d.name);
          return [file.slice(dir.length), hash(readFileSync(file))];
        })
        .sort(),
    ),
  );
}
// Never use a pre-existing dist-electron. Resolve the same fixture's relative imports
// against a fresh build made with this checkout's compiler and own dependencies.
export function build(root: string, out: string, fixtureDir: string) {
  exec(root, process.execPath, [
    'node_modules/typescript/bin/tsc',
    '-p',
    'tsconfig.electron.json',
    '--sourceMap',
    'false',
    '--outDir',
    out,
  ]);
  const target = join(out, 'tests', 'optimization');
  cpSync(fixtureDir, target, { recursive: true });
  const fixture = fingerprint(fixtureDir);
  if (fixture !== fingerprint(target) || !existsSync(resolve(out, 'electron', 'worker.js')))
    throw Error('build');
  return { fixture, build: hash(fingerprint(join(out, 'electron')) + fingerprint(join(out, 'shared'))) };
}
