import { holdWorkspaceReply, manualSaves } from './workspace-ipc';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { firstWindowInChinese } from './interface-language';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const editor = (page: Page) => page.getByLabel('Markdown 编辑器');
const chapterText = (title: string, order: number, body: string) =>
  `---\ntitle: ${title}\norder: ${order}\n---\n${body}`;

async function seedBook(
  root: string,
  id: string,
  title: string,
  synopsis: string,
  chapters: Record<string, string> = {},
) {
  const book = join(root, 'library', id);
  await mkdir(join(book, 'chapters'), { recursive: true });
  await writeFile(join(book, 'book.md'), `---\ntitle: ${title}\n---\n${synopsis}`);
  await writeFile(join(book, 'outline.md'), '# 大纲');
  for (const [chapter, content] of Object.entries(chapters))
    await writeFile(join(book, 'chapters', `${chapter}.md`), content);
  return book;
}

function launch(root: string) {
  return electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });
}

type ReadPause = { key: string; method: string; bookId: string; docId?: string };
type ReadControls = {
  seen: (key: string) => number;
  release: (key: string) => void;
};
type MainWithReads = typeof globalThis & { workspaceReads: ReadControls };

// Delay delivery of a real reply without putting test-only gates in the app or occupying the worker.
async function pauseReads(app: ElectronApplication, rules: ReadPause[]) {
  await app.evaluate(({ ipcMain }, rules) => {
    type Handler = (event: Electron.IpcMainInvokeEvent, method: string, args: any) => Promise<unknown>;
    const channel = 'fw:request';
    const original = (
      ipcMain as typeof ipcMain & { _invokeHandlers: Map<string, Handler> }
    )._invokeHandlers.get(channel)!;
    const gates = rules.map((rule) => {
      const { promise, resolve } = Promise.withResolvers<void>();
      return { ...rule, promise, resolve, seen: 0 };
    });
    (globalThis as MainWithReads).workspaceReads = {
      seen: (key) => gates.find((gate) => gate.key === key)!.seen,
      release: (key) => gates.find((gate) => gate.key === key)!.resolve(),
    };
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, method, args) => {
      const gate = gates.find(
        (rule) =>
          rule.method === method &&
          rule.bookId === args?.bookId &&
          (rule.docId === undefined || rule.docId === args?.doc?.id),
      );
      const reply = await original(event, method, args);
      if (gate) {
        gate.seen++;
        await gate.promise;
      }
      return reply;
    });
  }, rules);
  return {
    seen: (key: string) =>
      app.evaluate((_, key) => (globalThis as MainWithReads).workspaceReads.seen(key), key),
    release: (key: string) =>
      app.evaluate((_, key) => (globalThis as MainWithReads).workspaceReads.release(key), key),
  };
}

test('shows the synopsis while the directory is pending and distinguishes empty and unreadable directories', async ({}, info) => {
  const root = info.outputPath('app');
  await seedBook(root, 'first', '等待目录的书', '无需目录也能编辑的简介', {
    one: chapterText('旧书的章节', 1, '旧正文'),
  });
  await seedBook(root, 'empty', '空书', '空书的简介');
  const blocked = await seedBook(root, 'blocked', '目录出错的书', '目录出错也可读的简介');
  // A regular file in place of a directory produces an I/O state rather than a truly empty directory.
  await rmdir(join(blocked, 'chapters'));
  await writeFile(join(blocked, 'chapters'), 'not a directory');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    const reads = await pauseReads(app, [
      { key: 'dir', method: 'book.navigation.read', bookId: 'first' },
    ]);
    await button(page, '等待目录的书').click();
    await expect(page.locator('.workspace-title-text')).toHaveText('等待目录的书');
    await expect(page.getByText('正在读取章节…')).toBeVisible();
    await expect(page.getByText('还没有章节')).toHaveCount(0);
    await expect.poll(() => reads.seen('dir')).toBeGreaterThan(0);
    await expect(editor(page)).toContainText('无需目录也能编辑的简介');
    await expect(editor(page)).toHaveAttribute('contenteditable', 'true');
    await expect(button(page, '新建章节')).toBeDisabled();

    await button(page, '返回书库').click();
    await button(page, '空书').click();
    await expect(page.getByText('还没有章节')).toBeVisible();
    await reads.release('dir');
    await expect(editor(page)).toContainText('空书的简介');
    await expect(page.locator('.workspace-title-text')).toHaveText('空书');
    await expect(button(page, '旧书的章节')).toHaveCount(0);

    await button(page, '返回书库').click();
    await button(page, '目录出错的书').click();
    await expect(page.getByText('无法读取章节目录。')).toBeVisible();
    await expect(page.getByText('还没有章节')).toHaveCount(0);
    await expect(editor(page)).toContainText('目录出错也可读的简介');
  } finally {
    await app.close();
  }
});

test('finds chapters before the synopsis and keeps the latest selection while diagnostics are pending', async ({}, info) => {
  const root = info.outputPath('app');
  const missing = '[断开的链接](chapters/missing.md)';
  const bad = '---\ntitle: [\n---\n';
  const second = chapterText('选读第二章', 2, `正文乙。\n\n${missing}\n\n` + '长章节。'.repeat(2000));
  const book = await seedBook(root, 'long', '大书', '迟到的简介', {
    second,
    first: chapterText('选读第一章', 1, '迟到的正文甲。'),
    broken: bad,
  });
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    await manualSaves(page);
    const reads = await pauseReads(app, [
      { key: 'synopsis', method: 'book.doc.read', bookId: 'long', docId: 'long' },
      { key: 'first', method: 'book.doc.read', bookId: 'long', docId: 'first' },
      { key: 'diagnostics', method: 'book.diagnostics.read', bookId: 'long' },
    ]);
    await button(page, '大书').click();
    await expect.poll(() => reads.seen('synopsis')).toBeGreaterThan(0);
    const chapters = page.getByRole('region', { name: '章节列表' });
    await expect(chapters.getByRole('button')).toHaveText([/选读第一章/, /选读第二章/]);
    await expect(page.getByText('正在读取文档…')).toBeVisible();
    await expect(page.getByText('部分章节无法读取。')).toBeVisible();
    await expect(button(page, '新建章节')).toBeDisabled();
    expect(await reads.seen('diagnostics')).toBe(0);
    await page.getByLabel('查找章节').fill('第一');
    await expect(chapters.getByRole('button')).toHaveCount(1);
    await button(page, '选读第一章').click();
    await expect.poll(() => reads.seen('first')).toBeGreaterThan(0);
    await page.getByLabel('查找章节').fill('第二');
    await button(page, '选读第二章').click();
    await expect(editor(page)).toContainText('正文乙。');
    await expect(editor(page)).toHaveAttribute('contenteditable', 'true');
    await expect(button(page, '上移章节')).toBeDisabled();
    await expect.poll(() => reads.seen('diagnostics')).toBeGreaterThan(0);
    const pending = await reads.seen('diagnostics');
    await expect(button(page, '文件读取提示 (1)')).toBeVisible();
    await editor(page).fill('诊断尚未返回时写下的草稿。');
    await reads.release('first');
    await reads.release('synopsis');
    await page.getByLabel('查找章节').fill('第一');
    await button(page, '选读第一章').click();
    await expect(editor(page)).toContainText('迟到的正文甲。');
    await page.getByLabel('查找章节').fill('第二');
    await button(page, '选读第二章').click();
    await expect(editor(page)).toContainText('诊断尚未返回时写下的草稿。');
    expect(await reads.seen('diagnostics')).toBe(pending);
    // The superseded response contains only the original broken reference.
    // Hold both deliveries until the newer scan has read a second broken link.
    await writeFile(
      join(book, 'chapters', 'first.md'),
      chapterText('更新后的第一章', 1, '[新增断链](chapters/another.md)'),
    );
    await expect.poll(() => reads.seen('diagnostics')).toBeGreaterThan(pending);
    await reads.release('diagnostics');
    await button(page, '文件读取提示 (3)').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(/chapter\/broken/)).toHaveCount(1);
    await expect(dialog.getByText(/chapter\/missing/)).toBeVisible();
    await expect(dialog.getByText(/chapter\/another/)).toBeVisible();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(page.getByRole('heading', { name: '选读第二章' })).toBeVisible();
    await expect(editor(page)).toContainText('诊断尚未返回时写下的草稿。');
    expect(await readFile(join(book, 'chapters', 'second.md'), 'utf8')).toBe(second);
    expect(await readFile(join(book, 'chapters', 'broken.md'), 'utf8')).toBe(bad);
  } finally {
    await app.close();
  }
});

test('a late read error cannot replace a newer selection and a current error can be retried', async ({}, info) => {
  const root = info.outputPath('app');
  const bookId = 'retry';
  await seedBook(root, bookId, '选章重试', '简介', {
    one: chapterText('第一章', 1, '正文甲'),
    two: chapterText('第二章', 2, '正文乙'),
  });
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    await button(page, '选章重试').click();
    await expect(editor(page)).toHaveText('简介');
    const failNext = () =>
      holdWorkspaceReply(app, {
        method: 'book.doc.read',
        bookId,
        docId: 'one',
        phase: 'before',
        beforeReply: { error: '读取重试夹具' },
      });
    const late = await failNext();
    await button(page, '第一章').click();
    await late.wait();
    await button(page, '第二章').click();
    await expect(editor(page)).toHaveText('正文乙');
    const original = await editor(page).elementHandle();
    await late.release();
    await button(page, '第二章').click();
    await expect(editor(page)).toHaveText('正文乙');
    await expect(page.getByText('读取重试夹具')).toHaveCount(0);
    expect(await original!.evaluate((element) => element.isConnected)).toBe(true);

    const current = await failNext();
    await button(page, '第一章').click();
    await current.wait();
    await current.release();
    await expect(page.getByText('读取重试夹具')).toBeVisible();
    await expect(editor(page)).toHaveCount(0);
    await button(page, '第一章').click();
    await expect(editor(page)).toHaveText('正文甲');
    await expect(page.getByText('读取重试夹具')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('body-only changes recheck the real revision and an unreadable directory does not remove a draft', async ({}, info) => {
  const root = info.outputPath('app');
  const content = (body: string) => chapterText('修改中的章节', 1, body);
  const book = await seedBook(root, 'drafts', '改稿的书', '改稿简介', { one: content('初始正文。') });
  const chapters = join(book, 'chapters');
  const file = join(chapters, 'one.md');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    await manualSaves(page);
    await button(page, '改稿的书').click();
    await button(page, '修改中的章节').click();
    await expect(editor(page)).toContainText('初始正文。');
    await writeFile(file, content('外部保存的正文。'));
    await expect(editor(page)).toContainText('外部保存的正文。');
    await editor(page).fill('作者的未保存草稿。');
    await writeFile(file, content('第二次外部保存。'));
    await expect(page.getByText('磁盘上的文档已变化，未保存的文字仍保留。')).toBeVisible();
    await expect(editor(page)).toContainText('作者的未保存草稿。');
    await expect(button(page, '保存')).toBeDisabled();

    const held = join(book, 'held-one.md');
    await rename(file, held);
    await rmdir(chapters);
    await writeFile(chapters, 'not a directory');
    await expect(page.getByText('无法读取章节目录。')).toBeVisible();
    await expect(page.getByText('暂时无法读取文档，未保存的文字仍保留。')).toBeVisible();
    await expect(page.getByText('所选文档已移除。')).toHaveCount(0);

    await unlink(held);
    await unlink(chapters);
    await mkdir(chapters);
    await expect(page.getByText('所选文档已移除。')).toBeVisible();
    await expect(button(page, '复制未保存文字')).toBeVisible();
    await expect(editor(page)).toContainText('改稿简介');
    await page.keyboard.press('Control+s');
    await expect
      .poll(() => readFile(file).catch((error: NodeJS.ErrnoException) => error.code))
      .toBe('ENOENT');
  } finally {
    await app.close();
  }
});
