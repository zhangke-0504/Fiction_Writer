import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { crc32 } from 'node:zlib';
import { hash } from '../../tests/optimization/fixtures.js';

// windows.nsi embeds APP_64 verbatim. Use the 7z SignatureHeader, not an offset,
// extension or size threshold from a particular release. 7za verifies the members below.
export function embeddedArchive(setup: Buffer, supplied?: Buffer) {
  const magic = Buffer.from('377abcaf271c', 'hex');
  let payload: Buffer | undefined;
  for (let i = setup.indexOf(magic); i !== -1; i = setup.indexOf(magic, i + 1)) {
    if (i + 32 > setup.length || setup[i + 6] !== 0) continue;
    if (crc32(setup.subarray(i + 12, i + 32)) !== setup.readUInt32LE(i + 8)) continue;
    const header = BigInt(i + 32) + setup.readBigUInt64LE(i + 12);
    const end = header + setup.readBigUInt64LE(i + 20);
    if (payload || end <= header || end > BigInt(setup.length)) throw Error('payload');
    if (crc32(setup.subarray(Number(header), Number(end))) !== setup.readUInt32LE(i + 28))
      throw Error('payload');
    payload = setup.subarray(i, Number(end));
  }
  if (!payload || (supplied && !payload.equals(supplied))) throw Error('payload');
  return payload;
}

export function category(name: string) {
  if (/(?:^|\/)onnxruntime-node\/bin\//i.test(name))
    return name.includes('/win32/x64/') ? 'windowsOnnx' : 'otherOnnx';
  if (name === 'resources/app.asar') return 'appAsar';
  if (name === 'Fiction Writer.exe') return 'program';
  if (name.startsWith('locales/')) return 'locales';
  return 'runtime';
}

export type Member = {
  pathId: string;
  group: ReturnType<typeof category>;
  bytes: number;
  sha256: string;
};

export function verifyPayload(app: string, listing: string, extract: (name: string) => Buffer) {
  const [info, members] = listing.replaceAll('\r', '').split('----------\n');
  const method = info.match(/^Method = ([\w :+-]+)$/m)?.[1];
  const solid = info.match(/^Solid = ([+-])$/m)?.[1];
  if (!method || !solid || !members) throw Error('archive');
  const files = new Set<string>();
  for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw Error('manifest');
    files.add(relative(app, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
  }
  const groups: Record<string, { count: number; bytes: number; packed: number | null }> = {};
  const manifest: Member[] = [];
  for (const entry of members.trim().split('\n\n')) {
    if (/^Attributes = D/m.test(entry)) continue;
    const name = entry.match(/^Path = (.+)$/m)?.[1].replaceAll('\\', '/');
    if (!name || !files.delete(name)) throw Error('manifest');
    const item = readFileSync(join(app, name));
    const digest = hash(item);
    if (hash(extract(name)) !== digest) throw Error('member');
    const group = category(name);
    const bucket = (groups[group] ??= { count: 0, bytes: 0, packed: solid === '+' ? null : 0 });
    bucket.count++;
    bucket.bytes += item.length;
    if (bucket.packed !== null) {
      const packed = Number(entry.match(/^Packed Size = (\d+)$/m)?.[1]);
      if (!Number.isSafeInteger(packed)) throw Error('archive');
      bucket.packed += packed;
    }
    manifest.push({ pathId: hash(name), group, bytes: item.length, sha256: digest });
  }
  if (files.size || !manifest.length) throw Error('manifest');
  return { method, solid, groups, manifest };
}
