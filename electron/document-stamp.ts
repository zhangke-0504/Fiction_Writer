import type { BigIntStats } from 'node:fs';

export const documentStamp = ({ dev, ino, size, mtimeNs, ctimeNs }: BigIntStats) =>
  `${dev}/${ino}/${size}/${mtimeNs}/${ctimeNs}`;
