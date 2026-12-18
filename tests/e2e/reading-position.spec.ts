import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BookSummary, Change, Manuscript, WriteReport } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';
import { modelFixtureRpc } from './model-fixtures';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const modeButton = (page: Page, name: '源码' | '分屏' | '预览') =>
  page.getByRole('group', { name: 'Markdown 显示模式' }).getByRole('button', { name, exact: true });
const editorScroller = (page: Page) => page.locator('.cm-scroller');
const editorContent = (page: Page) => page.locator('.cm-content');
const previewPane = (page: Page) => page.getByRole('region', { name: 'Markdown 预览', exact: true });
const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);

function makeLongBody(prefix: string, paragraphs = 70) {
  return Array.from(
    { length: paragraphs },
    (_, index) => `${prefix} 第 ${index + 1} 段：窗外雾气沉沉，灯火在海面上拖出长长的倒影。`,
  ).join('\n\n');
}

async function launch(root: string, width = 1320, height = 860) {
  const app = await electron.launch({
    args: ['--disable-smooth-scrolling', '.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
  const page = await firstWindowInChinese(app);
  const win = await app.browserWindow(page);
  await win.evaluate((window, [w, h]) => window.setSize(w, h), [width, height] as const);
  return { app, page };
}

async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  const win = await app.browserWindow(page);
  await win.evaluate((window, [w, h]) => window.setSize(w, h), [width, height] as const);
  await expect
    .poll(async () => {
      const [w, h] = await win.evaluate((window) => window.getSize());
      return Math.max(Math.abs(w - width), Math.abs(h - height));
    })
    .toBeLessThanOrEqual(3);
}

async function seedBook(page: Page, title: string, prefix: string) {
  const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
    title,
    summary: makeLongBody(`${prefix}-简介`, 40),
  });
  const outline = { type: 'outline', id: 'outline' } as const;
  const savedOutline = await rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline });
  const changes: Change[] = [
    {
      ...outline,
      expect: savedOutline.revision,
      fields: savedOutline.fields,
      body: makeLongBody(`${prefix}-大纲`, 65),
    },
    {
      type: 'chapter',
      id: 'chapter-1',
      expect: null,
      fields: { title: `${prefix}第一章`, order: 1 },
      body: makeLongBody(`${prefix}-第一章`, 65),
    },
    {
      type: 'chapter',
      id: 'chapter-2',
      expect: null,
      fields: { title: `${prefix}第二章`, order: 2 },
      body: makeLongBody(`${prefix}-第二章`, 80),
    },
    {
      type: 'subject',
      id: 'subject-1',
      expect: null,
      fields: { name: `${prefix}核心人物`, kind: 'character' },
      body: makeLongBody(`${prefix}-人物`, 65),
    },
    {
      type: 'clue',
      id: 'clue-1',
      expect: null,
      fields: { title: `${prefix}关键伏笔` },
      body: makeLongBody(`${prefix}-伏笔`, 65),
    },
  ];
  const report = await rpc<WriteReport>(page, 'book.changes.write', { bookId, changes });
  expect(report.error).toBeUndefined();
  expect(report.committed).toHaveLength(changes.length);
  return bookId;
}

async function readStoredPosition(page: Page, bookId: string) {
  return page.evaluate((id) => {
    const raw = localStorage.getItem(`fiction-writer.reading-position.${id}`);
    return raw
      ? (JSON.parse(raw) as { doc: { type: string; id: string }; viewportLine?: number })
      : null;
  }, bookId);
}

async function scrollPaneTo(pane: Locator, fraction: number) {
  await pane.evaluate((el, ratio) => {
    el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * ratio);
  }, fraction);
}

async function topVisiblePreviewLine(page: Page) {
  return previewPane(page).evaluate((el) => {
    const containerTop = el.getBoundingClientRect().top;
    const blocks = Array.from(el.querySelectorAll<HTMLElement>('[data-source-start]'));
    const firstVisible = blocks.find((block) => block.getBoundingClientRect().bottom > containerTop + 2);
    return firstVisible ? Number(firstVisible.dataset.sourceStart) : 0;
  });
}

test('restores chapter and viewport line after returning to library and restarting without flashing basic info or focusing editor', async ({}, info) => {
  const root = info.outputPath('app');
  let session = await launch(root);
  try {
    const bookId = await seedBook(session.page, '星锋纪元', '星锋');
    await button(session.page, '星锋纪元').click();
    await expect(heading(session.page, '基本信息')).toBeVisible();

    await button(session.page, '星锋第二章').click();
    await expect(heading(session.page, '星锋第二章')).toBeVisible();
    await modeButton(session.page, '分屏').click();
    await expect(previewPane(session.page)).toContainText('星锋-第二章 第 80 段');

    await scrollPaneTo(editorScroller(session.page), 0.52);
    await expect
      .poll(async () => (await readStoredPosition(session.page, bookId))?.viewportLine ?? 0)
      .toBeGreaterThan(50);
    const saved = await readStoredPosition(session.page, bookId);
    expect(saved?.doc).toEqual({ type: 'chapter', id: 'chapter-2' });
    const savedLine = saved!.viewportLine!;
    const beforeTopLine = await topVisiblePreviewLine(session.page);
    expect(beforeTopLine).toBeGreaterThan(50);

    await button(session.page, '返回书库').click();
    const row = session.page.locator('.book-row', { hasText: '星锋纪元' });
    await expect(row).toBeVisible();
    // Library rows must not display extra reading-position badges or chapter progress labels.
    await expect(row).not.toContainText('星锋第二章');
    await expect(row).not.toContainText('上次');
    await expect(row).not.toContainText('继续');

    await session.app.close();
    session = await launch(root);
    const { page } = session;

    // Record every heading text rendered after clicking the book to prove Basic Info never flashes.
    await page.evaluate(() => {
      const seen: string[] = [];
      const observer = new MutationObserver(() => {
        const h1 = document.querySelector('.workspace-title h1');
        if (h1?.textContent) seen.push(h1.textContent);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      (
        window as unknown as { __seenHeadings: string[]; __headingObserver: MutationObserver }
      ).__seenHeadings = seen;
      (window as unknown as { __headingObserver: MutationObserver }).__headingObserver = observer;
    });

    await button(page, '星锋纪元').click();
    await expect(heading(page, '星锋第二章')).toBeVisible();
    await expect(previewPane(page)).toContainText('星锋-第二章 第 80 段');

    const seenHeadings = await page.evaluate(() => {
      const w = window as unknown as { __seenHeadings: string[]; __headingObserver: MutationObserver };
      w.__headingObserver.disconnect();
      return w.__seenHeadings;
    });
    expect(seenHeadings).not.toContain('基本信息');

    await expect
      .poll(async () => Math.abs((await topVisiblePreviewLine(page)) - beforeTopLine))
      .toBeLessThanOrEqual(6);
    await expect.poll(() => editorScroller(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(200);
    await expect(editorContent(page)).not.toBeFocused();
    expect((await readStoredPosition(page, bookId))?.viewportLine).toBeCloseTo(savedLine, 0);
  } finally {
    await session.app.close();
  }
});

test('restores asset details, list views, and outline independently per book across modes and window widths', async ({}, info) => {
  // Hidden Windows desktops can throttle these repeated page transitions to one frame per second.
  test.slow();
  const root = info.outputPath('app');
  const { app, page } = await launch(root);
  try {
    const bookA = await seedBook(page, '星锋纪元', '星锋');
    const bookB = await seedBook(page, '沧海余烬', '沧海');

    // Book A: subject detail scrolled down.
    await button(page, '星锋纪元').click();
    await button(page, '主体').click();
    await button(page, '星锋核心人物').click();
    await expect(heading(page, '星锋核心人物')).toBeVisible();
    await modeButton(page, '分屏').click();
    await expect(previewPane(page)).toContainText('星锋-人物 第 65 段');
    await scrollPaneTo(editorScroller(page), 0.55);
    await expect
      .poll(async () => (await readStoredPosition(page, bookA))?.viewportLine ?? 0)
      .toBeGreaterThan(40);
    const subjectLineA = await topVisiblePreviewLine(page);
    await button(page, '返回书库').click();

    // Book B: whole-book outline scrolled down, then switch mode to preview and resize window narrower.
    await button(page, '沧海余烬').click();
    await button(page, '大纲').click();
    await expect(heading(page, '大纲')).toBeVisible();
    await expect(previewPane(page)).toContainText('沧海-大纲 第 65 段');
    await scrollPaneTo(editorScroller(page), 0.6);
    await expect
      .poll(async () => (await readStoredPosition(page, bookB))?.viewportLine ?? 0)
      .toBeGreaterThan(45);
    const outlineLineB = await topVisiblePreviewLine(page);

    await modeButton(page, '预览').click();
    await resize(app, page, 820, 560);
    await button(page, '返回书库').click();

    // Reopen Book A in preview mode at narrower width: lands on subject detail aligned to the same logical line.
    await button(page, '星锋纪元').click();
    await expect(heading(page, '星锋核心人物')).toBeVisible();
    await expect(previewPane(page)).toContainText('星锋-人物 第 65 段');
    await expect
      .poll(async () => Math.abs((await topVisiblePreviewLine(page)) - subjectLineA))
      .toBeLessThanOrEqual(8);
    await expect(editorContent(page)).not.toBeFocused();

    // Navigate Book A to clue list view (no viewportLine stored) and return.
    await button(page, '伏笔').click();
    await expect(heading(page, '伏笔')).toBeVisible();
    await expect.poll(() => readStoredPosition(page, bookA)).toEqual({ doc: { type: 'clue', id: '' } });
    await button(page, '返回书库').click();

    // Reopen Book B: still restores Book B's outline at its logical line.
    await button(page, '沧海余烬').click();
    await expect(heading(page, '大纲')).toBeVisible();
    await expect(previewPane(page)).toContainText('沧海-大纲 第 65 段');
    await expect
      .poll(async () => Math.abs((await topVisiblePreviewLine(page)) - outlineLineB))
      .toBeLessThanOrEqual(8);
    // Switch to source mode and reopen Book B's clue detail, then verify source-only restore.
    await modeButton(page, '源码').click();
    await button(page, '伏笔').click();
    await page.getByRole('button', { name: /^沧海关键伏笔/ }).click();
    await expect(heading(page, '沧海关键伏笔')).toBeVisible();
    await scrollPaneTo(editorScroller(page), 0.5);
    await expect
      .poll(async () => (await readStoredPosition(page, bookB))?.viewportLine ?? 0)
      .toBeGreaterThan(35);
    await button(page, '返回书库').click();

    // Reopen Book A -> restores clue list view.
    await button(page, '星锋纪元').click();
    await expect(heading(page, '伏笔')).toBeVisible();
    await expect(page.getByRole('button', { name: /^星锋关键伏笔/ })).toBeVisible();
    await button(page, '返回书库').click();

    // Reopen Book B -> restores clue detail in source mode.
    await button(page, '沧海余烬').click();
    await expect(heading(page, '沧海关键伏笔')).toBeVisible();
    await expect.poll(() => editorScroller(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(150);
    await expect(editorContent(page)).not.toBeFocused();
  } finally {
    await app.close();
  }
});

test('clamps shortened documents, falls back when saved files are deleted, and clears position on permanent purge', async ({}, info) => {
  test.slow();
  const root = info.outputPath('app');
  const { app, page } = await launch(root);
  try {
    const bookId = await seedBook(page, '回退与清理测试', '回退');
    const keepId = await seedBook(page, '保留作品', '保留');

    // Save a position for keepId so we can confirm purging bookId does not affect keepId.
    await button(page, '保留作品').click();
    await button(page, '大纲').click();
    await expect(heading(page, '大纲')).toBeVisible();
    await button(page, '返回书库').click();

    // Scroll deep into chapter-2 of bookId.
    await button(page, '回退与清理测试').click();
    await button(page, '回退第二章').click();
    await expect(heading(page, '回退第二章')).toBeVisible();
    await modeButton(page, '分屏').click();
    await scrollPaneTo(editorScroller(page), 0.85);
    await expect
      .poll(async () => (await readStoredPosition(page, bookId))?.viewportLine ?? 0)
      .toBeGreaterThan(100);
    await button(page, '返回书库').click();

    // Externally shorten chapter-2 so the saved line exceeds the new document length.
    const chapter2Path = join(root, 'library', bookId, 'chapters', 'chapter-2.md');
    const shortenedBody = makeLongBody('缩短后第二章', 25);
    await writeFile(chapter2Path, `---\ntitle: 回退第二章\norder: 2\n---\n${shortenedBody}`);

    await button(page, '回退与清理测试').click();
    await expect(heading(page, '回退第二章')).toBeVisible();
    await expect(previewPane(page)).toContainText('缩短后第二章 第 25 段');
    await expect
      .poll(() => previewPane(page).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
      .toBeLessThanOrEqual(4);
    await expect
      .poll(() =>
        editorScroller(page).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
      )
      .toBeLessThanOrEqual(4);

    // Return to library, delete chapter-2 externally, reopen -> falls back to Basic Info and updates record.
    await button(page, '返回书库').click();
    await unlink(chapter2Path);
    await button(page, '回退与清理测试').click();
    await expect(heading(page, '基本信息')).toBeVisible();
    await expect
      .poll(() => readStoredPosition(page, bookId))
      .toEqual({ doc: { type: 'book', id: bookId } });

    // Navigate to subject-1, return to library, delete subject-1 externally, reopen -> falls back to Subject list.
    await button(page, '主体').click();
    await button(page, '回退核心人物').click();
    await expect(heading(page, '回退核心人物')).toBeVisible();
    await button(page, '返回书库').click();
    await unlink(join(root, 'library', bookId, 'subjects', 'subject-1.md'));
    await button(page, '回退与清理测试').click();
    await expect(heading(page, '主体')).toBeVisible();
    await expect
      .poll(() => readStoredPosition(page, bookId))
      .toEqual({ doc: { type: 'subject', id: '' } });

    // Move bookId to trash -> reading position stays intact; restore -> still intact; purge -> cleared.
    await button(page, '返回书库').click();
    await button(page, '回退与清理测试 的操作').click();
    await page.getByRole('menuitem', { name: '删除', exact: true }).click();
    await expect(button(page, '回退与清理测试')).toHaveCount(0);
    expect(await readStoredPosition(page, bookId)).toEqual({ doc: { type: 'subject', id: '' } });

    await page.getByRole('tab', { name: /回收站/ }).click();
    await button(page, '清理').click();
    let confirm = page.getByRole('dialog', { name: '永久删除' });
    await confirm.getByRole('button', { name: '取消' }).click();
    expect(await readStoredPosition(page, bookId)).toEqual({ doc: { type: 'subject', id: '' } });

    await button(page, '清理').click();
    confirm = page.getByRole('dialog', { name: '永久删除' });
    await confirm.getByRole('button', { name: '永久删除', exact: true }).click();
    await expect(page.getByRole('tab', { name: /回收站/ })).toHaveText(/回收站\s*0\s*本/);
    await expect.poll(() => readStoredPosition(page, bookId)).toBeNull();
    expect(await readStoredPosition(page, keepId)).toEqual({ doc: { type: 'outline', id: 'outline' } });
  } finally {
    await app.close();
  }
});
