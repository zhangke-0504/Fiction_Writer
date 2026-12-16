import { invertedEffects } from '@codemirror/commands';
import { Annotation, StateEffect, StateField } from '@codemirror/state';
import type { ReviewRange, ReviewReplacement } from '../shared/edit-review';
import { mapReviewRanges } from '../shared/review-ranges';

export const external = Annotation.define<boolean>();
export const bindRanges = StateEffect.define<ReviewRange[]>();
// An inverse text change alone cannot distinguish restoring a deleted green line
// from ordinary typing next to a red-only anchor.
const restoreRanges = StateEffect.define<ReviewRange[]>({
  // The snapshot uses pre-edit coordinates. A history remap is in post-edit
  // space (which may be shorter). Use the live inverse in that case. Grouped
  // typing keeps its first, unremapped snapshot.
  map: () => undefined,
});
export const trackedRanges = StateField.define<ReviewRange[]>({
  create: () => [],
  update(previous, transaction) {
    for (const effect of transaction.effects) if (effect.is(bindRanges)) return effect.value;
    if (!transaction.docChanged || !previous.length) return previous;
    if (transaction.annotation(external)) return [];
    const changes: ReviewReplacement[] = [];
    transaction.changes.iterChanges((from, to, _a, _b, insert) => {
      changes.push({ from, to, insert: insert.toString() });
    });
    const mapped = mapReviewRanges(previous, changes);
    // A grouped undo contains inverses from newest to oldest. Never bring back a resolved member.
    for (let i = transaction.effects.length - 1; i >= 0; i--) {
      const effect = transaction.effects[i];
      if (effect.is(restoreRanges)) {
        const prior = new Map(effect.value.map((r) => [r.source, r]));
        return mapped.map((r) => prior.get(r.source) ?? r);
      }
    }
    return mapped;
  },
});
export const reviewHistory = invertedEffects.of((transaction) => {
  const ranges = transaction.startState.field(trackedRanges);
  return ranges.length && transaction.docChanged && !transaction.annotation(external)
    ? [restoreRanges.of(ranges)]
    : [];
});
