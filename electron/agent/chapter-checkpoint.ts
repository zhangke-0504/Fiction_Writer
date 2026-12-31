import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, isId } from '../documents.js';
import type { Guard } from '../workspace.js';
import type { ChapterAction } from './writing-request.js';

export type DraftMode = Exclude<ChapterAction, 'insert'>;
export const isDraftMode = (value: unknown): value is DraftMode =>
  value === 'draft' || value === 'append' || value === 'replace';

export type ChapterUnit = {
  id: string;
  length: number;
  /** Position within the chapter. Binary subdivision appends a left or right choice. */
  path: string;
  beat?: string;
  sources?: Guard[];
};
export type ChapterFragment = { unit: ChapterUnit; text: string; sources: Guard[] };
export type ChapterCheckpoint = {
  version: 1;
  id: string;
  bookId: string;
  chapterId: string;
  mode: DraftMode;
  authorLine?: number;
  runId: string;
  base: string;
  placement: string;
  arrangement?: string;
  pending: ChapterUnit[];
  fragments: ChapterFragment[];
  publish?: { revision: string };
};

const recordLimit = 4_000_000;
const refPattern = /^[0-9a-f-]{36}$/u;
const revisionPattern = /^[0-9a-f]{64}$/u;
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function isUnit(unit: ChapterUnit | undefined) {
  return (
    unit &&
    refPattern.test(unit.id) &&
    Number.isSafeInteger(unit.length) &&
    unit.length >= 1 &&
    unit.length <= 300_000 &&
    typeof unit.path === 'string' &&
    /^[01]{0,9}$/u.test(unit.path) &&
    (unit.beat === undefined || (typeof unit.beat === 'string' && unit.beat.length <= 800)) &&
    (unit.sources === undefined || (Array.isArray(unit.sources) && unit.sources.every(guarded)))
  );
}

function guarded(source: Guard | undefined) {
  return (
    source &&
    ['book', 'outline', 'chapter', 'subject', 'clue'].includes(source.type) &&
    isId(source.id) &&
    revisionPattern.test(source.revision)
  );
}

function readCheckpoint(raw: string, bookId: string, chapterId: string, mode: DraftMode) {
  try {
    const value = JSON.parse(raw) as ChapterCheckpoint;
    if (
      value?.version !== 1 ||
      value.bookId !== bookId ||
      value.chapterId !== chapterId ||
      value.mode !== mode ||
      !refPattern.test(value.id) ||
      !refPattern.test(value.runId) ||
      !revisionPattern.test(value.base) ||
      !revisionPattern.test(value.placement) ||
      (value.authorLine !== undefined &&
        (!Number.isSafeInteger(value.authorLine) || value.authorLine < 0)) ||
      (value.arrangement !== undefined &&
        (typeof value.arrangement !== 'string' || value.arrangement.length > 64_000)) ||
      !Array.isArray(value.pending) ||
      !value.pending.every(isUnit) ||
      !Array.isArray(value.fragments) ||
      !value.fragments.every(
        (part) =>
          part &&
          isUnit(part.unit) &&
          typeof part.text === 'string' &&
          part.text.trim() &&
          Array.isArray(part.sources) &&
          part.sources.every(guarded),
      ) ||
      (value.publish !== undefined &&
        (!value.publish || value.pending.length || !revisionPattern.test(value.publish.revision)))
    )
      return;
    const units = [...value.fragments.map(({ unit }) => unit), ...value.pending];
    if (!units.length || units.length > 512 || new Set(units.map(({ id }) => id)).size !== units.length)
      return;
    if (
      units.some(
        (unit, index) =>
          index > 0 &&
          (unit.path <= units[index - 1].path || unit.path.startsWith(units[index - 1].path)),
      )
    )
      return;
    return value;
  } catch {
    return undefined;
  }
}

function draftDirectory(directory: string, sessionId: string) {
  if (!refPattern.test(sessionId)) throw new Error('Invalid chapter checkpoint session');
  return join(directory, `${sessionId}.drafts`);
}

async function checkDirectory(path: string) {
  try {
    if (!(await lstat(path)).isDirectory()) throw new Error('Invalid chapter checkpoint directory');
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

async function removeFile(path: string) {
  await unlink(path).catch((error: unknown) => {
    if (!missing(error)) throw error;
  });
}

export function chapterCheckpoints(
  directory: string,
  sessionId: string,
  bookId: string,
  signal: AbortSignal,
) {
  const folder = draftDirectory(directory, sessionId);
  const file = (chapterId: string, mode: DraftMode) =>
    join(folder, `${digest(JSON.stringify([bookId, chapterId, mode]))}.json`);
  const read = async (path: string, cancel?: AbortSignal) => {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > recordLimit) return;
    return readFile(path, { encoding: 'utf8', signal: cancel });
  };
  return {
    async load(chapterId: string, mode: DraftMode) {
      signal.throwIfAborted();
      try {
        if (!(await checkDirectory(folder))) return;
        const path = file(chapterId, mode);
        const raw = await read(path, signal);
        if (raw) return readCheckpoint(raw, bookId, chapterId, mode);
      } catch (error) {
        if (!missing(error)) throw error;
      }
    },
    async list() {
      signal.throwIfAborted();
      if (!(await checkDirectory(folder))) return [];
      const rows: { chapterId: string; mode: DraftMode; completedFragments: number }[] = [];
      for (const name of (await readdir(folder))
        .filter((entry) => /^[0-9a-f]{64}\.json$/u.test(entry))
        .slice(0, 20)) {
        const path = join(folder, name);
        const raw = await read(path, signal);
        if (!raw) continue;
        let data: ChapterCheckpoint;
        try {
          data = JSON.parse(raw) as ChapterCheckpoint;
        } catch {
          continue;
        }
        if (
          !isDraftMode(data?.mode) ||
          !isId(data.chapterId) ||
          file(data.chapterId, data.mode) !== path
        )
          continue;
        const checkpoint = readCheckpoint(raw, bookId, data.chapterId, data.mode);
        if (checkpoint)
          rows.push({
            chapterId: checkpoint.chapterId,
            mode: checkpoint.mode,
            completedFragments: checkpoint.fragments.length,
          });
      }
      return rows;
    },
    async save(value: ChapterCheckpoint) {
      signal.throwIfAborted();
      if (value.bookId !== bookId) throw new Error('Chapter checkpoint belongs to another book');
      const raw = JSON.stringify(value);
      if (Buffer.byteLength(raw) > recordLimit)
        throw new Error('Chapter checkpoint exceeds storage limit');
      await mkdir(folder, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
      await checkDirectory(folder);
      const path = file(value.chapterId, value.mode);
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        const handle = await open(temporary, 'wx', 0o600);
        try {
          await handle.writeFile(raw, 'utf8');
          await handle.sync();
        } finally {
          await handle.close();
        }
        signal.throwIfAborted();
        await rename(temporary, path);
      } finally {
        await removeFile(temporary);
      }
    },
    async remove(chapterId: string, mode: DraftMode, publication?: { id: string; revision: string }) {
      if (!(await checkDirectory(folder))) return;
      const path = file(chapterId, mode);
      if (publication) {
        // This slot can now contain another attempt. Cleanup belongs to the admitted
        // publication, even while draining after a stop.
        const raw = await read(path);
        const current = raw && readCheckpoint(raw, bookId, chapterId, mode);
        if (
          !current ||
          current.id !== publication.id ||
          current.publish?.revision !== publication.revision
        )
          return;
      }
      await removeFile(path);
    },
  };
}

export type ChapterCheckpoints = ReturnType<typeof chapterCheckpoints>;

export async function clearChapterCheckpoints(
  directory: string,
  sessionId: string,
  temporaryOnly = false,
) {
  const folder = draftDirectory(directory, sessionId);
  if (!(await checkDirectory(folder))) return;
  for (const entry of await readdir(folder)) {
    if (
      /^[0-9a-f]{64}\.json\.[0-9a-f-]{36}\.tmp$/u.test(entry) ||
      (!temporaryOnly && /^[0-9a-f]{64}\.json$/u.test(entry))
    )
      await removeFile(join(folder, entry));
  }
  if (!temporaryOnly)
    await rmdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error;
    });
}
