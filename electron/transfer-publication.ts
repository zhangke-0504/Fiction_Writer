import { promises as fs } from 'node:fs';
import { join, dirname, isAbsolute, extname, relative } from 'node:path';
import { TransferError, identity, fileStamp } from './transfer-path.js';
import type { WorkspaceService } from './workspace.js';
import { bookFormats, type BookFormat, type TransferTask } from '../shared/contracts.js';
import { isId } from '../shared/workspace-id.js';

// Recovery records contain no manuscript. Never accept a temporary path from a record;
// derive it from the operation UUID and check ownership before removing anything.
interface Receipt {
  format?: BookFormat;
  taskId: string;
  bookId: string;
  createdAt: string;
  destination?: string;
  tempId?: string;
  preparedId?: string;
}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export class Publication {
  readonly folder: string;
  readonly staging: string;
  readonly target: string;
  private readonly marker: string;
  constructor(
    private readonly workspace: WorkspaceService,
    readonly record: Receipt,
  ) {
    const { taskId, bookId, destination } = record;
    if (
      (record.format !== undefined && !bookFormats.includes(record.format)) ||
      !uuid.test(taskId) ||
      !isId(bookId) ||
      (destination !== undefined &&
        (typeof destination !== 'string' ||
          !isAbsolute(destination) ||
          extname(destination).toLowerCase() !== '.' + (record.format ?? 'txt')))
    )
      throw new TransferError('target');
    this.target = destination ?? workspace.bookRoot(bookId);
    this.folder = join(dirname(workspace.bookRoot(bookId)), '.pending-transfer-' + taskId);
    this.marker = join(this.folder, '.owner');
    this.staging = destination
      ? join(dirname(destination), '.writer-' + taskId + '.tmp')
      : join(this.folder, 'manuscript');
  }
  private async save() {
    const temp = join(this.folder, 'owner.tmp');
    await fs.writeFile(temp, JSON.stringify(this.record), { flag: 'wx' });
    await fs.rename(temp, this.marker);
  }
  async init() {
    await fs.mkdir(this.folder);
    await this.save();
    if (this.record.destination) {
      await fs.writeFile(this.staging, '', { flag: 'wx' });
      this.record.tempId = await identity(this.staging);
      await this.save();
    }
  }
  async publish(stamp?: string) {
    this.record.preparedId = await identity(this.staging);
    await this.save();
    if (!this.record.destination) return this.workspace.publishImport(this.record.bookId, this.staging);
    if (this.record.preparedId !== this.record.tempId || (await fileStamp(this.target)) !== stamp)
      throw new TransferError('target');
    // link is a no-clobber publication when the destination did not exist at selection.
    if (!stamp) await fs.link(this.staging, this.target);
    else await fs.rename(this.staging, this.target);
  }
  async clean() {
    if (relative(this.folder, await fs.realpath(this.folder))) return;
    const owner = JSON.parse(await fs.readFile(this.marker, 'utf8')) as Receipt;
    if (owner.taskId !== this.record.taskId || owner.bookId !== this.record.bookId) return;
    if (
      this.record.destination &&
      this.record.tempId &&
      (await identity(this.staging).catch((e) => {
        if (e.code !== 'ENOENT') throw e;
      })) === this.record.tempId
    )
      await fs.unlink(this.staging);
    await fs.rm(this.folder, { recursive: true, force: true });
  }
}
export async function recoverTransfers(workspace: WorkspaceService) {
  const root = dirname(workspace.bookRoot('probe'));
  const recovered: TransferTask[] = [];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const prefix = '.pending-transfer-';
    if (!entry.isDirectory() || entry.isSymbolicLink() || !entry.name.startsWith(prefix)) continue;
    try {
      const marker = join(root, entry.name, '.owner');
      const info = await fs.lstat(marker);
      if (!info.isFile() || info.size > 128000) continue;
      const record = JSON.parse(await fs.readFile(marker, 'utf8')) as Receipt;
      if (entry.name !== prefix + record.taskId || typeof record.createdAt !== 'string') continue;
      const pub = new Publication(workspace, record);
      const published =
        record.preparedId && record.preparedId === (await identity(pub.target).catch(() => undefined));
      if (!published)
        recovered.push({
          taskId: record.taskId,
          bookId: record.bookId,
          createdAt: record.createdAt,
          format: record.format ?? 'txt',
          title: (record.format ?? 'txt').toUpperCase(),
          direction: record.destination ? 'export' : 'import',
          phase: 'failed',
          problem: 'interrupted',
        });
      await pub.clean();
    } catch {
      /* Unknown ownership or unavailable storage: leave untouched. */
    }
  }
  return recovered;
}
