import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DocMetadata, DocRef, DocumentBusy, Session, WriteReport } from '../../shared/contracts.js';
import type { WorkspaceService } from '../workspace.js';
import { docKey } from '../documents.js';
import { DocumentBusyError } from '../document-occupancy.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import type { RunContext } from './runs.js';
import { diagnosticScope } from '../../shared/diagnostics.js';

export type MaintenanceKind = 'consistency' | 'humanization';
export type MaintenanceTarget = DocRef & { part?: 'catalog' | 'body'; includeCatalog?: boolean };
export type Evidence = DocRef & { revision: string; range?: [number, number] };
export type MaintenanceRow = MaintenanceTarget & {
  status: 'committed' | 'unchanged' | 'checked' | 'skipped' | 'pending' | 'failed';
  revision?: string;
  base?: string;
  reason?: string;
  documentBusy?: DocumentBusy;
  evidence?: Evidence[];
  facts?: { key: string; detail: string }[];
  note?: string;
};
export function maintenanceBusy(error: unknown): { documentBusy?: DocumentBusy } {
  const busy =
    error instanceof DocumentBusyError
      ? error.busy
      : error instanceof ToolFailure && error.diagnosticReason === 'document_busy'
        ? (error.value as WriteReport | undefined)?.documentBusy
        : undefined;
  return busy ? { documentBusy: busy } : {};
}
type Intent = { target: MaintenanceTarget; base: string; expected: string; evidence?: Evidence[] };
export type MaintenancePlan = {
  id: string;
  bookId: string;
  kind: MaintenanceKind;
  authorLine?: number;
  targets: MaintenanceTarget[];
  direction?: string;
  mode?: 'check' | 'repair';
  sample?: unknown;
};
type Entry = { rows: MaintenanceRow[] } | { intent: Intent };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
export const targetKey = (target: MaintenanceTarget) =>
  docKey(target) + (target.part ? '/' + target.part : '');
export const settled = (row?: MaintenanceRow) =>
  row && ['committed', 'checked', 'unchanged', 'skipped'].includes(row.status);

export class MaintenanceJob {
  readonly results = new Map<string, MaintenanceRow>();
  private readonly intents = new Map<string, Intent>();
  constructor(
    readonly plan: MaintenancePlan,
    private readonly path: string,
    entries: Entry[] = [],
  ) {
    for (const entry of entries) this.apply(entry);
  }
  private apply(entry: Entry) {
    if ('intent' in entry) this.intents.set(targetKey(entry.intent.target), entry.intent);
    else
      for (const row of entry.rows) {
        this.results.set(targetKey(row), row);
        this.intents.delete(targetKey(row));
      }
  }
  private async append(entry: Entry) {
    await appendFile(this.path, '\n' + JSON.stringify(entry) + '\n', 'utf8');
    this.apply(entry);
  }
  async intent(target: MaintenanceTarget, base: string, expected: string, evidence?: Evidence[]) {
    await this.append({ intent: { target, base, expected, evidence } });
  }
  async record(ctx: RunContext, ...rows: MaintenanceRow[]) {
    if (!rows.length) return;
    await this.append({ rows });
    for (const row of rows) {
      const report = diagnosticScope(ctx.diagnostic ?? (() => {}), { documentRef: docKey(row) });
      report('book.maintenance.item', {
        maintenanceRef: this.plan.id,
        workflow: this.plan.kind,
        part: row.part,
        status: row.status,
        revision: row.revision,
        expectedRevision: row.base,
        reason: row.reason,
      });
    }
    const { done, total, complete } = this.summary();
    ctx.progress({
      step: this.plan.kind === 'humanization' ? 'chapterHumanization' : 'storyConsistency',
      done,
      total,
      complete,
    });
  }
  async recover(workspace: WorkspaceService, ctx: RunContext) {
    const rows: MaintenanceRow[] = [];
    for (const { target, base, expected, evidence } of this.intents.values()) {
      ctx.signal.throwIfAborted();
      const current = await workspace
        .readDocument(this.plan.bookId, target, ctx.signal)
        .catch(() => undefined);
      if (current?.revision === expected && base !== expected)
        rows.push({ ...target, base, revision: expected, status: 'committed', evidence });
    }
    await this.record(ctx, ...rows);
  }
  summary() {
    const counts = {
      committed: 0,
      checked: 0,
      unchanged: 0,
      skipped: 0,
      pending: 0,
      failed: 0,
      unattempted: 0,
    };
    let chaptersCompleted = 0;
    for (const target of this.plan.targets) {
      const row = this.results.get(targetKey(target));
      counts[row?.status ?? 'unattempted']++;
      if (
        target.type === 'chapter' &&
        target.part === 'body' &&
        settled(row) &&
        row?.status !== 'skipped'
      )
        chaptersCompleted++;
    }
    const blocked = [...this.results.values()].filter((row) => row.documentBusy);
    const total = this.plan.targets.length;
    const done = counts.committed + counts.checked + counts.unchanged + counts.skipped;
    return {
      taskId: this.plan.id,
      kind: this.plan.kind,
      total,
      done,
      complete: done === total,
      chaptersCompleted,
      counts,
      ...(blocked.length && {
        blocked: blocked
          .slice(0, 16)
          .map(({ type, id, part, documentBusy }) => ({ type, id, part, documentBusy })),
        blockedCount: blocked.length,
      }),
    };
  }
  finish(ctx: RunContext) {
    const summary = this.summary();
    // A consistency pass may save a repair while leaving another issue in the same target pending.
    const repaired =
      !summary.done &&
      summary.counts.pending &&
      this.plan.targets.some((target) => {
        const row = this.results.get(targetKey(target));
        return row?.status === 'pending' && row.base && row.revision && row.base !== row.revision;
      });
    ctx.taskOutcome?.(
      summary.complete
        ? summary.counts.committed
          ? 'fulfilled'
          : 'no_write_needed'
        : summary.done || repaired
          ? 'partial'
          : 'incomplete',
      { maintenanceId: this.plan.id },
    );
    return summary;
  }
  page(offset: number) {
    const targets = this.plan.targets.slice(offset, offset + 16);
    return {
      ...this.summary(),
      results: targets.map(
        (target) => this.results.get(targetKey(target)) ?? { ...target, status: 'unattempted' },
      ),
      nextOffset: offset + targets.length < this.plan.targets.length ? offset + targets.length : null,
    };
  }
}

export class BookMaintenance {
  constructor(private readonly stateRoot: string) {}
  private directory(sessionId: string) {
    if (!uuid.test(sessionId)) throw new ToolFailure('invalid_arguments', '会话 ID 无效。');
    return join(this.stateRoot, 'book-maintenance', sessionId);
  }
  async create(ctx: RunContext, options: Omit<MaintenancePlan, 'id' | 'bookId' | 'authorLine'>) {
    if (!ctx.session.bookId || !options.targets.length)
      throw new ToolFailure('invalid_arguments', '没有找到指定范围内的内容。');
    ctx.signal.throwIfAborted();
    const plan: MaintenancePlan = {
      ...options,
      id: randomUUID(),
      bookId: ctx.session.bookId,
      authorLine: ctx.authorLine,
    };
    const directory = this.directory(ctx.session.id);
    await mkdir(directory, { recursive: true });
    const path = join(directory, plan.id + '.jsonl');
    await writeFile(path, JSON.stringify(plan) + '\n', { flag: 'wx', encoding: 'utf8' });
    return new MaintenanceJob(plan, path);
  }
  async read(session: Pick<Session, 'id' | 'bookId'>, taskId: string) {
    if (!uuid.test(taskId)) throw new ToolFailure('invalid_arguments', '请使用已有的任务 ID。');
    const path = join(this.directory(session.id), taskId + '.jsonl');
    const text = await readFile(path, 'utf8').catch((error) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new ToolFailure('missing', '该会话没有找到此任务。');
      throw error;
    });
    const [first, ...rest] = text.split('\n');
    const plan = JSON.parse(first) as MaintenancePlan;
    if (plan.id !== taskId || plan.bookId !== session.bookId)
      throw new ToolFailure('missing', '该会话没有找到此任务。');
    const entries = rest.flatMap((line) => {
      if (!line) return [];
      try {
        return [JSON.parse(line) as Entry];
      } catch {
        return [];
      }
    });
    return new MaintenanceJob(plan, path, entries);
  }
  async list(session: Pick<Session, 'id' | 'bookId'>) {
    const paths = await readdir(this.directory(session.id)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const jobs = await Promise.all(
      paths
        .map((file) => file.replace(/\.jsonl$/u, ''))
        .filter((id) => uuid.test(id))
        .map((id) => this.read(session, id)),
    );
    return jobs.sort((a, b) => (b.plan.authorLine ?? 0) - (a.plan.authorLine ?? 0));
  }
  async removeSession(sessionId: string) {
    const directory = this.directory(sessionId);
    const files = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    await Promise.all(
      files
        .filter((file) => file.endsWith('.jsonl') && uuid.test(file.slice(0, -6)))
        .map((file) => unlink(join(directory, file))),
    );
  }
  tool(): LocalTool {
    return {
      name: 'book_maintenance_progress',
      description:
        '查看本会话一致性或润色任务的真实进度。传 taskId 分页查看逐项结果，省略则列出最近任务；明确接续时用原任务 ID。',
      discovery: {
        purpose: '查询整书校验或润色的进度和任务 ID',
        aliases: ['继续校验', '继续润色', '剩余章节'],
      },
      schema: object(
        { taskId: str('已存在的任务 ID', 36), offset: { type: 'integer', minimum: 0 } },
        [],
      ),
      execute: async ({ taskId, offset = 0 }, ctx) =>
        taskId
          ? (await this.read(ctx.session, taskId)).page(offset)
          : {
              tasks: (await this.list(ctx.session))
                .slice(offset, offset + 16)
                .map((job) => job.summary()),
            },
    };
  }
}

export const chapterScope = object(
  {
    chapterIds: { type: 'array', minItems: 1, items: str('稳定章节 ID', 128) },
    from: { type: 'integer', minimum: 1 },
    to: { type: 'integer', minimum: 1 },
  },
  [],
);
export type ChapterScope = { chapterIds?: string[]; from?: number; to?: number };
export function chaptersInScope<T extends DocMetadata>(
  documents: T[],
  { chapterIds, from, to }: ChapterScope = {},
) {
  const ids = chapterIds && new Set(chapterIds);
  const all = documents.filter((doc) => doc.type === 'chapter');
  const selected = all.filter(
    (doc) =>
      (!ids || ids.has(doc.id)) &&
      (doc.fields.order ?? 0) >= (from ?? 1) &&
      (doc.fields.order ?? 0) <= (to ?? Infinity),
  );
  if ((ids && selected.length !== ids.size) || (from !== undefined && to !== undefined && from > to))
    throw new ToolFailure('invalid_arguments', '部分章节不在指定范围，请核对章节目录。');
  return selected.sort(
    (a, b) => (a.fields.order ?? 0) - (b.fields.order ?? 0) || a.id.localeCompare(b.id),
  );
}
