import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { outlinePreviewText } from './outline-preview';
import { textLang } from './script-language';
import type { MarkdownMode } from './workspace-layout';

type Snapshot = { scope: object; source: string; outline: boolean };

function schedulePreview(delay: number, apply: () => void) {
  try {
    const timer = window.setTimeout(apply, delay);
    return () => window.clearTimeout(timer);
  } catch {
    // The ordinary synchronous renderer remains available if scheduling is unavailable.
    apply();
  }
}

function usePreviewSnapshot(mode: MarkdownMode, source: string, outline: boolean, origin?: string) {
  const scope = useMemo(() => ({}), [mode, outline, origin]);
  const latest = useMemo(
    () => (mode === 'source' ? null : { scope, source, outline }),
    [mode, scope, source, outline],
  );
  const [queue, setQueue] = useState<{
    admitted: Snapshot | null;
    fallback: Snapshot | null;
    force: boolean;
  }>(() => ({ admitted: latest, fallback: latest, force: false }));
  // A different scope must render its own snapshot immediately. The old queue is discarded.
  if (latest?.scope !== queue.admitted?.scope)
    setQueue({ admitted: latest, fallback: latest, force: false });
  const deferred = useDeferredValue(queue.admitted);
  const rendered =
    mode !== 'split' || queue.admitted?.scope !== scope
      ? latest
      : queue.force || deferred === queue.admitted
        ? queue.admitted
        : queue.fallback;

  const pending = useRef(latest);
  useLayoutEffect(() => {
    pending.current = latest;
  }, [latest]);

  const needsAdmission = mode === 'split' && rendered === queue.admitted && latest !== rendered;
  useLayoutEffect(() => {
    if (!needsAdmission) return;
    // Sample the latest committed input once. Each new keystroke replaces the pending
    // version without restarting the timer, so continuous typing still makes progress.
    return schedulePreview(8, () => {
      const admitted = pending.current;
      if (admitted?.scope === scope) setQueue({ admitted, fallback: rendered, force: false });
    });
  }, [needsAdmission, rendered, scope]);

  const admitted = queue.admitted;
  useLayoutEffect(() => {
    if (mode !== 'split' || admitted?.scope !== scope || rendered === admitted) return;
    // A normal-priority render bounds the wait if React keeps restarting deferred work.
    return schedulePreview(160, () =>
      setQueue((current) => (current.admitted === admitted ? { ...current, force: true } : current)),
    );
  }, [mode, scope, admitted, rendered]);

  return rendered;
}

export function useMarkdownPreview(
  mode: MarkdownMode,
  source: string,
  outline: boolean,
  origin?: string,
) {
  const snapshot = usePreviewSnapshot(mode, source, outline, origin);
  return useMemo(() => {
    if (!snapshot) return null;
    let lines = 1;
    for (const _ of snapshot.source.matchAll(/\r\n?|\n/g)) lines++;
    return {
      source: snapshot.source,
      markdown: snapshot.outline ? outlinePreviewText(snapshot.source) : snapshot.source,
      language: textLang(snapshot.source),
      lines,
    };
  }, [snapshot?.source, snapshot?.outline]);
}
