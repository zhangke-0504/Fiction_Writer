import { promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { Reader, ZipReader, ZipWriter, Uint8ArrayReader, type FileEntry } from '@zip.js/zip.js';
import { maxDocBytes } from './documents.js';
import {
  TransferError,
  checkZipPath,
  checkZipVersion,
  zipVersion,
  type ZipVersion,
} from './transfer-path.js';

// The transfer already has a dedicated worker. Await each entry and its output
// before accepting another, including during the read-back of a completed ZIP.
const codec = { useWebWorkers: false };
export const archiveLimits = {
  entries: 20_000,
  directory: 16 * 1024 * 1024,
  expanded: 512 * 1024 * 1024,
  document: maxDocBytes + 24_000,
};

class LocalReader extends Reader<FileHandle> {
  constructor(
    private file: FileHandle,
    size: number,
  ) {
    super(file);
    this.size = size;
  }
  async readUint8Array(index: number, length: number) {
    // zip.js reads the central directory before yielding its first entry.
    checkDirectory(0, length);
    const buffer = new Uint8Array(Math.min(length, this.size - index));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await this.file.read(buffer, offset, buffer.length - offset, index + offset);
      if (!bytesRead) throw new TransferError('changed');
      offset += bytesRead;
    }
    return buffer;
  }
}

export function checkDirectory(entries: number, bytes: number) {
  if (entries > archiveLimits.entries || bytes > archiveLimits.directory)
    throw new TransferError('limit');
}

export function checkSize(size: number, total: number) {
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > archiveLimits.document ||
    total + size > archiveLimits.expanded
  )
    throw new TransferError('limit');
  return total + size;
}

function archiveFailure(error: unknown): never {
  if (error instanceof TransferError) throw error;
  throw new TransferError('archive');
}

export async function readEntry(entry: FileEntry) {
  const bytes = new Uint8Array(checkSize(entry.uncompressedSize, 0));
  let offset = 0;
  try {
    await entry.getData(
      new WritableStream<Uint8Array>({
        write(chunk) {
          if (chunk.length > bytes.length - offset) throw new TransferError('limit');
          bytes.set(chunk, offset);
          offset += chunk.length;
        },
      }),
      { checkSignature: true, checkOverlappingEntry: true },
    );
  } catch (error) {
    archiveFailure(error);
  }
  if (offset !== bytes.length) throw new TransferError('archive');
  return bytes;
}

export async function readArchive(
  source: string | { file: string; accepted: ZipVersion },
  directories: readonly string[],
  consume: (entries: FileEntry[]) => Promise<void>,
) {
  // Export verification reads our own staged file. Only imports have an accepted source.
  const { file, accepted } = typeof source === 'string' ? { file: source } : source;
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat({ bigint: true });
    const version = zipVersion(stat);
    if (accepted) {
      checkZipVersion(accepted, stat, 'beforeRead');
      await checkZipPath(file, version);
    }
    const reader = new ZipReader(new LocalReader(handle, Number(stat.size)), {
      ...codec,
      strictness: 'strict',
    });
    try {
      const entries: FileEntry[] = [];
      const seen = new Set<string>();
      let total = 0;
      try {
        for await (const entry of reader.getEntriesGenerator()) {
          checkDirectory(seen.size + 1, reader.directoryLength ?? 0);
          const name = entry.filename;
          const key = name.normalize('NFC').toLowerCase();
          const kind = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (entry.encrypted) throw new TransferError('archive');
          if (
            seen.has(key) ||
            entry.symlink ||
            (kind && kind !== (entry.directory ? 0o040000 : 0o100000)) ||
            /[\\:\x00-\x1f]/.test(name)
          )
            throw new TransferError('layout');
          seen.add(key);
          if (entry.directory) {
            if (!directories.includes(name) || entry.uncompressedSize !== 0)
              throw new TransferError('layout');
          } else {
            total = checkSize(entry.uncompressedSize, total);
            entries.push(entry);
          }
        }
      } catch (error) {
        archiveFailure(error);
      }
      if (!entries.length) throw new TransferError('layout');
      await consume(entries);
    } finally {
      await reader.close();
    }
    if (accepted) checkZipVersion(version, await handle.stat({ bigint: true }));
    return version;
  } finally {
    await handle.close();
  }
}

export async function writeArchive(
  file: string,
  directories: readonly string[],
  files: AsyncIterable<{ path: string; bytes: Uint8Array }>,
) {
  // Publication exclusively creates an empty destination. Never truncate a replacement.
  const handle = await fs.open(file, 'r+');
  try {
    if ((await handle.stat()).size) throw new TransferError('target');
    const writer = new ZipWriter(
      new WritableStream<Uint8Array>({ write: (chunk) => handle.writeFile(chunk) }),
      codec,
    );
    for (const name of directories) await writer.add(name, undefined, { directory: true });
    let count = directories.length,
      total = 0;
    for await (const { path, bytes } of files) {
      checkDirectory(++count, 0);
      total = checkSize(bytes.length, total);
      await writer.add(path, new Uint8ArrayReader(bytes));
    }
    await writer.close();
    await handle.sync();
  } finally {
    await handle.close();
  }
}
