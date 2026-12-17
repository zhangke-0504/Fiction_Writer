import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { firstWindowInChinese } from './interface-language';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('the book menu opens the same Markdown directory after a rename and reports opening failures', async ({}, info) => {
  test.setTimeout(60_000);
  const root = info.outputPath('app');
  const openedPaths = info.outputPath('opened-directories.jsonl');
  await writeFile(openedPaths, '', 'utf8');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await firstWindowInChinese(app);
    await app.evaluate(({ shell }, output) => {
      const { appendFileSync } = process.getBuiltinModule('node:fs');
      let calls = 0;
      shell.openPath = async (path) => {
        appendFileSync(output, `${JSON.stringify(path)}\n`, 'utf8');
        calls += 1;
        return calls === 1 ? '' : 'fixture shell failure';
      };
    }, openedPaths);
    const title = '要改名的小说';
    const renamed = '已经改名的小说';
    const { id } = await page.evaluate(async (title) => {
      await window.fw.request('book.create', { title: '同库的另一部小说', summary: '用来区分目录' });
      return window.fw.request<{ id: string }>('book.create', { title, summary: '目录测试' });
    }, title);
    const bookPath = await realpath(join(root, 'library', id));
    await page.reload();
    const row = page.locator(`[data-book-id="${id}"]`);
    await expect(row.locator('time')).toContainText('创建于');
    await button(page, `${title} 的操作`).click();
    await page.getByRole('menuitem', { name: '编辑', exact: true }).click();
    await button(page, '编辑基本信息').click();
    const properties = page.getByRole('dialog', { name: '编辑基本信息' });
    await properties.getByLabel('小说名').fill(renamed);
    await properties.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.locator('.workspace-brand')).toContainText(renamed);
    await button(page, '返回书库').click();
    await expect(row.locator('time')).toContainText('最近编辑于');

    const openDirectory = async (english = false) => {
      await button(page, english ? `Actions for ${renamed}` : `${renamed} 的操作`).click();
      await expect(page.getByRole('menuitem')).toHaveText(
        english
          ? ['Edit', 'Duplicate', 'Delete', 'Open Local Folder', 'Export']
          : ['编辑', '复制', '删除', '打开本地目录', '导出'],
      );
      await page
        .getByRole('menuitem', { name: english ? 'Open Local Folder' : '打开本地目录', exact: true })
        .click();
    };
    const calls = async () =>
      (await readFile(openedPaths, 'utf8'))
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    await openDirectory();
    await expect.poll(calls).toEqual([bookPath]);
    expect(await readFile(join(bookPath, 'book.md'), 'utf8')).toContain(renamed);

    await openDirectory();
    await expect(page.getByRole('alert')).toHaveText('无法打开作品目录');
    expect(await calls()).toEqual([bookPath, bookPath]);

    await button(page, '设置').click();
    await button(page, '语言').click();
    await button(page, 'English').click();
    await button(page, 'Library').click();
    await openDirectory(true);
    await expect(page.getByRole('alert')).toHaveText('Could not open the novel folder.');
    expect(await calls()).toEqual([bookPath, bookPath, bookPath]);

    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const send = contents.send.bind(contents);
      contents.send = (channel, ...args) => {
        // Keep the old row visible while simulating external removal before selection.
        if (channel === 'fw:push' && args[0]?.type === 'book-change') return;
        send(channel, ...args);
      };
    });
    await rename(bookPath, `${bookPath}.unavailable`);
    await openDirectory(true);
    await expect(page.getByRole('alert')).toHaveText('The novel folder is unavailable.');
    expect(await calls()).toEqual([bookPath, bookPath, bookPath]);
  } finally {
    await app.close();
  }
});
