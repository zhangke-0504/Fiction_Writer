import { transferMethods } from '../shared/rpc';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ViewRefresh } from './view-reads';
import type { RuntimeScope, RuntimeView } from '../shared/contracts';
import { isId } from '../shared/workspace-id';
import type { ManuscriptSaves } from './manuscript-saves';
import { api, runtimeApi } from './bridge';
import { RuntimeReads } from './runtime-reads';
import type { UiRefreshContext } from '../shared/diagnostics';
import { startReload } from './diagnostics';
import { errorDetails, type DisplayFeedback } from './ui';

/** Sequence gaps invalidate both the workspace projection and the run snapshot. */
const emptyView: RuntimeView = { cursor: 0, sessions: [] };
const knownWorker = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);

export function useRuntimeView(reads: RuntimeReads, scope: RuntimeScope, enabled = true) {
  const subscription = useMemo(() => ({ reads, scope, enabled }), [reads, scope, enabled]);
  const [loaded, setLoaded] = useState<{
    subscription: typeof subscription;
    view?: RuntimeView;
    error?: DisplayFeedback;
  }>();
  useEffect(() => {
    // Keep the last rendered conversation mounted while hidden, but release its reader.
    if (!enabled) return;
    return reads.subscribe(scope, (view, error) => {
      setLoaded((previous) => {
        if (
          view &&
          previous?.subscription === subscription &&
          previous.view?.sessions === view.sessions &&
          !previous.error
        )
          return previous;
        return { subscription, view, error: error ? errorDetails(error) : undefined };
      });
    });
  }, [subscription]);
  const sameBook = loaded?.subscription.reads === reads;
  // A chapter switch keeps the active set. A selected conversation also carries a
  // complete list, so returning to the list need not unmount it during a refresh.
  const covered = sameBook && (scope.scope === 'book' || !scope.sessionId);
  const state = loaded?.subscription.scope === scope || covered ? loaded : undefined;
  return {
    view: state?.view ?? emptyView,
    ready: !!state?.view,
    current: state?.subscription === subscription && !!state.view,
    error: state?.error,
  };
}

export function useRuntime(bookId: string | undefined, saves: ManuscriptSaves, chapterId?: string) {
  const reads = useMemo(() => new RuntimeReads(runtimeApi), [bookId]);
  const scope = useMemo<RuntimeScope>(
    () => ({ bookId: bookId ?? null, scope: 'book', chapterId }),
    [bookId, chapterId],
  );
  const { view } = useRuntimeView(reads, scope);
  const [checks] = useState(() => ({ requested: 0, accepted: 0 }));
  const previousCursor = useRef<{ workerId: string; seq: number } | undefined>(undefined);
  const initial = useMemo<ViewRefresh>(() => ({ reason: 'load', generation: 0, epoch: 0 }), [bookId]);
  const [update, setUpdate] = useState<{
    page: ViewRefresh;
    refresh: ViewRefresh;
    localCommit?: ViewRefresh;
  }>();
  useLayoutEffect(() => {
    let seen = 0,
      epoch = 0;
    let workerId: string | undefined;
    // The latest reported identity alone does not establish which Worker owns `seen`.
    let cursorWorker: string | undefined;
    let generation = 0,
      manuscriptCheck = 0;
    const invalidate = (trigger: UiRefreshContext, numbered: boolean) => {
      // Capture obligations before React batches events. Only the time check outlives a page.
      if (['focus', 'sequence_gap', 'backend_reset'].includes(trigger.reason ?? '')) {
        checks.requested++;
        manuscriptCheck++;
      }
      if (!numbered) generation++;
      setUpdate({ page: initial, refresh: { ...trigger, generation, epoch, manuscriptCheck } });
    };
    let traceTrigger: UiRefreshContext | undefined = { reason: 'load' };
    reads.started = (scope) => {
      const started = performance.now();
      const trigger = scope.scope === 'book' ? traceTrigger : undefined;
      let reload = trigger && startReload('runtime', trigger, started);
      if (trigger) traceTrigger = undefined;
      return (outcome, snapshot) => {
        if (!snapshot) {
          if (outcome === 'superseded') traceTrigger ??= trigger;
          reload?.finish(outcome);
          return;
        }
        const owner = knownWorker(snapshot.workerId);
        if (owner && workerId && owner !== workerId) {
          // A reset push can be lost. A reply belongs to its originating worker.
          epoch++;
          seen = 0;
          cursorWorker = undefined;
          invalidate({ reason: 'backend_reset', workerId: owner }, false);
          reads.wake(true, undefined, scope);
        }
        workerId = owner ?? workerId;
        if (snapshot.cursor >= seen) {
          const initialSnapshot = !epoch && !seen && !cursorWorker;
          cursorWorker = Number.isSafeInteger(snapshot.cursor) ? owner : undefined;
          if (snapshot.cursor > seen) {
            const repeated =
              initialSnapshot &&
              cursorWorker &&
              previousCursor.current?.workerId === cursorWorker &&
              previousCursor.current.seq === snapshot.cursor;
            if (!repeated) manuscriptCheck++;
            api.diagnostic('ui.sequence_gap', {
              workerId,
              expectedSeq: seen + 1,
              journalSeq: snapshot.cursor,
              via: 'snapshot',
            });
            seen = snapshot.cursor;
            const reason = { workerId, journalSeq: seen, reason: 'snapshot_advanced' } as const;
            reload ??= startReload('runtime', reason, started);
            invalidate(reason, !!cursorWorker);
            // A cursor belongs to the whole Journal. Even the final push may have
            // been lost, so advance the other view independently of this reply.
            reads.wake(false, { type: 'recovery', seq: seen }, scope);
          }
        }
        reload?.finish('ok');
      };
    };
    const off = api.subscribe((event) => {
      if (event.type === 'toggle-harness' || event.type === transferMethods.changed) return;
      const source = knownWorker(event.workerId);
      const replaced = !!source && !!workerId && source !== workerId;
      if (source) workerId = source;
      if (event.type === 'backend-reset' || replaced) {
        seen = 0;
        cursorWorker = undefined;
        epoch++;
      }
      let gap = false;
      let skipWorkspaceReload = false;
      const seq =
        typeof event.seq === 'number' && Number.isSafeInteger(event.seq) && event.seq > 0
          ? event.seq
          : undefined;
      if (seq !== undefined && source) {
        // Receipt and application are distinct: an already-reconciled push may be ignored below.
        if (
          event.type === 'book-change' &&
          typeof event.workerId === 'string' &&
          typeof event.changeId === 'string'
        )
          api.diagnostic('ui.book_change_received', {
            journalSeq: seq,
            workerId: event.workerId,
            changeId: event.changeId,
            workspaceRef: typeof event.bookId === 'string' ? event.bookId : undefined,
          });
        if (seq <= seen) return;
        gap = seq > seen + 1;
        if (gap)
          api.diagnostic('ui.sequence_gap', {
            workerId,
            expectedSeq: seen + 1,
            journalSeq: seq,
            via: 'push',
          });
        const eventBook = event.bookId;
        const knownBooks = isId(bookId) && isId(eventBook);
        const sameBook = knownBooks && bookId.toLowerCase() === eventBook.toLowerCase();
        skipWorkspaceReload =
          event.type === 'book-change' &&
          source !== undefined &&
          source === cursorWorker &&
          seq === seen + 1 &&
          knownBooks &&
          // The coordinator already reads this exact single-file write back. Consume the
          // sequence and snapshot normally; independent watcher events still refresh.
          (!sameBook || saves.owns(event.autosaveId));
        if (skipWorkspaceReload && sameBook) {
          // The commit may repair a broken link, even if the author has since switched chapters.
          const localCommit: ViewRefresh = {
            reason: 'book_change',
            journalSeq: seq,
            workerId: source,
            generation,
            epoch,
            manuscriptCheck,
          };
          setUpdate((previous) => ({
            page: initial,
            refresh: previous?.page === initial ? previous.refresh : initial,
            localCommit,
          }));
        }
        seen = seq;
        cursorWorker = source;
      }
      if (
        replaced ||
        gap ||
        (!skipWorkspaceReload && event.type !== 'runtime-change' && event.type !== 'review-change')
      ) {
        const reason = replaced
          ? 'backend_reset'
          : gap
            ? 'sequence_gap'
            : event.type === 'book-change'
              ? 'book_change'
              : event.type === 'backend-reset'
                ? 'backend_reset'
                : event.type === 'focus'
                  ? 'focus'
                  : 'profiles_change';
        const trigger: UiRefreshContext = { journalSeq: source ? seq : undefined, workerId, reason };
        traceTrigger = trigger;
        invalidate(trigger, !replaced && !!source && seq !== undefined);
      }
      const reset = replaced || event.type === 'backend-reset';
      reads.wake(reset, gap ? { type: 'recovery', seq } : event);
    });
    return () => {
      previousCursor.current = cursorWorker ? { workerId: cursorWorker, seq: seen } : undefined;
      off();
      reads.started = undefined;
    };
  }, [bookId, saves, initial, checks, reads]);
  return {
    reads,
    view,
    refresh: update?.page === initial ? update.refresh : initial,
    localCommit: update?.page === initial ? update.localCommit : undefined,
    checks,
  };
}
