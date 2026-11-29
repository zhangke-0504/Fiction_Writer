import { diffChars, diffLines } from 'diff';

export interface BodyEdit {
  from: number;
  to: number;
  fromAfter: number;
  toAfter: number;
  before: string;
  after: string;
  lineDiff?: {
    before: string;
    from: number;
    to: number;
    fromAfter: number;
    toAfter: number;
    added: number;
    removed: number;
  };
}

const limits = { timeout: 100, maxEditLength: 4_096 };

function trimEdit(before: string, after: string, from: number, fromAfter: number): BodyEdit {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  const leading = before.charCodeAt(start - 1);
  if (leading >= 0xd800 && leading <= 0xdbff) start--;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - end - 1] === after[after.length - end - 1]
  )
    end++;
  const trailing = before.charCodeAt(before.length - end);
  if (end > 0 && trailing >= 0xdc00 && trailing <= 0xdfff) end--;
  return {
    from: from + start,
    to: from + before.length - end,
    fromAfter: fromAfter + start,
    toAfter: fromAfter + after.length - end,
    before: before.slice(start, before.length - end),
    after: after.slice(start, after.length - end),
  };
}

/** Group neighbouring changed source lines while keeping the exact text needed for Undo. */
export function bodyHunks(before: string, after: string): BodyEdit[] {
  if (before === after) return [];
  const diff = diffLines(before, after, limits);
  if (!diff) return [trimEdit(before, after, 0, 0)];
  const edits: BodyEdit[] = [];
  let from = 0,
    fromAfter = 0,
    removed = '',
    added = '',
    removedLines = 0,
    addedLines = 0;
  const flush = () => {
    if (removed !== added) {
      edits.push({
        ...trimEdit(removed, added, from, fromAfter),
        lineDiff: {
          before: removed,
          from,
          to: from + removed.length,
          fromAfter,
          toAfter: fromAfter + added.length,
          added: addedLines,
          removed: removedLines,
        },
      });
    }
    from += removed.length;
    fromAfter += added.length;
    removed = added = '';
    removedLines = addedLines = 0;
  };
  for (const part of diff) {
    if (part.removed) {
      removed += part.value;
      removedLines += part.count;
    } else if (part.added) {
      added += part.value;
      addedLines += part.count;
    } else {
      flush();
      from += part.value.length;
      fromAfter += part.value.length;
    }
  }
  flush();
  return edits;
}

function laterEdits(before: string, after: string): BodyEdit[] {
  const edits: BodyEdit[] = [];
  for (const hunk of bodyHunks(before, after)) {
    // Refine within changed lines so two authors can independently edit the same paragraph.
    const parts = diffChars(hunk.before, hunk.after, limits);
    if (!parts) {
      edits.push(hunk);
      continue;
    }
    let from = hunk.from,
      fromAfter = hunk.fromAfter;
    for (const part of parts) {
      if (part.removed || part.added) {
        const oldText = part.removed ? part.value : '';
        const newText = part.added ? part.value : '';
        edits.push(trimEdit(oldText, newText, from, fromAfter));
      }
      if (!part.added) from += part.value.length;
      if (!part.removed) fromAfter += part.value.length;
    }
  }
  return edits;
}

type Position = { from: number; to: number };
type Mapping = Position | 'changed' | 'ambiguous';

export function mapBodyRanges(before: string, after: string, ranges: readonly Position[]): Mapping[] {
  if (before === after) return [...ranges];
  const edits = laterEdits(before, after);
  return ranges.map(({ from, to }) => {
    let offset = 0,
      left = 0,
      right = before.length;
    for (const edit of edits) {
      if (
        (edit.from === from && from === to && edit.from === edit.to) ||
        (edit.from < to && edit.to > from)
      )
        return 'changed';
      if (edit.to <= from) {
        offset += edit.after.length - edit.before.length;
        left = edit.to;
      } else {
        right = edit.from;
        break;
      }
    }
    const mapped = { from: from + offset, to: to + offset };
    if (after.slice(mapped.from, mapped.to) !== before.slice(from, to)) return 'changed';
    // A diff alone can align the wrong copy of repeated text. Require a unique unchanged witness.
    const start = Math.max(left, from - 48);
    const end = Math.min(right, to + 48);
    const witness = before.slice(start, end);
    if (
      !witness ||
      (start === from &&
        end === to &&
        !(from === 0 && mapped.from === 0) &&
        !(to === before.length && mapped.to === after.length)) ||
      before.indexOf(witness) !== start ||
      before.lastIndexOf(witness) !== start ||
      after.indexOf(witness) !== start + offset ||
      after.lastIndexOf(witness) !== start + offset
    )
      return 'ambiguous';
    return mapped;
  });
}
