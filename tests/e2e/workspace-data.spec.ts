import { test, expect, _electron as electron, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { migrateWorkspaceData } from '../../electron/workspace-migration';
import { WorkspaceService } from '../../electron/workspace';
import type { ModelProfile, RuntimeView, Session, Target } from '../../shared/contracts';

const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);

test('relocated sessions resume in the current library and retain unavailable history', async ({}, info) => {
  const documents = info.outputPath('old-documents');
  const userData = info.outputPath('old-profile');
  const dataRoot = info.outputPath('app-data');
  const legacy = new WorkspaceService({ libraryRoot: join(documents, 'Fiction_Writer', 'library') });
  await legacy.init();
  const { id: bookId } = await legacy.createBook({ title: 'Relocated novel', summary: 'Test fixture.' });
  const oldBook = await legacy.checkedRoot(bookId);
  const ordinaryDir = await realpath(documents);
  const sessionsRoot = join(userData, 'sessions');
  await mkdir(sessionsRoot, { recursive: true });

  async function save(target: Target, missing?: boolean) {
    const session: Session = {
      ...target,
      id: randomUUID(),
      label: 'Old session',
      updated: new Date().toISOString(),
      missing,
    };
    const entry = {
      session,
      line: { role: 'user', text: 'Earlier discussion' },
      run: { id: randomUUID(), status: 'running' },
    };
    await writeFile(join(sessionsRoot, `${session.id}.jsonl`), `${JSON.stringify(entry)}\n`);
    return session.id;
  }

  const active = await save({ bookId, cwd: oldBook });
  const ordinary = await save({ cwd: ordinaryDir });
  const absent = await save({ bookId: 'absent-book', cwd: oldBook });
  const removed = await save({ bookId, cwd: oldBook }, true);
  await migrateWorkspaceData({ documents, userData, dataRoot });
  const history = join(dataRoot, 'state', 'sessions', `${active}.jsonl`);
  const original = await readFile(join(sessionsRoot, `${active}.jsonl`));
  const current = await realpath(join(dataRoot, 'library', bookId));

  let holding = false;
  const server = createServer(async (request, response) => {
    if (request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    if (body.includes('Hold before deletion')) {
      holding = true;
      response.flushHeaders();
      return;
    }
    const event = { choices: [{ index: 0, delta: { content: 'Reply' }, finish_reason: 'stop' }] };
    response.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as AddressInfo).port;
  try {
    const app = await electron.launch({
      args: [resolve('.')],
      cwd: info.outputDir,
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: dataRoot, FW_E2E_SHOW_WINDOW: '0' },
    });
    try {
      const page = await app.firstWindow();
      const view = async (id: string) =>
        (await rpc<RuntimeView>(page, 'runtime.snapshot')).sessions.find(
          ({ session }) => session.id === id,
        );
      const profile = await rpc<ModelProfile>(page, 'profiles.save', {
        name: 'Migration fixture',
        model: 'fixture',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        protocol: 'chat',
        apiKey: 'fixture-key',
      });
      expect(await readFile(history)).toEqual(original);
      const restored = await view(active);
      expect(restored?.session.cwd).toBe(current);
      expect(restored?.messages).toEqual([{ role: 'user', text: 'Earlier discussion' }]);
      expect(restored?.run?.status).toBe('interrupted');
      expect((await view(ordinary))?.session.cwd).toBe(ordinaryDir);
      expect((await view(removed))?.session.missing).toBe(true);

      const start = (id: string, prompt: string) =>
        rpc(page, 'session.start', { id, prompt, profileId: profile.id });
      for (const id of [absent, removed]) {
        expect((await view(id))?.messages).toHaveLength(1);
        await expect(start(id, 'Unavailable')).rejects.toThrow('工作区已不存在');
      }
      await start(active, 'Continue while old directory exists');
      await expect.poll(async () => (await view(active))?.run?.status).toBe('completed');
      await rename(oldBook, join(documents, 'old-book-backup'));
      await start(active, 'Continue after moving old directory');
      await expect.poll(async () => (await view(active))?.run?.status).toBe('completed');
      expect((await view(active))?.messages.filter((line) => line.text === 'Reply')).toHaveLength(2);

      await start(active, 'Hold before deletion');
      await expect.poll(() => holding).toBe(true);
      await rpc(page, 'book.delete', { bookId });
      expect((await view(active))?.run?.status).toBe('cancelled');
      expect((await view(active))?.session.missing).toBe(true);
      await expect(realpath(current)).rejects.toThrow();
    } finally {
      await app.close();
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((ok) => server.close(() => ok()));
  }
});
