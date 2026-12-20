import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { firstWindowInChinese } from './interface-language';
import { holdWorkspaceReply } from './workspace-ipc';
import { guideMethods } from '../../shared/guide-rpc';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const click = (page: Page, name: string) => button(page, name).dispatchEvent('click');
const editor = (page: Page) => page.getByLabel('Markdown 编辑器', { exact: true });
const chapter = (n: number) => '稿件' + n;
const file = (root: string, id: string, n: number) => join(root, 'library', id, 'chapters', n + '.md');
async function seed(root: string, id = 'alpha', count = 2) {
  const dir = join(root, 'library', id);
  await mkdir(join(dir, 'chapters'), { recursive: true });
  await writeFile(join(dir, 'book.md'), '---\ntitle: ' + id + '\n---\n简介');
  await writeFile(join(dir, 'outline.md'), '# 初始大纲');
  for (let i = 1; i <= count; i += 25) {
    await Promise.all(
      Array.from({ length: Math.min(count - i + 1, 25) }, (_, j) => {
        const n = i + j;
        return writeFile(
          file(root, id, n),
          '---\ntitle: ' + chapter(n) + '\norder: ' + n + '\n---\n原稿' + n,
        );
      }),
    );
  }
}
const launch = (root: string) =>
  electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
async function select(page: Page, n: number) {
  await click(page, chapter(n));
  await expect(editor(page)).toHaveText('原稿' + n);
}
async function start(root: string) {
  const app = await launch(root);
  const page = await firstWindowInChinese(app);
  await click(page, 'alpha');
  await select(page, 1);
  return { app, page };
}
const gate = (page: Page, hold?: boolean) =>
  page.evaluate((hold) => window.fw.request<boolean>('test.holdSave', { hold }), hold);
const changed = (root: string, id: string, n: number, value: string) =>
  expect.poll(() => readFile(file(root, id, n), 'utf8'), { timeout: 12000 }).toContain(value);

for (const alreadySaving of [true, false])
  test(
    'switch while the worker holds an actual save: already running = ' + alreadySaving,
    async ({}, info) => {
      const root = info.outputPath('app');
      await seed(root);
      const { app, page } = await start(root);
      const write = await holdWorkspaceReply(app, {
        method: 'book.doc.write',
        bookId: 'alpha',
        docId: '1',
      });
      try {
        await gate(page, true);
        await editor(page).fill('第一章最终稿');
        if (alreadySaving) await expect.poll(() => gate(page)).toBe(true);
        await click(page, chapter(2));
        await expect.poll(() => gate(page)).toBe(true);
        const startTime = Date.now();
        await expect(editor(page)).toHaveText('原稿2');
        await expect(button(page, '保存')).toBeDisabled();
        await editor(page).fill('第二章独立输入');
        await expect(button(page, '保存')).toBeEnabled();
        await editor(page).press('Control+z');
        await expect(editor(page)).toHaveText('原稿2');
        await editor(page).press('Control+y');
        await expect(editor(page)).toHaveText('第二章独立输入');
        const search = page.getByRole('textbox', { name: '查找章节' });
        await search.fill('稿件2');
        await expect(page.locator('.chapter-row')).toHaveCount(1);
        await new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, 3000 - (Date.now() - startTime))),
        );
        expect(await readFile(file(root, 'alpha', 1), 'utf8')).toContain('原稿1');
        await gate(page, false);
        const report = await write.wait<{ error?: string }>();
        await write.release();
        expect(report?.error).toBeUndefined();
        await changed(root, 'alpha', 1, '第一章最终稿');
        await changed(root, 'alpha', 2, '第二章独立输入');
        await expect(editor(page)).toHaveText('第二章独立输入');
      } finally {
        await gate(page, false);
        await write.release();
        // Do not leave a failed synthetic save waiting on an interactive quit dialog.
        if (await page.locator('.save-issues').count())
          await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy());
        else await app.close();
      }
    },
  );

test('closing waits for a pending guide save and flushes manuscript edits made during that wait', async ({}, info) => {
  const root = info.outputPath('app');
  await seed(root);
  const { app, page } = await start(root);
  const guide = await holdWorkspaceReply(app, { method: guideMethods.save });
  try {
    await click(page, '设置');
    await click(page, '写作指南');
    await editor(page).fill('只在指南中保存');
    await button(page, '保存').click();
    await guide.wait();
    await click(page, '返回小说');
    await expect(editor(page)).toHaveText('原稿1');
    const win = await app.browserWindow(page);
    await win.evaluate((window) => window.close());
    await editor(page).fill('在等待期间继续写作');
    const closed = app.waitForEvent('close');
    await guide.release();
    await closed;
    expect(await readFile(file(root, 'alpha', 1), 'utf8')).toContain('在等待期间继续写作');
    expect(
      await readFile(join(root, 'state', 'writing-guides', 'overrides', 'chapter-guide.md'), 'utf8'),
    ).toBe('只在指南中保存');
  } finally {
    if (!page.isClosed()) {
      await guide.release();
      await app.close();
    }
  }
});

test('a canceled composition keeps confirmed text and a final candidate survives immediate navigation', async ({}, info) => {
  const root = info.outputPath('app');
  await seed(root);
  const { app, page } = await start(root);
  const ime = await page.context().newCDPSession(page);
  const compose = (text: string) =>
    ime.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  try {
    const body = editor(page);
    await body.press('Control+End');
    await page.keyboard.insertText('😀');
    await compose('pin');
    await expect(body).toHaveText('原稿1😀pin');
    await compose('');
    await expect(body).toHaveText('原稿1😀');
    await expect(page.locator('.editor-count')).toHaveText('4 字符');
    await compose('yin');
    await ime.send('Input.insertText', { text: '音' });
    await click(page, chapter(2));
    await expect(body).toHaveText('原稿2');
    await changed(root, 'alpha', 1, '原稿1😀音');
    await click(page, chapter(1));
    await expect(body).toHaveText('原稿1😀音');
    await expect(page.locator('.editor-count')).toHaveText('5 字符');
    await expect(page.locator('.markdown-preview')).toHaveText('原稿1😀音');
  } finally {
    await ime.detach();
    await app.close();
  }
});

test('ten chapters, a matching ID in another book and close with the last edit', async ({}, info) => {
  test.setTimeout(100000);
  const root = info.outputPath('app');
  await seed(root, 'alpha', 10);
  await seed(root, 'beta');
  const { app, page } = await start(root);
  try {
    for (let n = 1; n <= 10; n++) {
      if (n !== 1) await select(page, n);
      await editor(page).fill('alpha:' + n + '。');
    }
    await click(page, '返回书库');
    await click(page, 'beta');
    await select(page, 1);
    await editor(page).fill('最后一字');
  } finally {
    await app.close();
  }
  for (let n = 1; n <= 10; n++)
    expect(await readFile(file(root, 'alpha', n), 'utf8')).toContain('alpha:' + n + '。');
  expect(await readFile(file(root, 'beta', 1), 'utf8')).toContain('最后一字');
});

test('a failed save follows the author to another chapter, cancel close and retry safely', async ({}, info) => {
  const root = info.outputPath('app');
  await seed(root);
  const { app, page } = await start(root);
  const fail = await holdWorkspaceReply(app, {
    method: 'book.doc.write',
    bookId: 'alpha',
    docId: '1',
    phase: 'before',
    beforeReply: {
      result: { committed: [], pending: [{ type: 'chapter', id: '1' }], error: '模拟磁盘失败' },
    },
  });
  try {
    await editor(page).fill('需要重试');
    await select(page, 2);
    await fail.wait();
    await fail.release();
    await editor(page).fill('不受影响');
    await changed(root, 'alpha', 2, '不受影响');
    const win = await app.browserWindow(page);
    await win.evaluate((win) => {
      win.close();
      win.close();
    });
    await expect(page.getByRole('dialog')).toContainText('未确认保存');
    await click(page, '返回处理');
    await click(page, '待处理稿件 (1)');
    await expect(page.getByRole('dialog')).toContainText('稿件1');
    await click(page, '返回处理');
    await expect(editor(page)).toHaveText('需要重试');
    await click(page, '重试');
    await changed(root, 'alpha', 1, '需要重试');
    await expect(page.locator('.save-issues')).toHaveCount(0);
  } finally {
    await fail.release();
    await app.close();
  }
});

test('empty outline stays unsaved through preview, blur and a cancelled close', async ({}, info) => {
  const root = info.outputPath('app');
  await seed(root);
  const { app, page } = await start(root);
  try {
    await click(page, '大纲');
    await expect(editor(page)).toHaveText('# 初始大纲');
    await editor(page).fill(' ');
    await click(page, '预览');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.getByText('等待手动保存', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const win = await app.browserWindow(page);
    await win.evaluate((win) => win.close());
    await expect(page.getByRole('dialog')).toContainText('未确认保存');
    await page.keyboard.press('Escape');
    expect(await readFile(join(root, 'library', 'alpha', 'outline.md'), 'utf8')).toBe('# 初始大纲');
    await click(page, '源码');
    await editor(page).fill('# 安全修改');
    await click(page, '预览');
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
  } finally {
    await app.close();
  }
});

test('default-on editors share a preference but keep properties and drafts separate', async ({}, info) => {
  test.setTimeout(80000);
  const root = info.outputPath('app');
  await seed(root);
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    await click(page, '设置');
    const option = page.getByRole('checkbox', { name: '自动保存', exact: true });
    await expect(option).toBeChecked();
    await click(page, '书库');
    await page.evaluate(() =>
      window.fw.request('book.changes.write', {
        bookId: 'alpha',
        changes: [
          {
            type: 'subject',
            id: 'person',
            fields: { name: '林七', kind: 'character' },
            expect: null,
            body: '人物说明',
          },
          {
            type: 'clue',
            id: 'bell',
            fields: { title: '铃声', subjectIds: ['person'] },
            expect: null,
            body: '伏笔说明',
          },
        ],
      }),
    );
    await click(page, 'alpha');
    const body = editor(page);
    await expect(body).toHaveText('简介');
    await body.fill('离开前的简介');
    await click(page, '主体');
    await click(page, '林七');
    await expect(body).toHaveText('人物说明');
    await body.fill('编辑中的人物');
    await click(page, '编辑资料');
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('名称').fill('林八');
    await page.waitForTimeout(2200);
    const saved = (type: string, id: string) =>
      page.evaluate(
        ([type, id]) =>
          window.fw.request<{ body: string; fields: { name?: string; subjectIds?: string[] } }>(
            'book.doc.read',
            { bookId: 'alpha', doc: { type, id } },
          ),
        [type, id],
      );
    expect((await saved('subject', 'person')).body).toBe('人物说明');
    await dialog.getByLabel('名称').press('Control+s');
    await expect(dialog).toHaveCount(0);
    await click(page, '伏笔');
    await page.getByRole('button', { name: /^铃声/ }).dispatchEvent('click');
    await expect(body).toHaveText('伏笔说明');
    await body.fill('伏笔内容');
    await click(page, '设置');
    await expect
      .poll(() => saved('clue', 'bell'))
      .toMatchObject({ body: '伏笔内容', fields: { subjectIds: ['person'] } });
    expect(await saved('subject', 'person')).toMatchObject({
      body: '编辑中的人物',
      fields: { name: '林八' },
    });
    expect((await saved('book', 'alpha')).body).toBe('离开前的简介');
    await option.uncheck();
    await page.reload();
    await click(page, '设置');
    await expect(option).not.toBeChecked();
  } finally {
    await app.close();
  }
});

test('a late write receipt cannot clear the draft after external replacement', async ({}, info) => {
  const root = info.outputPath('app');
  await seed(root);
  const { app, page } = await start(root);
  const held = await holdWorkspaceReply(app, { method: 'book.doc.write', bookId: 'alpha', docId: '1' });
  try {
    const body = editor(page);
    await body.fill('我的输入');
    await held.wait();
    await body.fill('我的最新输入');
    const target = file(root, 'alpha', 1);
    const updated = (await readFile(target, 'utf8')).replace('我的输入', '外部替换');
    await writeFile(target, updated);
    await held.release();
    await expect(page.locator('.editor-meta')).toContainText('存在编辑冲突');
    await expect(body).toHaveText('我的最新输入');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(button(page, '保存')).toBeDisabled();
    await click(page, '重载文件');
    await expect(body).toHaveText('外部替换');
    expect(await readFile(target, 'utf8')).toBe(updated);
  } finally {
    await held.release();
    await app.close();
  }
});

test('a scripted AI outline commit wins a revision race without erasing the author draft', async ({}, info) => {
  const root = info.outputPath('app');
  await seed(root);
  const { app, page } = await start(root);
  const hold = await holdWorkspaceReply(app, {
    method: 'book.doc.write',
    bookId: 'alpha',
    docId: 'outline',
    phase: 'before',
  });
  try {
    await click(page, '大纲');
    await expect(editor(page)).toHaveText('# 初始大纲');
    await editor(page).fill('作者未提交的段落');
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await hold.wait();
    const { sessionId } = await page.evaluate(() =>
      window.fw.request<{ sessionId: string }>('test.start', {
        bookId: 'alpha',
        chapterId: '1',
        reviewOutline: '脚本提交的内容',
        addSubject: false,
      }),
    );
    const file = join(root, 'library', 'alpha', 'outline.md');
    await expect.poll(() => readFile(file, 'utf8')).toBe('脚本提交的内容');
    await hold.release();
    await expect(button(page, '重载文件')).toBeVisible();
    await expect(editor(page)).toContainText('作者未提交的段落');
    await expect(button(page, '保存')).toBeDisabled();
    await page.evaluate((id) => window.fw.request('session.stop', { id }), sessionId);
    await click(page, '重载文件');
    await expect(editor(page)).toContainText('脚本提交的内容');
    expect(await readFile(file, 'utf8')).toBe('脚本提交的内容');
  } finally {
    await hold.release();
    await app.close();
  }
});

test('timeout returns to the editor and a late receipt cannot close the window', async ({}, info) => {
  const root = info.outputPath('app');
  await seed(root);
  const { app, page } = await start(root);
  const hold = await holdWorkspaceReply(app, { method: 'book.doc.write', bookId: 'alpha', docId: '1' });
  try {
    const win = await app.browserWindow(page);
    await editor(page).fill('超时输入');
    await win.evaluate((win) => win.close());
    await hold.wait();
    const back = button(page, '返回处理');
    await expect(back).toBeVisible({ timeout: 15000 });
    await expect(back).toBeFocused();
    await back.press('Enter');
    await hold.release();
    await expect(page.locator('.editor-meta')).toContainText('已保存');
    await editor(page).fill('');
    await win.evaluate((win) => win.close());
    await expect(back).toBeVisible();
    const exited = app.waitForEvent('close');
    await click(page, '放弃未保存的修改并退出');
    await exited;
    expect(await readFile(file(root, 'alpha', 1), 'utf8')).toContain('超时输入');
  } finally {
    if (!page.isClosed()) {
      await hold.release();
      await app.close();
    }
  }
});
