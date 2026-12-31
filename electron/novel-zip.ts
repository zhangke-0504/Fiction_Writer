import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, mkdtemp, lstat, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { DocMetadata, DocRef, Fields } from '../shared/contracts.js';
import {
  digest,
  documentReferences,
  itemFolders,
  parseDocument,
  readArchiveMarkdown,
  renderDocument,
  WorkspaceError,
} from './documents.js';
import { documentStamp, initializeHistory, manuscriptFiles } from './library-history.js';
import { checkZipPath, fileStamp, identity, TransferError } from './transfer-path.js';
import type { Progress, TransferWork } from './transfer-files.js';
import { archiveLimits, checkSize, readArchive, readEntry, writeArchive } from './zip-archive.js';
import {
  archiveLocation,
  archivePaths,
  directories,
  manuscriptPath,
  manuscriptRef,
} from './zip-layout.js';

type Report = (p: Progress) => void;
const natural = new Intl.Collator('zh-CN', { numeric: true });
const utf8 = new TextDecoder('utf-8', { fatal: true });

// Both codecs, the editor and tools share disk bandwidth and the process I/O pool.
// Leave a gap after a small batch under contention, while guaranteeing progress.
async function yieldDisk(work: TransferWork, done: number) {
  if (done % 2 === 0 && Atomics.load(work.pressure, 0)) await delay(8);
}
async function stage(work: TransferWork, report: Report) {
  const { task, file, zipSource: accepted, staging } = work;
  if (!accepted) throw new TransferError('interrupted');
  await checkZipPath(file, accepted, 'beforeRead');
  const expected = new Map<string, string>();
  const ids = new Set<string>();
  const counts = { chapters: 0, subjects: 0, clues: 0 };
  // Forward links may precede their targets. Check that rendering into the
  // workspace preserves every explicit edge, including existing broken links.
  function edges(type: DocRef['type'], fields: Fields, body: string) {
    return [...documentReferences({ type, fields, body }).keys()];
  }
  let title = task.title,
    author: string | undefined;
  let maxOrder = 0;
  const plain: DocRef[] = [];
  async function put(ref: DocRef, fields: Fields, body: string, replace = false) {
    const path = manuscriptPath(ref);
    const key = path.toLowerCase();
    if (!replace && ids.has(key)) throw new TransferError('markdown');
    ids.add(key);
    const text = renderDocument(ref, fields, body);
    checkSize(Buffer.byteLength(text), 0);
    if (
      ref.type !== 'outline' &&
      (ref.type === 'clue' || fields.beatIds?.length || body.includes('.md'))
    ) {
      const reread = parseDocument(ref, Buffer.from(text));
      const before = edges(ref.type, fields, body);
      const after = edges(ref.type, reread.fields, reread.body);
      if (before.length !== after.length || before.some((edge, i) => edge !== after[i]))
        throw new TransferError('markdown');
    }
    expected.set(path, digest(text));
    await writeFile(join(staging, path), text, { flag: replace ? 'w' : 'wx' });
  }
  const version = await readArchive({ file, accepted }, directories, async (entries) => {
    await mkdir(staging);
    for (const name of Object.values(itemFolders)) await mkdir(join(staging, name));
    // Validate every destination before writing any document. Sorting by the
    // external name only affects chapters without an explicit order.
    const files = entries.map((entry) => ({ entry, loc: archiveLocation(entry.filename) }));
    files.sort(
      (a, b) =>
        natural.compare(a.entry.filename, b.entry.filename) ||
        (a.entry.filename < b.entry.filename ? -1 : 1),
    );
    let done = 0;
    const progress = () => report({ phase: 'extracting', done, total: files.length, title, author });
    progress();
    for (const { entry, loc } of files) {
      const bytes = await readEntry(entry);
      let text: string;
      try {
        text = utf8.decode(bytes);
      } catch {
        throw new TransferError('markdown');
      }
      const { fields, body } = readArchiveMarkdown(loc.type, text);
      const id =
        loc.type === 'book'
          ? task.bookId
          : loc.type === 'outline'
            ? 'outline'
            : (fields?.id ?? randomUUID());
      const ref = { type: loc.type, id };
      switch (loc.type) {
        case 'book':
          title = fields?.title ?? title;
          author = fields?.author;
          await put(ref, { ...fields, id, title }, body.trim() ? body : '暂无简介');
          break;
        case 'outline':
          await put(ref, {}, body);
          break;
        case 'subject':
          if (fields && fields.kind !== loc.kind) throw new TransferError('markdown');
          await put(ref, fields ?? { kind: loc.kind, name: loc.name }, body);
          counts.subjects++;
          break;
        case 'clue':
          await put(ref, fields ?? { title: loc.name }, body);
          counts.clues++;
          break;
        case 'chapter':
          if (fields) maxOrder = Math.max(maxOrder, fields.order!);
          else plain.push(ref);
          await put(ref, fields ?? { title: loc.name, order: plain.length }, body);
          counts.chapters++;
      }
      done++;
      progress();
      await yieldDisk(work, done);
    }
  });
  // A hand-written addition follows all numbered chapters even when the ZIP
  // directory lists it first. Revisit only staged plain files in mixed books.
  if (maxOrder)
    for (const [index, ref] of plain.entries()) {
      await yieldDisk(work, index + 1);
      const path = manuscriptPath(ref);
      const doc = parseDocument(ref, await readFile(join(staging, path)));
      if (doc.revision !== expected.get(path)) throw new TransferError('changed');
      await put(ref, { ...doc.fields, order: ++maxOrder }, doc.body, true);
    }
  if (!expected.has('book.md')) await put({ type: 'book', id: task.bookId }, { title }, '暂无简介');
  if (!expected.has('outline.md')) await put({ type: 'outline', id: 'outline' }, {}, '');
  report({ phase: 'checking', done: undefined, total: undefined, counts, title, author });
  const history = await initializeHistory(staging, task.createdAt, 2);
  if (
    Object.keys(history.files).length !== expected.size ||
    [...expected].some(([name, hash]) => history.files[name]?.revision !== hash)
  )
    throw new TransferError('io');
  await checkZipPath(file, version);
  return version;
}

interface SnapshotFile extends DocMetadata {
  file: string;
  revision: string;
  source: string;
}

async function snapshot(work: TransferWork, report: Report) {
  const { root, folder, task } = work;
  const inventory = async () => {
    if (!(await lstat(root)).isDirectory() || relative(root, await realpath(root)))
      throw new TransferError('changed');
    return manuscriptFiles(root, undefined, 2);
  };
  const original = await inventory();
  if (original.size + directories.length > archiveLimits.entries) throw new TransferError('limit');
  const tmp = await mkdtemp(join(folder, 'snapshot-'));
  const files: SnapshotFile[] = [];
  let totalBytes = 0;
  let title = task.title;
  const names = [...original.keys()].sort();
  const read = async (name: string) => {
    const path = join(root, name);
    const stamp = documentStamp(original.get(name)!);
    if ((await fileStamp(path)) !== stamp) throw new TransferError('changed');
    const bytes = await readFile(path);
    if ((await fileStamp(path)) !== stamp) throw new TransferError('changed');
    return bytes;
  };
  report({ phase: 'processing', title, done: 0, total: names.length });
  for (const name of names) {
    const ref = manuscriptRef(name, task.bookId);
    const doc = parseDocument(ref, await read(name));
    if (ref.type === 'book') title = doc.fields.title!;
    const text = renderDocument(ref, doc.fields, doc.body);
    totalBytes = checkSize(Buffer.byteLength(text), totalBytes);
    const file = join(tmp, String(files.length));
    await writeFile(file, text, { flag: 'wx' });
    const { title: label, name: subject, kind, order } = doc.fields;
    files.push({
      ...ref,
      fields: { title: label, name: subject, kind, order },
      file,
      source: doc.revision,
      revision: digest(text),
    });
    report({ phase: 'processing', title, done: files.length, total: names.length });
    await yieldDisk(work, files.length);
  }
  report({ phase: 'checking', done: 0, total: names.length });
  for (const [i, name] of names.entries()) {
    if (digest(await read(name)) !== files[i].source) throw new TransferError('changed');
    report({ phase: 'checking', done: i + 1, total: names.length });
    await yieldDisk(work, i + 1);
  }
  const latest = await inventory();
  if (latest.size !== original.size) throw new TransferError('changed');
  for (const [name, stat] of latest) {
    const old = original.get(name);
    if (!old || documentStamp(stat) !== documentStamp(old)) throw new TransferError('changed');
  }
  return archivePaths(files);
}

async function save(work: TransferWork, report: Report, confirm: () => Promise<void>) {
  const files = await snapshot(work, report);
  await confirm();
  if ((await identity(work.staging)) !== work.tempId) throw new TransferError('target');
  const revisions = new Map<string, string>();
  const total = files.size;
  async function* entries() {
    report({ phase: 'compressing', done: 0, total });
    for (const [doc, path] of files) {
      yield { path, bytes: await readFile(doc.file) };
      revisions.set(path, doc.revision);
      report({ phase: 'compressing', done: revisions.size, total });
      await yieldDisk(work, revisions.size);
    }
  }
  await writeArchive(work.staging, directories, entries());
  report({ phase: 'checking', done: 0, total });
  await readArchive(work.staging, directories, async (archived) => {
    for (const entry of archived) {
      if (revisions.get(entry.filename) !== digest(await readEntry(entry)))
        throw new TransferError('io');
      revisions.delete(entry.filename);
      report({ phase: 'checking', done: total - revisions.size, total });
      await yieldDisk(work, total - revisions.size);
    }
    if (revisions.size) throw new TransferError('io');
  });
}

export async function prepareZip(work: TransferWork, report: Report, confirm: () => Promise<void>) {
  try {
    if (work.task.direction === 'import') return await stage(work, report);
    await save(work, report, confirm);
  } catch (error) {
    if (
      error instanceof WorkspaceError ||
      (error as NodeJS.ErrnoException)?.code === 'ERR_ENCODING_INVALID_ENCODED_DATA'
    )
      throw new TransferError('markdown');
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') throw new TransferError('changed');
    throw error;
  }
}
