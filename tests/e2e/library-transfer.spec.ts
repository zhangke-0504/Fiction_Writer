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
    await imp.press('Enter');
    await expect(item(page, 'TXT')).toBeFocused();
    await expect(item(page, 'ZIP')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(imp).toBeFocused();
    await imp.click();
    await item(page, 'TXT').click();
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
    await item(page, 'TXT').click();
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
    await item(page, 'TXT').click();
    await button(page, '取消任务').click();
    await expect.poll(async () => (await tasks(page)).tasks.at(-1)?.phase).toBe('cancelled');
    await expect(button(page, '新书')).toHaveCount(1);
    await imp.click();
    await item(page, 'TXT').click();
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
test('hover menus stay reachable, keep focus and round-trip the selected same-title ZIP', async ({}, info) => {
  test.setTimeout(90000);
  const output = info.outputPath('chosen.ZIP');
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_TEST_ROOT: info.outputPath('app'),
      FW_E2E: '1',
      FW_E2E_SHOW_WINDOW: '0',
      FW_E2E_UNTHROTTLED: '1',
    },
  });
  try {
    const page = await firstWindowInChinese(app);
    const win = await app.browserWindow(page);
    await win.evaluate((w) => w.setSize(760, 540));
    await app.evaluate(({ dialog }, file) => {
      let saves = 0,
        opens = 0;
      dialog.showSaveDialog = async () => {
        saves++;
        return { canceled: false, filePath: file };
      };
      dialog.showOpenDialog = async () => {
        opens++;
        return { canceled: false, filePaths: [file] };
      };
      Object.assign(dialog, { counts: () => [saves, opens] });
    }, output);
    const counts = () =>
      app.evaluate(({ dialog }) => (dialog as unknown as { counts: () => number[] }).counts());
    const create = (summary: string) =>
      page.evaluate(
        (summary) => window.fw.request<{ id: string }>('book.create', { title: '同名', summary }),
        summary,
      );
    const selected = await create('第一本');
    await create('第二本');

    await page.locator('.library input').first().focus();
    const trigger = button(page, '导入');
    await trigger.hover();
    const txt = item(page, 'TXT'),
      zip = item(page, 'ZIP');
    await expect(page.locator('.library input').first()).toBeFocused();
    await expect(txt).toBeInViewport({ ratio: 1 });
    await expect(zip).toBeInViewport({ ratio: 1 });
    await trigger.evaluate((b) => {
      b.style.position = 'fixed';
      b.style.left = '12px';
      b.style.top = '80px';
    });
    await trigger.hover();
    await expect(zip).toBeInViewport({ ratio: 1 });
    expect((await zip.boundingBox())!.x).toBeGreaterThan((await trigger.boundingBox())!.x);
    await trigger.evaluate((b) => b.removeAttribute('style'));
    await trigger.click();
    await expect(txt).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(zip).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(zip).toBeHidden();
    await page.mouse.move(1, 250);
    await trigger.hover();
    await page.mouse.move(1, 250);
    await expect(zip).toBeHidden();
    const row = page.locator('[data-book-id="' + selected.id + '"]');
    await row.locator('.book-actions-trigger').click();
    const exp = item(page, '导出');
    await exp.hover();
    await expect(zip).toBeInViewport({ ratio: 1 });
    await expect(txt).toBeInViewport({ ratio: 1 });
    const dest = await zip.boundingBox();
    await page.mouse.move(dest!.x + dest!.width / 2, dest!.y + dest!.height / 2, { steps: 5 });
    await expect(exp).toBeVisible();
    await win.evaluate((w) => w.setSize(800, 580));
    await expect(zip).toBeInViewport({ ratio: 1 });
    expect(await counts()).toEqual([0, 0]);
    await zip.click();
    await expect.poll(async () => (await tasks(page)).tasks.at(-1)?.phase).toBe('completed');
    expect((await tasks(page)).tasks[0]).toMatchObject({ bookId: selected.id, format: 'zip' });
    await trigger.hover();
    await zip.click();
    await expect
      .poll(async () => (await tasks(page)).tasks.map((t) => t.phase))
      .toEqual(['completed', 'completed']);
    expect(await counts()).toEqual([1, 1]);
    await expect(page.locator('.transfer-toast')).toContainText('共 0 章、0 个主体、0 条伏笔');
    const copy = (await tasks(page)).tasks[1];
    expect(copy.bookId).not.toBe(selected.id);
    await expect(page.locator('[data-book-id="' + copy.bookId + '"]')).toContainText('第一本');
    await expect(button(page, '同名')).toHaveCount(3);
    // The transfer exit confirmation must never discard an unresolved draft.
    await page.evaluate(() => window.fw.request('test.holdTransfer', { hold: true }));
    await trigger.hover();
    await zip.click();
    await expect(page.locator('.transfer-count')).toBeVisible();
    await page
      .locator('article[data-book-id="' + copy.bookId + '"]')
      .getByRole('button', { name: '同名', exact: true })
      .click();
    const editor = page.getByLabel('Markdown 编辑器', { exact: true });
    await expect(editor).toHaveText('第一本');
    await editor.fill('');
    await win.evaluate((w) => w.close());
    await button(page, '取消任务并退出').click();
    await button(page, '返回处理').click();
    await expect(editor).toHaveText('');
    await page.evaluate(async () => {
      const snapshot = await window.fw.request<TransferSnapshot>('book.transfer.list');
      await window.fw.request('book.transfer.cancel', { taskId: snapshot.tasks.at(-1)!.taskId });
    });
    await expect.poll(async () => (await tasks(page)).tasks.at(-1)?.phase).toBe('cancelled');
    await editor.fill('第一本');
    await editor.press('Control+s');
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
    await item(page, 'TXT').dispatchEvent('click');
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
    await item(page, 'TXT').dispatchEvent('click');
    await expect.poll(async () => (await tasks(page)).tasks.at(-1)?.phase).toBe('checking');
    await page.evaluate(() => window.fw.request('test.crash').catch(() => {}));
    await expect
      .poll(async () => (await tasks(page).catch(() => old)).epoch, { timeout: 15000 })
      .not.toBe(old.epoch);
    await expect(page.locator('.book-row')).toHaveCount(0);
    await expect(page.getByRole('alert')).toContainText('interrupted');
    await button(page, 'Import').dispatchEvent('click');
    await item(page, 'TXT').dispatchEvent('click');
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
