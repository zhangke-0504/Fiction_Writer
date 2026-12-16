import type { Manuscript } from '../shared/contracts.js';
import type { EditReviewDraft, ReviewRange, ReviewReplacement } from '../shared/edit-review.js';
import {
  bindReviewRange,
  editorText,
  mapReviewRanges,
  reviewOffsets,
  validReviewRange,
} from '../shared/review-ranges.js';
import { digest } from './documents.js';
import { mapBodyRanges } from './edit-review-diff.js';
import type { ReviewPart } from './edit-review-units.js';

type Position = { from: number; to: number };
type Conflict = 'missing' | 'changed' | 'ambiguous';
type Location = Position | Conflict;
export type Binding = { range: ReviewRange; restore: string };
export type SavedRanges = { revision: string; body: string; members: Binding[] };
export type Target = ReviewReplacement & { binding?: Binding; line?: Position };

// The part id contains the originating commit and document. A later publication
// can reuse its index, but must not inherit its author's range.
export function reviewSource(part: ReviewPart) {
  return digest(JSON.stringify([part.id, part.hunkId, part.after.revision]));
}

function locateOriginal(
  parts: readonly ReviewPart[],
  current?: Manuscript,
  lineLocations?: Map<ReviewPart, Position>,
) {
  const locations = new Map<ReviewPart, Location>();
  const snapshots = new Map<Manuscript, ReviewPart[]>();
  for (const part of parts) {
    if (!current) locations.set(part, 'missing');
    else if (!part.edit) locations.set(part, { from: 0, to: 0 });
    else snapshots.set(part.after, [...(snapshots.get(part.after) ?? []), part]);
  }
  if (current)
    for (const [snapshot, group] of snapshots) {
      const ranges = group.map(({ edit }) => ({ from: edit!.fromAfter, to: edit!.toAfter }));
      const lineRanges = lineLocations
        ? group.flatMap((part) => {
            const line = part.edit?.lineDiff;
            return line ? [{ part, from: line.fromAfter, to: line.toAfter }] : [];
          })
        : [];
      const mapped = mapBodyRanges(snapshot.body, current.body, [...ranges, ...lineRanges]);
      group.forEach((part, index) => locations.set(part, mapped[index]));
      lineRanges.forEach(({ part }, index) => {
        const line = mapped[group.length + index];
        const exact = locations.get(part);
        if (
          typeof line === 'object' &&
          typeof exact === 'object' &&
          line.from <= exact.from &&
          line.to >= exact.to
        )
          lineLocations?.set(part, line);
      });
    }
  return locations;
}

/** Resolve actual file offsets for committing an inverse, and normalized editor
 * offsets for the same member. Never take replacement text from the renderer. */
export function locateParts(parts: readonly ReviewPart[], current?: Manuscript, saved?: SavedRanges) {
  const result = new Map<ReviewPart, Target | Conflict>();
  if (!current) {
    for (const part of parts) result.set(part, 'missing');
    return result;
  }
  const offsets = reviewOffsets(current.body);
  const members = new Map(saved?.members.map((m) => [m.range.source, m]));
  const original: ReviewPart[] = [];
  const tracked: { part: ReviewPart; member: Binding }[] = [];
  for (const part of parts) {
    const member = members.get(reviewSource(part));
    if (member) tracked.push({ part, member });
    else original.push(part);
  }
  if (saved && tracked.length) {
    const mapped = mapBodyRanges(
      saved.body,
      editorText(current.body),
      tracked.map(({ member }) => member.range),
    );
    tracked.forEach(({ part, member }, i) => {
      const at = mapped[i];
      if (member.range.blocked || typeof at === 'string') {
        result.set(part, member.range.blocked ? 'ambiguous' : (at as Conflict));
        return;
      }
      const line = { from: offsets.file(at.from), to: offsets.file(at.to) };
      const binding = { range: { ...member.range, from: at.from, to: at.to }, restore: member.restore };
      result.set(part, { ...line, insert: member.restore, line, binding });
    });
  }
  const lines = new Map<ReviewPart, Position>();
  for (const [part, at] of locateOriginal(original, current, lines)) {
    if (typeof at === 'string') {
      result.set(part, at);
      continue;
    }
    const edit = part.edit;
    const line = lines.get(part);
    const binding =
      edit &&
      bindReviewRange(
        reviewSource(part),
        current.body,
        offsets,
        at,
        edit.before,
        line,
        edit.lineDiff ? edit.lineDiff.added === 0 : !edit.after,
      );
    result.set(part, { ...at, insert: edit?.before ?? '', binding, line });
  }
  return result;
}

export function mappedBinding(binding: Binding, range: ReviewRange, text: string): Binding {
  const { source, deletion } = binding.range;
  const { from, to, tail, empty } = range;
  const restore = editorText(binding.restore);
  if (
    range.source !== source ||
    range.deletion !== deletion ||
    range.blocked ||
    typeof tail !== 'boolean' ||
    !validReviewRange(range, text)
  )
    return { range: { source, deletion, from: 0, to: 0, tail: false, blocked: true }, restore };
  return { range: { source, from, to, tail, deletion, ...(empty && { empty: true }) }, restore };
}

/** Work on a copy until the managed write actually commits. All positions here
 * refer to the decision's draft, not the file that will be replaced. */
export function undoInDraft(draft: EditReviewDraft, current: Manuscript, targets: Target[]) {
  if (draft.base !== current.revision || draft.baseText !== current.body) return;
  const ranges = new Map(draft.ranges?.map((r) => [r.source, r]));
  const changes: ReviewReplacement[] = [];
  for (const target of targets) {
    const binding = target.binding;
    const range = binding && ranges.get(binding.range.source);
    if (range && binding) {
      const mapped = mappedBinding(binding, range, draft.text);
      if (mapped.range.blocked) return;
      changes.push({ from: range.from, to: range.to, insert: mapped.restore });
      ranges.delete(range.source);
    } else {
      // Legacy or unobserved draft: only carry a provably disjoint change.
      const [position] = mapBodyRanges(current.body, draft.text, [target]);
      if (typeof position === 'string') return;
      changes.push({ ...position, insert: editorText(target.insert) });
    }
  }
  changes.sort((a, b) => a.from - b.from);
  let text = draft.text;
  for (let i = changes.length - 1; i >= 0; i--) {
    const { from, to, insert } = changes[i];
    if (i && (changes[i - 1].to > from || changes[i - 1].from === from)) return;
    text = text.slice(0, from) + insert + text.slice(to);
  }
  return { text, ranges: mapReviewRanges([...ranges.values()], changes, false) };
}

/** Shift surviving saved ranges by known reverse edits, not a text search that
 * might match the wrong copy of a repeated sentence. */
export function afterUndo(
  saved: SavedRanges,
  current: Manuscript,
  targets: Target[],
  body: string,
  revision: string,
) {
  const removed = new Set(targets.map((target) => target.binding?.range.source));
  const members = saved.members.filter((member) => !removed.has(member.range.source));
  const offsets = reviewOffsets(current.body);
  const edits = targets
    .map(({ from, to, insert }) => ({
      from: offsets.editor(from),
      to: offsets.editor(to),
      insert: editorText(insert),
    }))
    .reverse();
  const locations = mapBodyRanges(
    saved.body,
    editorText(current.body),
    members.map((m) => m.range),
  );
  const updated = members.map((member, i) => {
    const at = locations[i];
    if (typeof at === 'object' && !member.range.blocked) {
      const [range] = mapReviewRanges([{ ...member.range, from: at.from, to: at.to }], edits, false);
      if (!range.blocked) return { ...member, range };
    }
    return { ...member, range: { ...member.range, blocked: true, from: 0, to: 0, tail: false } };
  });
  return { body: editorText(body), revision, members: updated };
}
