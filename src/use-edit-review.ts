import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DocRef, Manuscript } from '../shared/contracts';
import type { UiRefreshContext } from '../shared/diagnostics';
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

type LoadedDetail = { value: EditReviewDetail; version: number; refresh: UiRefreshContext };
const emptyRuns: EditReviewRunSummary[] = [];

function sameRun(a: EditReviewRun | undefined, b: EditReviewRun | undefined) {
  return !!a && !!b && a.bookId === b.bookId && a.sessionId === b.sessionId && a.runId === b.runId;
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
  refresh: UiRefreshContext;
  saves: ManuscriptSaves;
}) {
  const { drafts } = saves;
  const [loaded, setLoaded] = useState<{
    bookId: string;
    snapshot: EditReviewSnapshot;
    version: number;
    refresh: UiRefreshContext;
  }>();
  const [details, setDetails] = useState(new Map<string, LoadedDetail>());
  const [requestedRun, setRequestedRun] = useState<EditReviewRun>();
  const [selection, setSelection] = useState<ReviewSelection>();
  const [result, setResult] = useState<ReviewResult>();
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((previous) => previous + 1), []);
  const serial = useRef(0);
  const currentBook = useRef(bookId);
  const pendingNavigation = useRef<{ run: EditReviewRun; doc: DocRef } | undefined>(undefined);
  const inFlight = useRef<
    { id: string; bookId: string; docs: DocRef[]; cancelled: boolean } | undefined
  >(undefined);
  const activeKey = [...activeRuns].sort().join(' ');
  const running = useMemo(() => new Set(activeKey.split(' ')), [activeKey]);
  useLayoutEffect(() => {
    currentBook.current = bookId;
    pendingNavigation.current = undefined;
    setLoaded(undefined);
    setRequestedRun(undefined);
    setSelection(undefined);
    setResult(undefined);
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

  function detailFor(run: EditReviewRunSummary | undefined) {
    const loadedDetail = run && details.get(run.runId);
    const detail = sameRun(loadedDetail?.value, run) ? loadedDetail?.value : undefined;
    const fresh = !!detail && loadedDetail?.version === version && loadedDetail?.refresh === refresh;
    return {
      detail,
      fresh,
      decisionDisabled: busy || !fresh || !detail?.reviewVersion || !detail.pending,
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
    const context = { bookId, version, refresh };
    let active = true;
    void api.request<EditReviewSnapshot>('review.bookSnapshot', { bookId }).then(
      (snapshot) => active && setLoaded({ ...context, snapshot }),
      () => active && setLoaded({ ...context, snapshot: { runs: [], unavailable: true } }),
    );
    return () => {
      active = false;
    };
  }, [bookId, activeKey, refresh, version]);

  const runId = run?.runId;
  const sessionId = run?.sessionId;
  const panelRunId = panelRun?.runId;
  useEffect(() => {
    const scopes: EditReviewRun[] = [];
    if (bookId && runId && sessionId) scopes.push({ bookId, runId, sessionId });
    if (bookId && panelRunId && panelSessionId && panelRunId !== runId)
      scopes.push({ bookId, runId: panelRunId, sessionId: panelSessionId });
    setDetails((current) => {
      const retained = [...current].filter(([, record]) =>
        scopes.some((scope) => sameRun(scope, record.value)),
      );
      return retained.length === current.size ? current : new Map(retained);
    });
    let active = true;
    for (const scope of scopes) {
      const apply = (value: EditReviewDetail) => {
        if (active && sameRun(scope, value))
          setDetails((current) => new Map(current).set(scope.runId, { value, version, refresh }));
      };
      void api
        .request<EditReviewDetail>('review.detail', scope)
        .then(apply, () =>
          apply({ ...scope, documents: [], pending: 0, reviewVersion: '', unavailable: true }),
        );
    }
    return () => {
      active = false;
    };
  }, [bookId, sessionId, runId, panelSessionId, panelRunId, refresh, version]);

  useEffect(() => {
    if (
      requestedRun &&
      !pinned &&
      !running.has(requestedRun.runId) &&
      snapshot &&
      !snapshot.unavailable &&
      loaded?.version === version &&
      loaded?.refresh === refresh
    )
      setRequestedRun(undefined);
  }, [requestedRun, pinned, running, snapshot, loaded, version, refresh]);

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
      if (event.type === 'review-change' && event.bookId === bookId) reload();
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
    const pause = saves.pause(keys);
    let unsafe = keys;
    inFlight.current = { id: decisionId, bookId, docs: [], cancelled: false };
    setBusy(true);
    setResult(undefined);
    const documents = detail.documents.map(({ doc, title }) => ({ doc, title }));
    try {
      // Do not snapshot before a preceding save has updated the draft baseline.
      await pause.ready;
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
      inFlight.current = undefined;
      pause.resume(unsafe);
      setBusy(false);
      reload();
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
      sessionId,
      runId,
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
      runId: panelRunId,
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
