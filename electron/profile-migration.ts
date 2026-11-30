import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseStoredProfiles, profileFileName } from './agent/profile-records.js';
import { isFullyQualifiedPath } from './workspace-paths.js';

const migrateFlag = '--migrate-profiles';
const sourceFlag = '--from-profiles';
const isSourceFlag = (arg: string) => arg === sourceFlag || arg.startsWith(sourceFlag + '=');

export function isProfileMigrationArgument(arg: string) {
  return arg === migrateFlag || isSourceFlag(arg);
}

export function profileMigrationSource(args: readonly string[]) {
  if (!args.includes(migrateFlag))
    throw new Error('--from-profiles 需要与 --migrate-profiles 一起使用。');
  const sources = args.flatMap((arg, i) =>
    isSourceFlag(arg) ? [arg === sourceFlag ? args[i + 1] : arg.slice(sourceFlag.length + 1)] : [],
  );
  if (!sources.length) return undefined;
  const [source] = sources;
  if (sources.length !== 1 || !source || !isFullyQualifiedPath(source))
    throw new Error('--from-profiles 必须指定一个完整的绝对文件路径。');
  return source;
}

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;

async function entryAt(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
}

export async function migrateModelProfiles({
  userData,
  stateRoot,
  sourcePath,
}: {
  userData: string;
  stateRoot: string;
  sourcePath?: string;
}) {
  if (sourcePath !== undefined && !isFullyQualifiedPath(sourcePath))
    throw new Error('模型配置来源必须是完整的绝对文件路径。');
  const source = sourcePath === undefined ? join(userData, profileFileName) : resolve(sourcePath);
  const target = join(stateRoot, profileFileName);
  const occupied = () => new Error(`模型配置目标已存在，不会覆盖：${target}`);
  if (await entryAt(target)) throw occupied();
  const sourceEntry = await entryAt(source);
  if (!sourceEntry && sourcePath === undefined) return { outcome: 'none' } as const;
  if (!sourceEntry?.isFile()) throw new Error(`模型配置来源不存在或不是普通文件：${source}`);

  const bytes = await readFile(source);
  parseStoredProfiles(bytes.toString('utf8'));
  for (const directory of [dirname(stateRoot), stateRoot]) {
    if (!(await entryAt(directory))) await mkdir(directory, { recursive: true });
    if (!(await lstat(directory)).isDirectory())
      throw new Error(`模型配置目标目录不是普通目录：${directory}`);
  }
  const temporary = join(stateRoot, `${profileFileName}.${randomUUID()}.tmp`);
  const staged = await open(temporary, 'wx', 0o600);
  try {
    try {
      await staged.writeFile(bytes);
      await staged.sync();
    } finally {
      await staged.close();
    }
    if (!(await readFile(temporary)).equals(bytes)) throw new Error('模型配置复制校验失败。');
    try {
      // Publish the complete file without replacing an existing pathname on NTFS.
      await link(temporary, target);
    } catch (error) {
      if (errorCode(error) === 'EEXIST') throw occupied();
      // A removable drive can use a filesystem without hard-link support.
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(errorCode(error) ?? ''))
        throw error;
      try {
        await copyFile(temporary, target, constants.COPYFILE_EXCL);
      } catch (error) {
        if (errorCode(error) === 'EEXIST') throw occupied();
        throw error;
      }
    }
    return { outcome: 'migrated', target } as const;
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
