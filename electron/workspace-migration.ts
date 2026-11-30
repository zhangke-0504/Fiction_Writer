import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isFullyQualifiedPath } from './workspace-paths.js';

const sourceFlag = '--from-data';
const isSourceFlag = (arg: string) => arg === sourceFlag || arg.startsWith(sourceFlag + '=');

export function isWorkspaceMigrationArgument(arg: string) {
  return arg === '--migrate-data' || isSourceFlag(arg);
}

export function workspaceMigrationSource(args: readonly string[], packagedWindows: boolean) {
  const sources = args.flatMap((arg, i) =>
    isSourceFlag(arg) ? [arg === sourceFlag ? args[i + 1] : arg.slice(sourceFlag.length + 1)] : [],
  );
  if (!sources.length) return undefined;
  if (!packagedWindows || !args.includes('--migrate-data'))
    throw new Error('--from-data 只能与 Windows 安装版的 --migrate-data 一起使用。');
  const [source] = sources;
  if (sources.length !== 1 || !source || !isFullyQualifiedPath(source))
    throw new Error('--from-data 必须指定一个完整的绝对数据目录路径。');
  return source;
}

async function entryAt(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function requireAbsent(path: string) {
  if (await entryAt(path)) throw new Error(`迁移目标已存在：${path}`);
}

async function manifest(root: string) {
  const entries = new Map<string, string | null>();
  async function scan(folder: string): Promise<void> {
    await requireDirectory(folder);
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        entries.set(relative(root, path), null);
        await scan(path);
      } else if (entry.isFile()) {
        const hash = createHash('sha256');
        for await (const chunk of createReadStream(path)) hash.update(chunk);
        entries.set(relative(root, path), hash.digest('hex'));
      } else {
        throw new Error(`迁移目录含有链接或非普通文件：${path}`);
      }
    }
  }
  await scan(root);
  return entries;
}

async function requireDirectory(path: string) {
  if (!(await lstat(path)).isDirectory()) throw new Error(`迁移来源不是普通目录：${path}`);
}

async function sourceManifest(path: string) {
  return (await entryAt(path)) ? manifest(path) : null;
}

// Resolve the existing ancestor as well, so a junction or a case alias cannot disguise overlap.
async function prospectiveRealpath(path: string): Promise<string> {
  if (await entryAt(path)) return realpath(path);
  const parent = dirname(path);
  if (parent === path) throw new Error(`无法解析迁移目标路径：${path}`);
  return join(await prospectiveRealpath(parent), basename(path));
}

function containsPath(parent: string, child: string) {
  const delta = relative(parent, child);
  return !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep);
}

async function currentSources(sourceDataRoot: string, dataRoot: string, stagingRoot: string) {
  if (!isFullyQualifiedPath(sourceDataRoot)) throw new Error('迁移来源必须是完整的绝对数据目录路径。');
  const root = resolve(sourceDataRoot);
  await requireDirectory(root);
  const source = await realpath(root);
  for (const path of [dataRoot, stagingRoot]) {
    const target = await prospectiveRealpath(path);
    if (containsPath(source, target) || containsPath(target, source))
      throw new Error(`迁移来源与目标或暂存目录重合或嵌套：${root}`);
  }
  const state = join(source, 'state');
  if (await entryAt(state)) await requireDirectory(state);
  return { librarySource: join(source, 'library'), sessionsSource: join(state, 'sessions'), state };
}

export async function migrateWorkspaceData({
  documents,
  userData,
  dataRoot,
  sourceDataRoot,
}: {
  documents: string;
  userData: string;
  dataRoot: string;
  sourceDataRoot?: string;
}) {
  await requireAbsent(dataRoot);
  const stagingRoot = join(dirname(dataRoot), '.data-migration');
  const { librarySource, sessionsSource, state } =
    sourceDataRoot !== undefined
      ? await currentSources(sourceDataRoot, dataRoot, stagingRoot)
      : {
          librarySource: join(documents, 'Fiction_Writer', 'library'),
          sessionsSource: join(userData, 'sessions'),
          state: undefined,
        };
  const trees = [
    { source: librarySource, destination: 'library', required: true },
    { source: sessionsSource, destination: join('state', 'sessions'), required: true },
    ...(state
      ? ['edit-review', 'pending-book-deletions'].map((directory) => ({
          source: join(state, directory),
          destination: join('state', directory),
          required: false,
        }))
      : []),
  ];
  const snapshots = await Promise.all(
    trees.map(async (tree) => ({
      ...tree,
      before: await sourceManifest(tree.source),
    })),
  );
  const [library, sessions] = snapshots;
  if (!library.before && !sessions.before) {
    if (sourceDataRoot !== undefined) throw new Error('指定的迁移来源没有书库或会话目录。');
    return { outcome: 'none' } as const;
  }

  await mkdir(stagingRoot, { recursive: true });
  if (!(await lstat(stagingRoot)).isDirectory()) throw new Error(`暂存路径不是普通目录：${stagingRoot}`);
  const staging = await mkdtemp(join(stagingRoot, 'import-'));
  try {
    for (const { source, destination, before, required } of snapshots) {
      const target = join(staging, destination);
      if (before) await cp(source, target, { recursive: true, force: false, errorOnExist: true });
      else if (required) await mkdir(target, { recursive: true });
    }
    for (const { source, destination, before } of snapshots) {
      const [after, copied] = await Promise.all([
        sourceManifest(source),
        before && manifest(join(staging, destination)),
      ]);
      if (!isDeepStrictEqual(before, after) || !isDeepStrictEqual(before, copied))
        throw new Error(`迁移文件校验失败：${source}`);
    }
    await requireAbsent(dataRoot);
    await rename(staging, dataRoot);
    const count = (entries: Awaited<ReturnType<typeof sourceManifest>>) =>
      entries ? [...entries.values()].filter((value) => value !== null).length : 0;
    return {
      outcome: 'migrated',
      libraryFiles: count(library.before),
      sessionFiles: count(sessions.before),
      missingLibrary: !library.before,
      missingSessions: !sessions.before,
    } as const;
  } catch (error) {
    // A later attempt always uses a fresh temporary directory, even if cleanup is interrupted.
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
