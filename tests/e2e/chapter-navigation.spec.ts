import { manualSaves } from './workspace-ipc';
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  BookNavigationView,
  BookSummary,
  Change,
  Manuscript,
  WriteReport,
} from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

const rpc = <T>(page: Page, method: string, args: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const body = '合成章节正文。';

async function seedBook(page: Page, title: string, count: number) {
  const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
    title,
    summary: '合成作品简介。',
  });
  const changes: Change[] = Array.from({ length: count }, (_, index) => ({
    type: 'chapter',
    id: `chapter-${index + 1}`,
    expect: null,
    fields: { title: `Probe ${index + 1}${index === 2 ? ' Find' : ''}`, order: index + 1 },
    body,
  }));
  const report = await rpc<WriteReport>(page, 'book.changes.write', { bookId, changes });
  expect(report.error).toBeUndefined();
  expect(report.committed).toHaveLength(count);
  return { bookId, ids: changes.map(({ id }) => id) };
}

test('chapter search keeps original numbering, keyboard selection and unsaved drafts', async ({}, info) => {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: info.outputPath('app'), FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await firstWindowInChinese(app);
    await manualSaves(page);
    const title = '章节导航测试';
    const otherTitle = '另一部作品';
    const chapterCount = 60;
    const { bookId, ids } = await seedBook(page, title, chapterCount);
    await seedBook(page, otherTitle, 1);
    const directory = await rpc<BookNavigationView>(page, 'book.navigation.read', { bookId });
    expect(directory.directories.chapter).toBe('complete');
    expect(directory.documents.filter((doc) => doc.type === 'chapter').map(({ id }) => id)).toEqual(ids);
    const doc = { type: 'chapter', id: 'chapter-3' };
    const readChapter = () => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc });
    const saved = await readChapter();
    expect(saved.body).toBe(body);

    await button(page, title).click();
    const list = page.getByRole('region', { name: '章节列表' });
    const rows = list.locator('.chapter-row');
    const search = page.getByRole('textbox', { name: '查找章节' });
    const count = page.locator('.chapters-nav .section-label small');
    await expect(rows).toHaveCount(chapterCount);
    await expect(count).toHaveText(String(chapterCount));
    const originalRows = await rows.allTextContents();

    // Keep every row in the result so shrinking the list cannot explain the scroll reset.
    const scrolled = await list.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return element.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);
    await search.fill('  ＰｒＯｂＥ  ');
    await expect(rows).toHaveCount(chapterCount);
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(0);

    const query = '  ＦｉＮｄ  ';
    await search.fill(query);
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.chapter-number')).toHaveText('3');
    await expect(count).toHaveText(String(chapterCount));
    const target = list.getByRole('button', { name: 'Probe 3 Find', exact: true });
    await search.press('Tab');
    await expect(list).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(target).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(rows.first()).toHaveClass(/selected/);
    await button(page, '源码').click();
    const editor = page.locator('.cm-content');
    await expect(editor).toHaveText(body);
    await editor.press('Control+End');
    const suffix = '未保存草稿。';
    await page.keyboard.insertText(suffix);
    await expect(editor).toHaveText(body + suffix);

    await button(page, '大纲').click();
    await expect(search).toHaveValue(query);
    await expect(rows.first()).not.toHaveClass(/selected/);
    await target.click();
    await expect(editor).toHaveText(body + suffix);

    await search.fill('');
    await expect(rows).toHaveCount(chapterCount);
    await expect(rows).toHaveText(originalRows);
    await list.getByRole('button', { name: 'Probe 2', exact: true }).click();
    await expect(editor).toHaveText(body);
    await target.click();
    await expect(editor).toHaveText(body + suffix);
    const onDisk = await readChapter();
    expect(onDisk.body).toBe(saved.body);
    expect(onDisk.revision).toBe(saved.revision);

    await search.fill(query);
    await expect(rows).toHaveCount(1);
    // A bad file changes directory status without changing any visible metadata.
    const matches = await page.evaluateHandle(() => {
      const state = { titles: 0 };
      const normalize = String.prototype.normalize;
      String.prototype.normalize = function (form) {
        if (/^Probe \d+/.test(String(this))) state.titles++;
        return normalize.call(this, form);
      };
      return state;
    });
    await search.fill('probe');
    await expect(rows).toHaveCount(chapterCount);
    await button(page, 'Probe 2').click();
    await expect(rows.nth(1)).toHaveClass(/selected/);
    await target.click();
    await expect(editor).toHaveText(body + suffix);
    await search.fill(query);
    await expect(rows).toHaveCount(1);
    expect((await matches.jsonValue()).titles).toBe(0);
    const extra = join(info.outputPath('app'), 'library', bookId, 'chapters', 'extra.md');
    await writeFile(extra, '---\ntitle: [\n---\n');
    await expect(list.getByText('部分章节无法读取。')).toBeVisible();
    await expect(button(page, '新建章节')).toBeDisabled();
    await expect(rows).toHaveCount(1);
    await expect(rows.locator('.chapter-number')).toHaveText('3');
    expect((await matches.jsonValue()).titles).toBe(0);
    await writeFile(extra, '---\ntitle: Probe 61 Find\norder: 61\n---\n新章');
    await expect(rows.locator('.chapter-number')).toHaveText(['3', '61']);
    await expect(count).toHaveText('61');
    await expect(button(page, '新建章节')).toBeEnabled();
    await expect(list.getByText('部分章节无法读取。')).toHaveCount(0);
    expect((await matches.jsonValue()).titles).toBeGreaterThan(0);
    await expect(editor).toHaveText(body + suffix);
    await button(page, '返回书库').click();
    await button(page, otherTitle).click();
    await expect(rows).toHaveCount(1);
    await expect(search).toHaveValue('');
    await expect(rows.first().locator('.nav-item')).toContainText('Probe 1');
  } finally {
    await app.close();
  }
});
