import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { api } from './bridge';
import type { ReviewRange } from '../shared/edit-review';
import {
  readBookReadingPosition,
  saveBookReadingPosition,
  type BookReadingPosition,
} from './book-reading-position';
import { ChapterNavigation } from './ChapterNavigation';
import { startReload } from './diagnostics';
import { useEditReviewMessages } from './EditReviewPanel';
import { useLanguage } from './i18n';
import { ManuscriptZoom } from './ManuscriptZoom';
import { markdownWorkspace } from './markdown-workspace-loader';
import { PaneSeparator } from './PaneSeparator';
import { mergeFileDiagnostics, useBookDiagnostics } from './use-book-diagnostics';
import { sameReviewDocument, type EditReview } from './use-edit-review';
import { isReadCancelled, useViewReads, type ViewRefresh } from './view-reads';
import type { Draft } from './workspace-drafts';
import { chapterRows } from './workspace-navigation';
import { documentKey, type ManuscriptSaves } from './manuscript-saves';
import type { MarkdownMode, WorkspaceLayout } from './workspace-layout';
import type { UiReloadContext } from '../shared/diagnostics';
import { Dialog, ErrorText, Icon, errorDetails, type DisplayFeedback } from './ui';
import type {
  BookNavigationView,
  Change,
  ChapterPreview,
  DesktopChangesWriteReport,
  DesktopDocumentWriteReport,
  DocRef,
  DocMetadata,
  DocType,
  Fields,
  Manuscript,
  SubjectKind,
  WriteReport,
} from '../shared/contracts';
const MarkdownWorkspace = lazy(markdownWorkspace.load);
const modes = ['source', 'split', 'preview'] as const;
const subjectKinds = ['character', 'item', 'scene'] as const satisfies readonly SubjectKind[];
const splitWidth = 600;
type EditingProperties =
  { type: 'book'; item: Manuscript } | { type: 'subject' | 'clue' | 'chapter'; item?: Manuscript };
export type ActiveChapter = { bookId: string; chapterId: string };
export type ActiveDocument = { bookId: string; doc: DocRef; previewOnly: boolean };
const icons = {
  book: 'page',
  outline: 'outline',
  subject: 'people',
  clue: 'spark',
  chapter: 'book',
} as const;
const matches = (doc: DocRef, ref: DocRef) => doc.type === ref.type && doc.id === ref.id;
const documentReference = ({ type, id }: DocRef) => `${type}/${id}`;
class DocumentWriteFailure extends Error {
  constructor(readonly report: WriteReport) {
    super(report.error);
  }
}
function check(report: WriteReport) {
  if (report.error) throw new DocumentWriteFailure(report);
}
function workspaceError(error: unknown) {
  return error instanceof DocumentWriteFailure ? error.report : errorDetails(error);
}

type Confirmation = {
  key: string;
  doc: Manuscript;
  draft?: Draft;
  action: string;
  warning: string;
  trigger: Element | null;
};

type LoadedDocument = {
  selection: DocRef;
  doc: Manuscript;
  origin?: ReturnType<typeof startReload>['origin'];
};
const emptyChapters: DocMetadata[] = [];

export function Workspace({
  bookId,
  bookTitle,
  refresh,
  previews,
  saves,
  layout,
  back,
  onChapter,
  onDocument,
  editReview,
  recovery,
}: {
  bookId: string;
  bookTitle: string;
  refresh: ViewRefresh;
  previews: ChapterPreview[];
  saves: ManuscriptSaves;
  layout: WorkspaceLayout;
  back: () => void;
  onChapter?: (chapter: ActiveChapter | undefined) => void;
  onDocument?: (document: ActiveDocument | undefined) => void;
  editReview?: EditReview;
  recovery?: DocRef;
}) {
  const { drafts } = saves;
  const reads = useViewReads(bookId, refresh);
  const { actions, workspace, feedback } = useLanguage();
  const reviewMessages = useEditReviewMessages();
  const title = (doc?: DocMetadata) => doc?.fields.title ?? doc?.fields.name ?? workspace.untitled;
  const savedPosition = readBookReadingPosition(bookId);
  const [navigation, setNavigation] = useState<{
      generation: UiReloadContext;
      view?: BookNavigationView;
      chapters?: DocMetadata[];
      error?: DisplayFeedback;
    }>(),
    [loaded, setLoaded] = useState<LoadedDocument>(),
    [documentRead, setDocumentRead] = useState<{
      generation: UiReloadContext;
      selection: DocRef;
      error?: DisplayFeedback;
    }>(),
    [selection, setSelection] = useState<DocRef>(
      () => savedPosition?.doc ?? { type: 'book', id: bookId },
    );
  const [error, setError] = useState<
      | ReturnType<typeof workspaceError>
      | 'missingBookTitle'
      | 'missingBookSynopsis'
      | 'bookPropertiesConflict'
      | 'confirmationExpired'
      | 'missingAssetName'
    >(),
    [tick, setTick] = useState(0),
    [documentRetry, setDocumentRetry] = useState(0),
    [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<EditingProperties>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!confirmation) return;
    cancelButton.current?.focus();
    return () => {
      if (confirmation.trigger instanceof HTMLElement)
        confirmation.trigger.focus({ preventScroll: true });
    };
  }, [confirmation]);
  const [orphan, setOrphan] = useState<Draft>(),
    [, redraw] = useState(0);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [appliedRead, setAppliedRead] = useState<string>();
  const [wideEditor, setWideEditor] = useState(true);
  const writingArea = useRef<HTMLDivElement>(null);
  const propertiesFormElement = useRef<HTMLFormElement>(null);
  const bookEditButton = useRef<HTMLButtonElement>(null);

  const content = useRef<HTMLDivElement>(null);
  const assetListScroll = useRef({ subject: 0, clue: 0 });
  const activeSelection = useRef<DocRef>(undefined);
  const pendingRestoreRef = useRef<{ doc: DocRef; line: number } | undefined>(
    savedPosition?.viewportLine !== undefined && savedPosition.doc.id
      ? { doc: savedPosition.doc, line: savedPosition.viewportLine }
      : undefined,
  );
  const currentPositionRef = useRef<BookReadingPosition>(
    savedPosition ?? { doc: { type: 'book', id: bookId } },
  );
  const dirtyReadingPositionRef = useRef(false);
  const persistTimerRef = useRef<number | undefined>(undefined);
  const flushReadingPosition = useCallback(() => {
    if (persistTimerRef.current !== undefined) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = undefined;
    }
    if (!dirtyReadingPositionRef.current) return;
    dirtyReadingPositionRef.current = false;
    saveBookReadingPosition(bookId, currentPositionRef.current);
  }, [bookId]);
  const handleLineChange = useCallback(
    (line: number) => {
      const currentDoc = activeSelection.current;
      if (!currentDoc || !currentDoc.id) return;
      pendingRestoreRef.current = undefined;
      currentPositionRef.current = { doc: currentDoc, viewportLine: line };
      dirtyReadingPositionRef.current = true;
      if (persistTimerRef.current !== undefined) {
        window.clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = undefined;
        flushReadingPosition();
      }, 300);
    },
    [flushReadingPosition],
  );
  const handleLineRestored = useCallback(() => {
    pendingRestoreRef.current = undefined;
  }, []);
  useEffect(() => {
    const flush = () => flushReadingPosition();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      flushReadingPosition();
    };
  }, [flushReadingPosition]);
  const generation = useMemo(() => ({ ...refresh, workspaceRef: bookId }), [bookId, refresh, tick]);
  const activeGeneration = useRef(generation);
  useLayoutEffect(() => {
    activeGeneration.current = generation;
    activeSelection.current = selection;
    return () => {
      activeSelection.current = undefined;
    };
  }, [generation, selection]);
  const navigationCurrent = navigation?.generation === generation;
  const documentCurrent =
    documentRead?.generation === generation && documentRead.selection === selection;
  const documentError = documentCurrent ? documentRead.error : undefined;
  const view = navigation?.view;
  const lastReadDocument = useRef<string>(undefined);
  const chapters = navigation?.chapters ?? emptyChapters;
  const documents = view?.documents ?? [],
    book = documents.find((d) => d.type === 'book');
  const subjects = documents.filter((d) => d.type === 'subject'),
    clues = documents.filter((d) => d.type === 'clue');
  const selected = documents.find((d) => matches(d, selection));
  const current = loaded?.selection === selection ? loaded.doc : undefined;
  const bookName = (current?.type === 'book' ? current.fields.title : book?.fields.title) ?? bookTitle;
  const bookUnavailable = selection.type === 'book' && !!documentError;
  const manuscript = current;
  const chapterDirectory = navigationCurrent ? view?.directories.chapter : undefined;
  const chapterDirectoryFailed = navigationCurrent && (!view || chapterDirectory === 'unreadable');
  const unreadable = view?.unreadable;
  const chapterDirectoryPartial = useMemo(
    () => unreadable?.some((doc) => doc.type === 'chapter'),
    [unreadable],
  );
  const chapterOrderKnown = chapterDirectory === 'complete' && !chapterDirectoryPartial;
  const chapterListStatus = chapterDirectoryFailed
    ? 'failed'
    : !chapters.length && !navigationCurrent
      ? 'loading'
      : chapterDirectoryPartial
        ? 'partial'
        : chapterDirectory === 'complete' && !chapters.length
          ? 'empty'
          : undefined;
  const markdown = !!manuscript;
  const narrowSplit = layout.mode === 'split' && !wideEditor;
  const mode = narrowSplit ? 'source' : layout.mode;
  useLayoutEffect(() => {
    const area = writingArea.current;
    if (!area) return;
    const measure = () => setWideEditor(area.clientWidth >= splitWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [markdown]);
  const assetType =
    selection.type === 'subject' || selection.type === 'clue' ? selection.type : undefined;
  const listType = selection.id ? undefined : assetType;
  const assetDirectory = listType && view?.directories[listType];
  const { type: selectionType, id: selectionId } = selection;
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = listType ? assetListScroll.current[listType] : 0;
  }, [listType, selectionType, selectionId]);
  const draftKey = documentKey(bookId, selection),
    draft = drafts.get(draftKey);
  const showConfirmedDocument = useCallback(
    (doc: Manuscript) => {
      // A verified save or review readback can supersede an ordinary reload while
      // diagnostics are waiting for an applied document.
      setLoaded({ selection, doc });
      setDocumentRead({ selection, generation: activeGeneration.current });
    },
    [selection],
  );
  useLayoutEffect(() => {
    drafts.onReviewCommitted = (key, doc) => {
      if (key === draftKey && activeSelection.current === selection) showConfirmedDocument(doc);
    };
    return () => {
      drafts.onReviewCommitted = undefined;
    };
  }, [drafts, draftKey, selection, showConfirmedDocument]);
  const live =
    !draft && current?.type === 'chapter'
      ? previews.find(
          (preview) =>
            preview.bookId === bookId &&
            preview.chapterId === current.id &&
            preview.base === current.revision,
        )
      : undefined;
  const savingBody = saves.state(draftKey);
  const modalKey = editing?.item ? documentKey(bookId, editing.item) : confirmation?.key;
  useLayoutEffect(() => {
    if (!modalKey) return;
    const pause = saves.pause([modalKey]);
    return () => pause.resume();
  }, [saves, modalKey]);
  const conflict =
    !!draft && !!current && draft.base !== current.revision && savingBody?.submitted !== current.body;
  const manuscriptText = live?.content ?? draft?.text ?? manuscript?.body ?? '';
  const characterCount = useMemo(() => Array.from(manuscriptText).length, [manuscriptText]);
  const reviewTarget = editReview?.target;
  const reviewResult = editReview?.result;
  const reviewProblem = reviewResult?.stale
    ? reviewMessages.changedSinceReview
    : reviewResult?.draftNotRebased
      ? reviewMessages.draftNotRebased
      : reviewResult?.failed
        ? reviewMessages.reason.write_failed
        : [
            ...new Set(
              reviewResult?.outcomes.flatMap(({ reason }) =>
                reason ? [reviewMessages.reason[reason]] : [],
              ),
            ),
          ].join(' ');
  const pendingDocument = editReview?.detail?.documents.find(({ doc }) =>
    sameReviewDocument(doc, selection),
  );
  const reviewKey =
    pendingDocument && `${editReview?.sessionId}/${editReview?.runId}/${documentReference(selection)}`;
  const currentJump =
    reviewTarget && sameReviewDocument(reviewTarget.doc, selection) ? reviewTarget : undefined;
  const [dismissedReview, setDismissedReview] = useState<{ key: string; serial?: number }>();
  const inspection = { key: reviewKey, serial: currentJump?.serial };
  const dismissed =
    !!reviewKey &&
    dismissedReview?.key === reviewKey &&
    (!currentJump || dismissedReview.serial === currentJump.serial);
  const reviewDocument =
    manuscript && manuscript.type !== 'book' && !dismissed ? pendingDocument : undefined;
  const previewOnly = mode === 'preview';
  // A confirmed document read and review.detail can arrive in either order.
  const confirmedReview = useRef<{ key: string; revision: string; ranges: ReviewRange[] } | undefined>(
    undefined,
  );
  const confirmed = confirmedReview.current;
  const reviewRanges = draft
    ? (draft.ranges ?? [])
    : confirmed?.key === draftKey &&
        confirmed.revision === manuscript?.revision &&
        reviewDocument?.revision !== confirmed.revision
      ? confirmed.ranges
      : undefined;
  const reviewMatches =
    !!manuscript &&
    (reviewRanges
      ? reviewRanges.length > 0 && (!conflict || saving)
      : reviewDocument?.revision === manuscript.revision);
  const reviewConflict = !!draft && (!reviewMatches || reviewRanges?.some((r) => r.blocked));

  useLayoutEffect(() => {
    onDocument?.(selection.id ? { bookId, doc: selection, previewOnly } : undefined);
    return () => onDocument?.(undefined);
  }, [bookId, selection, onDocument, previewOnly]);
  useLayoutEffect(() => {
    if (!reviewTarget) return;
    if (listType && content.current) assetListScroll.current[listType] = content.current.scrollTop;
    setError(undefined);
    if (!sameReviewDocument(selection, reviewTarget.doc)) {
      saves.leave(draftKey);
      flushReadingPosition();
      pendingRestoreRef.current = undefined;
      currentPositionRef.current = { doc: reviewTarget.doc };
      dirtyReadingPositionRef.current = true;
      flushReadingPosition();
    }
    setSelection((previous) =>
      sameReviewDocument(previous, reviewTarget.doc) ? previous : reviewTarget.doc,
    );
  }, [reviewTarget, listType, selection, flushReadingPosition]);
  useLayoutEffect(() => {
    if (currentJump && previewOnly) layout.setMode('source');
  }, [currentJump, previewOnly, layout]);
  function changeMode(next: MarkdownMode) {
    editReview?.cancelNavigation();
    if (next === 'preview' && !previewOnly) saves.leave(draftKey);
    layout.setMode(next);
  }
  function closeReview() {
    if (reviewKey) setDismissedReview({ ...inspection, key: reviewKey });
  }
  let displayError: string | DisplayFeedback | undefined;
  const saveError = savingBody?.error;
  const problem =
    saveError && typeof saveError === 'object' && 'committed' in saveError
      ? (saveError as WriteReport)
      : undefined;
  const failure = error ?? problem;
  if (typeof failure === 'string') displayError = workspace[failure];
  else if (failure && 'committed' in failure) {
    const error = failure;
    const message = error.error ?? '';
    displayError = error.committed.length
      ? workspace.partialWrite(
          error.errorFeedback ? feedback(error.errorFeedback, message) : message,
          error.committed.map(documentReference),
          error.pending.map(documentReference),
        )
      : { message, feedback: error.errorFeedback };
  } else displayError = failure ?? (saveError ? errorDetails(saveError) : documentError);
  const select = (ref: DocRef) => {
    editReview?.openDocument(ref);
    setDismissedReview(undefined);
    if (listType && content.current) assetListScroll.current[listType] = content.current.scrollTop;
    setError(undefined);
    const next: DocRef = { type: ref.type, id: ref.id };
    if (!matches(selection, next)) {
      saves.leave(draftKey);
      flushReadingPosition();
      pendingRestoreRef.current = undefined;
      currentPositionRef.current = { doc: next };
      dirtyReadingPositionRef.current = true;
      flushReadingPosition();
    } else {
      flushReadingPosition();
      // Re-selecting a healthy document keeps its editor and any newer readback.
      // Re-selecting after an actual failure still retries the load.
      if (!documentError) return;
    }
    setSelection(next);
  };
  useLayoutEffect(() => {
    if (recovery) {
      select(recovery);
      if (previewOnly) layout.setMode('source');
    }
  }, [recovery]);
  const latestSelect = useRef(select);
  useLayoutEffect(() => {
    latestSelect.current = select;
  }, [select]);
  // Keep the navigation props stable without capturing stale review or scroll state.
  const selectChapter = useCallback((ref: DocRef) => latestSelect.current(ref), []);
  const createChapter = useCallback(() => {
    setError(undefined);
    setEditing({ type: 'chapter' });
  }, []);
  const refreshLocal = () => setTick((n) => n + 1);
  useEffect(() => {
    let active = true;
    const reload = startReload('workspace', generation);
    const ticket = reads.read<BookNavigationView>('book.navigation.read', { bookId }, generation, {
      cause: tick,
    });
    const current = () => active && !!activeSelection.current && activeGeneration.current === generation;
    void ticket.result.then(
      (v) => {
        const accepted = current();
        if (accepted)
          setNavigation((previous) => ({
            generation,
            view: v,
            chapters: chapterRows(v.documents, previous?.chapters),
          }));
        reload.finish(accepted ? 'ok' : 'superseded', {
          count: v.documents.length,
          issueCount: v.diagnostics.length,
        });
      },
      (e) => {
        const accepted = current() && !isReadCancelled(e);
        if (accepted) setNavigation({ generation, error: errorDetails(e) });
        reload.finish(accepted ? 'failed' : 'superseded');
      },
    );
    return () => {
      active = false;
      ticket.release();
    };
  }, [bookId, generation, reads, tick]);
  useEffect(() => {
    onChapter?.(selection.type === 'chapter' ? { bookId, chapterId: selection.id } : undefined);
    api.diagnostic('ui.section', {
      section: selection.type,
      workspaceRef: bookId,
      documentRef: selection.id ? `${selection.type}/${selection.id}` : undefined,
    });
    return () => onChapter?.(undefined);
  }, [bookId, selection, onChapter]);
  useEffect(() => {
    if (!selection.id) {
      lastReadDocument.current = undefined;
      return;
    }
    let active = true;
    const documentRef = `${selection.type}/${selection.id}`;
    const origin = generation;
    const reason =
      lastReadDocument.current !== documentRef && origin.reason !== 'load' ? 'user' : origin.reason;
    lastReadDocument.current = documentRef;
    const reload = startReload('document', { ...origin, reason, workspaceRef: bookId, documentRef });
    const ticket = reads.read<Manuscript, ReturnType<typeof drafts.trackRead>>(
      'book.doc.read',
      { bookId, doc: selection, foreground: true },
      generation,
      { key: documentRef, cause: `${tick}/${documentRetry}`, onStart: () => drafts.trackRead(draftKey) },
    );
    // Sharing a read must not give an old disk result a newer place in the draft history.
    const current = () =>
      active && activeGeneration.current === generation && activeSelection.current === selection;
    void ticket.result.then(
      (d) => {
        const status = current() ? ticket.guard(d.revision) : undefined;
        if (status === 'accepted') {
          saves.observe(draftKey, d);
          setLoaded({ selection, doc: d, origin: reload.origin });
        }
        // A later independent readback may already be displayed. Matching revisions
        // satisfy this generation without applying the shared result a second time.
        if (status === 'accepted' || status === 'same') setDocumentRead({ selection, generation });
        else if (status === 'superseded') setDocumentRetry((n) => n + 1);
        reload.finish(status === 'accepted' ? 'ok' : 'superseded', { revision: d.revision });
      },
      (e) => {
        const accepted = !isReadCancelled(e) && current() && ticket.guard() === 'accepted';
        if (accepted) {
          saves.observe(draftKey);
          setLoaded(undefined);
          setDocumentRead({ selection, generation, error: errorDetails(e) });
        }
        reload.finish(accepted ? 'failed' : 'superseded');
      },
    );
    return () => {
      active = false;
      ticket.release();
    };
  }, [bookId, selection, generation, drafts, draftKey, reads, saves, tick, documentRetry]);
  const lastVisible = useRef('');
  const currentRef = current && `${current.type}/${current.id}`;
  const revision = current?.revision,
    base = draft?.base;
  const showingPreview = !!live,
    showingDraft = !!draft;
  const readId =
    loaded?.selection === selection ? (loaded.origin?.reloadId ?? loaded.doc.revision) : undefined;
  const markApplied = useCallback(() => {
    if (readId) setAppliedRead(readId);
  }, [readId]);
  const observeVisible = useCallback(() => {
    markApplied();
    if (!currentRef || !revision || showingPreview) {
      lastVisible.current = '';
      return;
    }
    const context = { workspaceRef: bookId, documentRef: currentRef, ...loaded?.origin };
    const key = `${currentRef}/${revision}/${showingDraft}/${base ?? ''}`;
    if (lastVisible.current === key) return;
    lastVisible.current = key;
    if (conflict && base)
      api.diagnostic('ui.draft_preserved', {
        ...context,
        expectedRevision: base,
        revision,
        reason: 'conflict',
      });
    else if (!showingDraft) api.diagnostic('ui.revision_applied', { ...context, revision });
  }, [
    currentRef,
    revision,
    showingDraft,
    showingPreview,
    conflict,
    base,
    bookId,
    loaded?.origin,
    markApplied,
  ]);
  const bookDiagnostic = useBookDiagnostics(
    reads,
    bookId,
    generation,
    tick,
    navigationCurrent &&
      !!view &&
      (!selectionId || (documentCurrent && (!!documentError || (!!readId && readId === appliedRead)))),
  );
  const fileDiagnostics = useMemo(
    () => mergeFileDiagnostics(view, bookDiagnostic?.view),
    [view, bookDiagnostic],
  );
  useEffect(() => {
    if (!markdown) observeVisible();
  }, [markdown, observeVisible]);
  useEffect(() => {
    if (!showingPreview || !currentRef) return;
    const fields = { workspaceRef: bookId, documentRef: currentRef };
    api.diagnostic('ui.preview', { ...fields, outcome: 'started' });
    return () => api.diagnostic('ui.preview', { ...fields, outcome: 'cleared' });
  }, [bookId, currentRef, showingPreview]);
  useEffect(() => {
    if (
      navigationCurrent &&
      view &&
      selection.id &&
      selection.type !== 'book' &&
      !selected &&
      !view.unreadable.some((ref) => matches(ref, selection)) &&
      (selection.type === 'outline' || view.directories[selection.type] === 'complete') &&
      documentError &&
      !pendingDocument?.revision
    ) {
      if (draft) {
        setOrphan(draft);
        saves.observe(draftKey);
        const { journalSeq, workerId } = generation;
        api.diagnostic('ui.draft_preserved', {
          workspaceRef: bookId,
          documentRef: `${selection.type}/${selection.id}`,
          journalSeq,
          workerId,
          expectedRevision: draft.base,
          reason: 'missing',
        });
      }
      const fallback: DocRef =
        selection.type === 'chapter' || selection.type === 'outline'
          ? { type: 'book', id: bookId }
          : { type: selection.type, id: '' };
      pendingRestoreRef.current = undefined;
      currentPositionRef.current = { doc: fallback };
      dirtyReadingPositionRef.current = true;
      flushReadingPosition();
      setSelection(fallback);
    }
  }, [
    view,
    navigationCurrent,
    selected,
    selection,
    documentError,
    draft,
    drafts,
    draftKey,
    bookId,
    generation,
    pendingDocument?.revision,
    flushReadingPosition,
  ]);
  useEffect(() => {
    if (editing?.type === 'book') return () => bookEditButton.current?.focus();
  }, [editing]);
  useLayoutEffect(() => {
    saves.onUpdate = (key, { doc, ranges, refresh, partial }) => {
      if (key !== draftKey || activeSelection.current !== selection) return;
      if (doc) {
        if (ranges) confirmedReview.current = { key, revision: doc.revision, ranges };
        showConfirmedDocument(doc);
      }
      if (partial) setError(partial);
      if (refresh) refreshLocal();
      redraw((n) => n + 1);
    };
    return () => {
      saves.onUpdate = undefined;
    };
  }, [saves, draftKey, selection, showConfirmedDocument]);
  function editText(text: string, ranges?: ReviewRange[]) {
    if (error === 'missingBookSynopsis' && text.trim()) setError(undefined);
    if (manuscript) saves.edit(bookId, bookName, manuscript, text, ranges);
  }
  async function readCommittedDocument(original: Manuscript, report: WriteReport, revision?: string) {
    try {
      if (revision !== undefined && !(await saves.reconcile(bookId, original, revision)))
        saves.hold(documentKey(bookId, original));
    } catch (error) {
      saves.hold(documentKey(bookId, original));
      check(report);
      throw error;
    }
  }
  function saveBody() {
    const pending = drafts.get(draftKey);
    if (
      !manuscript ||
      pending?.base !== manuscript.revision ||
      saving ||
      live ||
      mode === 'preview' ||
      editing ||
      confirmation
    )
      return;
    if (manuscript.type === 'book' && !pending.text.trim()) {
      setError('missingBookSynopsis');
      return;
    }
    if (manuscript.type === 'outline' && manuscript.body.trim() && !pending.text.trim()) {
      askToConfirm(manuscript, workspace.clearOutline, workspace.clearOutlineWarning);
      return;
    }
    setError(undefined);
    saves.manual(draftKey);
  }
  const saveRef = useRef<() => void>(() => {});
  saveRef.current = () => {
    const dialog = document.activeElement?.closest('dialog[open]');
    if (
      saving ||
      showDiagnostics ||
      confirmation ||
      (dialog && !dialog.contains(propertiesFormElement.current))
    )
      return;
    if (editing) propertiesFormElement.current?.requestSubmit();
    else saveBody();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.isComposing && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!e.repeat) saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  function askToConfirm(doc: Manuscript, action: string, warning: string) {
    setConfirmation({ key: draftKey, doc, draft, action, warning, trigger: document.activeElement });
  }
  function askToRemove(doc: Manuscript) {
    if (doc.type === 'chapter') {
      const number = chapterOrderKnown ? chapters.findIndex((c) => c.id === doc.id) + 1 : 0;
      askToConfirm(
        doc,
        actions.deleteChapter,
        workspace.deleteChapterWarning(
          title(doc),
          workspace.characterCount(Array.from(doc.body).length),
          number || undefined,
        ),
      );
    } else if (doc.type === 'subject' || doc.type === 'clue') {
      askToConfirm(
        doc,
        doc.type === 'subject' ? workspace.deleteSubject : workspace.deleteClue,
        workspace.deleteAssetWarning(title(doc)),
      );
    }
  }
  function confirmOperation() {
    if (!confirmation || saving) return;
    setConfirmation(undefined);
    if (
      confirmation.key !== draftKey ||
      confirmation.doc.revision !== current?.revision ||
      confirmation.draft !== drafts.get(draftKey) ||
      editing ||
      (confirmation.doc.type === 'outline' &&
        (previewOnly || confirmation.draft?.base !== current.revision))
    ) {
      setError('confirmationExpired');
      refreshLocal();
      return;
    }
    if (confirmation.doc.type === 'outline') {
      if (confirmation.draft) saves.manual(draftKey, confirmation.doc.revision);
    } else void remove(confirmation.doc);
  }
  async function remove({ type, id, revision }: Manuscript) {
    const pause = saves.pause([draftKey]);
    setSaving(true);
    setError(undefined);
    try {
      await pause.ready;
      // Unlike book.doc.delete, this checks the revision the author actually confirmed.
      const changes: Change[] = [{ type, id, expect: revision, delete: true }];
      check(await api.request<DesktopChangesWriteReport>('book.changes.write', { bookId, changes }));
      saves.missing(draftKey);
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      pause.resume();
      setSaving(false);
      refreshLocal();
    }
  }
  async function reorder(index: number, offset: number) {
    if (!chapterOrderKnown) return;
    const a = chapters[index],
      b = chapters[index + offset];
    if (!a || !b) return;
    setError(undefined);
    const reordered = [...chapters];
    [reordered[index], reordered[index + offset]] = [b, a];
    const pause = saves.pause(
      reordered
        .filter((item, i) => item.fields.order !== i + 1)
        .map((item) => documentKey(bookId, item)),
    );
    try {
      await pause.ready;
      const changes: Change[] = [];
      const affected: Manuscript[] = [];
      for (const [i, item] of reordered.entries()) {
        if (item.fields.order === i + 1) continue;
        const full = await api.request<Manuscript>('book.doc.read', { bookId, doc: item });
        if (drafts.has(documentKey(bookId, full))) affected.push(full);
        changes.push({
          type: item.type,
          id: item.id,
          expect: full.revision,
          fields: { ...full.fields, order: i + 1 },
          body: full.body,
        });
      }
      const report = await api.request<DesktopChangesWriteReport>('book.changes.write', {
        bookId,
        changes,
      });
      for (const original of affected) {
        const committed = report.committedRevisions.find(({ doc }) => matches(doc, original));
        await readCommittedDocument(original, report, committed?.revision);
      }
      check(report);
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      pause.resume();
      refreshLocal();
    }
  }
  async function saveBookProperties(original: Manuscript, values: FormData) {
    if (!manuscript || !matches(manuscript, original) || manuscript.revision !== original.revision) {
      setError('bookPropertiesConflict');
      return;
    }
    const title = String(values.get('name') ?? '').trim();
    if (!title) {
      setError('missingBookTitle');
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      const report = await api.request<DesktopDocumentWriteReport>('book.doc.write', {
        bookId,
        doc: {
          ...original,
          fields: {
            ...original.fields,
            title,
            genre: String(values.get('genre') ?? '').trim() || undefined,
            style: String(values.get('style') ?? '').trim() || undefined,
          },
        },
      });
      check(report);
      await readCommittedDocument(original, report, report.committedRevision);
      setEditing(undefined);
    } catch (e) {
      setError(
        e instanceof DocumentWriteFailure && e.report.reason === 'conflict'
          ? 'bookPropertiesConflict'
          : workspaceError(e),
      );
    } finally {
      refreshLocal();
      setSaving(false);
    }
  }
  async function propertiesForm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing || saving) return;
    const values = new FormData(e.currentTarget);
    if (editing.type === 'book') {
      await saveBookProperties(editing.item, values);
      return;
    }
    const original = editing.item;
    const id = original?.id ?? crypto.randomUUID(),
      type = editing.type;
    const text = String(values.get('name') ?? '').trim();
    if (!text) {
      setError('missingAssetName');
      return;
    }
    const fields: Fields = { ...original?.fields };
    if (type === 'subject') {
      fields.name = text;
      fields.kind = String(values.get('kind')) as SubjectKind;
    } else fields.title = text;
    if (type === 'chapter' && !original) {
      if (!chapterOrderKnown) return;
      fields.order = 1 + chapters.reduce((max, c) => Math.max(max, c.fields.order ?? 0), 0);
    }
    if (type === 'clue') {
      fields.subjectIds = values.getAll('subject').map(String);
      fields.setupChapterId = String(values.get('setup') ?? '') || undefined;
      fields.payoffChapterId = String(values.get('payoff') ?? '') || undefined;
      if (fields.setupChapterId) delete fields.setupBeatId;
      if (fields.payoffChapterId) delete fields.payoffBeatId;
    }
    setSaving(true);
    setError(undefined);
    const ref = { type, id };
    const body = original?.body ?? (type === 'chapter' ? '' : String(values.get('body') ?? ''));
    try {
      const report = await api.request<DesktopDocumentWriteReport>('book.doc.write', {
        bookId,
        doc: { ...ref, revision: original?.revision ?? '', body, fields },
      });
      check(report);
      if (original) await readCommittedDocument(original, report, report.committedRevision);
      setEditing(undefined);
      if (!original && type === 'chapter') {
        select(ref);
      }
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      refreshLocal();
      setSaving(false);
    }
  }
  async function editAsset(item: DocRef) {
    const pause = saves.pause([documentKey(bookId, item)]);
    try {
      setError(undefined);
      await pause.ready;
      const fresh = await api.request<Manuscript>('book.doc.read', { bookId, doc: item });
      if (activeSelection.current === selection)
        setEditing({ type: item.type as 'chapter' | 'subject' | 'clue', item: fresh });
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      pause.resume();
    }
  }
  const openSection = (type: DocType) =>
    select({ type, id: type === 'outline' ? 'outline' : type === 'book' ? bookId : '' });
  const sectionTitle =
    selection.id && ['chapter', 'subject', 'clue'].includes(selection.type) && (current || selected)
      ? title(current ?? selected)
      : selection.type === 'chapter'
        ? workspace.chapters
        : actions.workspaceNavigation[selection.type];
  const editingTitle =
    editing &&
    (editing.type === 'book'
      ? workspace.editBookProperties
      : editing.item
        ? editing.type === 'chapter'
          ? actions.renameChapter
          : workspace.editAssetTitle[editing.type]
        : editing.type === 'chapter'
          ? actions.newChapter
          : actions.newAsset[editing.type]);
  const editAction = current?.type === 'chapter' ? actions.renameChapter : actions.editAsset;
  const deleteAction = current?.type === 'chapter' ? actions.deleteChapter : actions.deleteAsset;
  return (
    <div className="workspace">
      <div
        className="workspace-frame"
        style={{ gridTemplateColumns: `${layout.navWidth}px 1px minmax(0, 1fr)` }}
      >
        <aside id="workspace-nav" className="workspace-nav">
          <div className="workspace-brand">
            <button
              className="text-button workspace-back"
              onClick={() => {
                flushReadingPosition();
                back();
              }}
            >
              <Icon name="back" size={16} />
              {actions.backToLibrary}
            </button>
            <strong className="workspace-title-text" title={bookName}>
              {bookName}
            </strong>
          </div>
          <div className="nav-block">
            <p className="eyebrow">{workspace.storyAssets}</p>
            {(['book', 'subject', 'clue', 'outline'] as const).map((type) => (
              <button
                key={type}
                onClick={() => openSection(type)}
                className={`nav-item ${selection.type === type ? 'selected' : ''}`}
              >
                <Icon name={icons[type]} />
                {actions.workspaceNavigation[type]}
              </button>
            ))}
          </div>
          <ChapterNavigation
            chapters={chapters}
            selectedId={selection.type === 'chapter' ? selection.id : undefined}
            showCount={view?.directories.chapter === 'complete'}
            canCreate={chapterOrderKnown}
            status={chapterListStatus}
            error={chapterDirectoryFailed ? navigation?.error : undefined}
            onSelect={selectChapter}
            onCreate={createChapter}
          />
        </aside>
        <PaneSeparator
          label={workspace.resizeNavigation}
          controls="workspace-nav"
          edge="right"
          width={layout.navWidth}
          min={layout.navMin}
          max={layout.navMax}
          onResize={layout.resizeNav}
        />
        <section className="workspace-main" aria-label={workspace.writingArea}>
          <div className="workspace-heading">
            <div className="workspace-title">
              {selection.type === 'chapter' && (
                <p className="eyebrow">
                  {workspace.chapterNumber(
                    Math.max(1, chapters.findIndex((c) => c.id === selection.id) + 1),
                  )}
                </p>
              )}
              <h1 title={sectionTitle}>{sectionTitle}</h1>
            </div>
            <div className="workspace-toolbar">
              <div className="actions heading-actions">
                {listType && (
                  <button
                    className="primary"
                    disabled={!navigationCurrent || assetDirectory !== 'complete'}
                    onClick={() => {
                      setError(undefined);
                      setEditing({ type: listType });
                    }}
                  >
                    <Icon name="plus" />
                    {actions.newAsset[listType]}
                  </button>
                )}
                {manuscript?.type === 'book' && (
                  <button
                    ref={bookEditButton}
                    disabled={!!savingBody?.running || saving}
                    className="icon-button"
                    aria-label={workspace.editBookProperties}
                    title={workspace.editBookProperties}
                    onClick={() => {
                      if (saving) return;
                      setError(undefined);
                      setEditing({ type: 'book', item: manuscript });
                    }}
                  >
                    <Icon name="edit" />
                  </button>
                )}
                {current && ['subject', 'clue', 'chapter'].includes(current.type) && (
                  <>
                    <button
                      className="icon-button"
                      aria-label={editAction}
                      title={editAction}
                      onClick={() => void editAsset(current)}
                    >
                      <Icon name="edit" />
                    </button>
                    {current.type === 'chapter' && (
                      <>
                        <button
                          className="icon-button"
                          aria-label={actions.moveChapterUp}
                          title={actions.moveChapterUp}
                          disabled={!chapterOrderKnown || chapters[0]?.id === current.id}
                          onClick={() =>
                            void reorder(
                              chapters.findIndex((c) => c.id === current.id),
                              -1,
                            )
                          }
                        >
                          <Icon name="up" />
                        </button>
                        <button
                          className="icon-button"
                          aria-label={actions.moveChapterDown}
                          title={actions.moveChapterDown}
                          disabled={!chapterOrderKnown || chapters.at(-1)?.id === current.id}
                          onClick={() =>
                            void reorder(
                              chapters.findIndex((c) => c.id === current.id),
                              1,
                            )
                          }
                        >
                          <Icon name="down" />
                        </button>
                      </>
                    )}
                    <button
                      className="icon-button destructive"
                      aria-label={deleteAction}
                      title={deleteAction}
                      disabled={saving || !!savingBody?.running}
                      onClick={() => askToRemove(current)}
                    >
                      <Icon name="trash" />
                    </button>
                  </>
                )}
              </div>
              {markdown && (
                <div className="markdown-modes" role="group" aria-label={workspace.markdownModes}>
                  {modes.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={mode === item}
                      onClick={() => changeMode(item)}
                    >
                      {actions.markdownModes[item]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {assetType && selectionId && (
            <div className="workspace-return">
              <button className="text-button muted" onClick={() => openSection(assetType)}>
                <Icon name="back" />
                {actions.backToAssets[assetType]}
              </button>
            </div>
          )}
          <div
            className={`workspace-content ${markdown ? 'workspace-editor-content' : 'scroll-region'}`}
            ref={content}
            role={markdown ? undefined : 'region'}
            aria-label={
              markdown
                ? undefined
                : listType
                  ? workspace.assetList[listType]
                  : workspace.contentRegion(sectionTitle)
            }
            tabIndex={markdown ? undefined : 0}
          >
            <div className={markdown ? 'workspace-alerts scroll-region' : undefined}>
              {!editing && <ErrorText text={displayError} />}
              {!editing && !conflict && current && savingBody?.problem === 'failed' && !previewOnly && (
                <button type="button" className="text-button" onClick={saveBody}>
                  {workspace.retrySave}
                </button>
              )}
              {documentError && draft && (
                <p className="notice">
                  {bookUnavailable ? workspace.bookFileUnavailable : workspace.documentUnavailable}
                  <button
                    className="text-button"
                    onClick={() => void navigator.clipboard.writeText(draft.text)}
                  >
                    {actions.copyUnsavedText}
                  </button>
                </p>
              )}
              {orphan && (
                <p className="notice">
                  {workspace.documentRemoved}
                  <button
                    className="text-button"
                    onClick={() => void navigator.clipboard.writeText(orphan.text)}
                  >
                    {actions.copyUnsavedText}
                  </button>
                  <button className="text-button" onClick={() => setOrphan(undefined)}>
                    {actions.close}
                  </button>
                </p>
              )}
              {conflict && (
                <p className="notice">
                  {workspace.documentChanged}
                  <button
                    className="text-button"
                    onClick={() => void navigator.clipboard.writeText(draft!.text)}
                  >
                    {actions.copyDraft}
                  </button>
                  <button
                    className="text-button"
                    onClick={() => {
                      saves.discard(draftKey);
                      setError(undefined);
                      redraw((n) => n + 1);
                      refreshLocal();
                    }}
                  >
                    {actions.reloadFile}
                  </button>
                </p>
              )}
            </div>
            {!current && selectionId && !documentCurrent && (
              <p className="empty-mini" role="status">
                {workspace.documentLoading}
              </p>
            )}
            {listType &&
              assetDirectory !== 'complete' &&
              (navigationCurrent ? (
                <ErrorText text={workspace.assetListUnavailable} />
              ) : (
                <p className="empty-mini" role="status">
                  {workspace.assetListLoading}
                </p>
              ))}
            {assetDirectory === 'complete' &&
              (selection.type === 'subject' ? (
                <div className="asset-groups">
                  {subjectKinds.map((kind) => {
                    const members = subjects.filter((s) => s.fields.kind === kind);
                    return (
                      <section className="asset-group" key={kind}>
                        <h2>{workspace.subjectGroups[kind]}</h2>
                        <div className="asset-grid">
                          {members.map((s) => (
                            <button className="asset-row" key={s.id} onClick={() => select(s)}>
                              <strong>{title(s)}</strong>
                              <Icon name="right" size={15} />
                            </button>
                          ))}
                        </div>
                        {!members.length && (
                          <p className="empty-mini">{workspace.emptySubjectGroup[kind]}</p>
                        )}
                      </section>
                    );
                  })}
                </div>
              ) : (
                <div className="asset-groups">
                  <section className="asset-group">
                    <div className="asset-grid">
                      {clues.map((c) => (
                        <button
                          className="asset-row"
                          data-kind="clue"
                          key={c.id}
                          onClick={() => select(c)}
                        >
                          <strong>{title(c)}</strong>
                          <small>
                            {c.fields.payoffChapterId ? workspace.hasPayoff : workspace.noPayoff}
                          </small>
                          <Icon name="right" size={15} />
                        </button>
                      ))}
                    </div>
                    {!clues.length && <p className="empty-mini">{workspace.noClues}</p>}
                  </section>
                </div>
              ))}
            {manuscript && (
              <div className="writing-area" ref={writingArea}>
                <div className="editor-meta">
                  {manuscript.type === 'book' && (
                    <span className="editor-document-label">{workspace.synopsis}</span>
                  )}
                  <span role="status">
                    {
                      workspace.editorStatus[
                        live
                          ? 'generating'
                          : conflict
                            ? 'conflict'
                            : (savingBody?.problem ??
                              (savingBody?.running ? 'saving' : draft ? 'unsaved' : 'saved'))
                      ]
                    }
                  </span>
                  <span className="editor-count">{workspace.characterCount(characterCount)}</span>
                  <ManuscriptZoom key={draftKey} scale={layout.scale} setScale={layout.setScale} />
                </div>
                {narrowSplit && <p className="editor-layout-note">{workspace.narrowSplit}</p>}
                {manuscript.type !== 'book' && reviewProblem && (
                  <div className="edit-review-inspection">
                    <span role="status">{reviewProblem}</span>
                    <button type="button" className="text-button" onClick={editReview?.dismissResult}>
                      {actions.close}
                    </button>
                  </div>
                )}
                {reviewDocument && !previewOnly && reviewConflict && (
                  <p className="edit-review-inspection" role="status">
                    {reviewMessages.reason.draft}
                  </p>
                )}
                <Suspense fallback={<p>{workspace.editorLoading}</p>}>
                  <MarkdownWorkspace
                    key={`${manuscript.type}/${manuscript.id}`}
                    mode={mode}
                    scale={layout.scale}
                    setScale={layout.setScale}
                    value={manuscriptText}
                    isOutline={manuscript.type === 'outline'}
                    onChange={editText}
                    onComposition={(active) => saves.composition(draftKey, active)}
                    readOnly={!!live}
                    completionDisabled={manuscript.type === 'book' || !!reviewDocument}
                    initialLine={
                      pendingRestoreRef.current && matches(pendingRestoreRef.current.doc, manuscript)
                        ? pendingRestoreRef.current.line
                        : undefined
                    }
                    onLineChange={handleLineChange}
                    onLineRestored={handleLineRestored}
                    onApplied={observeVisible}
                    review={
                      editReview && reviewDocument && !live
                        ? {
                            controller: editReview,
                            document: reviewDocument,
                            showPositions: reviewMatches,
                            ranges: reviewRanges,
                            close: closeReview,
                          }
                        : undefined
                    }
                  />
                </Suspense>
                {manuscript.type === 'clue' && (
                  <div
                    className="workspace-references scroll-region"
                    role="region"
                    aria-label={workspace.clueRelations}
                    tabIndex={0}
                  >
                    <dl className="references">
                      <dt>{workspace.relatedSubjects}</dt>
                      <dd>
                        {workspace.listNames(
                          (manuscript.fields.subjectIds ?? []).map((id) =>
                            title(subjects.find((s) => s.id === id)),
                          ),
                        ) || workspace.none}
                      </dd>
                      <dt>{workspace.setupChapter}</dt>
                      <dd>
                        {manuscript.fields.setupChapterId
                          ? title(chapters.find((c) => c.id === manuscript.fields.setupChapterId))
                          : workspace.unset}
                      </dd>
                      <dt>{workspace.payoffChapter}</dt>
                      <dd>
                        {manuscript.fields.payoffChapterId
                          ? title(chapters.find((c) => c.id === manuscript.fields.payoffChapterId))
                          : workspace.unset}
                      </dd>
                    </dl>
                  </div>
                )}
                {mode !== 'preview' && (
                  <div className="editor-footer">
                    <small>{workspace.saveShortcut}</small>
                    <button
                      className="primary"
                      disabled={saving || !draft || conflict || !!live}
                      onClick={saveBody}
                    >
                      <Icon name="check" />
                      {actions.save}
                    </button>
                  </div>
                )}
              </div>
            )}
            {bookDiagnostic?.error && <ErrorText text={bookDiagnostic.error} />}
            {!!fileDiagnostics.length && (
              <button
                className="text-button muted workspace-diagnostics"
                onClick={() => setShowDiagnostics(true)}
              >
                {actions.fileDiagnostics} ({workspace.number(fileDiagnostics.length)})
              </button>
            )}
          </div>
        </section>
      </div>
      {confirmation && (
        <Dialog title={confirmation.action} kicker={bookName} close={() => setConfirmation(undefined)}>
          <p className="trash-warning">{confirmation.warning}</p>
          {confirmation.doc.type !== 'outline' && confirmation.draft && (
            <p className="notice">{workspace.unsavedWarning}</p>
          )}
          <footer className="dialog-actions">
            <button type="button" ref={cancelButton} onClick={() => setConfirmation(undefined)}>
              {actions.cancel}
            </button>
            <button type="button" className="destructive trash-confirm" onClick={confirmOperation}>
              {confirmation.action}
            </button>
          </footer>
        </Dialog>
      )}
      {showDiagnostics && (
        <Dialog
          title={actions.fileDiagnostics}
          kicker={workspace.workspaceTitle}
          close={() => setShowDiagnostics(false)}
        >
          <div className="diagnostics">
            {fileDiagnostics.map(({ message, detail }) => {
              const translated = detail ? feedback(detail.feedback, message) : message;
              return (
                <p key={message}>
                  {detail && translated !== message
                    ? workspace.diagnosticLine(detail.scope, translated)
                    : message}
                </p>
              );
            })}
          </div>
        </Dialog>
      )}
      {editing && (
        <Dialog
          title={editingTitle!}
          kicker={bookName}
          close={() => {
            if (!saving) {
              setEditing(undefined);
              setError(undefined);
            }
          }}
        >
          <form className="form-grid" onSubmit={propertiesForm} ref={propertiesFormElement}>
            <label className="wide">
              {editing.type === 'book'
                ? workspace.novelTitle
                : editing.type === 'chapter'
                  ? workspace.chapterTitle
                  : workspace.assetName}
              <input
                name="name"
                required
                autoFocus
                defaultValue={editing.item ? title(editing.item) : ''}
              />
            </label>
            {editing.type === 'book' && (
              <>
                <label className="wide">
                  {workspace.genre}
                  <input name="genre" defaultValue={editing.item.fields.genre ?? ''} />
                </label>
                <label className="wide">
                  {workspace.writingStyle}
                  <input name="style" defaultValue={editing.item.fields.style ?? ''} />
                </label>
              </>
            )}
            {editing.type === 'subject' && (
              <label className="wide">
                {workspace.subjectKind}
                <select name="kind" defaultValue={editing.item?.fields.kind ?? 'character'}>
                  {subjectKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {workspace.subjectKinds[kind]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {editing.type !== 'book' && editing.type !== 'chapter' && !editing.item && (
              <label className="wide">
                {workspace.assetDescription}
                <textarea name="body" rows={5} />
              </label>
            )}
            {editing.type === 'clue' && (
              <>
                <fieldset className="wide">
                  <legend>{workspace.relatedSubjects}</legend>
                  {subjects.map((s) => (
                    <label className="check-label" key={s.id}>
                      <input
                        type="checkbox"
                        name="subject"
                        value={s.id}
                        defaultChecked={editing.item?.fields.subjectIds?.includes(s.id)}
                      />
                      {title(s)}
                    </label>
                  ))}
                </fieldset>
                <label>
                  {workspace.setupChapter}
                  <select name="setup" defaultValue={editing.item?.fields.setupChapterId ?? ''}>
                    <option value="">{workspace.unset}</option>
                    {chapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {title(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {workspace.payoffChapter}
                  <select name="payoff" defaultValue={editing.item?.fields.payoffChapterId ?? ''}>
                    <option value="">{workspace.unset}</option>
                    {chapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {title(c)}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="wide">
              <ErrorText text={displayError} />
            </div>
            <footer className="wide dialog-actions">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setEditing(undefined);
                  setError(undefined);
                }}
              >
                {actions.cancel}
              </button>
              <button
                className="primary"
                disabled={saving || (editing.type === 'chapter' && !editing.item && !chapterOrderKnown)}
              >
                {editing.item ? actions.save : actions.create}
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </div>
  );
}
