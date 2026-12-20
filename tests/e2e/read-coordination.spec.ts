import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initializeHistory } from '../../electron/library-history';
import type { Push } from '../../shared/rpc';

type Counts = Record<string, number>;
const stats = (page: Page, args?: { hold?: string; release?: string; suppressWatch?: boolean }) =>
  page.evaluate((args) => window.fw.request<Counts>('test.readProbe', args), args);

const signal = (app: ElectronApplication, ...events: Push[]) =>
  app.evaluate(({ BrowserWindow }, events) => {
    const target = BrowserWindow.getAllWindows()[0].webContents;
    for (const event of events) target.send('fw:push', event);
  }, events);

const count = (page: Page, key: string) =>
  expect.poll(async () => (await stats(page))[key] ?? 0, { timeout: 15000 });
const book = (page: Page) => page.locator('button.book-title');
const chapter = (n: number) => '---\ntitle: 测试章' + n + '\norder: ' + n + '\n---\n正文' + n;
const createdAt = '2024-01-01T00:00:00.000Z';

async function launch(root: string, hold = false) {
  const dir = join(root, 'library', 'fixture');
  const chapters = join(dir, 'chapters');
  await mkdir(chapters, { recursive: true });
  await writeFile(join(dir, 'book.md'), '---\ntitle: 测试书\nauthor: 测试作者\n---\n简介');
  await writeFile(join(dir, 'outline.md'), '');
  for (let i = 1; i <= 30; i++) await writeFile(join(chapters, i + '.md'), chapter(i));
  await initializeHistory(dir, createdAt);
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_E2E: '1',
      FW_TEST_ROOT: root,
      FW_E2E_SHOW_WINDOW: '0',
      FW_E2E_READ_PROBE: '1',
      FW_E2E_HOLD_READY: '1',
    },
  });
  // Isolate each trigger. Opening a Windows library can itself produce a delayed
  // filesystem notice, so enable the watcher only for the explicit external edit.
  const page = await app.firstWindow();
  await stats(page, { suppressWatch: true, release: hold ? undefined : 'ready' });
  return { app, dir, chapters };
}

test('load, focus and a weaker refresh before initialization execute one physical library scan', async ({}, info) => {
  const { app } = await launch(info.outputPath('app'), true);
  try {
    const page = await app.firstWindow();
    await count(page, 'paused:ready').toBe(1);
    await count(page, 'ipc:library.list').toBe(1);
    await signal(app, { type: 'focus' }, { type: 'profiles-change' });
    await count(page, 'extended').toBeGreaterThan(0);
    const before = await stats(page, { release: 'ready' });
    expect(before.library ?? 0).toBe(0);
    await expect(book(page)).toHaveText('测试书');
    await count(page, 'checks').toBe(1);
    expect(await stats(page)).toMatchObject({
      library: 1,
      trash: 1,
      libraryFiles: 1,
      'ipc:library.list': 1,
    });
    expect(
      await page.locator('.book-meta time, .book-meta[datetime]').first().getAttribute('datetime'),
    ).toBe(createdAt);
  } finally {
    await app.close();
  }
});

test('a missed file edit is reconciled after leaving during focus and during a previous check', async ({}, info) => {
  const { app, dir } = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await expect(book(page)).toHaveText('测试书', { timeout: 15000 });
    await count(page, 'checks').toBe(1);
    const time = page.locator('article time');
    await expect(time).toHaveAttribute('datetime', createdAt);
    await stats(page, { hold: 'library', suppressWatch: true });
    const file = join(dir, 'outline.md');
    await writeFile(file, '作者在窗口外修改');
    await signal(app, { type: 'focus' });
    await count(page, 'paused:library').toBe(1);
    await page.locator('header nav button').nth(1).click();
    await count(page, 'cancelled').toBe(1);
    await page.locator('header nav button').first().click();
    await count(page, 'checks').toBeGreaterThanOrEqual(2);
    await expect(time).not.toHaveAttribute('datetime', createdAt);
    const previous = await time.getAttribute('datetime');
    const before = await stats(page, { hold: 'checked' });
    await signal(app, { type: 'focus' });
    await count(page, 'paused:checked').toBe(1);
    await writeFile(file, '第二次独立修改');
    await signal(app, { type: 'focus' }, { type: 'profiles-change' });
    await count(page, 'library').toBeGreaterThanOrEqual(before.library + 2);
    await stats(page, { release: 'checked' });
    await count(page, 'checks').toBeGreaterThanOrEqual(before.checks + 2);
    await expect(time).not.toHaveAttribute('datetime', previous!);
    await expect(book(page)).toHaveText('测试书');
  } finally {
    await app.close();
  }
});

test('a real change after enumeration replaces the scan and leaving stops the next batch', async ({}, info) => {
  const { app, chapters } = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await expect(book(page)).toHaveText('测试书', { timeout: 15000 });
    await stats(page, { hold: 'enumerated' });
    await book(page).click();
    await count(page, 'paused:enumerated').toBe(1);
    await expect(page.locator('.cm-content')).toHaveText('简介');
    expect((await stats(page)).metadata ?? 0).toBe(0);
    await stats(page, { suppressWatch: false });
    await writeFile(join(chapters, '31.md'), chapter(31));
    await unlink(join(chapters, '1.md'));
    const rows = page.locator('.chapter-row button');
    await expect(rows).toHaveCount(30);
    await expect(rows.first()).toContainText('测试章2');
    await expect(rows.last()).toContainText('测试章31');
    await count(page, 'cancelled').toBeGreaterThan(0);
    const after = await stats(page, { hold: 'batch' });
    expect(after.navigation).toBe(2);
    expect(after.metadata).toBe(32);
    await signal(app, { type: 'focus' });
    await count(page, 'paused:batch').toBe(1);
    const atBatch = await stats(page);
    expect(atBatch.metadata - after.metadata).toBe(12);
    await page.locator('.workspace-back').click();
    await count(page, 'cancelled').toBeGreaterThan(atBatch.cancelled);
    await expect(book(page)).toHaveText('测试书');
    expect((await stats(page)).metadata).toBe(atBatch.metadata);
    await book(page).click();
    await expect(rows.last()).toContainText('测试章31');
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('delivery of a completed old directory cannot replace a reopened view', async ({}, info) => {
  const { app, chapters } = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await expect(book(page)).toHaveText('测试书', { timeout: 15000 });
    const point = 'reply:book.navigation.read';
    await stats(page, { hold: point, suppressWatch: true });
    await book(page).click();
    await count(page, 'paused:' + point).toBe(1);
    await page.locator('.workspace-back').click();
    await writeFile(join(chapters, '31.md'), chapter(31));
    await book(page).click();
    const rows = page.locator('.chapter-row button');
    await expect(rows).toHaveCount(31);
    await stats(page, { release: point });
    await rows.last().click();
    await expect(page.locator('.cm-content')).toHaveText('正文31');
    await expect(rows).toHaveCount(31);
  } finally {
    await app.close();
  }
});

test('a local autosave repairs diagnostics after switching chapters without a watcher or directory refresh', async ({}, info) => {
  const { app, chapters } = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await expect(book(page)).toHaveText('测试书', { timeout: 15000 });
    await count(page, 'checks').toBe(1);
    const file = join(chapters, '1.md');
    await writeFile(file, chapter(1) + ' [断链](subjects/missing.md)');
    await book(page).click();
    const rows = page.locator('.chapter-row button');
    const body = page.locator('.cm-content');
    const issues = page.locator('.workspace-diagnostics');
    await rows.first().click();
    await expect(body).toContainText('subjects/missing.md');
    await expect(issues).toHaveText(/\(1\)/);
    const initial = await stats(page);
    await writeFile(join(chapters, '3.md'), chapter(3) + ' [保留](subjects/other.md)');
    await signal(app, { type: 'focus' }, { type: 'profiles-change' });
    await expect(issues).toHaveText(/\(2\)/);
    const before = await stats(page);
    // A weaker trigger must not drop a pending disk check of the 30 chapters, book and outline.
    expect(before['io:diagnostics:full'] - initial['io:diagnostics:full']).toBeGreaterThanOrEqual(32);
    await body.fill('已移除断链');
    await rows.nth(1).click();
    await expect(body).toHaveText('正文2');
    await expect(issues).toHaveText(/\(1\)/, { timeout: 15000 });
    expect(await readFile(file, 'utf8')).toContain('已移除断链');
    await issues.click();
    await expect(page.locator('.diagnostics p')).toHaveCount(1);
    await expect(page.locator('.diagnostics p')).toContainText('subject/other');
    const after = await stats(page);
    expect(after.navigation).toBe(before.navigation);
    expect(after.diagnostics).toBe(before.diagnostics + 1);
    expect(after['io:diagnostics:full'] - before['io:diagnostics:full']).toBeLessThanOrEqual(1);
  } finally {
    await app.close();
  }
});

test('reopening at an already consumed cursor checks the current files without forcing a full reread', async ({}, info) => {
  const { app, chapters } = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await expect(book(page)).toHaveText('测试书', { timeout: 15000 });
    await count(page, 'checks').toBe(1);
    await book(page).click();
    const rows = page.locator('.chapter-row button');
    const body = page.locator('.cm-content');
    await rows.first().click();
    await expect(body).toHaveText('正文1');
    await count(page, 'done:diagnostics').toBe(1);
    await body.fill('本地编辑');
    await rows.nth(1).click();
    await expect(body).toHaveText('正文2');
    await count(page, 'done:diagnostics').toBe(2);
    expect(await readFile(join(chapters, '1.md'), 'utf8')).toContain('本地编辑');
    await page.locator('.workspace-back').click();
    await expect(book(page)).toHaveText('测试书');

    // The watcher is suppressed. The journal cursor is unchanged but this file has a new stamp.
    await writeFile(join(chapters, '3.md'), chapter(3) + ' [断链](subjects/new.md)');
    const before = await stats(page);
    await book(page).click();
    await expect(rows).toHaveCount(30);
    await expect(body).toHaveText('正文2');
    await expect(page.locator('.workspace-diagnostics')).toHaveText(/\(1\)/, { timeout: 15000 });
    const after = await stats(page);
    expect(after.navigation).toBe(before.navigation + 1);
    expect(after.diagnostics).toBe(before.diagnostics + 1);
    expect(after['io:diagnostics:full'] - before['io:diagnostics:full']).toBe(1);
    expect(after['index.dependencies.hits'] - before['index.dependencies.hits']).toBe(31);
  } finally {
    await app.close();
  }
});

test('progress-only transfer snapshots do not normalize the library again or request other views', async ({}, info) => {
  const { app } = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await expect(book(page)).toHaveText('测试书', { timeout: 15000 });
    const progress = (done: number) =>
      signal(app, {
        type: 'book.transfer.changed',
        snapshot: {
          epoch: 'fixture',
          version: done,
          tasks: [
            {
              taskId: 'task',
              bookId: 'pending',
              title: '测试导入',
              direction: 'import',
              format: 'txt',
              createdAt,
              phase: 'checking',
              done,
              total: 10,
            },
          ],
        },
      });
    await page.locator('.search-box input').fill('测试');
    await progress(1);
    const activity = page.locator('article[data-book-id=pending] .book-summary');
    await expect(activity).toContainText('1 / 10');
    const matches = await page.evaluateHandle(() => {
      const current = { count: 0 };
      const normalize = String.prototype.normalize;
      String.prototype.normalize = function (form) {
        if (['测试书', '测试作者', '测试导入'].includes(String(this))) current.count++;
        return normalize.call(this, form);
      };
      return current;
    });
    const before = await stats(page);
    await progress(2);
    await expect(activity).toContainText('2 / 10');
    expect((await matches.jsonValue()).count).toBe(0);
    const after = await stats(page);
    for (const name of [
      'library',
      'document',
      'navigation',
      'ipc:runtime.snapshot',
      'ipc:runtime.project',
    ])
      expect(after[name]).toBe(before[name]);
  } finally {
    await app.close();
  }
});
