import type { ChangeSet, Text } from '@codemirror/state';

export function characterCount(text: string) {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

// CodeMirror stores one LF per line break. The only length change on import is CRLF → LF.
export function editorCharacterCount(source: string, characters: number, doc: Text) {
  return characters - (source.length - doc.length);
}

/** Include the unchanged neighbors of each edit, since a change can join or split a surrogate pair. */
export function changedCharacterCount(previous: number, before: Text, after: Text, changes: ChangeSet) {
  let pending: [number, number, number, number] | undefined;
  function apply() {
    if (!pending) return;
    const [fromA, toA, fromB, toB] = pending;
    previous +=
      characterCount(after.sliceString(fromB, toB)) - characterCount(before.sliceString(fromA, toA));
  }

  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    const startA = Math.max(0, fromA - 1);
    const endA = Math.min(before.length, toA + 1);
    const startB = Math.max(0, fromB - 1);
    const endB = Math.min(after.length, toB + 1);
    if (pending && startA < pending[1]) {
      pending[1] = endA;
      pending[3] = endB;
    } else {
      apply();
      pending = [startA, endA, startB, endB];
    }
  });
  apply();
  return previous;
}
