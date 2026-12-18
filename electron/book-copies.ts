import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { CopyFailure, LibraryView, Manuscript, PendingCopy } from '../shared/contracts.js';
import { digest, itemFolders, renderDocument } from './documents.js';
import { documentStamp, initializeHistory, manuscriptFiles, type Inventory } from './library-history.js';
import type { WorkspaceService } from './workspace.js';

export class CopySourceChanged extends Error {}

const pendingName = /^\.pending-copy-([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})$/;

// The marker stays outside the manuscript so publishing never moves it into a book.
export async function withCopyDirectory(
  root: string,
  id: string,
  work: (staging: string) => Promise<void>,
) {
  const folder = join(root, '.pending-copy-' + id);
  await fs.mkdir(folder);
  try {
    await fs.writeFile(join(folder, '.owner'), id, { flag: 'wx' });
    await work(join(folder, 'manuscript'));
  } finally {
    await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

export async function recoverBookCopies(root: string) {
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const match = pendingName.exec(entry.name);
    if (!match || !entry.isDirectory() || entry.isSymbolicLink()) continue;
    const folder = join(root, entry.name);
    const marker = join(folder, '.owner');
    try {
      const info = await fs.lstat(marker);
      if (
        info.isFile() &&
        info.size === match[1].length &&
        (await fs.readFile(marker, 'utf8')) === match[1]
      )
        await fs.rm(folder, { recursive: true, force: true });
    } catch {
      // Unconfirmed staging directories remain invisible. Do not touch other pending operations.
    }
  }
}

export async function stageManuscript(
  source: string,
  staging: string,
  original: Manuscript,
  book: PendingCopy,
) {
  const files = await manuscriptFiles(source);
  if (digest(await fs.readFile(join(source, 'book.md'))) !== original.revision)
    throw new CopySourceChanged();
  await fs.mkdir(staging);
  for (const folder of Object.values(itemFolders)) await fs.mkdir(join(staging, folder));
  // BookSummary contains only the first paragraph. Keep the entire synopsis and all fields.
  const text = renderDocument(
    { type: 'book', id: book.id },
    { ...original.fields, id: book.id },
    original.body,
  );
  await fs.writeFile(join(staging, 'book.md'), text, { flag: 'wx' });
  for (const name of files.keys()) {
    if (name !== 'book.md')
      await fs.copyFile(join(source, name), join(staging, name), fs.constants.COPYFILE_EXCL);
  }
  const initial = await initializeHistory(staging, book.createdAt);
  return { files, initial };
}

export async function confirmSource(root: string, files: Inventory) {
  const current = await manuscriptFiles(root);
  if (current.size !== files.size) throw new CopySourceChanged();
  for (const [name, stat] of files) {
    const next = current.get(name);
    if (!next || documentStamp(next) !== documentStamp(stat)) throw new CopySourceChanged();
  }
}

/** Pending copies are library UI state, never books for the Harness or background memory jobs. */
export class BookCopies {
  private readonly pending = new Map<string, PendingCopy>();
  private failure?: CopyFailure;
  private revision = 0;

  constructor(
    private readonly workspace: WorkspaceService,
    private readonly changed: (bookId: string) => void,
  ) {}

  async start(sourceId: string, beforePublish?: () => Promise<void>) {
    const { book, publish } = await this.workspace.prepareDuplicate(sourceId);
    this.failure = undefined;
    this.pending.set(book.id, book);
    this.revision++;
    this.changed(book.id);
    void publish(beforePublish)
      .catch((error) => {
        this.failure = {
          id: book.id,
          title: book.title,
          reason: error instanceof CopySourceChanged ? 'sourceChanged' : 'copyFailed',
        };
      })
      .finally(() => {
        this.pending.delete(book.id);
        this.revision++;
        this.changed(book.id);
      });
    return book;
  }

  async libraryView(read: () => Promise<LibraryView>, signal?: AbortSignal): Promise<LibraryView> {
    // A publication may finish while the library directories are being enumerated.
    for (;;) {
      signal?.throwIfAborted();
      const revision = this.revision;
      const view = await read();
      signal?.throwIfAborted();
      if (revision !== this.revision) continue;
      const ready = new Set(view.books.map((book) => book.id));
      const pendingCopies = [...this.pending.values()].filter((book) => !ready.has(book.id));
      return { ...view, pendingCopies, copyFailure: this.failure };
    }
  }
}
