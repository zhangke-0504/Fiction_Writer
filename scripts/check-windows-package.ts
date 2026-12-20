import assert from 'node:assert/strict';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import asar from '@electron/asar';
import { guideIds } from '../shared/writing-guides.js';

const appResources = [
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

async function checkWindowsPackage(root: string) {
  assert.ok((await lstat(root)).isDirectory(), 'Expected a packaged program directory');
  const archive = join(root, 'resources', 'app.asar');
  const files = new Set(await scan(root));
  assert.ok(files.has('resources/app.asar'), 'Missing app.asar');
  for (const name of [
    'Fiction Writer.exe',
    'LICENSE.electron.txt',
    'LICENSES.chromium.html',
    ...licenses.map((l) => `resources/${l}`),
  ])
    assert.ok(files.has(name), `Missing ${name}`);

  const entries = new Set<string>();
  for (const raw of asar.listPackage(archive, { isPack: false })) {
    const name = raw.replace(/^[\\/]/, '').replaceAll('\\', '/');
    const entry = asar.statFile(archive, join(...name.split('/')), false);
    assert.ok(!('link' in entry), `Unexpected ASAR link: ${name}`);
    validateAppEntry(name, 'files' in entry);
    entries.add(name);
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

  const unpacked = 'resources/app.asar.unpacked/';
  for (const library of ['onnxruntime_binding.node', 'onnxruntime.dll'])
    assert.ok(
      files.has(`${unpacked}node_modules/onnxruntime-node/bin/napi-v6/win32/x64/${library}`),
      `Missing unpacked ONNX runtime file: ${library}`,
    );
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
  console.log(
    `Windows program package verified: ${entries.size} ASAR entries, ${files.size} files on disk.`,
  );
}

const source = process.argv[2] ?? fileURLToPath(new URL('../release/win-unpacked', import.meta.url));
await checkWindowsPackage(resolve(source));
