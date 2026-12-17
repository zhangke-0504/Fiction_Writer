import { promises as fs } from 'node:fs';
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
export async function fileStamp(file: string) {
  const s = await fs.lstat(file, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (!s) return undefined;
  if (!s.isFile()) throw new TransferError('invalid');
  return documentStamp(s);
}
