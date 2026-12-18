import { StateEffect, StateField, type Text, type Range, type Transaction } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { EditReviewHunk, ReviewRange } from '../shared/edit-review';
import { bindRanges, external, trackedRanges } from './review-tracking';

function reviewSign(document: Document, change: 'add' | 'remove') {
  const sign = document.createElement('span');
  sign.className = 'edit-review-sign';
  sign.dataset.reviewSign = change;
  sign.setAttribute('aria-hidden', 'true');
  sign.textContent = change === 'add' ? '+' : '−';
  return sign;
}

class AddedLineSign extends WidgetType {
  toDOM(view: EditorView) {
    return reviewSign(view.dom.ownerDocument, 'add');
  }
}

const addedLineSign = new AddedLineSign();

class PreviousText extends WidgetType {
  constructor(
    readonly hunkId: string,
    readonly text: string,
    readonly label: string,
    readonly current: boolean,
  ) {
    super();
  }

  eq(other: PreviousText) {
    return (
      this.hunkId === other.hunkId &&
      this.text === other.text &&
      this.label === other.label &&
      this.current === other.current
    );
  }

  toDOM(view: EditorView) {
    const document = view.dom.ownerDocument;
    const element = document.createElement('div');
    element.className = `edit-review-deleted${this.current ? ' edit-review-current' : ''}`;
    element.dataset.reviewHunk = this.hunkId;
    element.setAttribute('role', 'group');
    element.setAttribute('aria-label', this.label);
    const lines = this.text.split(/\r\n|\r|\n/);
    if (/\r$|\n$/.test(this.text)) lines.pop();
    for (const line of lines) {
      const row = document.createElement('div');
      row.className = 'edit-review-deleted-line';
      const contents = document.createElement('span');
      contents.textContent = line;
      row.append(reviewSign(document, 'remove'), contents);
      element.append(row);
    }
    return element;
  }
}

type Display = { hunks: EditReviewHunk[]; label: string; activeId?: string };
type Lines = { first: number; last: number; end: number; span: ReviewRange };
type ReviewDecorations = {
  display: Display | null;
  decorations: DecorationSet;
  lines: readonly (Lines | undefined)[];
};

const empty: ReviewDecorations = { display: null, decorations: Decoration.none, lines: [] };
export const setReviewDisplay = StateEffect.define<Display | null>();

function located(span: ReviewRange | undefined, text: Text): span is ReviewRange {
  return (
    !!span &&
    !span.blocked &&
    span.from >= 0 &&
    span.from <= span.to - Number(span.tail) &&
    span.to <= text.length
  );
}

function lineBounds(text: Text, span: ReviewRange): Lines {
  const first = text.lineAt(span.from);
  const last = text.lineAt(span.to - Number(span.tail));
  return { first: first.from, last: last.from, end: last.to, span };
}

function addHunk(
  text: Text,
  display: Display,
  reviewIndex: number,
  lines: Lines,
  ranges: Range<Decoration>[],
  markedLines: Set<number>,
) {
  const hunk = display.hunks[reviewIndex];
  const { span } = lines;
  const current = display.activeId === hunk.id;
  const activeClass = current ? ' edit-review-current' : '';
  const to = span.to - Number(span.tail);
  const attributes = { 'data-review-hunk': hunk.id };
  const previousText = hunk.lineDiff?.before ?? hunk.before;
  // Keep this owner in the decoration spec so a local update can remove the
  // whole hunk, including its otherwise anonymous plus signs.
  if (!span.deletion && (!span.empty || !previousText)) {
    for (let from = lines.first; from <= lines.last; from = text.lineAt(from).to + 1) {
      ranges.push(
        Decoration.line({
          reviewIndex,
          attributes: { ...attributes, class: `edit-review-added-line${activeClass}` },
        }).range(from),
      );
      if (!markedLines.has(from)) {
        markedLines.add(from);
        ranges.push(Decoration.widget({ reviewIndex, widget: addedLineSign, side: -1 }).range(from));
      }
    }
  }
  if (span.from < to && hunk.after.trim())
    ranges.push(
      Decoration.mark({ reviewIndex, class: 'edit-review-inserted', attributes }).range(span.from, to),
    );
  if (previousText) {
    const widget = Decoration.widget({
      reviewIndex,
      widget: new PreviousText(hunk.id, previousText, display.label, current),
      block: true,
      side: -1,
    });
    ranges.push(widget.range(lines.first));
  }
}

function fullDisplay(text: Text, display: Display, positions: ReadonlyMap<string, ReviewRange>) {
  const ranges: Range<Decoration>[] = [];
  const markedLines = new Set<number>();
  const lines = display.hunks.map((hunk, index) => {
    const span = hunk.tracking && positions.get(hunk.tracking.source);
    if (!located(span, text)) return;
    const bounds = lineBounds(text, span);
    addHunk(text, display, index, bounds, ranges, markedLines);
    return bounds;
  });
  return { display, decorations: Decoration.set(ranges, true), lines };
}

function localDisplay(
  previous: ReviewDecorations,
  display: Display,
  positions: ReadonlyMap<string, ReviewRange>,
  transaction: Transaction,
) {
  const { changes, newDoc } = transaction;
  const dirty = new Set<number>();
  const nextLines = display.hunks.map((hunk, i) => {
    const source = hunk.tracking?.source;
    if (source === undefined) return;
    const oldLines = previous.lines[i];
    const oldSpan = oldLines?.span;
    const nextSpan = positions.get(source);
    const activeChanged = (previous.display?.activeId === hunk.id) !== (display.activeId === hunk.id);
    if (!located(nextSpan, newDoc)) {
      if (oldLines) dirty.add(i);
      return;
    }
    if (
      oldLines &&
      oldSpan &&
      !activeChanged &&
      !changes.touchesRange(oldLines.first, oldLines.end) &&
      nextSpan.from === changes.mapPos(oldSpan.from) &&
      nextSpan.to === changes.mapPos(oldSpan.to) &&
      nextSpan.tail === oldSpan.tail &&
      nextSpan.deletion === oldSpan.deletion &&
      nextSpan.empty === oldSpan.empty
    ) {
      const offset = nextSpan.from - oldSpan.from;
      return offset
        ? {
            first: oldLines.first + offset,
            last: oldLines.last + offset,
            end: oldLines.end + offset,
            span: nextSpan,
          }
        : oldLines;
    }
    dirty.add(i);
    return lineBounds(newDoc, nextSpan);
  });

  // A large cross-hunk replacement has little to reuse. Avoid a quadratic
  // search for shared lines when rebuilding many adjacent hunks together.
  if (dirty.size > 8) return fullDisplay(newDoc, display, positions);
  const overlaps = (a: Lines | undefined, b: Lines | undefined) =>
    a && b && a.first <= b.last && b.first <= a.last;
  let filterFrom = Infinity;
  let filterTo = 0;
  for (const i of dirty) {
    const old = previous.lines[i];
    const next = nextLines[i];
    // Sharing a line can change which hunk owns its single plus sign or
    // the order of widgets at the same position. Rebuild in display order.
    if (
      (old || next) &&
      nextLines.some(
        (other, j) => !dirty.has(j) && (overlaps(old, previous.lines[j]) || overlaps(next, other)),
      )
    )
      return fullDisplay(newDoc, display, positions);
    if (old) {
      filterFrom = Math.min(filterFrom, old.first);
      filterTo = Math.max(filterTo, old.end);
    }
  }
  let decorations = previous.decorations;
  if (filterFrom !== Infinity) {
    decorations = decorations.update({
      filterFrom,
      filterTo,
      filter: (_from, _to, decoration) => !dirty.has(decoration.spec.reviewIndex),
    });
  }
  decorations = decorations.map(changes);
  const additions: Range<Decoration>[] = [];
  const markedLines = new Set<number>();
  for (const i of dirty) {
    const next = nextLines[i];
    if (next) addHunk(newDoc, display, i, next, additions, markedLines);
  }
  return {
    display,
    decorations: decorations.update({ add: additions, sort: true }),
    lines: nextLines,
  };
}

export const reviewDecorations = StateField.define<ReviewDecorations>({
  create: () => empty,
  update(previous, transaction) {
    let display = previous.display;
    for (const effect of transaction.effects) if (effect.is(setReviewDisplay)) display = effect.value;
    if (!display) return empty;
    const tracked = transaction.state.field(trackedRanges);
    const oldTracked = transaction.startState.field(trackedRanges);
    const sameDisplay =
      previous.display?.hunks === display.hunks && previous.display.label === display.label;
    if (
      sameDisplay &&
      previous.display?.activeId === display.activeId &&
      !transaction.docChanged &&
      tracked === oldTracked
    )
      return previous;
    const positions = new Map(tracked.map((span) => [span.source, span]));
    if (
      !sameDisplay ||
      transaction.annotation(external) ||
      transaction.effects.some((effect) => effect.is(bindRanges) && tracked !== oldTracked)
    )
      return fullDisplay(transaction.newDoc, display, positions);
    return localDisplay(previous, display, positions, transaction);
  },
  provide: (field) => EditorView.decorations.from(field, (state) => state.decorations),
});
