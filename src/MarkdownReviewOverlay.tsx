import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { EditReviewDocument, EditReviewHunk } from '../shared/edit-review';
import { reviewDocumentLabel, useEditReviewMessages } from './EditReviewPanel';
import { Icon } from './ui';
import { sameReviewDocument, type EditReview } from './use-edit-review';

export type MarkdownReview = {
  controller: EditReview;
  document: EditReviewDocument;
  showPositions: boolean;
  close: () => void;
};

type LocatedHunk = EditReviewHunk & { from: number; to: number };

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

const setReviewDecorations = StateEffect.define<DecorationSet>();
const reviewDecorations = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(previous, transaction) {
    const effect = transaction.effects.find((effect) => effect.is(setReviewDecorations));
    return effect?.value ?? (transaction.docChanged ? Decoration.none : previous);
  },
  provide: (field) => EditorView.decorations.from(field),
});
const viewportListeners = new WeakMap<EditorView, () => void>();
const reviewViewport = EditorView.updateListener.of(({ view, viewportChanged, geometryChanged }) => {
  if (viewportChanged || geometryChanged) viewportListeners.get(view)?.();
});

function locateHunks(hunks: EditReviewHunk[], value: string): LocatedHunk[] {
  // CodeMirror treats CRLF as one character in document positions.
  const crlf = [...value.matchAll(/\r\n/g)].map(({ index }) => index);
  function offset(position: number) {
    let low = 0;
    let high = crlf.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (crlf[middle] < position) low = middle + 1;
      else high = middle;
    }
    return position - low;
  }
  const located: LocatedHunk[] = [];
  for (const hunk of hunks) {
    const { from, to, lineDiff } = hunk;
    if (from === undefined || to === undefined || from < 0 || to < from || to > value.length) continue;
    const lineFrom = lineDiff?.from;
    const lineTo = lineDiff?.to;
    const validLines =
      lineFrom !== undefined &&
      lineTo !== undefined &&
      lineFrom >= 0 &&
      lineTo >= lineFrom &&
      lineTo <= value.length;
    located.push({
      ...hunk,
      from: offset(from),
      to: offset(to),
      lineDiff: lineDiff && {
        ...lineDiff,
        from: validLines ? offset(lineFrom) : undefined,
        to: validLines ? offset(lineTo) : undefined,
      },
    });
  }
  return located;
}

function decorateHunks(view: EditorView, hunks: LocatedHunk[], label: string, activeId?: string) {
  const ranges: Range<Decoration>[] = [];
  const markedLines = new Set<number>();
  const text = view.state.doc;
  for (const hunk of hunks) {
    const current = activeId === hunk.id;
    const activeClass = current ? ' edit-review-current' : '';
    const from = Math.min(hunk.from, text.length);
    const to = Math.min(hunk.to, text.length);
    const lineFrom = Math.min(hunk.lineDiff?.from ?? from, text.length);
    const lineTo = Math.min(hunk.lineDiff?.to ?? to, text.length);
    const first = text.lineAt(lineFrom);
    const attributes = { 'data-review-hunk': hunk.id };
    if ((hunk.lineDiff?.added ?? Number(from < to)) > 0) {
      const last = text.lineAt(Math.max(lineFrom, lineTo - 1));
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
    const previousText = hunk.lineDiff?.before ?? hunk.before;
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
  const { controller, document, showPositions, close } = review;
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
    const configured = view.state.field(reviewDecorations, false) !== undefined;
    if (!configured && !showPositions) return;
    const hunks = showPositions ? locateHunks(document.hunks, value) : [];
    view.dispatch({
      effects: [
        ...(!configured ? [StateEffect.appendConfig.of([reviewDecorations, reviewViewport])] : []),
        setReviewDecorations.of(decorateHunks(view, hunks, messages.deleted, visibleId)),
      ],
    });
  }, [editor, document.hunks, value, showPositions, messages.deleted, visibleId]);

  useLayoutEffect(() => {
    const view = editor.current;
    return () => {
      if (view?.dom.isConnected) view.dispatch({ effects: setReviewDecorations.of(Decoration.none) });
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
    const destination = locateHunks(document.hunks, value).find((hunk) => hunk.id === target.hunkId);
    if (!destination) return;
    handled.current = target.serial;
    view.dispatch({ effects: EditorView.scrollIntoView(destination.from, { y: 'center' }) });
  }, [editor, document, showPositions, target, value]);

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
  }, [editor, document.hunks, value, showPositions, target]);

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
              title={current.conflict ? messages.reason[current.conflict] : undefined}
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
                title={messages.undoNavigation}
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
