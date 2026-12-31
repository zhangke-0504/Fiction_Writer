import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtempDisposable, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import asar from '@electron/asar';
import {
  fileChanges,
  incomparable,
  logicalManifest,
  measureInstalled,
} from '../scripts/optimization/windows-comparison.js';
import { hash } from './optimization/fixtures.js';
import { embeddedArchive, verifyPayload } from '../scripts/optimization/windows-payload.js';
import { startInstalledFixture } from '../scripts/optimization/installed-fixture.js';
import { releaseCheckout } from '../scripts/optimization/environment.js';

test('B6 rejects dirty release inputs, including untracked files, with unchanged HEAD', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-release-'));
  const root = temp.path;
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8', stdio: 'pipe' }).trim();
  const put = async (file: string, text = 'fixture') => {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  };
  git('init', '-q');
  const packages: Record<string, { version: string }> = {};
  for (const name of ['electron', 'electron-builder', 'onnxruntime-node']) {
    const path = `node_modules/${name}`;
    packages[path] = { version: '1.0.0' };
    await put(`${path}/package.json`, JSON.stringify(packages[path]));
  }
  await put('.gitignore', 'node_modules/\n');
  await put('package.json', JSON.stringify({ version: '1.0.9' }));
  await put('package-lock.json', JSON.stringify({ version: '1.0.9', packages }));
  const tracked = [
    'electron-builder.yml',
    'installer/windows.nsi',
    'scripts/check-windows-package.ts',
    'src/main.tsx',
  ];
  for (const path of tracked) await put(path);
  git('add', '.');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'Seed fixture',
    '--no-gpg-sign',
  );
  const head = git('rev-parse', 'HEAD');
  const inspect = () => releaseCheckout(root, head);
  assert.equal(inspect().inputs.commit, head);
  for (const path of tracked) {
    await put(path, 'changed');
    assert.throws(inspect, /identity/);
    await put(path);
  }
  await put('resources/extra');
  assert.throws(inspect, /identity/);
});

test('find the single embedded 7z range including its next header; never accept a matching prefix', () => {
  const archive = Buffer.alloc(37);
  archive.write('377abcaf271c0004', 'hex');
  archive.writeBigUInt64LE(2n, 12);
  archive.writeBigUInt64LE(3n, 20);
  archive.write('end', 34);
  archive.writeUInt32LE(crc32(archive.subarray(34)), 28);
  archive.writeUInt32LE(crc32(archive.subarray(12, 32)), 8);
  const setup = Buffer.concat([Buffer.from('stub'), archive, Buffer.from('tail')]);
  assert.deepEqual(embeddedArchive(setup), archive);
  assert.deepEqual(embeddedArchive(setup, archive), archive);
  assert.throws(() => embeddedArchive(setup, archive.subarray(0, 33)), /payload/);
  assert.throws(() => embeddedArchive(Buffer.concat([setup, archive])), /payload/);
  assert.throws(() => embeddedArchive(archive.subarray(0, -1)), /payload/);
  assert.throws(() => embeddedArchive(Buffer.alloc(0)), /payload/);
  const damaged = Buffer.from(archive);
  damaged[34] ^= 1;
  assert.throws(() => embeddedArchive(damaged), /payload/);
});

test('verify the entire payload, reject mixed files and leave solid contributions unknown', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-members-'));
  await writeFile(join(temp.path, 'one'), '1');
  await writeFile(join(temp.path, 'two'), '2');
  const inspect = (names: string[], solid = '-', different = false) => {
    const entries = names.map((name) => `Path = ${name}\nPacked Size = 2`).join('\n\n');
    return verifyPayload(
      temp.path,
      `Method = LZMA2:20 BCJ\nSolid = ${solid}\n----------\n${entries}`,
      (name) => Buffer.from(name === 'one' && !different ? '1' : '2'),
    );
  };
  const files = ['one', 'two'];
  assert.equal(inspect(files).groups.runtime.packed, 4);
  assert.equal(inspect(files, '+').groups.runtime.packed, null);
  assert.throws(() => inspect(['one']), /manifest/);
  assert.throws(() => inspect([...files, 'three']), /manifest/);
  assert.throws(() => inspect([...files, 'one']), /manifest/);
  assert.throws(() => inspect(files, '-', true), /member/);
});

test('ASAR placement is not a removal, and an incomplete scan is not an empty runtime', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-asar-diff-'));
  const source = join(temp.path, 'source');
  const name = 'node_modules/onnxruntime-node/bin/napi-v6/linux/x64/runtime.node';
  await mkdir(dirname(join(source, name)), { recursive: true });
  await writeFile(join(source, name), 'lib');
  const packed = join(temp.path, 'a.asar'),
    unpacked = join(temp.path, 'b.asar');
  await asar.createPackage(source, packed);
  await asar.createPackageWithOptions(source, unpacked, { unpackDir: 'node_modules' });
  const asarFile = {
    pathId: hash('resources/app.asar'),
    sha256: hash('header'),
    group: 'appAsar' as const,
    bytes: 100,
  };
  const external = {
    pathId: hash('resources/app.asar.unpacked/' + name),
    sha256: hash('lib'),
    group: 'otherOnnx' as const,
    bytes: 3,
  };
  try {
    assert.throws(() => logicalManifest(unpacked, [asarFile]), /manifest/);
    const inside = logicalManifest(packed, [asarFile]);
    const outside = logicalManifest(unpacked, [asarFile, external]);
    assert.equal(inside[0].group, 'otherOnnx');
    assert.equal(outside.length, 1);
    const diff = fileChanges(outside, inside);
    assert.equal(diff.moved.length, 1);
    assert.deepEqual([diff.removed, diff.added, diff.changed], [[], [], []]);
    const replacement = { ...inside[0], sha256: hash('bad') };
    assert.equal(fileChanges(inside, [replacement]).changed.length, 1);
    const newFile = { ...inside[0], pathId: hash('different') };
    const changed = fileChanges(inside, [newFile]);
    assert.deepEqual(changed.removed, inside);
    assert.deepEqual(changed.added, [newFile]);
    assert.throws(() => fileChanges(outside, []), /manifest/);
  } finally {
    asar.uncache(packed);
    asar.uncache(unpacked);
  }
});

test('different or unverified signatures and compression are incomparable', () => {
  const base = {
    arch: 'x64',
    inputs: { version: '1.0.9', electron: '45', builder: '26', lock: 'lock', installer: 'nsi' },
    archive: { solid: '-', method: 'LZMA2' },
    program: { signature: 'NotSigned' },
    setup: { signature: 'NotSigned' },
  };
  assert.deepEqual(incomparable(base, base), []);
  assert.deepEqual(
    incomparable(base, {
      ...base,
      setup: { signature: 'Valid' },
      archive: { ...base.archive, solid: '+' },
    }),
    ['compression', 'setupSignature'],
  );
  const unknown = { ...base, program: { signature: 'UnknownError' } };
  assert.deepEqual(incomparable(unknown, unknown), ['programSignature']);
});

test('installed measurements count generated files separately and reject stale or modified files', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-installed-'));
  const manifest = [
    { pathId: hash('program'), group: 'runtime' as const, bytes: 3, sha256: hash('app') },
  ];
  const inspect = () => measureInstalled(temp.path, manifest);
  const put = (file: string, content: string) => writeFile(join(temp.path, file), content);
  await put('program', 'app');
  assert.throws(inspect, /installed/);
  await put('Uninstall Fiction Writer.exe', 'exe');
  await put('.fiction-writer-install', 'marker');
  assert.deepEqual(inspect(), { bytes: 12, generatedBytes: 9 });
  await put('program', 'old');
  assert.throws(inspect, /installed/);
  await put('program', 'app');
  await put('stale.dll', 'lib');
  assert.throws(inspect, /installed/);
});

test('B6: a tool-free Dreams request on restart does not consume a detector turn', async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-restart-'));
  const { server, endpoint } = await startInstalledFixture('detector', join(temp.path, 'data'));
  await using fixture = server;
  const request = (system: string, tools?: string[]) =>
    fetch(`${endpoint}/chat/completions`, {
      method: 'POST',
      body: JSON.stringify({
        messages: [{ role: 'system', content: system }],
        tools: tools?.map((name) => ({ function: { name } })),
      }),
    });
  const send = async (system: string, tools?: string[]) => {
    const response = await request(system, tools);
    assert.equal(response.status, 200);
    return JSON.parse((await response.text()).split('\n')[0].slice(6)).choices[0];
  };
  const before = await send('detector', ['tool_search']);
  const background = await send('你在整理同一本书的长期写作笔记。');
  assert.deepEqual(background.delta, { content: 'null' });
  assert.equal(background.finish_reason, 'stop');
  assert.equal((await request('detector')).status, 400);
  const after = await send('detector', ['tool_search']);
  assert.deepEqual(after, before);
  assert.equal(after.delta.tool_calls[0].function.name, 'tool_search');
});
