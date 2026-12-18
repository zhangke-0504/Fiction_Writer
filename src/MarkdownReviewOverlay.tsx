import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { EditReviewDocument, ReviewRange } from '../shared/edit-review';
import { reviewDocumentLabel, useEditReviewMessages } from './EditReviewPanel';
import { Icon } from './ui';
import { bindRanges, trackedRanges } from './review-tracking';
import { sameReviewDocument, type EditReview } from './use-edit-review';
import { reviewDecorations, setReviewDisplay } from './review-decorations';

export type MarkdownReview = {
  controller: EditReview;
  document: EditReviewDocument;
  showPositions: boolean;
  ranges?: ReviewRange[];
  close: () => void;
};

const viewportListeners = new WeakMap<EditorView, () => void>();
const reviewViewport = EditorView.updateListener.of(
  ({ view, viewportChanged, geometryChanged, docChanged }) => {
    if (docChanged || viewportChanged || geometryChanged) viewportListeners.get(view)?.();
  },
);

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
  const positions = useMemo(
    () => (showPositions ? (ranges ?? document.hunks.flatMap((h) => h.tracking ?? [])) : []),
    [showPositions, ranges, document.hunks],
  );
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
    const state = view.state.field(reviewDecorations, false);
    const configured = state !== undefined;
    const previous = state?.display;
    if (!showPositions && !previous) return;
    const bound = view.state.field(trackedRanges) === positions;
    if (
      previous?.hunks === document.hunks &&
      previous.activeId === visibleId &&
      previous.label === messages.deleted &&
      bound
    )
      return;
    view.dispatch({
      effects: [
        ...(!configured ? [StateEffect.appendConfig.of([reviewDecorations, reviewViewport])] : []),
        ...(bound ? [] : [bindRanges.of(positions)]),
        setReviewDisplay.of(
          showPositions ? { hunks: document.hunks, label: messages.deleted, activeId: visibleId } : null,
        ),
      ],
    });
  }, [editor, document.hunks, positions, value, showPositions, messages.deleted, visibleId]);

  useLayoutEffect(() => {
    const view = editor.current;
    return () => {
      if (view?.dom.isConnected)
        view.dispatch({ effects: [setReviewDisplay.of(null), bindRanges.of([])] });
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
