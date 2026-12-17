import { useEffect, useRef, useState } from 'react';
import type { FileDiagnostics } from '../shared/contracts';
import type { DiagnosticFeedback } from '../shared/feedback';
import { errorDetails, type DisplayFeedback } from './ui';
import { isReadCancelled, type useViewReads, type ViewRefresh } from './view-reads';

export function useBookDiagnostics(
  reads: ReturnType<typeof useViewReads>,
  bookId: string,
  generation: ViewRefresh,
  tick: number,
  ready: boolean,
  localCommit?: ViewRefresh,
) {
  const scan = useRef<{ resume(): void } | undefined>(undefined);
  const [result, setResult] = useState<{
    generation: ViewRefresh;
    view?: FileDiagnostics;
    error?: DisplayFeedback;
  }>();

  // Transfer ownership immediately so a late snapshot covered by the same scan
  // doesn't discard its work. Only a genuinely new scan waits for idle time.
  useEffect(() => {
    // A local autosave advances diagnostics only. Keep unrelated issues visible during that check.
    const ticket = reads.read<FileDiagnostics>(
      'book.diagnostics.read',
      { bookId },
      localCommit ?? generation,
      { cause: tick, deferred: true },
    );
    scan.current = ticket;
    let active = true;
    void ticket.result.then(
      (view) => {
        if (active) setResult({ generation, view });
      },
      (error) => {
        if (active && !isReadCancelled(error)) setResult({ generation, error: errorDetails(error) });
      },
    );
    return () => {
      active = false;
      scan.current = undefined;
      ticket.release();
    };
  }, [bookId, generation, localCommit, reads, tick]);

  useEffect(() => {
    if (!ready || !scan.current) return;
    const idle = window.requestIdleCallback(scan.current.resume, { timeout: 750 });
    return () => window.cancelIdleCallback(idle);
  }, [bookId, generation, localCommit, reads, tick, ready]);

  return result?.generation === generation ? result : undefined;
}

export function mergeFileDiagnostics(...sources: (FileDiagnostics | undefined)[]) {
  const entries = new Map<string, DiagnosticFeedback | undefined>();
  for (const source of sources)
    source?.diagnostics.forEach((message, i) => {
      const detail = source.diagnosticFeedback?.[i] ?? undefined;
      if (!entries.has(message) || detail) entries.set(message, detail);
    });
  return Array.from(entries, ([message, detail]) => ({ message, detail }));
}
