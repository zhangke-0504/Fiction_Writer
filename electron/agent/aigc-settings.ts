import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AigcDownloadProgress, AigcMode, AigcSettingsView } from '../../shared/aigc.js';
import { noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';
import { feedbackOf } from '../feedback.js';
import { AigcRequestError, type AigcLocalUpdate } from './aigc-local.js';

type PrepareLocal = (update: (event: AigcLocalUpdate) => void, signal: AbortSignal) => Promise<void>;
type Phase = 'check' | 'headers' | 'transfer' | 'verify' | 'write' | 'load' | 'save';

function failure(error: unknown, phase: Phase): { reason: string; feedback: FeedbackMessage } {
  if (error instanceof AigcRequestError) {
    return error.reason === 'connection_timeout'
      ? { reason: error.reason, feedback: { id: 'aigcModelConnectionTimeout' } }
      : { reason: error.reason, feedback: { id: 'aigcModelConnectionFailed' } };
  }
  const detail = feedbackOf(error);
  if (detail?.id === 'aigcModelDownloadHttp') return { reason: 'http', feedback: detail };
  if (detail?.id === 'aigcModelMismatch') return { reason: 'mismatch', feedback: detail };
  if (phase === 'headers')
    return { reason: 'request_failed', feedback: { id: 'aigcModelConnectionFailed' } };
  if (phase === 'transfer')
    return { reason: 'transfer_failed', feedback: { id: 'aigcModelTransferFailed' } };
  if (phase === 'load') return { reason: 'load_failed', feedback: { id: 'aigcModelLoadFailed' } };
  if (phase === 'save') return { reason: 'save_failed', feedback: { id: 'aigcModelSaveFailed' } };
  return { reason: 'file_failed', feedback: { id: 'aigcModelFileFailed' } };
}

export class AigcSettings {
  private readonly path: string;
  private view: AigcSettingsView = { mode: 'api' };
  private initial?: Promise<void>;
  private choices = Promise.resolve();
  private preparing = Promise.resolve();
  private download?: AbortController;
  private stopping = false;
  private readonly report: ReportDiagnostic;

  constructor(
    private readonly stateRoot: string,
    private readonly prepareLocal: PrepareLocal,
    report: ReportDiagnostic = noDiagnostic,
  ) {
    this.path = join(stateRoot, 'aigc-settings.json');
    this.report = safeReporter(report);
  }

  async get(): Promise<AigcSettingsView> {
    await (this.initial ??= this.restore());
    return this.view;
  }

  async stop() {
    this.stopping = true;
    this.download?.abort();
    await this.choices;
    await this.preparing;
  }

  choose(mode: unknown): Promise<AigcSettingsView> {
    if (mode !== 'api' && mode !== 'local')
      throw new DiagnosticFailure('invalid_request', '无效请求', { feedback: { id: 'requestInvalid' } });
    return this.enqueue(async () => {
      await this.get();
      if (this.stopping) return this.view;
      if (mode === 'api') {
        this.download?.abort();
        this.download = undefined;
        await this.activate('api');
      } else if (this.view.mode === 'api' && !this.download) {
        this.startDownload();
      }
      return this.view;
    });
  }

  private async restore() {
    try {
      const saved = JSON.parse(await readFile(this.path, 'utf8')) as { mode?: unknown } | null;
      if (saved?.mode === 'local') this.view = { mode: 'local' };
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error;
    }
  }

  private enqueue<T>(apply: () => Promise<T>) {
    const next = this.choices.then(apply);
    this.choices = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  private startDownload() {
    const controller = new AbortController();
    this.download = controller;
    this.view = { mode: 'api', download: { phase: 'preparing' } };
    this.preparing = this.preparing.then(() => this.prepare(controller));
  }

  private async prepare(controller: AbortController) {
    const { signal } = controller;
    const downloadId = randomUUID();
    const started = performance.now();
    let attemptStarted = started;
    let attemptMs: number | undefined;
    let phase: Phase = 'check';
    let attempt: number | undefined;
    let status: number | undefined;
    let receivedBytes: number | undefined;
    let outcome: 'succeeded' | 'failed' | 'cancelled' = 'succeeded';
    let reason: string | undefined;
    const active = () => !signal.aborted && this.download === controller;
    const progress = (download: AigcDownloadProgress) => {
      if (active()) this.view = { mode: 'api', download };
    };
    const update = (event: AigcLocalUpdate) => {
      if (!active()) return;
      switch (event.kind) {
        case 'attempt':
          phase = 'headers';
          attempt = event.attempt;
          attemptStarted = performance.now();
          attemptMs = undefined;
          this.report('aigc.local_download.attempt_started', { downloadId, attempt });
          progress({ phase: 'connecting' });
          break;
        case 'headers':
          status = event.status;
          attemptMs = elapsed(attemptStarted);
          this.report('aigc.local_download.headers_received', {
            downloadId,
            attempt,
            status,
            durationMs: attemptMs,
          });
          if (status >= 200 && status < 300) phase = 'transfer';
          break;
        case 'retry':
          attemptMs = elapsed(attemptStarted);
          this.report('aigc.local_download.retry_scheduled', {
            downloadId,
            attempt,
            durationMs: attemptMs,
            delayMs: event.delayMs,
            reason: event.reason,
          });
          progress({ phase: 'retrying', nextAttempt: event.nextAttempt });
          break;
        case 'progress':
          receivedBytes = event.receivedBytes;
          progress({ phase: 'transferring', receivedBytes, totalBytes: event.totalBytes });
          break;
        case 'phase':
          phase = event.phase;
          progress({ phase: 'preparing' });
          break;
      }
    };
    this.report('aigc.local_prepare.started', { downloadId });
    try {
      signal.throwIfAborted();
      await this.prepareLocal(update, signal);
      await this.enqueue(async () => {
        signal.throwIfAborted();
        phase = 'save';
        await this.activate('local', signal);
      });
    } catch (error) {
      if (active()) {
        const result = failure(error, phase);
        this.view = { mode: 'api', error: { feedback: result.feedback, diagnosticId: downloadId } };
        outcome = 'failed';
        reason = result.reason;
      } else {
        outcome = 'cancelled';
      }
    } finally {
      this.report('aigc.local_prepare.finished', {
        downloadId,
        outcome,
        phase,
        durationMs: elapsed(started),
        ...(attempt === undefined ? {} : { attempt, attemptMs: attemptMs ?? elapsed(attemptStarted) }),
        ...(status === undefined ? {} : { status }),
        ...(receivedBytes === undefined ? {} : { receivedBytes }),
        ...(reason === undefined ? {} : { reason }),
      });
      if (this.download === controller) {
        this.download = undefined;
        if (outcome === 'cancelled') this.view = { mode: 'api' };
      }
    }
  }

  private async activate(mode: AigcMode, signal?: AbortSignal) {
    if (mode !== this.view.mode) {
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      await mkdir(this.stateRoot, { recursive: true });
      try {
        await writeFile(temporary, JSON.stringify({ mode }), { encoding: 'utf8', signal });
        signal?.throwIfAborted();
        await rename(temporary, this.path);
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
    }
    this.view = { mode };
  }
}
