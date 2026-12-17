import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  safeStorage,
  shell,
  utilityProcess,
} from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, UtilityProcess } from 'electron';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import { selectTransfer } from './transfer-dialog.js';
import type { TransferRequest } from '../shared/contracts.js';
import { stat } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  attachmentRevealMethod,
  transferMethods,
  displayThemeMethod,
  type AttachmentRevealArgs,
  type DesktopReply,
  type CloseState,
  type DisplayThemeArgs,
  type InterfaceTheme,
  type Push,
  type RpcResponse,
} from '../shared/rpc.js';
import {
  isDiagnosticMethod,
  type DiagnosticEvent,
  type DiagnosticFields,
} from '../shared/diagnostics.js';
import { DailyDiagnosticWriter } from './diagnostics/daily.js';
import { DiagnosticFailure, classified, elapsed, responseDiagnostic } from './diagnostics/trace.js';
import { feedbackOf } from './feedback.js';
import {
  isProfileMigrationArgument,
  migrateModelProfiles,
  profileMigrationSource,
} from './profile-migration.js';
import {
  isWorkspaceMigrationArgument,
  migrateWorkspaceData,
  workspaceMigrationSource,
} from './workspace-migration.js';
import { prepareWorkspacePaths, resolveWorkspacePaths } from './workspace-paths.js';
import { themeOf, windowMaterials, windowMayShow, windowShowFallbackMs } from './window-theme.js';

const here = dirname(fileURLToPath(import.meta.url));
const isTest = !app.isPackaged && process.env.FW_E2E === '1';
const packagedWindows = app.isPackaged && process.platform === 'win32';
const appArguments = process.argv.slice(app.isPackaged ? 1 : 2);
const migrateData = !isTest && appArguments.some(isWorkspaceMigrationArgument);
const migrateProfiles = !isTest && appArguments.some(isProfileMigrationArgument);
const migrating = migrateData || migrateProfiles;
const testRoot = isTest ? process.env.FW_TEST_ROOT : undefined;
if (isTest && !testRoot) throw new Error('FW_E2E requires FW_TEST_ROOT');
const hiddenTestWindow = !!testRoot && process.env.FW_E2E_SHOW_WINDOW !== '1';
// Some Windows desktops throttle occluded test windows to one frame per second.
// Keep the opt-in local test override away from normal and visible windows.
if (hiddenTestWindow && process.env.FW_E2E_UNTHROTTLED === '1') {
  app.commandLine.appendSwitch('disable-frame-rate-limit');
  app.commandLine.appendSwitch('disable-gpu-vsync');
}
// Only Windows draws the system window controls as an overlay on our own top bar.
const customTitleBar = process.platform === 'win32';
if (testRoot) {
  const chromiumState = join(testRoot, 'electron-user-data');
  mkdirSync(chromiumState, { recursive: true });
  app.setPath('userData', chromiumState);
}
function workspacePaths() {
  return resolveWorkspacePaths({
    appPath: app.getAppPath(),
    executablePath: app.isPackaged ? app.getPath('exe') : undefined,
    packagedWindows,
    userData: app.getPath('userData'),
    testRoot,
  });
}
let node: UtilityProcess | undefined;
let window: BrowserWindow | undefined;
// Window display: the real window waits for its first frame and for the renderer's saved theme.
let firstFrame = false,
  themeReported = false,
  fallbackElapsed = false,
  shown = false;
let showFallback: NodeJS.Timeout | undefined;
let logger: DailyDiagnosticWriter | undefined;
let workerId: string | undefined, rendererId: string | undefined;
let journalSeq = 0;
let previousWorker: { id: string; journalSeq: number } | undefined;
const published = new Map<number, { changeId: string; workspaceRef?: string }>();
let serial = 0;
let quitting = false,
  stopped = false;
const pending = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: Error) => void; timeout: NodeJS.Timeout }
>();
const report = (event: string, fields?: DiagnosticFields) => logger?.accept('main', { event, fields });
function validSender(event: IpcMainEvent | IpcMainInvokeEvent) {
  return event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame;
}
function push(event: Push) {
  if (window && !window.isDestroyed()) window.webContents.send('fw:push', event);
}
function startNode(paths: ReturnType<typeof workspacePaths>) {
  const currentId = randomUUID();
  if (workerId) previousWorker = { id: workerId, journalSeq };
  workerId = currentId;
  journalSeq = 0;
  published.clear();
  const child = utilityProcess.fork(
    join(here, 'worker.js'),
    [
      paths.libraryRoot,
      paths.stateRoot,
      paths.userData,
      isTest ? 'test' : 'production',
      join(app.getAppPath(), 'skills'),
    ],
    { serviceName: 'Fiction Writer Background' },
  );
  child.on('spawn', () => report('worker.spawned', { workerId: currentId, pid: child.pid }));
  child.on(
    'message',
    (
      message:
        | RpcResponse
        | { event: Push }
        | { diagnostic: DiagnosticEvent }
        | { secretTicket: number; cipher: string; requestId?: string },
    ) => {
      if (node !== child || !message || typeof message !== 'object') return;
      if ('diagnostic' in message) {
        const diagnostic = message.diagnostic;
        logger?.accept('worker', {
          ...diagnostic,
          fields: { ...diagnostic.fields, workerId: currentId },
        });
        return;
      }
      if ('secretTicket' in message) {
        void safeStorage.decryptStringAsync(Buffer.from(message.cipher, 'base64')).then(
          (value) => {
            report('credential.finished', {
              requestId: message.requestId,
              operation: 'decrypt',
              outcome: 'ok',
              workerId: currentId,
            });
            if (node === child)
              child.postMessage({ secretTicket: message.secretTicket, key: value.result });
          },
          () => {
            report('credential.finished', {
              requestId: message.requestId,
              operation: 'decrypt',
              outcome: 'failed',
              reason: 'credential_unavailable',
              workerId: currentId,
            });
            if (node === child)
              child.postMessage({
                secretTicket: message.secretTicket,
                error: '无法解密 API Key，请在设置中重新填写',
                feedback: { id: 'credentialReenter' },
              });
          },
        );
        return;
      }
      if ('event' in message) {
        const item = message.event;
        if (typeof item.seq === 'number') {
          journalSeq = item.seq;
          if (item.type === 'book-change' && typeof item.changeId === 'string')
            published.set(item.seq, {
              changeId: item.changeId,
              workspaceRef: typeof item.bookId === 'string' ? item.bookId : undefined,
            });
          while (published.size > 512) published.delete(published.keys().next().value!);
        }
        push({ ...item, workerId: currentId });
        return;
      }
      const current = pending.get(message.id);
      if (!current) return;
      clearTimeout(current.timeout);
      pending.delete(message.id);
      if ('error' in message)
        current.reject(
          new DiagnosticFailure(message.reason ?? 'unknown', message.error, {
            feedback: message.feedback,
          }),
        );
      else current.resolve(message.result);
    },
  );
  child.on('exit', (code) => {
    if (node !== child) return;
    report('worker.exited', {
      workerId: currentId,
      code,
      expected: quitting,
      pending: pending.size,
      reason: quitting ? 'application_exit' : 'backend_exit',
    });
    node = undefined;
    for (const current of pending.values()) {
      clearTimeout(current.timeout);
      current.reject(
        new DiagnosticFailure('backend_exit', '后台进程已退出', { feedback: { id: 'backendExited' } }),
      );
    }
    pending.clear();
    if (!quitting) {
      report('worker.restarting', { workerId: currentId, reason: 'backend_exit' });
      node = startNode(paths);
      push({ type: 'backend-reset', workerId });
    }
  });
  return child;
}
function request(method: string, args: unknown, requestId?: string) {
  return new Promise<unknown>((resolve, reject) => {
    const id = ++serial;
    if (!node) {
      reject(
        new DiagnosticFailure('unavailable', '后台不可用', { feedback: { id: 'backendUnavailable' } }),
      );
      return;
    }
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new DiagnosticFailure('timeout', '后台请求超时', { feedback: { id: 'backendTimeout' } }));
    }, 90_000);
    pending.set(id, { resolve, reject, timeout });
    try {
      node.postMessage({ id, method, args, requestId });
    } catch (error) {
      clearTimeout(timeout);
      pending.delete(id);
      reject(error);
    }
  });
}
// The saved theme lives in the renderer; until it reports, guess the material from the system appearance.
function initialTheme(): InterfaceTheme {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}
function showWhenReady(win: BrowserWindow) {
  if (shown || hiddenTestWindow || win.isDestroyed()) return;
  if (!windowMayShow({ firstFrame, themeReported, fallbackElapsed })) return;
  shown = true;
  clearTimeout(showFallback);
  showFallback = undefined;
  win.show();
}
function applyWindowTheme(win: BrowserWindow, theme: InterfaceTheme) {
  nativeTheme.themeSource = theme;
  const material = windowMaterials[theme];
  win.setBackgroundColor(material.backgroundColor);
  if (customTitleBar) win.setTitleBarOverlay(material.overlay);
  themeReported = true;
  showWhenReady(win);
}
// Keep the worker available until the renderer has verified all outstanding saves.
let closeLanguage: string | undefined,
  closeId: string | undefined,
  closeDeadline: NodeJS.Timeout | undefined;
function resetClose() {
  clearTimeout(closeDeadline);
  closeId = undefined;
  closeLanguage = undefined;
}
function prepareClose() {
  const win = window;
  if (!win || win.isDestroyed() || !closeLanguage || quitting || stopped) return false;
  if (closeId) return true;
  const id = randomUUID();
  closeId = id;
  win.webContents.send('fw:prepare-close', id);
  closeDeadline = setTimeout(async () => {
    if (closeId !== id || win.isDestroyed()) return;
    const zh = closeLanguage === 'zh-CN';
    const choice = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: zh ? ['返回', '放弃未保存的修改并退出'] : ['Go back', 'Discard unsaved changes and quit'],
      defaultId: 0,
      cancelId: 0,
      message: zh
        ? '编辑器未响应，修改可能尚未保存。'
        : 'The editor is not responding. Changes may not be saved.',
    });
    if (closeId !== id) return;
    closeId = undefined;
    if (choice.response === 1) {
      resetClose();
      app.quit();
    }
  }, 15000);
  return true;
}
function createWindow() {
  const material = windowMaterials[initialTheme()];
  const win = new BrowserWindow({
    width: 1320,
    height: 900,
    minWidth: 760,
    minHeight: 540,
    // Every window starts hidden; showWhenReady reveals it once its first frame and theme are ready.
    show: false,
    autoHideMenuBar: true,
    icon:
      process.platform === 'win32'
        ? join(app.getAppPath(), 'electron', 'assets', 'fiction-writer.ico')
        : undefined,
    backgroundColor: material.backgroundColor,
    ...(customTitleBar && {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { ...material.overlay },
    }),
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // Playwright still drives the actual renderer while the test window is hidden.
      backgroundThrottling: !hiddenTestWindow,
    },
  });
  rendererId = undefined;
  firstFrame = themeReported = fallbackElapsed = false;
  shown = false;
  clearTimeout(showFallback);
  showFallback = undefined;
  // Measured from creation: a renderer that never reports its theme, or never loads, still gets a
  // visible window.
  showFallback = setTimeout(() => {
    fallbackElapsed = true;
    showWhenReady(win);
  }, windowShowFallbackMs);
  win.once('ready-to-show', () => {
    firstFrame = true;
    showWhenReady(win);
  });
  const startRenderer = () => {
    rendererId = randomUUID();
    report('window.started', { rendererId });
  };
  let loadFailed = false;
  const reportLoad = (code?: number, reason = 'load_failed') => {
    if (loadFailed) return;
    loadFailed = true;
    if (!rendererId) startRenderer();
    report('window.load_failed', { rendererId, code, reason });
  };
  win.webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) {
      resetClose();
      startRenderer();
      loadFailed = false;
    }
  });
  win.webContents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
    if (mainFrame && code !== -3) reportLoad(code);
  });
  win.webContents.on('preload-error', () => reportLoad(undefined, 'preload_error'));
  win.webContents.on('render-process-gone', (_event, details) =>
    report('window.renderer_gone', { rendererId, code: details.exitCode, reason: details.reason }),
  );
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('focus', () => push({ type: 'focus' }));
  win.on('close', (event) => {
    if (prepareClose()) event.preventDefault();
  });
  win.webContents.on('render-process-gone', resetClose);
  win.on('closed', () => {
    resetClose();
    if (window === win) {
      report('window.closed', { rendererId });
      window = undefined;
    }
  });
  window = win;
  const page = testRoot && process.env.FW_E2E_FAIL_LOAD === '1' ? 'missing-fixture.html' : 'index.html';
  void win.loadFile(join(here, '../../dist', page)).catch(() => reportLoad());
}
async function invoke(method: string, args: unknown, requestId?: string) {
  if (method === transferMethods.start) {
    if (closeId || quitting) return { problem: 'busy' };
    return selectTransfer(
      window,
      dialog,
      args as TransferRequest,
      (name, data) => {
        if (closeId || quitting) return Promise.resolve({ problem: 'busy' });
        return request(name, data, requestId);
      },
      closeLanguage === 'zh-CN',
    );
  }
  if (method === 'picker.directory' || method === 'picker.files') {
    if (!window) return [];
    return dialog
      .showOpenDialog(window, {
        properties: method === 'picker.directory' ? ['openDirectory'] : ['openFile', 'multiSelections'],
      })
      .then((result) => (result.canceled ? [] : result.filePaths));
  }
  if (method === 'shutdown' || method.startsWith('internal.'))
    throw new DiagnosticFailure('invalid_request', '无效请求', { feedback: { id: 'requestInvalid' } });
  if (method === displayThemeMethod) {
    const theme = themeOf((args as DisplayThemeArgs | undefined)?.theme);
    if (!theme)
      throw new DiagnosticFailure('invalid_request', '无效请求', { feedback: { id: 'requestInvalid' } });
    if (window && !window.isDestroyed()) applyWindowTheme(window, theme);
    return;
  }
  if (method === attachmentRevealMethod) {
    const { sessionId, attachmentId } = (args ?? {}) as Partial<AttachmentRevealArgs>;
    const path =
      typeof sessionId === 'string' && typeof attachmentId === 'string'
        ? await request('internal.attachmentPath', { sessionId, attachmentId })
        : undefined;
    if (
      typeof path !== 'string' ||
      !isAbsolute(path) ||
      !(await stat(path).catch(() => undefined))?.isFile()
    )
      throw new DiagnosticFailure('unavailable', '原附件路径不可用', {
        feedback: { id: 'attachmentUnavailable' },
      });
    shell.showItemInFolder(path);
    return;
  }
  if (method === 'book.openDirectory') {
    const path = await request('internal.bookDirectory', args).catch(() => undefined);
    if (typeof path !== 'string')
      throw new DiagnosticFailure('unavailable', '作品目录不可用', {
        feedback: { id: 'bookDirectoryUnavailable' },
      });
    const opened = await shell.openPath(path).then(
      (error) => !error,
      () => false,
    );
    if (!opened)
      throw new DiagnosticFailure('unavailable', '无法打开作品目录', {
        feedback: { id: 'bookDirectoryOpenFailed' },
      });
    return;
  }
  if (method === 'profiles.delete' || method === 'profiles.activate') {
    const { id } = (args ?? {}) as { id?: unknown };
    if (typeof id !== 'string' || !id)
      throw new DiagnosticFailure('invalid_request', '无效请求', { feedback: { id: 'requestInvalid' } });
    return request(method, { id }, requestId);
  }
  if (method === 'profiles.save' || method === 'profiles.check' || method === 'profiles.discover') {
    const check = args as { model?: unknown; draft?: unknown; profileId?: unknown } | undefined;
    if (method === 'profiles.check' && check?.profileId !== undefined) {
      if (
        typeof check.profileId !== 'string' ||
        !check.profileId ||
        check.draft !== undefined ||
        check.model !== undefined
      )
        throw new DiagnosticFailure('invalid_request', '无效请求', {
          feedback: { id: 'requestInvalid' },
        });
      return request(method, { profileId: check.profileId }, requestId);
    }
    if (method === 'profiles.check' && check?.draft === undefined)
      return request(method, { model: check?.model }, requestId);
    const input = method === 'profiles.check' ? check?.draft : args;
    if (!input || typeof input !== 'object')
      throw new DiagnosticFailure('invalid_request', '无效请求', { feedback: { id: 'requestInvalid' } });
    const {
      id,
      name,
      model,
      baseUrl,
      protocol,
      providerId,
      providerGroupId,
      apiKey,
      vendorId,
      draftId,
    } = input as Record<string, unknown>;
    if (apiKey !== undefined && typeof apiKey !== 'string')
      throw new DiagnosticFailure('invalid_request', '无效请求', { feedback: { id: 'requestInvalid' } });
    const key = apiKey?.trim();
    let cipher: string | undefined;
    if (key) {
      if (key.length > 8192 || /[\r\n]/.test(key))
        throw new DiagnosticFailure('input_validation', 'API Key 格式无效', {
          feedback: { id: 'credentialInvalid' },
        });
      try {
        if (
          !(await safeStorage.isAsyncEncryptionAvailable()) ||
          (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
        )
          throw new DiagnosticFailure('credential_unavailable', '当前系统安全存储不可用', {
            feedback: { id: 'credentialStorageUnavailable' },
          });
        cipher = (await safeStorage.encryptStringAsync(key)).toString('base64');
        report('credential.finished', { requestId, operation: 'encrypt', outcome: 'ok' });
      } catch (error) {
        report('credential.finished', {
          requestId,
          operation: 'encrypt',
          outcome: 'failed',
          reason: 'credential_unavailable',
        });
        if (error instanceof DiagnosticFailure) throw error;
        throw new DiagnosticFailure('credential_unavailable', '无法加密 API Key', {
          feedback: { id: 'credentialEncryptionFailed' },
        });
      }
    }
    const profile = {
      id,
      name,
      model,
      baseUrl,
      protocol,
      providerId,
      providerGroupId,
      vendorId,
      cipher,
      ...(typeof draftId === 'string' && draftId.length <= 100 && { draftId }),
    };
    if (method === 'profiles.check') return request(method, { draft: profile }, requestId);
    if (method === 'profiles.discover') return request(method, profile, requestId);
    const models = 'models' in input ? input.models : undefined;
    const directoryToken = 'directoryToken' in input ? input.directoryToken : undefined;
    return request(method, { ...profile, models, directoryToken }, requestId);
  }
  if (method === 'runtime.snapshot') {
    const selectedWorker = workerId;
    const snapshot = await request(method, args, requestId);
    return { ...(snapshot as object), workerId: selectedWorker };
  }
  return request(method, args, requestId);
}
function finishMigration(message: string, code: 0 | 1) {
  if (code) console.error(message);
  else console.log(message);
  // The installed GUI executable does not necessarily have an attached console.
  if (packagedWindows) {
    if (code) dialog.showErrorBox('Fiction Writer', message);
    else dialog.showMessageBoxSync({ type: 'info', title: 'Fiction Writer', message });
  }
  app.exit(code);
}
if (!testRoot && !app.requestSingleInstanceLock()) {
  if (migrating) finishMigration('迁移前请关闭正在运行的 Fiction Writer。', 1);
  else app.quit();
} else if (migrating) {
  void app.whenReady().then(async () => {
    try {
      if (migrateData && migrateProfiles) throw new Error('书库和模型配置需要分开迁入。');
      const paths = workspacePaths();
      if (migrateProfiles) {
        const result = await migrateModelProfiles({
          userData: paths.userData,
          stateRoot: paths.stateRoot,
          sourcePath: profileMigrationSource(appArguments),
        });
        finishMigration(
          result.outcome === 'none'
            ? '没有可迁入的旧模型配置。'
            : `模型配置已校验并迁入：${result.target}`,
          0,
        );
        return;
      }
      const sourceDataRoot = workspaceMigrationSource(appArguments, packagedWindows);
      const result = await migrateWorkspaceData({
        documents: app.getPath('documents'),
        userData: paths.userData,
        dataRoot: paths.dataRoot,
        sourceDataRoot,
      });
      if (result.outcome === 'none') finishMigration('没有可迁移的旧数据。', 0);
      else {
        const lines = [
          ...(result.missingLibrary ? ['旧书库目录不存在。'] : []),
          ...(result.missingSessions ? ['旧会话目录不存在。'] : []),
          `已校验并迁移 ${result.libraryFiles} 个书库文件和 ${result.sessionFiles} 个会话文件到 ${paths.dataRoot}`,
        ];
        finishMigration(lines.join('\n'), 0);
      }
    } catch (error) {
      finishMigration(`迁移失败：${(error as Error).message}`, 1);
    }
  });
} else {
  app.on('second-instance', () => {
    if (window && !hiddenTestWindow) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app.whenReady().then(async () => {
    let paths: ReturnType<typeof workspacePaths>;
    try {
      paths = workspacePaths();
      await prepareWorkspacePaths(paths);
    } catch (error) {
      const message = (error as Error).message;
      if (hiddenTestWindow) console.error(message);
      else dialog.showErrorBox('Fiction Writer', message);
      app.exit(1);
      return;
    }
    logger = new DailyDiagnosticWriter(join(paths.stateRoot, 'logs'));
    report('app.started', { version: app.getVersion(), pid: process.pid });
    process.on('uncaughtExceptionMonitor', () => {
      report('app.fatal', { reason: 'exception' });
    });
    ipcMain.on('fw:close-state', (event, state: CloseState) => {
      if (!validSender(event) || !state) return;
      if (state.state === 'ready') {
        closeLanguage = state.language;
        return;
      }
      if (!closeId || state.id !== closeId) return;
      clearTimeout(closeDeadline);
      if (state.state === 'prompt') return;
      closeId = undefined;
      if (state.state === 'proceed') {
        // Editing must not resume between the last verified draft and worker shutdown.
        window?.hide();
        resetClose();
        app.quit();
      }
    });
    ipcMain.on('fw:diagnostic', (event, input: unknown) => {
      if (!validSender(event) || !input || typeof input !== 'object') return;
      const { event: name, fields } = input as DiagnosticEvent;
      let visibleSeq = journalSeq;
      if (fields?.workerId !== undefined && fields.workerId !== workerId) {
        // A read superseded by a backend restart still has an outcome in the previous epoch.
        if (!previousWorker || fields.workerId !== previousWorker.id || name !== 'ui.reload.finished')
          return;
        visibleSeq = previousWorker.journalSeq;
      }
      if (typeof fields?.journalSeq === 'number' && fields.journalSeq > visibleSeq) return;
      if (name === 'ui.book_change_received') {
        const seq = fields?.journalSeq;
        if (
          typeof seq !== 'number' ||
          !Number.isSafeInteger(seq) ||
          seq < 1 ||
          fields?.workerId !== workerId
        )
          return;
        const sent = published.get(seq);
        if (!sent || fields?.changeId !== sent.changeId || fields?.workspaceRef !== sent.workspaceRef)
          return;
      }
      logger?.accept('renderer', input, true, rendererId);
    });
    ipcMain.handle('fw:request', async (event, method: string, args: unknown): Promise<DesktopReply> => {
      if (!validSender(event) || typeof method !== 'string')
        return { error: '无效请求', feedback: { id: 'requestInvalid' } };
      const tracked = isDiagnosticMethod(method),
        requestId = tracked ? randomUUID() : undefined;
      const t0 = performance.now(),
        fields = { requestId, method, rendererId };
      if (tracked) {
        logger?.accept('renderer', { event: 'ui.operation.started', fields });
        report('ipc.started', fields);
      }
      let outcome = 'ok',
        reason: string | undefined;
      let responseFields: DiagnosticFields = {};
      try {
        const result = await invoke(method, args, requestId);
        if (tracked) responseFields = responseDiagnostic(method, result);
        return { result };
      } catch (error) {
        reason = classified(error);
        outcome = reason === 'timeout' ? 'timeout' : 'failed';
        const feedback = error instanceof Error ? feedbackOf(error) : ({ id: 'backendFailed' } as const);
        return {
          error: error instanceof Error ? error.message : '后台请求失败',
          requestId,
          ...(feedback && { feedback }),
        };
      } finally {
        if (tracked) {
          const end = { ...fields, outcome, reason, ...responseFields, elapsedMs: elapsed(t0) };
          report('ipc.finished', end);
          logger?.accept('renderer', { event: 'ui.operation.finished', fields: end });
        }
      }
    });
    node = startNode(paths);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (stopped || !logger) return;
    event.preventDefault();
    if (quitting || prepareClose()) return;
    quitting = true;
    report('app.stopping', { reason: 'application_exit' });
    if (window) report('window.closing', { rendererId, reason: 'application_exit' });
    const deadline = new Promise<'timeout'>((resolve) =>
      setTimeout(() => resolve('timeout'), 9000).unref(),
    );
    void Promise.race([
      node
        ? request('shutdown', undefined, randomUUID())
            .then(() => 'ok')
            .catch(() => 'failed')
        : Promise.resolve('ok'),
      deadline,
    ])
      .then(async (outcome) => {
        const child = node;
        if (child) {
          const exiting = new Promise<void>((resolve) => child.once('exit', () => resolve()));
          child.kill();
          await Promise.race([
            exiting,
            new Promise<void>((resolve) => setTimeout(resolve, 200).unref()),
          ]);
        }
        report('app.stopped', { outcome, reason: 'application_exit' });
        await logger?.close();
      })
      .finally(() => {
        stopped = true;
        app.quit();
      });
  });
}
