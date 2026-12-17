import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { readFile, writeFile, access } from 'node:fs/promises';
import type { TransferSnapshot } from '../../shared/contracts';
import { diagnosticText } from './diagnostic-files';
import { firstWindowInChinese } from './interface-language';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const tasks = (page: Page) =>
  page.evaluate(() => window.fw.request<TransferSnapshot>('book.transfer.list'));

test('native TXT selections, non-blocking parallel import/export, same-book saves and cancellation', async ({}, info) => {
  test.setTimeout(95000);
  const source = info.outputPath('新书_小甲.txt'),
    output = info.outputPath('out.txt');
  await writeFile(source, '第一章 雨夜\n正文\n第二章 晨曦\n结束');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_TEST_ROOT: info.outputPath('app'), FW_E2E: '1', FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await firstWindowInChinese(app);
    await (await app.browserWindow(page)).evaluate((win) => win.setSize(760, 540));
    await app.evaluate(
      ({ dialog }, { source, output }) => {
        let first = true;
        dialog.showOpenDialog = async () => {
          const canceled = first;
          first = false;
          return { canceled, filePaths: canceled ? [] : [source] };
        };
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
      },
      { source, output },
    );
    const imp = button(page, '导入');
    await imp.focus();
    await expect(page.getByRole('tooltip')).toContainText('TXT');
    await imp.click();
    expect((await tasks(page)).tasks).toHaveLength(0);
    const id = await page.evaluate(async () => {
      const { id } = await window.fw.request<{ id: string }>('book.create', {
        title: '原书',
        summary: '简介',
      });
      await window.fw.request('book.changes.write', {
        bookId: id,
        changes: [1, 2].map((n) => ({
          type: 'chapter',
          id: 'c' + n,
          expect: null,
          fields: { title: '稿件' + n, order: n },
          body: '旧稿' + n,
        })),
      });
      await window.fw.request('test.holdTransfer', { hold: true });
      return id;
    });
    await imp.click();
    await expect(page.locator('.book-copy-spinner')).toHaveCount(1);
    await expect(button(page, '新书')).toHaveCount(0);
    await button(page, '原书 的操作').click();
    await expect(item(page, '导出').locator('svg')).toHaveCount(1);
    await expect(item(page, '导出')).toHaveAttribute('aria-haspopup', 'menu');
    await item(page, '导出').click();
    await expect(item(page, 'TXT')).toBeInViewport({ ratio: 1 });
    await expect(item(page, 'TXT')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(item(page, '导出')).toBeFocused();
    await item(page, '导出').press('Enter');
    await item(page, 'TXT').press('Enter');
    await expect
      .poll(async () => (await tasks(page)).tasks.map((t) => t.phase))
      .toEqual(['checking', 'checking']);
    await page.reload();
    await expect(button(page, '取消任务')).toHaveCount(2);
    await page.getByRole('tab', { name: /回收站/ }).click();
    await expect(imp).toHaveCount(0);
    await page.getByRole('tab', { name: /个人/ }).click();
    await button(page, '原书').click();
    const editor = page.getByLabel('Markdown 编辑器', { exact: true });
    await button(page, '稿件1').click();
    await expect(editor).toHaveText('旧稿1');
    await editor.fill('新稿一');
    await editor.press('Control+z');
    await expect(editor).toHaveText('旧稿1');
    await editor.fill('自动保存一');
    await button(page, '稿件2').click();
    await expect(editor).toHaveText('旧稿2');
    await editor.fill('手动保存二');
    await editor.press('Control+s');
    await page.getByRole('textbox', { name: '查找章节' }).fill('稿件2');
    await expect(page.locator('.chapter-row')).toHaveCount(1);
    const disk = (n: number) =>
      readFile(info.outputPath('app', 'library', id, 'chapters', 'c' + n + '.md'), 'utf8');
    await expect.poll(() => disk(1)).toContain('自动保存一');
    await expect.poll(() => disk(2)).toContain('手动保存二');
    expect((await tasks(page)).tasks.every((t) => t.phase === 'checking')).toBeTruthy();
    await expect(access(output)).rejects.toThrow();
    await page.evaluate(async (bookId) => {
      const { sessionId } = await window.fw.request<{ sessionId: string }>('test.start', {
        bookId,
        chapterId: 'c1',
        addSubject: false,
      });
      for (const step of ['next', 'finish'])
        await window.fw.request('test.release', { sessionId, step });
      await window.fw.request('test.holdTransfer', { hold: false });
    }, id);
    await expect
      .poll(async () => (await tasks(page)).tasks.map((t) => t.phase))
      .toEqual(['completed', 'completed']);
    await expect(button(page, '返回书库')).toBeVisible();
    await expect(page.locator('.transfer-toast')).toContainText('《新书》导入成功');
    const txt = await readFile(output, 'utf8');
    expect(txt).toContain('旧稿1');
    expect(txt).toContain('旧稿2');
    expect(txt).not.toContain('保存');
    await button(page, '返回书库').click();
    await expect(button(page, '新书')).toHaveCount(1);
    await page.evaluate(() => window.fw.request('test.holdTransfer', { hold: true }));
    await imp.click();
    await button(page, '取消任务').click();
    await expect.poll(async () => (await tasks(page)).tasks.at(-1)?.phase).toBe('cancelled');
    await expect(button(page, '新书')).toHaveCount(1);
    await imp.click();
    await expect(button(page, '取消任务')).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await button(page, '返回 Writer').click();
    await expect(button(page, '取消任务')).toBeVisible();
  } finally {
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy())
      .catch(() => {});
    await app.close().catch(() => {});
  }
});

test('export finishes silently but a changed destination still raises an error', async ({}, info) => {
  const output = info.outputPath('silent.txt');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_TEST_ROOT: info.outputPath('app'), FW_E2E: '1', FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await firstWindowInChinese(app);
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath });
    }, output);
    await page.evaluate(() => window.fw.request('book.create', { title: '静默测试', summary: '简介' }));
    const hold = (hold: boolean) =>
      page.evaluate((hold) => window.fw.request('test.holdTransfer', { hold }), hold);
    const start = async () => {
      await hold(true);
      await button(page, '静默测试 的操作').dispatchEvent('click');
      await item(page, '导出').dispatchEvent('click');
      await item(page, 'TXT').dispatchEvent('click');
      await expect(page.locator('.transfer-count')).toBeVisible();
      await expect.poll(async () => (await tasks(page)).tasks.at(-1)?.phase).toBe('checking');
    };
    await start();
    await hold(false);
    await expect(page.locator('.transfer-count')).toHaveCount(0);
    expect((await tasks(page)).tasks.at(-1)?.phase).toBe('completed');
    expect(await readFile(output, 'utf8')).toBe('《静默测试》');
    await expect(page.locator('.transfer-toast')).toHaveCount(0);
    await expect(button(page, '打开所在目录')).toHaveCount(0);

    await start();
    await writeFile(output, '外部修改');
    await hold(false);
    await expect(page.locator('.transfer-toast')).toContainText('目标文件已变化');
    await expect(page.getByRole('alert')).toContainText('目标文件已变化');
    expect(await readFile(output, 'utf8')).toBe('外部修改');
  } finally {
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy())
      .catch(() => {});
    await app.close().catch(() => {});
  }
});

test('a failed import stays localized after navigation and a worker restart leaves no phantom book', async ({}, info) => {
  test.setTimeout(65000);
  const source = info.outputPath('private-transfer-source.txt');
  await writeFile(source, '    \n');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_TEST_ROOT: info.outputPath('app'), FW_E2E: '1', FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await firstWindowInChinese(app);
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    }, source);
    const imp = button(page, '导入');
    await imp.dispatchEvent('click');
    await expect(page.getByRole('alert')).toContainText('没有可导入的正文');
    await button(page, '设置').dispatchEvent('click');
    await button(page, '语言').dispatchEvent('click');
    await button(page, 'English').dispatchEvent('click');
    await button(page, 'Library').dispatchEvent('click');
    await expect(page.getByRole('alert')).toContainText('No text to import');
    await writeFile(source, 'private-transfer-paragraph\n'.repeat(1500));
    const old = await tasks(page);
    await page.evaluate(() => window.fw.request('test.holdTransfer', { hold: true }));
    await button(page, 'Import').dispatchEvent('click');
    await expect.poll(async () => (await tasks(page)).tasks.at(-1)?.phase).toBe('checking');
    await page.evaluate(() => window.fw.request('test.crash').catch(() => {}));
    await expect
      .poll(async () => (await tasks(page).catch(() => old)).epoch, { timeout: 15000 })
      .not.toBe(old.epoch);
    await expect(page.locator('.book-row')).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('interrupted');
    await button(page, 'Import').dispatchEvent('click');
    await expect(page.locator('.book-row .book-actions-trigger')).toHaveCount(1);
    await expect(page.locator('.transfer-toast')).toContainText('automatically divided');
    for (const stream of ['frontend', 'backend'] as const) {
      const text = await diagnosticText(info.outputPath('app'), stream);
      expect(text.includes('book.transfer.start')).toBe(true);
      expect(text.includes('private-transfer-')).toBe(false);
    }
  } finally {
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy())
      .catch(() => {});
    await app.close().catch(() => {});
  }
});
