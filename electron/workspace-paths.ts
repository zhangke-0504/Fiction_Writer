import { mkdir, mkdtemp, rmdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path';

export function isFullyQualifiedPath(path: string) {
  // Windows accepts a single leading slash as absolute, even though it still depends on the drive.
  return isAbsolute(path) && (process.platform !== 'win32' || parse(path).root.length > 1);
}

function packagedDataRoot(executablePath: string | undefined) {
  const programDirectory = executablePath ? dirname(executablePath) : '';
  if (
    !executablePath ||
    !isFullyQualifiedPath(executablePath) ||
    basename(programDirectory).toLowerCase() !== 'app'
  )
    throw new Error(
      '无法解析安装数据目录：请从安装根目录的 app 文件夹启动 Fiction Writer。\n' +
        (executablePath ?? ''),
    );
  return join(dirname(programDirectory), 'data');
}

export function resolveWorkspacePaths({
  appPath,
  executablePath,
  packagedWindows,
  userData,
  testRoot,
}: {
  appPath: string;
  executablePath?: string;
  packagedWindows?: boolean;
  userData: string;
  testRoot?: string;
}) {
  const appRoot = executablePath ? dirname(executablePath) : appPath;
  const dataRoot = testRoot
    ? resolve(testRoot)
    : packagedWindows
      ? packagedDataRoot(executablePath)
      : join(appRoot, 'data');
  const stateRoot = join(dataRoot, 'state');
  return {
    dataRoot,
    libraryRoot: join(dataRoot, 'library'),
    stateRoot,
    userData,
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
