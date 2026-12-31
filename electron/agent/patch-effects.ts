import { digest } from '../documents.js';
import {
  indexChapterParagraphs,
  stripParagraphPrefix,
  type IndexedParagraph,
  type ParagraphBlockEdit,
  type ProseEdit,
} from './chapter-patch.js';

export type PatchRequest =
  { blocks: ParagraphBlockEdit[] } | { edits: ProseEdit[] } | { gap: { left: string; right: string } };
type Stamp = { length: number; hash: string };
// Inside a paragraph, record a small local boundary and its distance from the
// edge. At a paragraph break, identify the neighbour (or the document edge).
type Edge = { offset: number; anchor?: Stamp };
export type PatchEffect =
  | { kind: 'unlocated'; id: string }
  | { kind: 'gap'; id: string; left: Stamp; right: Stamp }
  | { kind: 'passage'; id: string; left: Edge; right: Edge; before?: Stamp; after: Stamp };

const stamp = (s: string): Stamp => ({ length: s.length, hash: digest(s) });
const equal = (s: string, expected: Stamp) =>
  s.length === expected.length && digest(s) === expected.hash;

function edge(
  inline: string,
  neighbour: IndexedParagraph | undefined,
  side: 'left' | 'right' | 'sentenceEnd',
): Edge {
  if (!inline) return { offset: 0, anchor: neighbour && stamp(neighbour.text) };
  // An adjacent sentence isn't part of the target. If the quote already
  // includes the stop, do not use the following sentence to locate it.
  if (side === 'sentenceEnd') return { offset: inline.length };
  const window = side === 'left' ? inline.slice(-48) : inline.slice(0, 48);
  const sample =
    side === 'left'
      ? (window.match(/[。！？.!?\n][^。！？.!?\n]*$/u)?.[0] ?? window)
      : window.split(/(?<=[。！？.!?\n])/u, 1)[0];
  return { offset: inline.length, anchor: stamp(sample) };
}

/** Only the snapshots already opened/composed by the tool. The result is absent
 * on conflict: a stale paragraph number gives no evidence of its old contents. */
export function describePatches(body: string, request: PatchRequest, result?: string): PatchEffect[] {
  if ('gap' in request) {
    const { left, right } = request.gap;
    return [
      {
        kind: 'gap',
        id: digest(JSON.stringify(['gap', left, right])),
        left: stamp(left),
        right: stamp(right),
      },
    ];
  }
  const original = indexChapterParagraphs(body);
  const effects: PatchEffect[] = [];
  const ranges: { id: string; start: number; end: number; replacement: string }[] = [];
  if ('blocks' in request) {
    for (const { from, to, replacement } of request.blocks) {
      const first = original[from - 1],
        last = original[to - 1];
      const cleaned = stripParagraphPrefix(replacement);
      const id = digest(JSON.stringify(['blocks', from, to, cleaned]));
      if (!first || !last || from > to) effects.push({ kind: 'unlocated', id });
      else
        ranges.push({
          id,
          start: first.start,
          end: last.end,
          replacement: cleaned.trim() ? cleaned : '',
        });
    }
  } else {
    for (const { quote, replacement } of request.edits) {
      if (quote === replacement) continue;
      const start = body.indexOf(quote);
      const id = digest(JSON.stringify(['quote', quote, replacement]));
      if (start < 0 || !quote || body.indexOf(quote, start + 1) >= 0)
        effects.push({ kind: 'unlocated', id });
      else ranges.push({ id, start, end: start + quote.length, replacement });
    }
  }
  // For a batch, neighbours may themselves have been changed. Locate them in
  // the actual result, not a replay of the write. Block deletions also consume a
  // separator, so retain their original outer boundaries instead.
  const updated =
    result !== undefined &&
    ranges.length > 1 &&
    (!('blocks' in request) || ranges.every((r) => r.replacement));
  const snapshot = updated ? result : body;
  const paragraphs = updated ? indexChapterParagraphs(snapshot) : original;
  let shift = 0;
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    const { id, replacement } = range;
    const start = range.start + shift,
      end = updated ? start + replacement.length : range.end;
    shift = end - range.end;
    const first = paragraphs.findIndex((p) => p.start <= start && start < p.end);
    const last = paragraphs.findIndex((p) => p.start < end && end <= p.end);
    if (first < 0 || last < first) {
      effects.push({ kind: 'unlocated', id });
      continue;
    }
    effects.push({
      kind: 'passage',
      id,
      left: edge(snapshot.slice(paragraphs[first].start, start), paragraphs[first - 1], 'left'),
      right: edge(
        snapshot.slice(end, paragraphs[last].end),
        paragraphs[last + 1],
        /[。！？.!?\n]$/u.test(replacement) ? 'sentenceEnd' : 'right',
      ),
      before:
        result !== undefined || 'edits' in request
          ? stamp(body.slice(range.start, range.end))
          : undefined,
      after: stamp(replacement),
    });
  }
  return effects;
}

function atEdge(boundary: Edge, neighbour?: IndexedParagraph) {
  return boundary.anchor ? !!neighbour && equal(neighbour.text, boundary.anchor) : !neighbour;
}

export function patchSnapshot(body: string) {
  const paragraphs = indexChapterParagraphs(body);
  return {
    body,
    paragraphs,
    starts: new Set(paragraphs.map((p) => p.start)),
    ends: new Set(paragraphs.map((p) => p.end)),
  };
}
export type PatchSnapshot = ReturnType<typeof patchSnapshot>;

// Only a full current body is used here. A unique match must agree with a
// location boundary as well as the text; a bare substring isn't evidence.
export function patchVerdict(
  effect: PatchEffect,
  { body, paragraphs, starts, ends }: PatchSnapshot,
): boolean | undefined {
  if (effect.kind === 'unlocated') return;
  if (effect.kind === 'gap') {
    const { left, right } = effect;
    let verdict: boolean | undefined;
    for (const match of body.matchAll(/\n{2,}/g)) {
      const start = match.index,
        end = start + match[0].length;
      if (
        start < left.length ||
        !equal(body.slice(start - left.length, start), left) ||
        !equal(body.slice(end, end + right.length), right)
      )
        continue;
      if (verdict !== undefined) return;
      verdict = match[0].length === 2;
    }
    return verdict;
  }
  const { left, right, after, before } = effect;
  if (!after.length && !left.offset && !right.offset) {
    // Deleting a whole block joins its two neighbours, absorbing one separator.
    let joins = 0;
    for (let i = 0; i <= paragraphs.length; i++)
      if (atEdge(left, paragraphs[i - 1]) && atEdge(right, paragraphs[i])) joins++;
    return joins === 1 ? true : undefined;
  }
  const candidates = new Set<number>();
  for (const [i, p] of paragraphs.entries()) {
    if (left.offset ? p.text.length >= left.offset : atEdge(left, paragraphs[i - 1]))
      candidates.add(p.start + left.offset);
    if (
      right.offset ? right.anchor && p.text.length >= right.offset : atEdge(right, paragraphs[i + 1])
    ) {
      candidates.add(p.end - right.offset - after.length);
      if (before) candidates.add(p.end - right.offset - before.length);
    }
  }
  let verdict: boolean | undefined;
  for (const start of candidates) {
    if (start < 0) continue;
    if (
      left.offset
        ? !equal(body.slice(start - left.anchor!.length, start), left.anchor!)
        : !starts.has(start)
    )
      continue;
    const fits = (sample: Stamp) => {
      const end = start + sample.length;
      if (
        right.offset
          ? right.anchor && !equal(body.slice(end, end + right.anchor.length), right.anchor)
          : !ends.has(end)
      )
        return false;
      return equal(body.slice(start, end), sample);
    };
    const met = fits(after);
    if (!met && (!before || !fits(before))) continue;
    if (verdict !== undefined) return;
    verdict = met;
  }
  return verdict;
}
