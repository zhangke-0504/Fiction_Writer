import assert from 'node:assert/strict';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import asar from '@electron/asar';
import { guideIds } from '../shared/writing-guides.js';

export const appResources = [
  'package.json',
  'dist/index.html',
  'dist/cc-switch-vendor-logos-license.txt',
  'dist-electron/electron/main.js',
  'dist-electron/electron/worker.js',
  'dist-electron/electron/transfer-thread.js',
  'dist-electron/electron/novel-zip.js',
  'dist-electron/electron/zip-archive.js',
  'dist-electron/electron/zip-layout.js',
  'dist-electron/electron/preload.cjs',
  'dist-electron/electron/profile-migration.js',
  'dist-electron/shared/rpc.js',
  'electron/assets/fiction-writer.ico',
  'resources/aigc/LICENSE',
  'resources/aigc/NOTICE.md',
  'resources/aigc/tokenizer.json',
  'resources/aigc/tokenizer_config.json',
  'resources/aigc/zhv3-f8d1e1ec.onnx',
  ...['generate-novel', 'story-consistency', 'write-chapter', 'humanizer'].map(
    (skill) => `skills/${skill}/SKILL.md`,
  ),
  'skills/humanizer/LICENSE',
  'skills/write-chapter/PROSE.md',
  'skills/write-chapter/NOTICE.md',
  'skills/write-chapter/LICENSE',
  ...guideIds.map((guide) => `skills/write-chapter/references/${guide}.md`),
];
const licenses = ['licenses/fonts/LICENSE-Inter.txt', 'licenses/fonts/LICENSE-NotoSansSC.txt'];
const electronFiles = new Set([
  'Fiction Writer.exe',
  'Uninstall Fiction Writer.exe',
  '.fiction-writer-install',
  'chrome_100_percent.pak',
  'chrome_200_percent.pak',
  'd3dcompiler_47.dll',
  'dxcompiler.dll',
  'electron_wer.dll',
  'ffmpeg.dll',
  'icudtl.dat',
  'LICENSE.electron.txt',
  'LICENSES.chromium.html',
  'resources.pak',
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
  'vk_swiftshader.dll',
  'vk_swiftshader_icd.json',
  'vulkan-1.dll',
]);
const excluded =
  /(?:^|\/)(?:\.env(?:[./]|$)|profiles\.json(?:[./]|$)|credentials\.json(?:\/|$)|secrets\.json(?:\/|$)|[^/]*(?:\.jsonl|\.pfx|\.p12)$)|fiction-writer-brand\.png|brand-background\.bmp|fw-package-exclusion-probe/i;
const appDirectories =
  /^(?:dist(?:\/assets)?|dist-electron(?:\/(?:electron|shared)(?:\/.+)?)?|node_modules(?:\/.+)?)$/;

function validateAppEntry(name: string, directory: boolean) {
  const parts = name.split('/');
  assert.ok(
    !parts.some((part) => part === '..' || part === '.' || part === ''),
    `Invalid entry: ${name}`,
  );
  assert.ok(!excluded.test(name), `Private or non-runtime asset in ASAR: ${name}`);
  if (directory) {
    assert.ok(
      appDirectories.test(name) || appResources.some((file) => file.startsWith(name + '/')),
      name,
    );
    return;
  }
  assert.ok(
    appResources.includes(name) ||
      /^dist\/assets\/[^/]+$/.test(name) ||
      /^dist-electron\/(?:electron|shared)\/.+\.(?:js|cjs)$/.test(name) ||
      name.startsWith('node_modules/'),
    `Unexpected ASAR file: ${name}`,
  );
}

async function scan(root: string, folder = ''): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
    const name = folder ? `${folder}/${entry.name}` : entry.name;
    assert.ok(!excluded.test(name), `Private or non-runtime asset on disk: ${name}`);
    if (entry.isDirectory()) files.push(...(await scan(root, name)));
    else {
      assert.ok(entry.isFile(), `Unexpected link or non-file: ${name}`);
      files.push(name);
    }
  }
  return files;
}

const unpacked = 'resources/app.asar.unpacked/';
const ort = 'node_modules/onnxruntime-node';
const common = 'node_modules/onnxruntime-common';
const native = new Set(
  ['onnxruntime_binding.node', 'onnxruntime.dll', 'DirectML.dll', 'dxcompiler.dll'].map(
    (file) => `${ort}/bin/napi-v6/win32/x64/${file}`,
  ),
);
// Match the whole bin tree, not just the expected N-API version or extensions.
const onnxBin = /(?:^|\/)onnxruntime-node\/bin\//i;

export function isWindowsX64(image: Buffer) {
  if (image.length < 64 || image.readUInt16LE(0) !== 0x5a4d) return false;
  const offset = image.readUInt32LE(0x3c);
  return (
    offset >= 64 &&
    offset + 26 <= image.length &&
    image.readUInt32LE(offset) === 0x4550 &&
    image.readUInt16LE(offset + 4) === 0x8664 &&
    image.readUInt16LE(offset + 24) === 0x20b
  );
}

async function checkOnnx(
  root: string,
  archive: string,
  entries: Map<string, boolean>,
  files: Set<string>,
) {
  for (const [name, outside] of entries) {
    if (!onnxBin.test(name)) continue;
    assert.ok(native.has(name), `Unexpected ONNX file in ASAR: ${name}`);
    assert.ok(outside, `Expected unpacked ONNX file: ${name}`);
  }
  for (const name of files) {
    if (onnxBin.test(name))
      assert.ok(
        name.startsWith(unpacked) && native.has(name.slice(unpacked.length)),
        `Unexpected ONNX file on disk: ${name}`,
      );
  }
  for (const name of native) {
    assert.ok(
      entries.has(name) && files.has(unpacked + name),
      `Missing unpacked ONNX runtime file: ${name}`,
    );
    assert.ok(isWindowsX64(await readFile(join(root, unpacked, name))), `Expected x64 PE: ${name}`);
  }
  for (const name of [
    `${ort}/package.json`,
    `${ort}/dist/index.js`,
    `${ort}/dist/backend.js`,
    `${ort}/dist/binding.js`,
    `${ort}/dist/version.js`,
    `${common}/package.json`,
    `${common}/dist/cjs/index.js`,
  ])
    assert.ok(entries.has(name), `Missing ONNX loader file: ${name}`);
  const manifest = (dir: string) =>
    JSON.parse(asar.extractFile(archive, join(dir, 'package.json')).toString());
  const node = manifest(ort),
    shared = manifest(common);
  assert.equal(node.main, 'dist/index.js', 'Unexpected ONNX entry');
  assert.equal(shared.main, 'dist/cjs/index.js', 'Unexpected ONNX common entry');
  if (shared.exports)
    assert.equal(shared.exports.require, './dist/cjs/index.js', 'Unexpected ONNX common export');
  assert.equal(node.version, '1.31.1', 'Review ONNX native layout for the new version');
  assert.equal(shared.version, node.version, 'Mismatched ONNX runtime versions');
}

export async function checkWindowsPackage(root: string) {
  assert.ok((await lstat(root)).isDirectory(), 'Expected a packaged program directory');
  const archive = join(root, 'resources', 'app.asar');
  const files = new Set(await scan(root));
  assert.ok(files.has('resources/app.asar'), 'Missing app.asar');
  for (const name of [
    'Fiction Writer.exe',
    'dxcompiler.dll',
    'LICENSE.electron.txt',
    'LICENSES.chromium.html',
    ...licenses.map((l) => `resources/${l}`),
  ])
    assert.ok(files.has(name), `Missing ${name}`);

  const entries = new Set<string>();
  const appFiles = new Map<string, boolean>();
  for (const raw of asar.listPackage(archive, { isPack: false })) {
    const name = raw.replace(/^[\\/]/, '').replaceAll('\\', '/');
    const entry = asar.statFile(archive, join(...name.split('/')), false);
    assert.ok(!('link' in entry), `Unexpected ASAR link: ${name}`);
    validateAppEntry(name, 'files' in entry);
    assert.ok(!entries.has(name), `Duplicate ASAR entry: ${name}`);
    entries.add(name);
    if (!('files' in entry)) appFiles.set(name, !!entry.unpacked);
    if (!('files' in entry) && 'unpacked' in entry && entry.unpacked)
      assert.ok(files.has(`resources/app.asar.unpacked/${name}`), `Missing unpacked app file: ${name}`);
  }
  for (const name of appResources) assert.ok(entries.has(name), `Missing ${name}`);
  for (const name of appResources.filter((path) => path.startsWith('skills/'))) {
    const original = await readFile(new URL('../' + name, import.meta.url));
    const bundled = asar.extractFile(archive, join(...name.split('/')));
    assert.ok(bundled.equals(original), `Modified bundled resource: ${name}`);
  }
  for (const family of ['inter-latin', 'noto-sans-sc'])
    assert.ok(
      [...entries].some((name) => name.startsWith(`dist/assets/${family}`) && name.endsWith('.woff2')),
      `Missing local font: ${family}`,
    );

  const expected = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const packaged = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8'));
  assert.equal(packaged.name, expected.name);
  assert.equal(packaged.version, expected.version);
  assert.equal(packaged.main, expected.main);
  assert.equal(
    packaged.productName,
    undefined,
    'Application userData identity must not follow installer branding',
  );
  for (const dependency of Object.keys(expected.dependencies))
    assert.ok(
      entries.has(`node_modules/${dependency}/package.json`),
      `Missing production package: ${dependency}`,
    );
  for (const dependency of [
    '@playwright/test',
    'electron',
    'electron-builder',
    'prettier',
    'tsx',
    'typescript',
    'vite',
  ])
    assert.ok(
      !entries.has(`node_modules/${dependency}`),
      `Unexpected development package: ${dependency}`,
    );

  await checkOnnx(root, archive, appFiles, files);
  for (const name of files) {
    if (name.startsWith(unpacked)) {
      const entry = asar.statFile(archive, join(...name.slice(unpacked.length).split('/')), false);
      assert.ok('unpacked' in entry && entry.unpacked, `Unexpected unpacked app file: ${name}`);
    } else
      assert.ok(
        electronFiles.has(name) ||
          /^locales\/[^/]+\.pak$/.test(name) ||
          name === 'resources/app.asar' ||
          licenses.some((license) => name === `resources/${license}`),
        `Unexpected package file: ${name}`,
      );
  }
  return { entries: entries.size, files: files.size };
}

if (import.meta.main) {
  const source = process.argv[2] ?? fileURLToPath(new URL('../release/win-unpacked', import.meta.url));
  const { entries, files } = await checkWindowsPackage(resolve(source));
  console.log(`Windows program package verified: ${entries} ASAR entries, ${files} files on disk.`);
}
