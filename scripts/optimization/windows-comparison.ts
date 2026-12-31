import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import asar from '@electron/asar';
import { hash } from '../../tests/optimization/fixtures.js';
import { category, type Member } from './windows-payload.js';

const container = 'resources/app.asar';
type LogicalFile = Member & { location: 'packed' | 'unpacked' | 'external' };

// The same ASAR path has the same identity whether its data is packed or external.
// Consume each external reference exactly once. Never infer an empty group from a missing scan.
export function logicalManifest(archive: string, physical: Member[]) {
  const disk = new Map(physical.map((file) => [file.pathId, file]));
  if (disk.size !== physical.length || !disk.delete(hash(container))) throw Error('manifest');
  const files: LogicalFile[] = [];
  for (const raw of asar.listPackage(archive, { isPack: false })) {
    const name = raw.replace(/^[\\/]/, '').replaceAll('\\', '/');
    const path = join(...name.split('/'));
    const entry = asar.statFile(archive, path, false);
    if ('files' in entry) continue;
    if ('link' in entry) throw Error('manifest');
    const pathId = hash(`${container}/${name}`);
    if (entry.unpacked) {
      const external = disk.get(hash(`${container}.unpacked/${name}`));
      if (!external || external.bytes !== entry.size) throw Error('manifest');
      disk.delete(external.pathId);
      files.push({ ...external, pathId, location: 'unpacked' });
    } else {
      const bytes = asar.extractFile(archive, path, false);
      if (bytes.length !== entry.size) throw Error('member');
      files.push({
        pathId,
        group: category(name),
        location: 'packed',
        bytes: bytes.length,
        sha256: hash(bytes),
      });
    }
  }
  if (!files.length) throw Error('manifest');
  for (const file of disk.values()) files.push({ ...file, location: 'external' });
  return files;
}

export function fileChanges(before: LogicalFile[], after: LogicalFile[]) {
  const index = (files: LogicalFile[]) => {
    const map = new Map(files.map((file) => [file.pathId, file]));
    if (!map.size || map.size !== files.length) throw Error('manifest');
    return map;
  };
  const left = index(before),
    right = index(after);
  const removed = before.filter((file) => !right.has(file.pathId));
  const added = after.filter((file) => !left.has(file.pathId));
  const moved = [],
    changed = [];
  for (const file of after) {
    const previous = left.get(file.pathId);
    if (!previous) continue;
    if (previous.location !== file.location) moved.push({ before: previous, after: file });
    if (previous.sha256 !== file.sha256 || previous.bytes !== file.bytes)
      changed.push({ before: previous, after: file });
  }
  return { added, removed, moved, changed };
}

type Conditions = {
  arch: string;
  inputs: { version: string; electron: string; builder: string; lock: string; installer: string };
  archive: { method: string; solid: string };
  setup: { signature: string };
  program: { signature: string };
};

export function incomparable(a: Conditions, b: Conditions) {
  const reasons = (['version', 'electron', 'builder', 'lock', 'installer'] as const)
    .filter((key) => a.inputs[key] !== b.inputs[key])
    .map(String);
  if (a.arch !== b.arch) reasons.push('arch');
  if (a.archive.method !== b.archive.method || a.archive.solid !== b.archive.solid)
    reasons.push('compression');
  for (const target of ['setup', 'program'] as const) {
    const status = a[target].signature;
    if (status !== b[target].signature || !['NotSigned', 'Valid'].includes(status))
      reasons.push(`${target}Signature`);
  }
  return reasons;
}

// Optional measurement of a copy of app/ after installation. Not evidence that the UI ran.
export function measureInstalled(app: string, manifest: Member[]) {
  const expected = new Map(manifest.map((row) => [row.pathId, row]));
  const generated = new Set(['.fiction-writer-install', 'Uninstall Fiction Writer.exe']);
  let bytes = 0,
    generatedBytes = 0;
  for (const file of readdirSync(app, { recursive: true, withFileTypes: true })) {
    if (file.isDirectory()) continue;
    if (!file.isFile()) throw Error('installed');
    const path = join(file.parentPath, file.name);
    const name = relative(app, path).replaceAll('\\', '/');
    const data = readFileSync(path);
    bytes += data.length;
    if (generated.delete(name)) generatedBytes += data.length;
    else {
      const id = hash(name);
      if (expected.get(id)?.sha256 !== hash(data)) throw Error('installed');
      expected.delete(id);
    }
  }
  if (expected.size || generated.size) throw Error('installed');
  return { bytes, generatedBytes };
}
