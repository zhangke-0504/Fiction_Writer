import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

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
    if (!(await lstat(folder)).isDirectory()) throw new Error(`迁移来源不是普通目录：${folder}`);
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

async function copyVerified(source: string, target: string, exists: boolean) {
  if (!exists) {
    await mkdir(target, { recursive: true });
    return 0;
  }
  const before = await manifest(source);
  await cp(source, target, { recursive: true, force: false, errorOnExist: true });
  const [after, copied] = await Promise.all([manifest(source), manifest(target)]);
  if (!isDeepStrictEqual(before, after) || !isDeepStrictEqual(before, copied))
    throw new Error(`迁移文件校验失败：${source}`);
  return [...copied.values()].filter((value) => value !== null).length;
}

export async function migrateWorkspaceData({
  documents,
  userData,
  dataRoot,
}: {
  documents: string;
  userData: string;
  dataRoot: string;
}) {
  await requireAbsent(dataRoot);
  const librarySource = join(documents, 'Fiction_Writer', 'library');
  const sessionsSource = join(userData, 'sessions');
  const [library, sessions] = await Promise.all([entryAt(librarySource), entryAt(sessionsSource)]);
  if (!library && !sessions) return { outcome: 'none' } as const;

  const stagingRoot = join(dirname(dataRoot), '.data-migration');
  await mkdir(stagingRoot, { recursive: true });
  if (!(await lstat(stagingRoot)).isDirectory()) throw new Error(`暂存路径不是普通目录：${stagingRoot}`);
  const staging = await mkdtemp(join(stagingRoot, 'import-'));
  try {
    const libraryFiles = await copyVerified(librarySource, join(staging, 'library'), !!library);
    const sessionFiles = await copyVerified(
      sessionsSource,
      join(staging, 'state', 'sessions'),
      !!sessions,
    );
    await requireAbsent(dataRoot);
    await rename(staging, dataRoot);
    return {
      outcome: 'migrated',
      libraryFiles,
      sessionFiles,
      missingLibrary: !library,
      missingSessions: !sessions,
    } as const;
  } catch (error) {
    // A later attempt always uses a fresh temporary directory, even if cleanup is interrupted.
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
