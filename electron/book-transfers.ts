import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join, basename, dirname, extname, isAbsolute } from 'node:path';
import {
  bookFormats,
  canCancelTransfer,
  importTarget,
  type TransferRequest,
  type TransferTask,
  type TransferProblem,
  type TransferReply,
  type TransferSnapshot,
} from '../shared/contracts.js';
import { isId } from '../shared/workspace-id.js';
import type { WorkspaceService } from './workspace.js';
import type { Progress, TransferWork } from './transfer-files.js';
import { documentStamp } from './document-stamp.js';
import {
  TransferError,
  checkZipPath,
  fileId,
  fileStamp,
  transferStat,
  zipVersion,
  type ZipVersion,
} from './transfer-path.js';
import { Publication, recoverTransfers } from './transfer-publication.js';
import { fileInfo } from './novel-txt.js';

interface Job {
  task: TransferTask;
  file: string;
  stamp?: string;
  fileId?: string;
  zipSource?: ZipVersion;
  key: string;
  pub: Publication;
  stop: AbortController;
  running?: Promise<void>;
}
interface ThreadMessage {
  progress?: Progress;
  ready?: boolean;
  zipRead?: ZipVersion;
  confirm?: boolean;
  problem?: TransferProblem;
}
const pathKey = (file: string) => (process.platform === 'win32' ? file.toLowerCase() : file);

function runThread(
  work: TransferWork,
  signal: AbortSignal,
  progress: (p: Progress) => void,
  confirm: () => Promise<void>,
) {
  signal.throwIfAborted();
  return new Promise<ZipVersion | void>((resolve, reject) => {
    const thread = new Worker(new URL('./transfer-thread.js', import.meta.url), { workerData: work });
    let ready: ThreadMessage | undefined, error: unknown;
    const stop = () => void thread.terminate();
    signal.addEventListener('abort', stop, { once: true });
    thread.on('message', (msg: ThreadMessage) => {
      if (signal.aborted) return;
      if (msg.progress) progress(msg.progress);
      if (msg.ready) ready = msg;
      if (msg.problem) error = new TransferError(msg.problem);
      if (msg.confirm)
        void confirm().then(
          () => thread.postMessage(true),
          (e) => {
            error = e;
            stop();
          },
        );
    });
    thread.once('error', (e) => {
      error = e;
    });
    thread.once('exit', (code) => {
      signal.removeEventListener('abort', stop);
      if (code === 0 && ready && !error && !signal.aborted) resolve(ready.zipRead);
      else reject(error ?? new TransferError('interrupted'));
    });
  });
}

export class BookTransferManager {
  private readonly epoch = randomUUID();
  private version = 0;
  private jobs = new Map<string, Job>();
  private history: TransferTask[] = [];
  private requests = new Map<string, string>();
  private closing = false;
  // Sample workspace demand at the normal progress cadence. This never queues
  // foreground work behind a transfer or sends manuscript data across threads.
  private readonly pressure = new Int32Array(new SharedArrayBuffer(4));
  private updatePressure() {
    const simultaneous =
      this.jobs.size > 1 && Array.from(this.jobs.values()).filter((j) => j.running).length > 1;
    Atomics.store(this.pressure, 0, Number(simultaneous || this.workspace.busyWithManuscripts));
  }
  constructor(
    private workspace: WorkspaceService,
    private notify: (s: TransferSnapshot) => void,
    private published: (id: string) => void,
    private hold?: (signal: AbortSignal) => Promise<void>,
    private execute = runThread,
  ) {}
  async init() {
    this.history = (await recoverTransfers(this.workspace)).slice(-16);
  }
  snapshot(): TransferSnapshot {
    return {
      epoch: this.epoch,
      version: this.version,
      tasks: [...this.history, ...Array.from(this.jobs.values(), (j) => ({ ...j.task }))],
    };
  }
  private changed() {
    this.version++;
    this.notify(this.snapshot());
  }
  async start(
    input: TransferRequest,
    file: string,
    selectedStamp?: string | null,
  ): Promise<TransferReply> {
    if (
      !bookFormats.includes(input.format) ||
      !isId(input.requestKey) ||
      !isAbsolute(file) ||
      extname(file).toLowerCase() !== '.' + input.format
    )
      return { problem: 'invalid' };
    const importing = input.direction === 'import';
    if (importing ? !importTarget(input.target) : input.direction !== 'export' || !isId(input.bookId))
      return { problem: 'invalid' };
    try {
      const stat = await transferStat(file);
      const stamp = stat && documentStamp(stat);
      const selectedId = stat && fileId(stat);
      const zipSource = importing && input.format === 'zip' && stat ? zipVersion(stat) : undefined;
      if (selectedStamp !== undefined && selectedStamp !== (stamp ?? null)) return { problem: 'target' };
      const bookId = importing ? randomUUID() : input.bookId;
      const info = importing
        ? input.format === 'zip'
          ? { title: basename(file).slice(0, -4), author: undefined }
          : fileInfo(file)
        : (await this.workspace.readDocument(bookId, { type: 'book', id: bookId })).fields;
      if (importing && !stamp) return { problem: 'io' };
      const canonical = join(await realpath(dirname(file)), basename(file));
      const key = pathKey(canonical);
      const previous = this.requests.get(input.requestKey);
      if (previous) return { taskId: previous };
      if (this.closing) return { problem: 'busy' };
      for (const existing of this.jobs.values()) {
        // Hard-link aliases of a ZIP source stay busy even if their status time changed.
        const same =
          existing.key === key ||
          (stamp && existing.stamp === stamp) ||
          ((zipSource || existing.zipSource) && selectedId && existing.fileId === selectedId);
        if (same || (!importing && existing.task.bookId === bookId)) return { problem: 'busy' };
      }
      const taskId = randomUUID(),
        createdAt = new Date().toISOString();
      const task: TransferTask = {
        format: input.format,
        taskId,
        bookId,
        createdAt,
        direction: input.direction,
        phase: 'queued',
        title: info.title!,
        author: info.author,
      };
      const pub = new Publication(this.workspace, {
        format: input.format,
        taskId,
        bookId,
        createdAt,
        destination: importing ? undefined : canonical,
      });
      const job: Job = {
        task,
        file: canonical,
        key,
        stamp,
        fileId: selectedId,
        zipSource,
        pub,
        stop: new AbortController(),
      };
      this.jobs.set(taskId, job);
      this.requests.set(input.requestKey, taskId);
      this.changed();
      this.schedule();
      return { taskId };
    } catch {
      return { problem: 'io' };
    }
  }
  cancel(id: string) {
    const job = this.jobs.get(id);
    if (!job || !canCancelTransfer(job.task)) return false;
    job.stop.abort();
    if (!job.running) this.finish(job, 'cancelled');
    return true;
  }
  async shutdown() {
    this.closing = true;
    const jobs = [...this.jobs.values()];
    for (const job of jobs) this.cancel(job.task.taskId);
    await Promise.allSettled(jobs.map((job) => job.running));
  }
  private schedule() {
    if (this.closing) return;
    const active = new Set<TransferTask['direction']>();
    for (const job of this.jobs.values()) {
      if (active.has(job.task.direction)) continue;
      active.add(job.task.direction);
      job.running ??= this.run(job);
    }
  }
  private finish(job: Job, phase: 'completed' | 'failed' | 'cancelled', problem?: TransferProblem) {
    const { task } = job;
    this.jobs.delete(task.taskId);
    this.history.push({ ...task, phase, problem });
    if (this.history.length > 16) {
      const old = this.history.shift()!;
      for (const [key, id] of this.requests) if (id === old.taskId) this.requests.delete(key);
    }
    this.changed();
    this.schedule();
  }
  private async run(job: Job) {
    const {
      task,
      pub,
      file,
      stamp,
      stop: { signal },
    } = job;
    const update = (p: Partial<TransferTask>) => {
      this.updatePressure();
      Object.assign(task, p);
      this.changed();
    };
    let result: 'completed' | 'failed' | 'cancelled' = 'failed';
    let problem: TransferProblem | undefined;
    try {
      update({ phase: 'preparing' });
      await pub.init();
      const importing = task.direction === 'import';
      const version = () => this.workspace.exportVersion(task.bookId);
      const origin = importing ? undefined : await version();
      let zipRead: ZipVersion | void;
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted();
        const before = attempt && origin ? await version() : origin;
        if (before?.location !== origin?.location) throw new TransferError('changed');
        const work = {
          task,
          root: before?.root ?? '',
          staging: pub.staging,
          folder: pub.folder,
          pressure: this.pressure,
          file,
          stamp,
          zipSource: job.zipSource,
          tempId: pub.record.tempId,
        };
        try {
          zipRead = await this.execute(work, signal, update, async () => {
            const now = await version();
            if (now.location !== before?.location || now.version !== before.version)
              throw new TransferError('changed');
          });
          break;
        } catch (e) {
          if (importing || !(e instanceof TransferError) || e.problem !== 'changed' || attempt >= 2)
            throw e;
          update({ phase: 'preparing', done: 0, total: undefined });
        }
      }
      signal.throwIfAborted();
      await this.hold?.(signal);
      if (importing && task.format === 'zip') {
        if (!zipRead) throw new TransferError('interrupted');
        await checkZipPath(file, zipRead);
      } else if (importing && (await fileStamp(file)) !== stamp) throw new TransferError('changed');
      signal.throwIfAborted();
      update({ phase: 'publishing' });
      await pub.publish(stamp);
      result = 'completed';
      if (importing) this.published(task.bookId);
    } catch (e) {
      if (signal.aborted) result = 'cancelled';
      else problem = e instanceof TransferError ? e.problem : 'io';
    } finally {
      await pub.clean().catch(() => {});
      this.finish(job, result, problem);
    }
  }
}
