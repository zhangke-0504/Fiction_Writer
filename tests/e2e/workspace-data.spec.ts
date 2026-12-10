import { modelFixtureRpc } from './model-fixtures';
import { test, expect, _electron as electron, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { migrateWorkspaceData } from '../../electron/workspace-migration';
import { WorkspaceService } from '../../electron/workspace';
import { firstWindowInChinese } from './interface-language';
import type { LibraryView, ModelProfile, RuntimeView, Session, Target } from '../../shared/contracts';

const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);

test('relocated sessions resume in the current library and are removed with their novel', async ({}, info) => {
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
  const legacyMissing = await save({ bookId: 'legacy-deleted-book', cwd: oldBook }, true);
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
      await expect.poll(() => view(legacyMissing)).toBeUndefined();
      await expect(
        access(join(dataRoot, 'state', 'sessions', `${legacyMissing}.jsonl`)),
      ).rejects.toMatchObject({ code: 'ENOENT' });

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
      await access(history);
      await expect(start(active, 'Unavailable in trash')).rejects.toThrow('工作区已不存在');
      await rpc(page, 'book.restore', { bookId });
      expect((await view(active))?.run?.status).toBe('cancelled');
      await rpc(page, 'book.delete', { bookId });
      await rpc(page, 'book.purge', { bookId });
      for (const id of [active, removed]) {
        expect(await view(id)).toBeUndefined();
        await expect(readFile(join(dataRoot, 'state', 'sessions', `${id}.jsonl`))).rejects.toMatchObject(
          {
            code: 'ENOENT',
          },
        );
      }
      expect((await view(absent))?.messages).toHaveLength(1);
      expect((await view(ordinary))?.session.cwd).toBe(ordinaryDir);
      await expect(realpath(current)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await app.close();
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((ok) => server.close(() => ok()));
  }
});

test('startup retries an interrupted novel deletion and reconciles completed records', async ({}, info) => {
  const root = info.outputPath('app');
  const launch = () =>
    electron.launch({
      args: [resolve('.')],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
  const state = join(root, 'state');
  const history = (id: string) => join(state, 'sessions', `${id}.jsonl`);
  const marker = (bookId: string) => join(root, 'library', '.trash', '.pending', `${bookId}.pending`);
  const legacyMarkers = join(state, 'pending-book-deletions');
  const trash = (bookId: string) => join(root, 'library', '.trash', bookId);
  const finished = randomUUID();
  let app = await launch();
  try {
    let page = await app.firstWindow();
    const createBook = (title: string) =>
      rpc<{ id: string }>(page, 'book.create', { title, summary: 'Recovery test.' });
    const { id: bookId } = await createBook('Interrupted novel');
    const { id: other } = await createBook('Other novel');
    const first = await rpc<Session>(page, 'session.create', { bookId });
    const locked = await rpc<Session>(page, 'session.create', { bookId });
    const keep = await rpc<Session>(page, 'session.create', { bookId: other });
    const keptBytes = await readFile(history(keep.id));
    const preference = `fiction-writer.session-model.${bookId}`;
    await page.evaluate((key) => localStorage.setItem(key, '{}'), preference);
    const original = history(locked.id) + '.saved';
    await rename(history(locked.id), original);
    await mkdir(history(locked.id));
    await rpc(page, 'book.delete', { bookId });
    await expect(rpc(page, 'book.purge', { bookId })).rejects.toThrow(/已删除 1 个会话/);
    await access(marker(bookId));
    await unlink(join(trash(bookId), 'book.md'));
    await expect(access(history(first.id))).rejects.toMatchObject({ code: 'ENOENT' });

    await app.close();
    app = await launch();
    page = await firstWindowInChinese(app);
    const library = () => rpc<LibraryView>(page, 'library.list');
    await expect
      .poll(async () => (await library()).diagnosticFeedback?.map((item) => item?.feedback.id))
      .toContain('bookDeleteHistoryUnreadable');
    expect((await library()).books.map(({ id }) => id)).toEqual([other]);
    expect((await library()).trash).toEqual([
      expect.objectContaining({ id: bookId, pendingPurge: true }),
    ]);
    await expect(rpc(page, 'book.restore', { bookId })).rejects.toThrow(/待清理/);
    await page.getByRole('tab', { name: /回收站/ }).click();
    await expect(page.locator('.book-row')).toContainText('待清理');
    await expect(page.getByRole('button', { name: '重试清理' })).toBeVisible();
    await expect(page.getByRole('button', { name: '恢复', exact: true })).toHaveCount(0);
    await page.getByRole('tab', { name: /个人/ }).click();
    await access(marker(bookId));
    await rmdir(history(locked.id));
    await rename(original, history(locked.id));
    await mkdir(legacyMarkers, { recursive: true });
    const legacyMarker = join(legacyMarkers, `${finished}.pending`);
    await writeFile(legacyMarker, '');

    await expect(rpc(page, 'test.crash')).rejects.toThrow(/后台进程已退出/);
    await expect
      .poll(async () => (await library()).completedBookDeletions)
      .toEqual(expect.arrayContaining([bookId, finished]));
    await expect(page.getByRole('button', { name: 'Other novel', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Interrupted novel', exact: true })).toHaveCount(0);
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), preference)).toBeNull();
    for (const file of [
      marker(bookId),
      legacyMarker,
      trash(bookId),
      history(locked.id),
      join(root, 'library', bookId),
    ]) {
      await expect(access(file)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    expect(await readFile(history(keep.id))).toEqual(keptBytes);

    await app.close();
    app = await launch();
    page = await app.firstWindow();
    expect((await library()).books.map(({ id }) => id)).toEqual([other]);
    const snapshot = await rpc<RuntimeView>(page, 'runtime.snapshot');
    expect(snapshot.sessions.map(({ session }) => session.id)).toEqual([keep.id]);
    expect((await library()).completedBookDeletions).toBeUndefined();
  } finally {
    await app.close();
  }
});
