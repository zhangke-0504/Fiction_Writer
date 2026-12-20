import { randomUUID } from 'node:crypto';
import { promises as fs, type BigIntStats } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { directoryIdentity } from './book-indexes.js';
import type { BookTimes } from '../shared/contracts.js';
import { digest, isId, itemFolders, maxDocBytes } from './documents.js';
import { documentStamp } from './document-stamp.js';
import type { ReadProbe } from './read-probe.js';
export { documentStamp };

const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
export type FileRecord = { stamp: string; revision: string };
type History = BookTimes & { version: 1; files: Record<string, FileRecord> };
export type Inventory = Map<string, BigIntStats>;
export type HistoryCheck = {
  changed?: ReadonlySet<string>;
  revision?: (name: string, stamp: string) => string | undefined;
};

/** Only ordinary manuscript files. A failed enumeration must never look like a deletion. */
export async function manuscriptFiles(
  root: string,
  probe?: ReadProbe,
  batchSize = 12,
): Promise<Inventory> {
  const names = ['book.md', 'outline.md'];
  for (const folder of Object.values(itemFolders)) {
    const directory = join(root, folder);
    const stat = await fs.lstat(directory).catch((error) => {
      if (!missing(error)) throw error;
    });
    if (!stat) continue;
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid manuscript folder');
    probe?.io('enumerate');
    for (const name of await fs.readdir(directory)) {
      if (name.endsWith('.md') && isId(name.slice(0, -3))) names.push(folder + '/' + name);
    }
  }
  const files: Inventory = new Map();
  for (let i = 0; i < names.length; i += batchSize) {
    const batch = names.slice(i, i + batchSize);
    probe?.io('stat', batch.length);
    const stats = await Promise.all(batch.map((name) => manuscriptStat(root, name)));
    batch.forEach((name, index) => files.set(name, stats[index]));
  }
  return files;
}

async function manuscriptStat(root: string, name: string) {
  const stat = await fs.lstat(join(root, name), { bigint: true });
  if (!stat.isFile() || stat.size > maxDocBytes + 24_000) throw new Error('Invalid manuscript file');
  return stat;
}

const iso = (ms: number) => new Date(ms).toISOString();
const validDate = (s: unknown) =>
  typeof s === 'string' && Number.isFinite(Date.parse(s)) && iso(Date.parse(s)) === s;

async function readHistory(root: string): Promise<History | undefined> {
  const folder = join(root, '.fiction-writer');
  const path = join(folder, 'library.json');
  try {
    if (!(await fs.lstat(folder)).isDirectory()) return;
    const stat = await fs.lstat(path);
    if (!stat.isFile() || stat.size > 32_000_000) return;
    const data: History = JSON.parse(await fs.readFile(path, 'utf8'));
    if (
      data?.version === 1 &&
      validDate(data.createdAt) &&
      (data.lastEditedAt === null || validDate(data.lastEditedAt)) &&
      data.files?.['book.md'] &&
      Object.values(data.files).every(
        (file) => typeof file?.stamp === 'string' && typeof file.revision === 'string',
      )
    )
      return data;
  } catch (error) {
    if (!missing(error) && !(error instanceof SyntaxError)) throw error;
  }
}

async function saveHistory(root: string, history: History) {
  const folder = join(root, '.fiction-writer');
  await fs.mkdir(folder).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
  if (!(await fs.lstat(folder)).isDirectory()) throw new Error('Invalid history folder');
  const temp = join(folder, `.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, JSON.stringify(history), { flag: 'wx' });
    await fs.rename(temp, join(folder, 'library.json'));
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
}

// A precise notice about an existing ordinary file can reuse the verified inventory.
// Additions, disappearance, aliases and uncertain directories need a complete enumeration.
async function changedFiles(
  root: string,
  previous: History,
  changed: ReadonlySet<string>,
  probe?: ReadProbe,
) {
  const inventory: Inventory = new Map();
  for (const name of changed) {
    if (!Object.hasOwn(previous.files, name)) return;
    const path = join(root, name);
    try {
      if (dirname(path) !== root && !(await fs.lstat(dirname(path))).isDirectory()) return;
      probe?.io('stat');
      const info = await manuscriptStat(root, name);
      if ((await fs.realpath(path)) !== path) return;
      inventory.set(name, info);
    } catch (error) {
      if (missing(error)) return;
      throw error;
    }
  }
  return inventory;
}

async function scan(
  root: string,
  previous?: History,
  createdAt?: string,
  probe?: ReadProbe,
  check?: HistoryCheck,
  batchSize?: number,
): Promise<History> {
  const partial =
    previous && check?.changed?.size
      ? await changedFiles(root, previous, check.changed, probe)
      : undefined;
  const inventory = partial ?? (await manuscriptFiles(root, probe, batchSize));
  const files: History['files'] = partial ? { ...previous!.files } : {};
  let earliest = Infinity,
    latest = 0,
    changedAt = 0;
  const names = [...inventory.keys()];
  for (let i = 0; i < names.length; i += batchSize ?? 8) {
    await Promise.all(
      names.slice(i, i + (batchSize ?? 8)).map(async (name) => {
        const stat = inventory.get(name)!;
        const stamp = documentStamp(stat);
        const mtime = Number(stat.mtimeMs);
        earliest = Math.min(earliest, mtime);
        latest = Math.max(latest, mtime);
        const old = previous?.files[name];
        if (old?.stamp === stamp && !check?.changed?.has(name)) {
          files[name] = old;
          return;
        }
        let revision = check?.revision?.(name, stamp);
        if (!revision) {
          const bytes = await fs.readFile(join(root, name));
          if (probe) {
            const [folder, file] = name.split('/');
            const type = Object.entries(itemFolders).find(([, value]) => value === folder)?.[0];
            probe.file(
              type
                ? type + '/' + file.slice(0, -3)
                : name === 'book.md'
                  ? 'book/' + basename(root)
                  : 'outline/outline',
              bytes.length,
              false,
            );
          }
          probe?.io('stat');
          if (documentStamp(await manuscriptStat(root, name)) !== stamp)
            throw new Error('Manuscript changed while checking history');
          revision = digest(bytes);
        }
        files[name] = old?.stamp === stamp && old.revision === revision ? old : { stamp, revision };
        if (previous && old?.revision !== revision) changedAt = Math.max(changedAt, mtime || Date.now());
      }),
    );
  }
  if (previous) {
    const removed = !partial && Object.keys(previous.files).some((name) => !inventory.has(name));
    if (!removed && names.every((name) => files[name] === previous.files[name])) return previous;
    const prior = Date.parse(previous.lastEditedAt ?? previous.createdAt);
    if (removed || (changedAt && changedAt <= prior)) changedAt = Date.now();
    return { ...previous, files, lastEditedAt: changedAt ? iso(changedAt) : previous.lastEditedAt };
  }
  if (createdAt) return { version: 1, createdAt, lastEditedAt: null, files };

  // A legacy book's initially empty outline is written immediately after book.md.
  const birth = (await fs.stat(root)).birthtimeMs;
  const edited =
    names.length > 2 ||
    inventory.get('outline.md')!.size > 0n ||
    inventory.get('book.md')!.mtimeNs > inventory.get('outline.md')!.mtimeNs;
  return {
    version: 1,
    createdAt: iso(birth > 0 ? Math.min(birth, earliest) : earliest),
    lastEditedAt: edited ? iso(latest) : null,
    files,
  };
}

export async function initializeHistory(root: string, createdAt: string, batchSize?: number) {
  const history = await scan(root, undefined, createdAt, undefined, undefined, batchSize);
  await saveHistory(root, history);
  return history;
}

/** Accessed on the workspace's per-book queue. Only stamps and content hashes are cached. */
export class LibraryHistory {
  private history?: History;
  private identity?: string;
  private retry = false;
  failed = false;

  constructor(
    initial?: History,
    private readonly probe?: ReadProbe,
  ) {
    this.history = initial;
  }

  private async identify(root: string) {
    const identity = await directoryIdentity(root);
    if (this.identity && this.identity !== identity) {
      this.history = undefined;
      this.retry = false;
    }
    this.identity = identity;
  }

  async read(root: string, mode: 'summary' | 'reconcile', check?: HistoryCheck): Promise<BookTimes> {
    await this.identify(root);
    if (!this.history || this.failed || mode === 'reconcile') {
      try {
        const previous = this.history ?? (await readHistory(root));
        this.history = previous;
        const current =
          mode === 'summary' && !this.failed
            ? previous
            : await scan(root, previous, undefined, this.probe, this.failed ? undefined : check);
        this.history = current;
        if (current && (current !== previous || this.retry)) await this.persist(root);
        this.failed = false;
      } catch {
        this.failed = true;
      }
    }
    if (!this.history) {
      const info = await fs.stat(join(root, 'book.md'));
      return { createdAt: iso(info.birthtimeMs || info.mtimeMs), lastEditedAt: null };
    }
    const { createdAt, lastEditedAt } = this.history;
    return { createdAt, lastEditedAt };
  }

  private async persist(root: string) {
    this.retry = true;
    await saveHistory(root, this.history!);
    this.retry = false;
  }

  async committed(root: string, revisions: Map<string, FileRecord | undefined>, edited: boolean) {
    try {
      await this.identify(root);
      const rebuild = () => scan(root, undefined, undefined, this.probe);
      const history =
        this.history ??
        (await readHistory(root)) ??
        (await (this.probe ? this.probe.run('history', rebuild) : rebuild()));
      this.history = history;
      if (edited) history.lastEditedAt = iso(Date.now());
      for (const [name, file] of revisions) {
        if (file === undefined) delete history.files[name];
        else history.files[name] = file;
      }
      await this.persist(root);
      this.failed = false;
    } catch {
      // The manuscript has already committed. Retry from disk on the next library read.
      this.failed = true;
    }
  }
}
