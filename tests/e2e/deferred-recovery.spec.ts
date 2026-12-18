import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RuntimeView } from '../../shared/contracts';

const stats = (page: Page, release?: string) =>
  page.evaluate(
    (release) => window.fw.request<Record<string, number>>('test.readProbe', { release }),
    release,
  );

async function launch(root: string) {
  for (const bookId of ['current', 'deleting']) {
    const folder = join(root, 'library', bookId);
    await mkdir(join(folder, 'chapters'), { recursive: true });
    await writeFile(join(folder, 'book.md'), '---\ntitle: ' + bookId + '\n---\n简介');
    await writeFile(join(folder, 'outline.md'), '');
    await writeFile(join(folder, 'chapters', 'one.md'), '---\ntitle: 第一章\norder: 1\n---\n初稿');
  }
  const marker = join(root, 'state', 'pending-book-deletions');
  await mkdir(marker, { recursive: true });
  await writeFile(join(marker, 'deleting.pending'), '');
  const history = join(root, 'state', 'sessions');
  await mkdir(history, { recursive: true });
  const session = {
    id: randomUUID(),
    cwd: '.',
    bookId: 'current',
    label: '旧标题',
    updated: '2026-01-01T00:00:00Z',
  };
  const record = {
    session,
    line: { role: 'user', text: '恢复标题' },
    run: { id: randomUUID(), status: 'running' },
  };
  await writeFile(join(history, session.id + '.jsonl'), JSON.stringify(record) + '\n{"session":');
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_E2E: '1',
      FW_TEST_ROOT: root,
      FW_E2E_SHOW_WINDOW: '0',
      FW_E2E_READ_PROBE: '1',
      FW_E2E_HOLD_HISTORY: '1',
    },
  });
  return app;
}

test('open and edit before history recovery, then verify the queued save and interrupted Run', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await launch(root);
  const page = await app.firstWindow();
  try {
    await expect(page.locator('button.book-title:enabled')).toHaveText('current');
    expect((await stats(page))['paused:history']).toBe(1);
    await access(join(root, 'library', 'deleting', 'book.md'));
    const cursor = await page.evaluate(() =>
      window.fw.request<RuntimeView>('runtime.snapshot', { bookId: null }),
    );
    expect(cursor.sessions).toEqual([]);
    await page.locator('button.book-title').click();
    await page.locator('.chapter-row button').first().click();
    const body = page.locator('.cm-content');
    await expect(body).toHaveText('初稿');
    await body.fill('恢复期间的输入');
    await body.press('Control+s');
    await expect.poll(async () => (await stats(page))['ipc:book.doc.write'] ?? 0).toBe(1);
    const path = join(root, 'library', 'current', 'chapters', 'one.md');
    expect(await readFile(path, 'utf8')).toContain('初稿');
    await stats(page, 'history');
    await expect.poll(() => readFile(path, 'utf8')).toContain('恢复期间的输入');
    await expect(body).toHaveText('恢复期间的输入');
    const view = await page.evaluate(() =>
      window.fw.request<RuntimeView>('runtime.snapshot', { bookId: 'current' }),
    );
    expect(view.sessions).toHaveLength(1);
    expect(view.sessions[0]).toMatchObject({
      session: { label: '恢复标题' },
      run: { status: 'interrupted' },
    });
    await expect
      .poll(async () =>
        access(join(root, 'library', 'deleting')).then(
          () => false,
          () => true,
        ),
      )
      .toBe(true);
  } finally {
    await stats(page, 'history').catch(() => {});
    await app.close();
  }
});

test('exit while history recovery is paused leaves unstarted deletion for the next launch', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await launch(root);
  try {
    const page = await app.firstWindow();
    await expect(page.locator('button.book-title')).toHaveText('current');
    expect((await stats(page))['paused:history']).toBe(1);
  } finally {
    await app.close();
  }
  await access(join(root, 'state', 'pending-book-deletions', 'deleting.pending'));
  await access(join(root, 'library', 'deleting', 'book.md'));
});

test('compare library availability with 100 long conversations', async ({}, info) => {
  test.skip(process.env.FW_RECOVERY_PERF !== '1', 'Opt-in cold starts');
  test.setTimeout(240_000);
  const root = info.outputPath('startup');
  const book = join(root, 'library', 'book');
  const history = join(root, 'state', 'sessions');
  await mkdir(book, { recursive: true });
  await mkdir(history, { recursive: true });
  await writeFile(join(book, 'book.md'), '---\ntitle: 作品\n---\n简介');
  await writeFile(join(book, 'outline.md'), '');
  for (let i = 0; i < 100; i++) {
    const session = {
      id: randomUUID(),
      label: '合成历史',
      bookId: 'book',
      cwd: '.',
      updated: '2026-01-01T00:00:00Z',
    };
    const contents = Array.from({ length: 1000 }, (_, index) =>
      JSON.stringify({
        session,
        line: { role: index % 2 ? 'assistant' : 'user', text: '正文'.repeat(64) },
      }),
    ).join('\n');
    await writeFile(join(history, session.id + '.jsonl'), contents);
  }
  const samples = [];
  for (let i = 0; i < 31; i++) {
    const app = await electron.launch({
      args: ['.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_TEST_ROOT: root,
        FW_E2E_SHOW_WINDOW: '0',
        FW_E2E_READ_PROBE: '1',
      },
    });
    try {
      const page = await app.firstWindow();
      await expect(page.locator('button.book-title:enabled')).toHaveText('作品');
      await page.waitForFunction(() => window.fwReadMetrics().times.libraryReady !== undefined);
      const first = await page.evaluate(() => window.fwReadMetrics().times.libraryReady);
      await page.evaluate(() => window.fw.request('ping'));
      const measured = await stats(page);
      samples.push({
        first,
        phases: Object.fromEntries(
          Object.entries(measured).filter(
            ([key]) => key.startsWith('ms:startup') || key.startsWith('startup:'),
          ),
        ),
      });
    } finally {
      await app.close();
    }
  }
  console.log('startup-results ' + JSON.stringify(samples));
});
