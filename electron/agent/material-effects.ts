import { digest } from '../documents.js';

// Only these optional associations can be explicitly cleared with null.
export const placementFields = ['setupChapterId', 'payoffChapterId', 'setupBeatId', 'payoffBeatId'];

/** The same whole-paragraph boundary applies to an actual append and to a later
 * complete read. The Run only retains the trimmed addition's length and digest. */
export function containsOutlineAddition(
  body: string,
  addition: string | { length: number; hash: string },
) {
  if (!addition.length) return false;
  const text = '\n\n' + body.trimEnd() + '\n\n';
  const boundary = '\n\n';
  if (typeof addition === 'string') return text.includes(boundary + addition + boundary);
  for (let i = 0; i >= 0; i = text.indexOf(boundary, i + 1)) {
    const start = i + boundary.length;
    const end = start + addition.length;
    if (end + boundary.length > text.length) break;
    if (text.startsWith(boundary, end) && digest(text.slice(start, end)) === addition.hash) return true;
  }
  return false;
}
