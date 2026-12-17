import { manualSaves } from './workspace-ipc';
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import type {
  LibraryView,
  Manuscript,
  RuntimeView,
  WriteReport,
  PendingCopy,
} from '../../shared/contracts';
import type { EditReviewSnapshot } from '../../shared/edit-review';
import { firstWindowInChinese } from './interface-language';

const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const title = '同名实验';
const outline = { type: 'outline', id: 'outline' };

test('duplicate a saved manuscript without model, review, position or draft state', async ({}, info) => {
  test.setTimeout(120_000);
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: info.outputPath('app'), FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await firstWindowInChinese(app);
    await manualSaves(page);
    const { id } = await rpc<{ id: string }>(page, 'book.create', {
      title,
      summary: '已保存简介',
      genre: '科幻',
    });
    const read = (bookId: string) => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline });
    const doc = await read(id);
    const result = await rpc<WriteReport>(page, 'book.changes.write', {
      bookId: id,
      changes: [
        { ...doc, expect: doc.revision, body: '最初的大纲' },
        {
          type: 'chapter',
          id: 'one',
          fields: { title: '第一章', order: 1 },
          expect: null,
          body: '原文',
        },
      ],
    });
    expect(result.error).toBeUndefined();
    const { sessionId } = await rpc<{ sessionId: string }>(page, 'test.start', {
      bookId: id,
      chapterId: 'one',
      addSubject: false,
      reviewOutline: '已经写入的大纲',
    });
    const reviews = (bookId: string) => rpc<EditReviewSnapshot>(page, 'review.bookSnapshot', { bookId });
    await expect.poll(async () => (await reviews(id)).runs.length).toBe(1);
    await rpc(page, 'test.release', { sessionId, step: 'next' });
    await rpc(page, 'test.release', { sessionId, step: 'finish' });
    await expect.poll(async () => (await reviews(id)).runs[0]?.running).toBe(false);
    await button(page, title).click();
    await button(page, '大纲').click();
    const editor = page.getByLabel('Markdown 编辑器', { exact: true });
    await expect(editor).toContainText('已经写入的大纲');
    await editor.press('Control+End');
    await page.keyboard.insertText('未保存的输入');
    await expect(editor).toContainText('未保存的输入');
    await button(page, '返回书库').click();
    await page.evaluate(
      (id) =>
        localStorage.setItem(
          'fiction-writer.session-model.' + id,
          JSON.stringify({
            confirmedModel: { profileId: 'sample', modelEntryId: 'fixture' },
          }),
        ),
      id,
    );
    const query = page.getByLabel('搜索书库');
    await query.fill('实验');
    const row = (id: string) => page.locator(`[data-book-id="${id}"]`);
    const duplicate = async () => {
      await row(id).locator('.book-actions-trigger').click();
      await page.getByRole('menuitem', { name: '复制', exact: true }).click();
    };
    const hold = (hold: boolean) => rpc(page, 'test.holdCopy', { hold });
    const library = () => rpc<LibraryView>(page, 'library.list');
    await hold(true);
    await duplicate();
    const first = page.locator('.book-row').first();
    await expect(first.locator('.book-copy-spinner')).toBeVisible();
    await expect(first.getByRole('button')).toHaveCount(0);
    await expect(first).toContainText('正在复制');
    const pending = (await library()).pendingCopies![0];
    expect(pending.title).toBe(title);
    await expect(rpc(page, 'book.read', { bookId: pending.id })).rejects.toThrow();
    await expect(query).toHaveValue('实验');
    await row(id).locator('.book-title').click();
    await expect(editor).toContainText('未保存的输入');
    await button(page, '返回书库').click();
    const copy = row(pending.id);
    await expect(copy.locator('.book-copy-spinner')).toBeVisible();
    await hold(false);
    await expect(copy.locator('.book-actions-trigger')).toBeVisible();
    await expect(copy.locator('time')).toContainText('创建于');
    await expect(row(id).locator('time')).toContainText('最近编辑于');
    await expect(page.locator('.book-row')).toHaveCount(2);
    expect((await read(pending.id)).body).toBe('已经写入的大纲');
    expect((await reviews(pending.id)).runs).toHaveLength(0);
    expect((await reviews(id)).runs).toHaveLength(1);
    expect(
      (await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId: pending.id })).sessions,
    ).toHaveLength(0);
    const prefs = (bookId: string) =>
      page.evaluate(
        (key) =>
          ['reading-position', 'session-model'].map((part) =>
            localStorage.getItem('fiction-writer.' + part + '.' + key),
          ),
        bookId,
      );
    expect(await prefs(id)).toEqual([expect.any(String), expect.any(String)]);
    expect(await prefs(pending.id)).toEqual([null, null]);
    await copy.locator('.book-title').click();
    await expect(editor).toHaveText('已保存简介');
    await button(page, '返回书库').click();

    await hold(true);
    await duplicate();
    await expect(first.locator('.book-copy-spinner')).toBeVisible();
    const current = await read(id);
    await rpc(page, 'book.doc.write', { bookId: id, doc: { ...current, body: '并发修改' } });
    await hold(false);
    await expect(page.getByRole('alert')).toContainText('重新复制');
    await expect(page.locator('.book-copy-spinner')).toHaveCount(0);
    expect((await library()).books).toHaveLength(2);
    await duplicate();
    await expect.poll(async () => (await library()).books.length).toBe(3);
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('copying from a later page keeps the search and overlapping copies survive reload', async ({}, info) => {
  test.setTimeout(90_000);
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: info.outputPath('app'), FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await firstWindowInChinese(app);
    await (await app.browserWindow(page)).evaluate((win) => win.setSize(900, 720));
    await page.evaluate(async () => {
      for (let i = 0; i < 10; i++) {
        await window.fw.request('book.create', { title: '实验 ' + i, summary: '分页复制' });
      }
    });
    await rpc(page, 'test.holdCopy', { hold: true });
    const search = page.getByLabel('搜索书库');
    await search.fill('实验');
    const previous = button(page, '上一页');
    await button(page, '下一页').click();
    await expect(previous).toBeEnabled();
    const first = page.locator('.book-row').first();
    const id = await first.getAttribute('data-book-id');
    const source = page.locator(`[data-book-id="${id}"]`);
    await source.locator('.book-actions-trigger').press('Enter');
    await page.getByRole('menuitem', { name: '复制', exact: true }).press('Enter');
    await expect(previous).toBeDisabled();
    await expect(first.locator('.book-copy-spinner')).toBeVisible();
    await expect(search).toHaveValue('实验');
    const copy = await rpc<PendingCopy>(page, 'book.duplicate', { bookId: id });
    await page.reload();
    await expect(page.locator('.book-copy-spinner')).toHaveCount(2);
    const view = await rpc<LibraryView>(page, 'library.list');
    const ids = view.pendingCopies!.map((book) => book.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids).toContain(copy.id);
    await rpc(page, 'test.holdCopy', { hold: false });
    for (const id of ids)
      await expect(page.locator(`[data-book-id="${id}"] .book-actions-trigger`)).toBeVisible();
    await expect(page.locator('.book-copy-spinner')).toHaveCount(0);
    expect((await rpc<LibraryView>(page, 'library.list')).books).toHaveLength(12);
  } finally {
    await app.close();
  }
});
