import { promises as fs, type BigIntStats } from 'node:fs';
import type { TransferProblem } from '../shared/contracts.js';
import { documentStamp } from './document-stamp.js';

export class TransferError extends Error {
  constructor(readonly problem: TransferProblem) {
    super(problem);
  }
}

export async function identity(file: string) {
  const s = await fs.lstat(file, { bigint: true });
  return [s.dev, s.ino, s.birthtimeNs].join('/');
}

async function pathStat(file: string) {
  try {
    return await fs.lstat(file, { bigint: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

export async function transferStat(file: string) {
  const stat = await pathStat(file);
  if (stat && !stat.isFile()) throw new TransferError('invalid');
  return stat;
}

export async function fileStamp(file: string) {
  const stat = await transferStat(file);
  return stat && documentStamp(stat);
}

export function fileId({ dev, ino }: BigIntStats) {
  return dev > 0n && ino > 0n ? `${dev}/${ino}` : undefined;
}

// Keep the source version independent of fs.Stats across the worker boundary.
export function zipVersion({ dev, ino, birthtimeNs, size, mtimeNs, ctimeNs }: BigIntStats) {
  return { dev, ino, birthtimeNs, size, mtimeNs, ctimeNs };
}
export type ZipVersion = ReturnType<typeof zipVersion>;

type ZipCheck = 'beforeRead' | 'strict';

export function checkZipVersion(
  expected: ZipVersion,
  stat: BigIntStats | undefined,
  phase: ZipCheck = 'strict',
  platform = process.platform,
) {
  if (
    !stat?.isFile() ||
    stat.dev !== expected.dev ||
    stat.ino !== expected.ino ||
    stat.birthtimeNs !== expected.birthtimeNs ||
    stat.size !== expected.size ||
    stat.mtimeNs !== expected.mtimeNs
  )
    throw new TransferError('changed');
  // A Windows metadata update can follow a rename without changing the ZIP bytes.
  // Once the reader has chosen its version, even a status-only change is a conflict.
  if (stat.ctimeNs === expected.ctimeNs) return;
  if (phase === 'beforeRead' && platform === 'win32' && fileId(stat) && stat.birthtimeNs !== 0n) return;
  throw new TransferError('changed');
}

export async function checkZipPath(file: string, expected: ZipVersion, phase: ZipCheck = 'strict') {
  checkZipVersion(expected, await pathStat(file), phase);
}
