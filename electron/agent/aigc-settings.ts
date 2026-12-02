import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AigcMode, AigcSettingsView } from '../../shared/aigc.js';
import { DiagnosticFailure } from '../diagnostics/trace.js';
import { feedbackOf } from '../feedback.js';

type PrepareLocal = (
  onProgress: (receivedBytes: number, totalBytes?: number) => void,
  signal: AbortSignal,
) => Promise<void>;

export class AigcSettings {
  private readonly path: string;
  private view: AigcSettingsView = { mode: 'api' };
  private initial?: Promise<void>;
  private choices = Promise.resolve();
  private preparing = Promise.resolve();
  private download?: AbortController;
  private localReady = false;

  constructor(
    private readonly stateRoot: string,
    private readonly prepareLocal: PrepareLocal,
  ) {
    this.path = join(stateRoot, 'aigc-settings.json');
  }

  async get(): Promise<AigcSettingsView> {
    await (this.initial ??= this.restore());
    return this.view;
  }

  async stop() {
    await this.choices;
    this.download?.abort();
    await this.preparing;
  }

  choose(mode: unknown): Promise<AigcSettingsView> {
    if (mode !== 'api' && mode !== 'local')
      throw new DiagnosticFailure('invalid_request', '无效请求', { feedback: { id: 'requestInvalid' } });
    return this.enqueue(async () => {
      await this.get();
      if (mode === 'api') {
        this.download?.abort();
        this.download = undefined;
        await this.activate('api');
      } else if (this.view.mode === 'api' && !this.download) {
        if (this.localReady) await this.activate('local');
        else this.startDownload();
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
    this.view = { mode: 'api', download: { receivedBytes: 0 } };
    this.preparing = this.preparing.then(() => this.prepare(controller));
  }

  private async prepare(controller: AbortController) {
    const { signal } = controller;
    try {
      signal.throwIfAborted();
      await this.prepareLocal((receivedBytes, totalBytes) => {
        if (!signal.aborted) this.view = { mode: 'api', download: { receivedBytes, totalBytes } };
      }, signal);
      signal.throwIfAborted();
      this.localReady = true;
      await this.enqueue(async () => {
        signal.throwIfAborted();
        await this.activate('local');
      });
    } catch (error) {
      if (!signal.aborted) {
        const text = error instanceof Error ? error.message : String(error);
        this.view = { mode: 'api', error: { text, feedback: feedbackOf(error) } };
      }
    } finally {
      if (this.download === controller) this.download = undefined;
    }
  }

  private async activate(mode: AigcMode) {
    if (mode !== this.view.mode) {
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      await mkdir(this.stateRoot, { recursive: true });
      try {
        await writeFile(temporary, JSON.stringify({ mode }), 'utf8');
        await rename(temporary, this.path);
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
    }
    this.view = { mode };
  }
}
