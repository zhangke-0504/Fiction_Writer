import assert from 'node:assert/strict';
import { mkdir, mkdtempDisposable, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import asar from '@electron/asar';
import { appResources, checkWindowsPackage } from '../scripts/check-windows-package.js';

const ort = 'node_modules/onnxruntime-node';
const target = `${ort}/bin/napi-v6/win32/x64`;
const native = ['onnxruntime_binding.node', 'onnxruntime.dll', 'DirectML.dll', 'dxcompiler.dll'];
const binding = `${ort}/dist/binding.js`;

// Only the PE header is used. Never load code during a package check.
function image(machine = 0x8664) {
  const bytes = Buffer.alloc(512);
  bytes.write('MZ');
  bytes.writeUInt32LE(64, 0x3c);
  bytes.write('PE\0\0', 64);
  bytes.writeUInt16LE(machine, 68);
  bytes.writeUInt16LE(0x20b, 88);
  return bytes;
}

async function put(root: string, name: string, data: Buffer | string = 'fixture') {
  const file = join(root, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}

async function inspect(
  options: {
    omit?: string;
    extra?: string;
    packed?: boolean;
    arm?: boolean;
    orphan?: boolean;
    missingDisk?: boolean;
  } = {},
) {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-package-'));
  const root = temp.path,
    source = join(root, 'source'),
    app = join(root, 'app');
  const pkg = await readFile(new URL('../package.json', import.meta.url));
  const files = new Map<string, Buffer | string>();
  for (const name of appResources) {
    files.set(
      name,
      name.startsWith('skills/') ? await readFile(new URL('../' + name, import.meta.url)) : 'fixture',
    );
  }
  files.set('package.json', pkg);
  for (const dep of Object.keys(JSON.parse(pkg.toString()).dependencies))
    files.set(`node_modules/${dep}/package.json`, '{}');
  for (const family of ['inter-latin', 'noto-sans-sc']) files.set(`dist/assets/${family}.woff2`, 'font');
  files.set(`${ort}/package.json`, JSON.stringify({ main: 'dist/index.js', version: '1.31.1' }));
  files.set(
    'node_modules/onnxruntime-common/package.json',
    JSON.stringify({ main: 'dist/cjs/index.js', version: '1.31.1' }),
  );
  files.set('node_modules/onnxruntime-common/dist/cjs/index.js', 'common');
  for (const file of ['index', 'backend', 'version', 'binding'])
    files.set(`${ort}/dist/${file}.js`, 'js');
  for (const file of native)
    files.set(`${target}/${file}`, image(options.arm && file === 'DirectML.dll' ? 0xaa64 : 0x8664));
  if (options.omit) files.delete(options.omit);
  if (options.extra) files.set(options.extra, image());
  await Promise.all([...files].map(([name, data]) => put(source, name, data)));
  for (const file of [
    'Fiction Writer.exe',
    'dxcompiler.dll',
    'LICENSE.electron.txt',
    'LICENSES.chromium.html',
    'resources/licenses/fonts/LICENSE-Inter.txt',
    'resources/licenses/fonts/LICENSE-NotoSansSC.txt',
  ])
    await put(app, file);
  const archive = join(app, 'resources', 'app.asar');
  await asar.createPackageWithOptions(source, archive, {
    unpackDir: options.packed ? undefined : join(target),
  });
  if (options.missingDisk) await unlink(join(archive + '.unpacked', target, 'DirectML.dll'));
  if (options.orphan)
    await put(archive + '.unpacked', `${ort}/bin/napi-v6/win32/arm64/extra.dll`, image());
  try {
    return await checkWindowsPackage(app);
  } finally {
    asar.uncache(archive);
  }
}

test('Windows preflight accepts the complete unpacked x64 runtime with its JS loader', async () => {
  await inspect();
});

for (const file of native) {
  test(`missing ONNX ${file} is not satisfied by another directory`, async () => {
    await assert.rejects(inspect({ omit: `${target}/${file}` }), /Missing .*ONNX/i);
  });
}

test('Windows preflight rejects a wrong architecture, packed DLLs and missing loader', async () => {
  await assert.rejects(inspect({ arm: true }), /x64/);
  await assert.rejects(inspect({ missingDisk: true }), /Missing unpacked app file/);
  await assert.rejects(inspect({ packed: true }), /unpacked/i);
  await assert.rejects(inspect({ omit: binding }), /ONNX.*binding\.js/);
});

test('reject non-target or unknown ONNX paths even in ASAR alone or a nested dependency', async () => {
  for (const extra of [
    `${ort}/bin/napi-v6/linux/x64/libonnxruntime.so.1`,
    `${ort}/bin/napi-v6/darwin/arm64/libonnxruntime.dylib`,
    `${ort}/bin/napi-v6/win32/arm64/DirectML.dll`,
    `${ort}/bin/napi-v7/win32/x64/extra.node`,
    `${ort}/bin/napi-v6/unknown/x64/runtime`,
    `node_modules/other/${target}/onnxruntime.dll`,
    `${target}/unknown.dll`,
  ])
    await assert.rejects(inspect({ extra }), /Unexpected ONNX/);
  await assert.rejects(inspect({ orphan: true }), /Unexpected ONNX/);
});
