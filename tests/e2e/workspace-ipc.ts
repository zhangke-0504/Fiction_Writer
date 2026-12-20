import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { DesktopReply } from '../../shared/rpc';

type WorkspaceGate = {
  method: string;
  bookId?: string;
  docId?: string;
  runtimeScope?: 'panel' | 'book';
  phase?: 'before' | 'after';
  beforeReply?: DesktopReply;
};

type WorkspacePause = { reached: boolean; reply?: DesktopReply; release: () => void };
type MainWithPauses = typeof globalThis & { workspacePauses?: Map<string, WorkspacePause> };

export async function holdWorkspaceReply(app: ElectronApplication, rule: WorkspaceGate) {
  const key = randomUUID();
  await app.evaluate(
    ({ ipcMain }, { key, rule }) => {
      type RequestArgs = { bookId?: string; doc?: { id: string }; scope?: string };
      type Handler = (
        event: Electron.IpcMainInvokeEvent,
        method: string,
        args?: RequestArgs,
      ) => Promise<DesktopReply>;
      const channel = 'fw:request';
      const original = (
        ipcMain as typeof ipcMain & { _invokeHandlers: Map<string, Handler> }
      )._invokeHandlers.get(channel)!;
      const { promise, resolve } = Promise.withResolvers<void>();
      const pause: WorkspacePause = { reached: false, release: resolve };
      ((globalThis as MainWithPauses).workspacePauses ??= new Map()).set(key, pause);

      let matched = false;
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (event, method, args?: RequestArgs) => {
        if (
          matched ||
          method !== rule.method ||
          args?.bookId !== rule.bookId ||
          (rule.runtimeScope !== undefined && args.scope !== rule.runtimeScope) ||
          (rule.docId !== undefined && args.doc?.id !== rule.docId)
        )
          return original(event, method, args);
        matched = true;
        if (rule.phase === 'before') {
          pause.reached = true;
          await promise;
          return rule.beforeReply ?? original(event, method, args);
        }
        pause.reply = await original(event, method, args);
        pause.reached = true;
        await promise;
        return pause.reply;
      });
    },
    { key, rule },
  );

  const state = () =>
    app.evaluate((_, key) => {
      const { reached, reply } = (globalThis as MainWithPauses).workspacePauses!.get(key)!;
      return { reached, reply };
    }, key);

  return {
    async wait<T = unknown>() {
      await expect.poll(async () => (await state()).reached).toBe(true);
      const { reply } = await state();
      if (reply && 'error' in reply) throw new Error(reply.error);
      return reply?.result as T | undefined;
    },
    release: () =>
      app.evaluate((_, key) => (globalThis as MainWithPauses).workspacePauses!.get(key)!.release(), key),
  };
}

/** These scenarios explicitly exercise keeping a draft off disk across navigation. */
export async function manualSaves(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('checkbox', { name: '自动保存', exact: true }).uncheck();
  await page.getByRole('button', { name: '书库', exact: true }).click();
}
