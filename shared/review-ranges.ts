import type { ReviewRange, ReviewReplacement } from './edit-review.js';

type Position = { from: number; to: number };
export const editorText = (value: string) => value.replace(/\r\n?/g, '\n');

/** Translate the saved file's offsets without scanning the chapter once per hunk. */
export function reviewOffsets(body: string) {
  const crlf = Array.from(body.matchAll(/\r\n/g), (match) => match.index!);
  function offset(position: number, raw: boolean) {
    let lo = 0,
      hi = crlf.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (crlf[mid] - (raw ? mid : 0) < position) lo = mid + 1;
      else hi = mid;
    }
    return raw ? position + lo : position - lo;
  }
  return {
    editor: (position: number) => offset(position, false),
    file: (position: number) => offset(position, true),
  };
}

/** Invert only the exact substitution inside the currently displayed lines. */
export function bindReviewRange(
  source: string,
  body: string,
  offsets: ReturnType<typeof reviewOffsets>,
  exact: Position,
  before: string,
  lines?: Position,
  deletion = false,
) {
  // A mapped line can start mid-line after an earlier independent prefix was
  // added. Protect that prefix in restore, but include new edits at column 0.
  const first = lines?.from ?? exact.from;
  const start = deletion ? exact.from : first === 0 ? 0 : body.lastIndexOf('\n', first - 1) + 1;
  const nextBreak = body.indexOf('\n', Math.max(start, (lines?.to ?? exact.to) - 1));
  const end = deletion ? exact.to : nextBreak < 0 ? body.length : nextBreak + 1;
  const range: ReviewRange = {
    source,
    from: offsets.editor(start),
    to: offsets.editor(end),
    tail: end > start && body[end - 1] === '\n',
    deletion,
  };
  const restore = body.slice(start, exact.from) + before + body.slice(exact.to, end);
  return { range, restore };
}

export function validReviewRange(range: ReviewRange, text: string) {
  return (
    Number.isInteger(range.from) &&
    Number.isInteger(range.to) &&
    range.from >= 0 &&
    range.from <= range.to &&
    range.to <= text.length &&
    (!range.deletion || range.from === range.to) &&
    (!range.tail || (range.to > range.from && text[range.to - 1] === '\n'))
  );
}

function shift(range: ReviewRange, delta: number) {
  return delta ? { ...range, from: range.from + delta, to: range.to + delta } : range;
}

function applyEdit(range: ReviewRange, change: ReviewReplacement, local: boolean): ReviewRange {
  const { from, to, insert } = change;
  const delta = insert.length - (to - from);
  const end = range.to - Number(range.tail);
  if (to < range.from || (to === range.from && (from < to || !local))) return shift(range, delta);
  if (from > end || (from === end && !local)) return range;
  if (range.deletion) {
    // A red-only widget precedes any text typed at its anchor.
    return from >= range.from ? range : { ...range, blocked: true };
  }
  if (from === to) {
    if (from === range.from && insert.endsWith('\n')) return shift(range, delta);
    if (from === end && insert.startsWith('\n')) return range;
  }
  if (!local || from < range.from || to > range.to) return { ...range, blocked: true };
  const tail = to <= end ? range.tail : insert.endsWith('\n');
  const nextTo = range.to + delta;
  return { ...range, to: nextTo, tail, empty: nextTo - Number(tail) === range.from };
}

/** Changes use the transaction's original coordinates. Apply right to left. */
export function mapReviewRanges(
  ranges: ReviewRange[],
  changes: readonly ReviewReplacement[],
  local = true,
) {
  if (!changes.length) return ranges;
  return ranges.map((initial) => {
    let range = initial;
    for (let i = changes.length - 1; i >= 0 && !range.blocked; --i)
      range = applyEdit(range, changes[i], local);
    return range;
  });
}
