import { transferMethods } from '../shared/rpc';
import { useEffect, useMemo, useState } from 'react';
import type { ViewRefresh } from './view-reads';
import type { RuntimeView } from '../shared/contracts';
import { isId } from '../shared/workspace-id';
import type { ManuscriptSaves } from './manuscript-saves';
import { api } from './bridge';
import type { UiRefreshContext } from '../shared/diagnostics';
import { startReload } from './diagnostics';
import { errorDetails, type DisplayFeedback } from './ui';

/** Sequence gaps invalidate both the workspace projection and the run snapshot. */
const emptyView: RuntimeView = { cursor: 0, sessions: [] };
const knownWorker = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);

export function useRuntime(bookId: string | undefined, saves: ManuscriptSaves) {
  const [loaded, setLoaded] = useState<{ bookId: string | undefined; view: RuntimeView }>();
  const [checks] = useState(() => ({ requested: 0, accepted: 0 }));
  const initial = useMemo<ViewRefresh>(() => ({ reason: 'load', generation: 0, epoch: 0 }), [bookId]);
  const [update, setUpdate] = useState<{ page: ViewRefresh; refresh: ViewRefresh }>();
  const [failure, setFailure] = useState<{ bookId: string | undefined; error: DisplayFeedback }>();
  useEffect(() => {
    setLoaded(undefined);
    setFailure(undefined);
    let disposed = false,
      loading = false,
      needed = true,
      seen = 0,
      epoch = 0;
    let workerId: string | undefined;
    // The latest reported identity alone does not establish which Worker owns `seen`.
    let cursorWorker: string | undefined;
    let generation = 0;
    const invalidate = (trigger: UiRefreshContext, numbered: boolean) => {
      // Capture obligations before React batches events. Only the time check outlives a page.
      if (['focus', 'sequence_gap', 'backend_reset'].includes(trigger.reason ?? '')) checks.requested++;
      if (!numbered) generation++;
      setUpdate({ page: initial, refresh: { ...trigger, generation, epoch } });
    };
    let traceTrigger: UiRefreshContext | undefined = { reason: 'load' };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!disposed && !loading && !timer)
        timer = setTimeout(() => {
          timer = undefined;
          void load();
        }, 24);
    };
    const load = async () => {
      if (!needed || disposed) return;
      loading = true;
      needed = false;
      const current = epoch,
        started = performance.now();
      const trigger = traceTrigger;
      let reload = trigger && startReload('runtime', trigger, started);
      traceTrigger = undefined;
      try {
        const snapshot = await api.request<RuntimeView>('runtime.snapshot', { bookId: bookId ?? null });
        if (!disposed && current === epoch) {
          const owner = knownWorker(snapshot.workerId);
          if (owner && workerId && owner !== workerId) {
            // A reset push can be lost. Do not retry an older worker's higher cursor forever.
            epoch++;
            seen = 0;
            cursorWorker = undefined;
            invalidate({ reason: 'backend_reset', workerId: owner }, false);
          }
          workerId = owner ?? workerId;
          if (snapshot.cursor >= seen) {
            cursorWorker = Number.isSafeInteger(snapshot.cursor)
              ? knownWorker(snapshot.workerId)
              : undefined;
            if (snapshot.cursor > seen) {
              // The snapshot can overtake a push. Refresh the file projection before treating it as seen.
              api.diagnostic('ui.sequence_gap', {
                workerId,
                expectedSeq: seen + 1,
                journalSeq: snapshot.cursor,
                via: 'snapshot',
              });
              seen = snapshot.cursor;
              const trigger = { workerId, journalSeq: seen, reason: 'snapshot_advanced' } as const;
              reload ??= startReload('runtime', trigger, started);
              invalidate(trigger, !!cursorWorker);
            }
            setLoaded({ bookId, view: snapshot });
            reload?.finish('ok');
          } else {
            reload?.finish('superseded');
            traceTrigger ??= trigger;
            needed = true;
          }
          setFailure(undefined);
        } else reload?.finish('superseded');
      } catch (e) {
        reload?.finish(disposed || current !== epoch ? 'superseded' : 'failed');
        if (!disposed && current === epoch) setFailure({ bookId, error: errorDetails(e) });
      } finally {
        loading = false;
        if (needed) schedule();
      }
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
        skipWorkspaceReload =
          event.type === 'book-change' &&
          source !== undefined &&
          source === cursorWorker &&
          seq === seen + 1 &&
          isId(bookId) &&
          isId(event.bookId) &&
          // The coordinator already reads this exact single-file write back. Consume the
          // sequence and snapshot normally; independent watcher events still refresh.
          (bookId.toLowerCase() !== event.bookId.toLowerCase() || saves.owns(event.autosaveId));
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
      needed = true;
      schedule();
    });
    void load();
    return () => {
      disposed = true;
      off();
      clearTimeout(timer);
    };
  }, [bookId, saves, initial, checks]);
  const snapshot = loaded?.bookId === bookId ? loaded : undefined;
  return {
    view: snapshot?.view ?? emptyView,
    ready: !!snapshot,
    refresh: update?.page === initial ? update.refresh : initial,
    checks,
    error: failure?.bookId === bookId ? failure?.error : undefined,
  };
}
