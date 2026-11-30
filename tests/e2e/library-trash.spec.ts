import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LibraryView, RuntimeView, Session } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);
const launchAt = (root: string) =>
  electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const tabs = (page: Page) => ({
  personal: page.getByRole('tab', { name: /个人/ }),
  trash: page.getByRole('tab', { name: /回收站/ }),
});

async function moveFromPersonal(page: Page, title: string) {
  await button(page, `${title} 的操作`).click();
  await page.getByRole('menuitem', { name: '删除', exact: true }).click();
  await expect(button(page, title)).toHaveCount(0);
}

test('delete, restart, restore and confirm a permanent deletion without a model', async ({}, info) => {
  const root = info.outputPath('app');
  let app = await launchAt(root);
  try {
    let page = await firstWindowInChinese(app);
    const title = '回收测试稿件';
    const { id } = await rpc<{ id: string }>(page, 'book.create', { title, summary: '已落盘的正文。' });
    await rpc(page, 'book.create', { title: '保留这本书', summary: '应留在个人列表。' });
    const session = await rpc<Session>(page, 'session.create', { bookId: id });
    const key = `fiction-writer.session-model.${id}`;
    await page.evaluate((key) => localStorage.setItem(key, '{}'), key);
    const preferences = () => page.evaluate((key) => localStorage.getItem(key), key);
    const originalPath = join(root, 'library', id, 'book.md');
    const trashPath = join(root, 'library', '.trash', id, 'book.md');
    const original = await readFile(originalPath);

    await expect(tabs(page).personal).toHaveText(/个人\s*2\s*本/);
    await moveFromPersonal(page, title);
    await expect(tabs(page).personal).toHaveText(/个人\s*1\s*本/);
    await expect(tabs(page).trash).toHaveText(/回收站\s*1\s*本/);
    await expect(access(originalPath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(trashPath)).toEqual(original);
    expect(await preferences()).toBe('{}');

    await app.close();
    app = await launchAt(root);
    page = await firstWindowInChinese(app);
    await tabs(page).personal.focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs(page).trash).toBeFocused();
    await expect(tabs(page).trash).toHaveAttribute('aria-selected', 'true');
    const query = page.getByRole('textbox', { name: '搜索书库' });
    await query.fill('保留这本书');
    await expect(page.getByRole('heading', { name: '没有匹配的小说' })).toBeVisible();
    await query.fill('回收测试');
    await expect(page.locator('.book-title')).toHaveText(title);
    await expect(page.locator('.book-row time')).toContainText('移入于');
    await expect(button(page, title)).toHaveCount(0);
    expect(await preferences()).toBe('{}');
    await button(page, '恢复').click();
    await expect(tabs(page).trash).toHaveText(/回收站\s*0\s*本/);
    await expect(tabs(page).trash).toHaveAttribute('aria-selected', 'true');
    const view = await rpc<LibraryView>(page, 'library.list');
    expect(view.books.map((book) => book.id)).toContain(id);
    const runtime = await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId: id });
    expect(runtime.sessions.map((row) => row.session.id)).toContain(session.id);
    expect(runtime.sessions[0]?.run).toBeUndefined();
    expect(await readFile(originalPath)).toEqual(original);

    await tabs(page).personal.click();
    await moveFromPersonal(page, title);
    await tabs(page).trash.click();
    await button(page, '清理').click();
    let confirm = page.getByRole('dialog', { name: '永久删除' });
    await expect(confirm).toContainText(title);
    await expect(confirm).toContainText('无法撤销');
    await confirm.getByRole('button', { name: '取消' }).click();
    await expect(button(page, '恢复')).toBeVisible();
    expect(await readFile(trashPath)).toEqual(original);
    expect(await preferences()).toBe('{}');
    await button(page, '清理').click();
    confirm = page.getByRole('dialog', { name: '永久删除' });
    await confirm.getByRole('button', { name: '永久删除', exact: true }).click();
    await expect(tabs(page).trash).toHaveText(/回收站\s*0\s*本/);
    await expect.poll(preferences).toBeNull();
    await expect(access(trashPath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId: id })).sessions).toEqual([]);
    await tabs(page).personal.click();
    await expect(button(page, '保留这本书')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('the trash paginates and filtering applies to it independently', async ({}, info) => {
  const app = await launchAt(info.outputPath('app'));
  try {
    const page = await firstWindowInChinese(app);
    const window = await app.browserWindow(page);
    await window.evaluate((win) => win.setSize(850, 600));
    await page.evaluate(async () => {
      for (let n = 1; n <= 14; n++) {
        const { id } = await window.fw.request<{ id: string }>('book.create', {
          title: `分页作品 ${String(n).padStart(2, '0')}`,
          summary: '测试回收站。',
        });
        await window.fw.request('book.delete', { bookId: id });
      }
    });
    await tabs(page).trash.click();
    await expect(tabs(page).trash).toHaveText(/回收站\s*14\s*本/);
    await expect(page.locator('.book-title').first()).toHaveText('分页作品 14');
    const next = button(page, '下一页');
    await expect(next).toBeEnabled();
    await next.click();
    await expect(page.locator('.library-pagination')).toContainText(/第\s*2\s*\//);
    const query = page.getByRole('textbox', { name: '搜索书库' });
    await query.fill('01');
    await expect(page.locator('.book-title')).toHaveText('分页作品 01');
    await expect(next).toHaveCount(0);
    await tabs(page).personal.click();
    await expect(query).toHaveValue('');
    await expect(page.getByRole('heading', { name: '还没有小说' })).toBeVisible();
  } finally {
    await app.close();
  }
});
