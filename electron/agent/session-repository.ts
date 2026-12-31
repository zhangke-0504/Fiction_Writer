import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { Session } from '../../shared/contracts.js';
import type { ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure } from '../diagnostics/trace.js';
import { SessionExecutionState, type StateEntry, validRecord } from './session-state.js';

export class SessionRepository {
  private readonly historyUpdates = new Map<string, Promise<void>>();
  private readonly unreadableHistories = new Set<string>();
  private readonly reads = new Map<string, symbol>();
  private retryingHistoryReads?: Promise<void>;
  constructor(
    readonly directory: string,
    private readonly diagnostic: ReportDiagnostic,
    private readonly restored: (state: SessionExecutionState, retry: boolean) => void,
  ) {}
  async init(signal?: AbortSignal) {
    await mkdir(this.directory, { recursive: true });
    for (const file of await readdir(this.directory)) {
      signal?.throwIfAborted();
      if (!/^[0-9a-f-]{36}\.jsonl$/.test(file)) continue;
      await this.loadHistory(file.slice(0, -6), signal);
    }
  }
  unknownOwner(id: string) {
    return this.unreadableHistories.has(id);
  }
  async create(session: Session) {
    if (!validRecord({ session }, session.id))
      throw new DiagnosticFailure('input_validation', '会话记录无效。');
    await writeFile(this.historyPath(session.id), `${JSON.stringify({ session })}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
    return new SessionExecutionState(session);
  }
  async remove(id: string) {
    this.reads.delete(id);
    await unlink(this.historyPath(id)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    this.unreadableHistories.delete(id);
  }
  private historyPath(id: string) {
    return join(this.directory, `${id}.jsonl`);
  }
  // Only create() may create a history file. Updates never resurrect one.
  async append(entry: StateEntry) {
    if (!validRecord(entry, entry.session.id))
      throw new DiagnosticFailure('input_validation', '会话记录无效。');
    const file = await open(this.historyPath(entry.session.id), constants.O_WRONLY | constants.O_APPEND);
    try {
      await file.writeFile(`\n${JSON.stringify(entry)}\n`, 'utf8');
    } finally {
      await file.close();
    }
  }
  updateHistory<T>(id: string, task: () => Promise<T>) {
    const update = (this.historyUpdates.get(id) ?? Promise.resolve()).then(task);
    const settled = update.then(
      () => {},
      () => {},
    );
    this.historyUpdates.set(id, settled);
    void settled.then(() => {
      if (this.historyUpdates.get(id) === settled) this.historyUpdates.delete(id);
    });
    return update;
  }
  private async loadHistory(id: string, signal?: AbortSignal) {
    const token = Symbol();
    this.reads.set(id, token);
    try {
      await this.read(id, token, signal);
    } finally {
      if (this.reads.get(id) === token) this.reads.delete(id);
    }
  }
  private async read(id: string, token: symbol, signal?: AbortSignal) {
    const path = this.historyPath(id);
    const retry = this.unreadableHistories.has(id);
    let raw: string;
    try {
      if (!(await lstat(path)).isFile()) throw new Error('Invalid session history file');
      raw = await readFile(path, { encoding: 'utf8', signal });
    } catch (error) {
      signal?.throwIfAborted();
      if (this.reads.get(id) !== token) return;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') this.unreadableHistories.delete(id);
      else {
        this.unreadableHistories.add(id);
        this.diagnostic('session.history_load_failed', { sessionRef: id, reason: classified(error) });
      }
      return;
    }
    let state: SessionExecutionState | undefined;
    let start = 0,
      batch = 0,
      deadline = performance.now() + 4;
    while (start < raw.length) {
      if (++batch > 128 || performance.now() >= deadline) {
        await setImmediate();
        signal?.throwIfAborted();
        batch = 1;
        deadline = performance.now() + 4;
      }
      const newline = raw.indexOf('\n', start);
      const end = newline < 0 ? raw.length : newline;
      const line = raw.slice(start, end);
      start = end + 1;
      if (!line) continue;
      try {
        const entry = JSON.parse(line) as StateEntry;
        if (!validRecord(entry, id)) continue;
        state ??= new SessionExecutionState(entry.session);
        // A conflicting binding is not a stale header: neither book can safely
        // inherit the other one's messages, or lose its review on this evidence.
        if (!state.owns(entry.session)) {
          state = undefined;
          break;
        }
        state.confirm(entry);
      } catch {
        /* A crash can leave the last log record incomplete. */
      }
    }
    signal?.throwIfAborted();
    if (this.reads.get(id) !== token) return;
    // A nonempty file with no valid Session is not proof that its review is orphaned.
    // Keep ownership unknown and use the existing retry path before permanent deletion.
    if (!state && raw.length) {
      this.unreadableHistories.add(id);
      this.diagnostic('session.history_load_failed', { sessionRef: id, reason: 'input_validation' });
      return;
    }
    this.unreadableHistories.delete(id);
    if (state) {
      this.restored(state, retry);
    }
  }
  async checkHistoryOwnership() {
    if (!this.unreadableHistories.size) return;
    this.retryingHistoryReads ??= Promise.all(
      [...this.unreadableHistories].map((id) => this.loadHistory(id)),
    )
      .then(() => {})
      .finally(() => {
        this.retryingHistoryReads = undefined;
      });
    await this.retryingHistoryReads;
    if (this.unreadableHistories.size)
      throw new DiagnosticFailure('io_failure', '无法确认部分会话的归属，请检查会话文件后重试。', {
        feedback: { id: 'bookDeleteHistoryUnreadable' },
      });
  }
}
