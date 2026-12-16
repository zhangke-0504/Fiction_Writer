import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { StateEffect, StateField, type Text, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import type { EditReviewDocument, EditReviewHunk, ReviewRange } from '../shared/edit-review';
import { reviewDocumentLabel, useEditReviewMessages } from './EditReviewPanel';
import { Icon } from './ui';
import { bindRanges, trackedRanges } from './review-tracking';
import { sameReviewDocument, type EditReview } from './use-edit-review';

export type MarkdownReview = {
  controller: EditReview;
  document: EditReviewDocument;
  showPositions: boolean;
  ranges?: ReviewRange[];
  close: () => void;
};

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
const setDisplay = StateEffect.define<Display | null>();
const display = StateField.define<Display | null>({
  create: () => null,
  update(previous, transaction) {
    for (const effect of transaction.effects) if (effect.is(setDisplay)) return effect.value;
    return previous;
  },
  provide: (field) =>
    EditorView.decorations.compute([field, trackedRanges, 'doc'], (state) => {
      const config = state.field(field);
      return config ? decorateHunks(state.doc, config, state.field(trackedRanges)) : Decoration.none;
    }),
});
const viewportListeners = new WeakMap<EditorView, () => void>();
const reviewViewport = EditorView.updateListener.of(
  ({ view, viewportChanged, geometryChanged, docChanged }) => {
    if (docChanged || viewportChanged || geometryChanged) viewportListeners.get(view)?.();
  },
);

function decorateHunks(text: Text, { hunks, label, activeId }: Display, tracked: ReviewRange[]) {
  const ranges: Range<Decoration>[] = [];
  const markedLines = new Set<number>();
  const positions = new Map(tracked.map((range) => [range.source, range]));
  for (const hunk of hunks) {
    const span = hunk.tracking && positions.get(hunk.tracking.source);
    if (!span || span.blocked || span.to > text.length) continue;
    const current = activeId === hunk.id;
    const activeClass = current ? ' edit-review-current' : '';
    const from = span.from,
      to = span.to - Number(span.tail);
    const first = text.lineAt(from);
    const attributes = { 'data-review-hunk': hunk.id };
    const previousText = hunk.lineDiff?.before ?? hunk.before;
    if (!span.deletion && (!span.empty || !previousText)) {
      const last = text.lineAt(to);
      for (let number = first.number; number <= last.number; number++) {
        const line = text.line(number);
        ranges.push(
          Decoration.line({
            attributes: { ...attributes, class: `edit-review-added-line${activeClass}` },
          }).range(line.from),
        );
        if (!markedLines.has(line.from)) {
          markedLines.add(line.from);
          ranges.push(Decoration.widget({ widget: addedLineSign, side: -1 }).range(line.from));
        }
      }
    }
    if (from < to && hunk.after.trim())
      ranges.push(Decoration.mark({ class: 'edit-review-inserted', attributes }).range(from, to));
    if (previousText) {
      const widget = Decoration.widget({
        widget: new PreviousText(hunk.id, previousText, label, current),
        block: true,
        side: -1,
      });
      ranges.push(widget.range(first.from));
    }
  }
  return Decoration.set(ranges, true);
}

export function MarkdownReviewOverlay({
  editor,
  review,
  value,
}: {
  editor: RefObject<EditorView | null>;
  review: MarkdownReview;
  value: string;
}) {
  const { controller, document, showPositions, ranges, close } = review;
  const { target, navigation, position, decisionDisabled, detail } = controller;
  const messages = useEditReviewMessages();
  const [visible, setVisible] = useState<string>();
  const handled = useRef(0);
  const measureKey = useRef({});
  const visibleId = showPositions ? visible : undefined;
  const current = document.hunks.find((hunk) => hunk.id === visibleId);
  const navigationHunk = navigation[position]?.hunk;
  const relatedDocuments = current
    ? (detail?.documents ?? []).filter(({ hunks }) =>
        hunks.some((hunk) => hunk.unitId === current.unitId),
      )
    : [];
  const otherDocuments = (current?.linkedDocuments ?? []).filter(
    (reference) => !relatedDocuments.some(({ doc }) => sameReviewDocument(doc, reference)),
  );
  const linked = relatedDocuments.reduce(
    (sum, { hunks }) => sum + hunks.filter((hunk) => hunk.unitId === current?.unitId).length,
    otherDocuments.length,
  );

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view) return;
    const configured = view.state.field(display, false) !== undefined;
    if (!configured && !showPositions) return;
    const previous = view.state.field(display, false);
    const positions = showPositions ? (ranges ?? document.hunks.flatMap((h) => h.tracking ?? [])) : [];
    if (
      previous?.hunks === document.hunks &&
      previous.activeId === visibleId &&
      previous.label === messages.deleted &&
      view.state.field(trackedRanges) === positions
    )
      return;
    view.dispatch({
      effects: [
        ...(!configured ? [StateEffect.appendConfig.of([display, reviewViewport])] : []),
        bindRanges.of(positions),
        setDisplay.of(
          showPositions ? { hunks: document.hunks, label: messages.deleted, activeId: visibleId } : null,
        ),
      ],
    });
  }, [editor, document.hunks, ranges, value, showPositions, messages.deleted, visibleId]);

  useLayoutEffect(() => {
    const view = editor.current;
    return () => {
      if (view?.dom.isConnected) view.dispatch({ effects: [setDisplay.of(null), bindRanges.of([])] });
    };
  }, [editor]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (
      !view ||
      !showPositions ||
      !target ||
      handled.current === target.serial ||
      !sameReviewDocument(document.doc, target.doc)
    )
      return;
    const source = document.hunks.find((h) => h.id === target.hunkId)?.tracking?.source;
    const destination = view.state.field(trackedRanges).find((r) => r.source === source && !r.blocked);
    if (!destination) return;
    handled.current = target.serial;
    view.dispatch({ effects: EditorView.scrollIntoView(destination.from, { y: 'center' }) });
  }, [editor, document, ranges, showPositions, target, value]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view || !showPositions) {
      setVisible(undefined);
      return;
    }
    let alive = true;

    function measure() {
      view!.requestMeasure({
        key: measureKey.current,
        read(editor) {
          const bounds = editor.scrollDOM.getBoundingClientRect();
          const visible = new Set<string>();
          for (const marker of editor.contentDOM.querySelectorAll<HTMLElement>('[data-review-hunk]')) {
            const rect = marker.getBoundingClientRect();
            const id = marker.dataset.reviewHunk;
            if (id && rect.height > 0 && rect.top < bounds.bottom && rect.bottom > bounds.top)
              visible.add(id);
          }
          return document.hunks.find((hunk) => visible.has(hunk.id))?.id;
        },
        write(id) {
          if (alive) setVisible(id);
        },
      });
    }
    viewportListeners.set(view, measure);
    view.scrollDOM.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(view.scrollDOM);
    measure();
    const frame = requestAnimationFrame(measure);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewportListeners.delete(view);
      view.scrollDOM.removeEventListener('scroll', measure);
    };
  }, [editor, document.hunks, showPositions, target]);

  function navigate(direction: number) {
    const item =
      navigation[position < 0 && direction < 0 ? navigation.length - 1 : position + direction];
    if (item) controller.reveal(item.doc, item.hunk.id);
  }

  return (
    <>
      <div className="edit-review-current-actions" data-review-hunk-id={current?.id}>
        {current && (
          <>
            {linked > 1 && (
              <small
                title={[...relatedDocuments, ...otherDocuments.map((doc) => ({ doc }))]
                  .map((entry) => reviewDocumentLabel(entry, messages))
                  .join('\n')}
              >
                {messages.linkedCount(linked)}
              </small>
            )}
            <button
              type="button"
              className="primary"
              disabled={decisionDisabled}
              onClick={() => void controller.decide('keep', current.unitId)}
            >
              {messages.keep}
            </button>
            <button
              type="button"
              disabled={decisionDisabled}
              title={current.conflict ? messages.reason[current.conflict] : messages.undoHint}
              onClick={() => void controller.decide('undo', current.unitId)}
            >
              {messages.undo}
            </button>
          </>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={messages.close}
          title={messages.close}
          onClick={close}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      {!!navigation.length && (
        <div className="edit-review-navigation" data-review-hunk-id={navigationHunk?.id}>
          {navigationHunk && (
            <>
              <button
                type="button"
                className="primary"
                aria-label={messages.keepNavigation}
                title={messages.keepNavigation}
                disabled={decisionDisabled || !showPositions}
                onClick={() => void controller.decide('keep', navigationHunk.unitId)}
              >
                {messages.keep}
              </button>
              <button
                type="button"
                aria-label={messages.undoNavigation}
                title={messages.undoHint}
                disabled={decisionDisabled || !showPositions}
                onClick={() => void controller.decide('undo', navigationHunk.unitId)}
              >
                {messages.undo}
              </button>
            </>
          )}
          <output>{messages.position(position + 1, navigation.length)}</output>
          <button
            type="button"
            className="icon-button"
            aria-label={messages.previous}
            title={messages.previous}
            disabled={position === 0}
            onClick={() => navigate(-1)}
          >
            <Icon name="up" size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label={messages.next}
            title={messages.next}
            disabled={position >= navigation.length - 1}
            onClick={() => navigate(1)}
          >
            <Icon name="down" size={14} />
          </button>
        </div>
      )}
    </>
  );
}
