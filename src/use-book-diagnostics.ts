import { useEffect, useState } from 'react';
import type { FileDiagnostics } from '../shared/contracts';
import type { UiReloadContext } from '../shared/diagnostics';
import type { DiagnosticFeedback } from '../shared/feedback';
import { api } from './bridge';
import { errorDetails, type DisplayFeedback } from './ui';

export function useBookDiagnostics(bookId: string, generation: UiReloadContext, ready: boolean) {
  const [queued, setQueued] = useState<UiReloadContext>();
  const [result, setResult] = useState<{
    generation: UiReloadContext;
    view?: FileDiagnostics;
    error?: DisplayFeedback;
  }>();

  useEffect(() => {
    if (!ready || queued === generation) return;
    const idle = window.requestIdleCallback(() => setQueued(generation), { timeout: 750 });
    return () => window.cancelIdleCallback(idle);
  }, [generation, queued, ready]);

  useEffect(() => {
    if (queued !== generation) return;
    const scanId = crypto.randomUUID();
    const cancel = () => void api.request('book.diagnostics.cancel', { scanId }).catch(() => {});
    let active = true,
      finished = false;
    void api.request<FileDiagnostics>('book.diagnostics.read', { bookId, scanId }).then(
      (view) => {
        finished = true;
        if (active) setResult({ generation, view });
      },
      (error) => {
        finished = true;
        if (active) {
          cancel(); // An IPC deadline does not itself stop a worker-side read.
          setResult({ generation, error: errorDetails(error) });
        }
      },
    );
    return () => {
      active = false;
      if (!finished) cancel();
    };
  }, [bookId, generation, queued]);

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
