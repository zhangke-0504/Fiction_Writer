import { TransferError, fileStamp, identity, type ZipVersion } from './transfer-path.js';
import { randomUUID, createHash } from 'node:crypto';
import { promises as fs, createReadStream } from 'node:fs';
import { join, relative } from 'node:path';
import type { TransferTask, DocRef, Manuscript } from '../shared/contracts.js';
import { digest, isId, itemFolders, maxDocBytes, parseDocument, renderDocument } from './documents.js';
import { documentStamp, initializeHistory } from './library-history.js';
import { decodeTxt, parseTxt, encodeTxt } from './novel-txt.js';

export interface TransferWork {
  task: TransferTask;
  file: string;
  stamp?: string;
  zipSource?: ZipVersion;
  root: string;
  staging: string;
  folder: string;
  pressure: Int32Array;
  tempId?: string;
}
export type Progress = Pick<
  TransferTask,
  'phase' | 'done' | 'total' | 'author' | 'automatic' | 'counts'
> & { title?: string };
async function batches<T>(items: T[], work: (item: T, i: number) => Promise<void>) {
  for (let i = 0; i < items.length; i += 2) {
    const batch = await Promise.allSettled(items.slice(i, i + 2).map((item, j) => work(item, i + j)));
    for (const result of batch) if (result.status === 'rejected') throw result.reason;
  }
}
async function directory(dir: string) {
  if (!(await fs.lstat(dir)).isDirectory() || relative(dir, await fs.realpath(dir)))
    throw new TransferError('changed');
}
async function stageImport(
  { file, stamp, staging, task }: TransferWork,
  progress: (p: Progress) => void,
) {
  if (!stamp || (await fileStamp(file)) !== stamp) throw new TransferError('changed');
  const book = parseTxt(decodeTxt(await fs.readFile(file)), file);
  const { title, author, automatic } = book;
  const total = book.chapters.length;
  let done = 0;
  const report = (phase: Progress['phase']) =>
    progress({ phase, done, total, title, author, automatic });
  report('processing');
  await fs.mkdir(staging);
  for (const name of Object.values(itemFolders)) await fs.mkdir(join(staging, name));
  const expected = new Map<string, string>();
  async function put(name: string, text: string) {
    expected.set(name, digest(text));
    await fs.writeFile(join(staging, name), text, { flag: 'wx' });
  }
  await put('book.md', renderDocument({ type: 'book', id: task.bookId }, { title, author }, '暂无简介'));
  await put('outline.md', '');
  await batches(book.chapters, async (chapter, index) => {
    const id = randomUUID();
    await put(
      'chapters/' + id + '.md',
      renderDocument({ type: 'chapter', id }, { title: chapter.title, order: index + 1 }, chapter.body),
    );
    done++;
    report('processing');
  });
  report('checking');
  const history = await initializeHistory(staging, task.createdAt);
  if (
    Object.keys(history.files).length !== expected.size ||
    [...expected].some(([name, hash]) => history.files[name]?.revision !== hash)
  )
    throw new TransferError('io');
  if ((await fileStamp(file)) !== stamp) throw new TransferError('changed');
}

async function snapshot({ root, task }: TransferWork, progress: (p: Progress) => void) {
  const dir = join(root, 'chapters');
  const inventory = async () => {
    await directory(root);
    await directory(dir);
    const files = (await fs.readdir(dir)).filter((n) => n.endsWith('.md')).sort();
    if (files.some((n) => !isId(n.slice(0, -3)))) throw new TransferError('changed');
    return files;
  };
  const names = await inventory();
  const refs: DocRef[] = [
    { type: 'book', id: task.bookId },
    ...names.map((n) => ({ type: 'chapter' as const, id: n.slice(0, -3) })),
  ];
  const docs: Manuscript[] = [];
  const revisions: string[] = [];
  let done = 0;
  async function scan(verify: boolean) {
    await batches(refs, async (ref, i) => {
      const file = i === 0 ? join(root, 'book.md') : join(dir, names[i - 1]);
      const stat = await fs.lstat(file, { bigint: true });
      if (!stat.isFile() || stat.size > BigInt(maxDocBytes + 24000)) throw new TransferError('changed');
      const stamp = documentStamp(stat);
      const bytes = await fs.readFile(file);
      if ((await fileStamp(file)) !== stamp) throw new TransferError('changed');
      if (verify) {
        if (stamp !== revisions[i] || digest(bytes) !== docs[i].revision)
          throw new TransferError('changed');
      } else {
        docs[i] = parseDocument(ref, bytes);
        revisions[i] = stamp;
        if (i) progress({ phase: 'processing', title: task.title, total: names.length, done: ++done });
      }
    });
  }
  await scan(false);
  const title = docs[0].fields.title!;
  progress({ phase: 'checking', title, total: names.length, done });
  await scan(true);
  if ((await inventory()).join('/') !== names.join('/')) throw new TransferError('changed');
  const chapters = docs
    .slice(1)
    .sort((a, b) => a.fields.order! - b.fields.order! || a.id.localeCompare(b.id))
    .map((doc) => ({ title: doc.fields.title!, body: doc.body }));
  return { title, chapters };
}

export async function prepareTransfer(
  work: TransferWork,
  progress: (p: Progress) => void,
  confirm: () => Promise<void>,
) {
  if (work.task.format === 'zip') {
    const { prepareZip } = await import('./novel-zip.js');
    return prepareZip(work, progress, confirm);
  }
  if (work.task.direction === 'import') return stageImport(work, progress);
  const { title, chapters } = await snapshot(work, progress);
  // The live book is no longer consulted once the coordinator accepts this snapshot.
  await confirm();
  if ((await identity(work.staging)) !== work.tempId) throw new TransferError('target');
  const out = await fs.open(work.staging, 'r+');
  const expected = createHash('sha256');
  try {
    for (const piece of encodeTxt(title, chapters)) {
      const bytes = Buffer.from(piece);
      expected.update(bytes);
      await out.writeFile(bytes);
    }
    await out.sync();
  } finally {
    await out.close();
  }
  const actual = createHash('sha256');
  for await (const chunk of createReadStream(work.staging)) actual.update(chunk);
  if (!actual.digest().equals(expected.digest())) throw new TransferError('io');
}
