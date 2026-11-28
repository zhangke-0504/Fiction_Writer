import { mkdir, mkdtemp, rmdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export function resolveWorkspacePaths({
  appPath,
  executablePath,
  userData,
  testRoot,
}: {
  appPath: string;
  executablePath?: string;
  userData: string;
  testRoot?: string;
}) {
  const appRoot = executablePath ? dirname(executablePath) : appPath;
  const dataRoot = testRoot ? resolve(testRoot) : join(appRoot, 'data');
  const stateRoot = join(dataRoot, 'state');
  return {
    dataRoot,
    libraryRoot: join(dataRoot, 'library'),
    stateRoot,
    profileRoot: testRoot ? stateRoot : userData,
  };
}

export async function prepareWorkspacePaths(paths: ReturnType<typeof resolveWorkspacePaths>) {
  for (const directory of [paths.libraryRoot, join(paths.stateRoot, 'sessions')]) {
    try {
      await mkdir(directory, { recursive: true });
      // Creating an entry checks write permission even for an existing directory on Windows.
      await rmdir(await mkdtemp(join(directory, '.write-test-')));
    } catch (error) {
      throw new Error(`无法写入数据目录 ${directory}\n${(error as Error).message}`, { cause: error });
    }
  }
}
