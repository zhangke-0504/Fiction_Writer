import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DocRef, Manuscript } from '../shared/contracts';
import type {
  EditReviewDecision,
  EditReviewDecisionResult,
  EditReviewDetail,
  EditReviewDocument,
  EditReviewHunk,
  EditReviewOutcome,
  EditReviewRun,
  EditReviewRunSummary,
  EditReviewSnapshot,
} from '../shared/edit-review';
import { api } from './bridge';
import { documentKey, type ManuscriptSaves } from './manuscript-saves';
import { isReadCancelled, useViewReads, type ViewRefresh } from './view-reads';

export type ReviewTarget = { doc: DocRef; hunkId: string; serial: number };

export function sameReviewDocument(a: DocRef, b: DocRef) {
  return a.type === b.type && a.id === b.id;
}

type ReviewNavigation = { doc: DocRef; hunk: EditReviewHunk };
type ReviewSelection = EditReviewRun & {
  hunk: ReviewNavigation;
  index: number;
  target?: ReviewTarget;
};
type ReviewResult = EditReviewRun & {
  outcomes: EditReviewOutcome[];
  documents: Pick<EditReviewDocument, 'doc' | 'title'>[];
  failed?: boolean;
  draftNotRebased?: boolean;
  stale?: boolean;
  showInEditor: boolean;
  advanceFromSerial?: number;
};

const emptyRuns: EditReviewRunSummary[] = [];

function sameRun(a: EditReviewRun | undefined, b: EditReviewRun | undefined) {
  return !!a && !!b && a.bookId === b.bookId && a.sessionId === b.sessionId && a.runId === b.runId;
}

// Subscribe independently so the panel can move to another session without
// restarting the editor's read. Both slots can consume the same physical request.
function useReviewDetail(
  reads: ReturnType<typeof useViewReads>,
  run: EditReviewRun | undefined,
  refresh: ViewRefresh,
  cause: string,
  document?: DocRef,
) {
  const [loaded, setLoaded] = useState<{
    scope: EditReviewRun;
    value: EditReviewDetail;
    refresh: ViewRefresh;
    cause: string;
  }>();
  const { bookId, sessionId, runId } = run ?? {};
  // A foreground document RPC can reprioritize an in-flight batch. Merely switching
  // chapters must not cancel a shared read or start the whole review again.
  const priority = useRef(document);
  useLayoutEffect(() => {
    priority.current = document;
  }, [document]);
  const scope = useMemo(
    () => (bookId && sessionId && runId ? { bookId, sessionId, runId } : undefined),
    [reads, bookId, sessionId, runId],
  );
  useEffect(() => {
    if (!scope) {
      setLoaded(undefined);
      return;
    }
    const ticket = reads.read<EditReviewDetail>(
      'review.detail',
      {
        ...scope,
        priority: priority.current && { type: priority.current.type, id: priority.current.id },
      },
      refresh,
      {
        key: `${scope.sessionId}/${scope.runId}`,
        cause,
      },
    );
    let active = true;
    const apply = (value: EditReviewDetail) => {
      if (active && sameRun(scope, value)) setLoaded({ scope, value, refresh, cause });
    };
    void ticket.result.then(apply, (error) => {
      if (!isReadCancelled(error))
        apply({ ...scope, documents: [], pending: 0, reviewVersion: '', unavailable: true });
    });
    return () => {
      active = false;
      ticket.release();
    };
  }, [reads, scope, refresh, cause]);
  // A → B → A may release A before B responds. Only the current subscription can
  // re-enable a decision, even if a previous subscription showed the same run.
  return loaded?.scope === scope ? loaded : undefined;
}

function navigableHunks(detail: EditReviewDetail | undefined) {
  return (
    detail?.documents.flatMap(({ doc, hunks }) =>
      hunks.filter((hunk) => hunk.from !== undefined).map((hunk) => ({ doc, hunk })),
    ) ?? []
  );
}

function firstReviewHunk(detail: EditReviewDetail | undefined, doc: DocRef) {
  const hunks = detail?.documents.find((entry) => sameReviewDocument(entry.doc, doc))?.hunks;
  return hunks?.find((hunk) => hunk.from !== undefined) ?? hunks?.[0];
}

export function useEditReview({
  bookId,
  panelSessionId,
  activeRuns,
  document,
  previewOnly,
  refresh,
  saves,
}: {
  bookId?: string;
  panelSessionId?: string;
  activeRuns: string[];
  document?: DocRef;
  previewOnly: boolean;
  refresh: ViewRefresh;
  saves: ManuscriptSaves;
}) {
  const { drafts } = saves;
  const reads = useViewReads(bookId, refresh);
  const [loaded, setLoaded] = useState<{
    bookId: string;
    snapshot: EditReviewSnapshot;
    cause: string;
    refresh: ViewRefresh;
  }>();
  const [requestedRun, setRequestedRun] = useState<EditReviewRun>();
  const [selection, setSelection] = useState<ReviewSelection>();
  const [result, setResult] = useState<ReviewResult>();
  const [busy, setBusy] = useState(false);
  const [versions, setVersions] = useState({ book: 0, all: 0, sessions: new Map<string, number>() });
  const reload = useCallback((sessionId?: string) => {
    setVersions((current) => {
      const book = current.book + 1;
      if (!sessionId) return { book, all: book, sessions: new Map() };
      return { ...current, book, sessions: new Map(current.sessions).set(sessionId, book) };
    });
  }, []);
  const serial = useRef(0);
  const currentBook = useRef(bookId);
  const currentRefresh = useRef(refresh);
  useLayoutEffect(() => {
    currentRefresh.current = refresh;
  }, [refresh]);
  const pendingNavigation = useRef<{ run: EditReviewRun; doc: DocRef } | undefined>(undefined);
  const inFlight = useRef<
    { id: string; bookId: string; docs: DocRef[]; cancelled: boolean } | undefined
  >(undefined);
  const activeKey = [...activeRuns].sort().join(' ');
  const running = useMemo(() => new Set(activeKey.split(' ')), [activeKey]);
  const snapshotCause = `${versions.book}/${activeKey}`;
  useLayoutEffect(() => {
    currentBook.current = bookId;
    pendingNavigation.current = undefined;
    setLoaded(undefined);
    setRequestedRun(undefined);
    setSelection(undefined);
    setResult(undefined);
    setVersions((current) => (current.book ? { book: 0, all: 0, sessions: new Map() } : current));
  }, [bookId]);
  const snapshot = loaded?.bookId === bookId ? loaded?.snapshot : undefined;
  const runs = snapshot?.runs ?? emptyRuns;
  const pinned = runs.find((run) => sameRun(run, requestedRun));
  function runFor(doc?: DocRef) {
    if (pinned) return pinned;
    if (!doc) return undefined;
    const matching = runs.filter((candidate) =>
      candidate.pendingDocuments?.some((entry) => sameReviewDocument(entry, doc)),
    );
    return matching.find((candidate) => running.has(candidate.runId)) ?? matching[0];
  }
  const run = runFor(document);
  const panelRuns = runs.filter((run) => run.sessionId === panelSessionId);
  const panelRun = panelRuns.find((run) => sameRun(run, requestedRun)) ?? panelRuns[0];

  function detailCause(scope?: EditReviewRun) {
    if (!scope) return '';
    const version = versions.sessions.get(scope.sessionId) ?? versions.all;
    return `${version}/${running.has(scope.runId)}`;
  }
  const editorDetail = useReviewDetail(reads, run, refresh, detailCause(run), document);
  const panelDetail = useReviewDetail(reads, panelRun, refresh, detailCause(panelRun), document);
  function detailFor(run: EditReviewRunSummary | undefined) {
    const loadedDetail = [editorDetail, panelDetail].find((item) => sameRun(item?.value, run));
    const detail = loadedDetail?.value;
    const samePublication = loadedDetail?.cause === detailCause(run);
    const fresh = loadedDetail?.refresh === refresh && samePublication;
    // A delayed watcher notification for the commit just displayed can land between
    // pointerdown and click. Keep that click, then join the file check before dispatch.
    const checkingFiles =
      samePublication && refresh.reason === 'book_change' && !!detail?.memberRevisions;
    return {
      detail,
      fresh,
      decisionDisabled: busy || (!fresh && !checkingFiles) || !detail?.reviewVersion || !detail.pending,
      unavailable: snapshot?.unavailable || detail?.unavailable,
      result: sameRun(run, result) ? result : undefined,
    };
  }

  const editor = detailFor(run);
  const panel = detailFor(panelRun);
  const { detail, fresh } = editor;
  const chosen = sameRun(run, selection) ? selection : undefined;
  const target = detail?.documents.some(
    ({ doc }) => chosen?.target && sameReviewDocument(doc, chosen.target.doc),
  )
    ? chosen?.target
    : undefined;
  const displayedResult = editor.result;
  const navigation = useMemo(() => navigableHunks(detail), [detail]);
  const selectedIndex = navigation.findIndex(({ hunk }) => hunk.id === chosen?.hunk.hunk.id);
  const position =
    selectedIndex >= 0
      ? selectedIndex
      : navigation.findIndex(({ doc }) => document && sameReviewDocument(doc, document));
  useEffect(() => {
    if (!bookId) return;
    const context = { bookId, cause: snapshotCause, refresh };
    const ticket = reads.read<EditReviewSnapshot>('review.bookSnapshot', { bookId }, refresh, {
      cause: snapshotCause,
    });
    let active = true;
    void ticket.result.then(
      (snapshot) => active && setLoaded({ ...context, snapshot }),
      (error) => {
        if (active && !isReadCancelled(error))
          setLoaded({ ...context, snapshot: { runs: [], unavailable: true } });
      },
    );
    return () => {
      active = false;
      ticket.release();
    };
  }, [bookId, reads, refresh, snapshotCause]);

  useEffect(() => {
    if (
      requestedRun &&
      !pinned &&
      !running.has(requestedRun.runId) &&
      snapshot &&
      !snapshot.unavailable &&
      loaded?.cause === snapshotCause &&
      loaded?.refresh === refresh
    )
      setRequestedRun(undefined);
  }, [requestedRun, pinned, running, snapshot, loaded, snapshotCause, refresh]);

  useLayoutEffect(() => {
    if (!fresh || !run || busy) return;
    const pending = pendingNavigation.current;
    if (pending && sameRun(run, pending.run) && document && sameReviewDocument(document, pending.doc)) {
      pendingNavigation.current = undefined;
      const first = firstReviewHunk(detail, pending.doc);
      if (first && first.id !== chosen?.target?.hunkId) {
        revealInRun(detail, pending.doc, first.id);
        return;
      }
    }
    if (!chosen) {
      const current = navigation[position];
      if (current) setSelection({ ...run, hunk: current, index: position });
      return;
    }
    if (chosen.index < 0) return;
    if (selectedIndex >= 0) {
      const current = navigation[selectedIndex];
      if (chosen.index !== selectedIndex || chosen.hunk.hunk.unitId !== current.hunk.unitId)
        setSelection({ ...chosen, hunk: current, index: selectedIndex });
      return;
    }
    const resolved = displayedResult?.outcomes.some(
      ({ unitId, status }) =>
        unitId === chosen.hunk.hunk.unitId && (status === 'kept' || status === 'undone'),
    );
    const index = resolved ? Math.min(chosen.index, navigation.length - 1) : position;
    const next = navigation[index];
    if (!next) {
      setSelection(undefined);
      return;
    }
    setSelection({
      ...run,
      hunk: next,
      index,
      target:
        resolved && displayedResult?.advanceFromSerial === serial.current
          ? { doc: next.doc, hunkId: next.hunk.id, serial: ++serial.current }
          : undefined,
    });
  }, [chosen, fresh, run, busy, selectedIndex, displayedResult, navigation, position, detail, document]);

  useEffect(() => {
    if (!bookId) return;
    return api.subscribe((event) => {
      if (
        event.type === 'review-change' &&
        typeof event.bookId === 'string' &&
        event.bookId.toLowerCase() === bookId.toLowerCase()
      )
        reload(typeof event.sessionId === 'string' ? event.sessionId : undefined);
    });
  }, [bookId, reload]);

  useLayoutEffect(() => {
    drafts.onBodyChange = (changedBook, doc) => {
      const pending = inFlight.current;
      if (
        !pending ||
        pending.cancelled ||
        pending.bookId !== changedBook ||
        !pending.docs.some((target) => sameReviewDocument(target, doc))
      )
        return;
      pending.cancelled = true;
      void api.request('review.cancel', { decisionId: pending.id }).catch(() => {});
    };
    return () => {
      drafts.onBodyChange = undefined;
    };
  }, [drafts]);

  function chooseRun(runId: string) {
    const choice = panelRuns.find((run) => run.runId === runId);
    if (!choice) return;
    pendingNavigation.current = undefined;
    setRequestedRun(choice);
    setSelection(undefined);
    setResult(undefined);
  }

  function revealInRun(value: EditReviewDetail | undefined, doc: DocRef, hunkId: string) {
    if (!value) return;
    const hunk = value.documents
      .find((entry) => sameReviewDocument(entry.doc, doc))
      ?.hunks.find((hunk) => hunk.id === hunkId);
    if (!hunk) return;
    const { bookId, sessionId, runId } = value;
    const nav = sameRun(value, run) ? navigation : navigableHunks(value);
    setSelection({
      bookId,
      sessionId,
      runId,
      hunk: { doc, hunk },
      index: nav.findIndex((candidate) => candidate.hunk.id === hunkId),
      target: { doc, hunkId, serial: ++serial.current },
    });
  }

  function reveal(doc: DocRef, hunkId: string) {
    pendingNavigation.current = undefined;
    revealInRun(detail, doc, hunkId);
  }

  function revealFromPanel(doc: DocRef, hunkId: string) {
    if (!panelRun || !panel.detail) return;
    pendingNavigation.current = undefined;
    setRequestedRun(panelRun);
    revealInRun(panel.detail, doc, hunkId);
  }

  function openDocument(doc: DocRef) {
    // Opening a known review's document can race its detail refresh. Retain this
    // navigation only for that scope, so a later publication alone can't move the editor.
    const scope = runFor(doc);
    const opening = detailFor(scope);
    pendingNavigation.current = scope && !opening.fresh ? { run: scope, doc } : undefined;
    const first = firstReviewHunk(opening.detail, doc);
    if (first) revealInRun(opening.detail, doc, first.id);
    else setSelection(undefined);
  }

  function cancelNavigation() {
    pendingNavigation.current = undefined;
    // Invalidate deferred navigation without discarding the selected hunk.
    serial.current++;
    setSelection((previous) => (previous?.target ? { ...previous, target: undefined } : previous));
  }

  async function decide(
    presentation: ReturnType<typeof detailFor>,
    action: EditReviewDecision['action'],
    unitId?: string,
  ) {
    const { detail, decisionDisabled } = presentation;
    if (!detail || decisionDisabled || inFlight.current) return;
    const decisionId = crypto.randomUUID();
    const { bookId, sessionId, runId, reviewVersion } = detail;
    const scope = { bookId, sessionId, runId };
    const showInEditor = sameRun(detail, run);
    // A decision can advance an open source view, but not a pure preview or
    // a view the author has replaced before the decision settles.
    const advanceFromSerial = previewOnly ? undefined : serial.current;
    const decision: EditReviewDecision = { ...scope, action, unitId, decisionId, reviewVersion };
    const members = detail.documents.flatMap(({ doc, hunks }) =>
      hunks
        .filter((h) => !unitId || h.unitId === unitId)
        .flatMap((h) =>
          [doc, ...(h.linkedDocuments ?? [])].map((target) => ({
            doc: target,
            unit: h.unitId,
            key: documentKey(bookId, target),
          })),
        ),
    );
    const keys = members.map((m) => m.key);
    const checking = presentation.fresh
      ? undefined
      : reads.read<EditReviewDetail>('review.detail', scope, refresh, {
          key: `${sessionId}/${runId}`,
          cause: detailCause(scope),
        });
    const generations =
      checking && action === 'undo'
        ? new Map(keys.map((key) => [key, drafts.get(key)?.generation]))
        : undefined;
    const pause = saves.pause(keys);
    let unsafe = keys;
    inFlight.current = { id: decisionId, bookId, docs: [], cancelled: false };
    setBusy(true);
    setResult(undefined);
    const documents = detail.documents.map(({ doc, title }) => ({ doc, title }));
    try {
      // Do not snapshot before a preceding save has updated the draft baseline.
      const [, checked] = await Promise.all([pause.ready, checking?.result]);
      if (
        checked &&
        (currentRefresh.current !== refresh ||
          !sameRun(checked, detail) ||
          checked.reviewVersion !== reviewVersion ||
          checked.running !== detail.running ||
          members.some(({ doc, key: draftKey }) => {
            const key = doc.type + '/' + doc.id;
            const revision = detail.memberRevisions?.[key];
            return (
              !revision ||
              checked.memberRevisions?.[key] !== revision ||
              (generations && generations.get(draftKey) !== drafts.get(draftKey)?.generation)
            );
          }))
      ) {
        if (currentBook.current === bookId)
          setResult({ ...scope, documents, outcomes: [], stale: true, showInEditor });
        return;
      }
      if (action === 'undo') {
        decision.drafts = drafts
          .snapshot(bookId)
          .filter(({ doc }) => keys.includes(documentKey(bookId, doc)));
        inFlight.current.docs = members.map((m) => m.doc);
      }
      const {
        outcomes,
        stale,
        receipts = [],
      } = await api.request<EditReviewDecisionResult>('review.decide', decision);
      // Once the worker has settled, applying our own verified changes must not cancel the decision.
      inFlight.current.docs = [];
      const applied = await Promise.all(
        receipts.map(async (receipt) => {
          let latest: Manuscript | undefined;
          const applied = await drafts
            .reconcileReview(bookId, receipt, async () => {
              latest = await api.request<Manuscript>('book.doc.read', { bookId, doc: receipt.doc });
              return latest;
            })
            .catch(() => false);
          if (applied && latest) saves.reviewCommitted(bookId, latest);
          return applied;
        }),
      );
      const successes = new Set(
        outcomes.filter((o) => o.status === 'kept' || o.status === 'undone').map((o) => o.unitId),
      );
      unsafe = members.filter((m) => stale || !successes.has(m.unit)).map((m) => m.key);
      receipts.forEach((receipt, i) => {
        if (!applied[i]) unsafe.push(documentKey(bookId, receipt.doc));
      });
      if (currentBook.current === bookId)
        setResult({
          ...scope,
          documents,
          outcomes,
          stale,
          draftNotRebased: applied.includes(false),
          showInEditor,
          advanceFromSerial,
        });
    } catch {
      if (currentBook.current === bookId)
        setResult({ ...scope, documents, outcomes: [], failed: true, showInEditor });
    } finally {
      checking?.release();
      inFlight.current = undefined;
      pause.resume(unsafe);
      setBusy(false);
      if (currentBook.current === bookId) reload(sessionId);
    }
  }

  const editorResult =
    result?.showInEditor &&
    result.bookId === bookId &&
    (result.stale ||
      result.failed ||
      result.draftNotRebased ||
      result.outcomes.some(({ reason }) => reason))
      ? result
      : displayedResult;
  return {
    editorReview: {
      ...editor,
      sessionId: run?.sessionId,
      runId: run?.runId,
      target,
      navigation,
      position,
      result: editorResult,
      dismissResult: () => setResult((previous) => (previous === editorResult ? undefined : previous)),
      openDocument,
      cancelNavigation,
      reveal,
      decide: (action: EditReviewDecision['action'], unitId?: string) => decide(editor, action, unitId),
    },
    panelReview: {
      ...panel,
      sessionId: panelSessionId,
      runId: panelRun?.runId,
      document,
      runs: panelRuns,
      chooseRun,
      reveal: revealFromPanel,
      decide: (action: EditReviewDecision['action']) => decide(panel, action),
    },
  };
}

export type EditReview = ReturnType<typeof useEditReview>['editorReview'];
export type EditReviewPanelController = ReturnType<typeof useEditReview>['panelReview'];
