import { manualSaves } from './workspace-ipc';
import { modelFixtureRpc } from './model-fixtures';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BookSummary, Manuscript, ModelProfile, WriteReport } from '../../shared/contracts';
import { expectComposerSelection, openComposerModelPicker } from './composer-controls';
import { firstWindowInChinese } from './interface-language';

const title = '小说布局验收';
const chapterTitle = '小说的长章节标题用于验证窄窗口操作仍能在工具栏中显示'.repeat(2);
const longBody = Array.from(
  { length: 64 },
  (_, index) => `第 ${index + 1} 段 ${'夜色沿着河岸延伸，穿过远处的长桥。'.repeat(6)}`,
).join('\n\n');

const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
const button = (page: Page | Locator, name: string) => page.getByRole('button', { name, exact: true });
const navSeparator = (page: Page) => page.getByRole('separator', { name: '调整小说导航宽度' });
const aiSeparator = (page: Page) => page.getByRole('separator', { name: '调整 AI 面板宽度' });
const modeButton = (page: Page, name: string) =>
  button(page.getByRole('group', { name: 'Markdown 显示模式' }), name);
const width = async (separator: Locator) => Number(await separator.getAttribute('aria-valuenow'));
const expectWidth = (separator: Locator, value: number) =>
  expect(separator).toHaveAttribute('aria-valuenow', String(value));

function launch(root: string) {
  return electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
}

async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  const win = await app.browserWindow(page);
  await win.evaluate((window, [w, h]) => window.setSize(w, h), [width, height]);
  const contentSize = await win.evaluate((window) => window.getContentSize());
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(contentSize);
}

async function drag(page: Page, separator: Locator, dx: number, verifyDuringDrag?: () => Promise<void>) {
  const bounds = await separator.boundingBox();
  if (!bounds) throw new Error('The sidebar separator is hidden');
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + dx, y + 22, { steps: 5 });
    await verifyDuringDrag?.();
  } finally {
    await page.mouse.up();
  }
}

async function openNovel(page: Page) {
  await button(page, `${title}`).click();
  await button(page, chapterTitle).click();
}

async function seedNovel(page: Page) {
  const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
    title,
    summary: '布局验收数据。',
  });
  const result = await rpc<WriteReport>(page, 'book.changes.write', {
    bookId,
    changes: [
      {
        type: 'chapter',
        id: 'chapter-one',
        expect: null,
        fields: { title: chapterTitle, order: 1 },
        body: longBody,
      },
    ],
  });
  expect(result.error).toBeUndefined();
  await openNovel(page);
  return bookId;
}

async function expectFixedRoot(page: Page) {
  expect(
    await page.evaluate(() => {
      const root = document.scrollingElement!;
      return [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight];
    }),
  ).toEqual([0, 0]);
}

test('sidebar coalesces pointer moves and discards canceled or obsolete frames', async ({}, info) => {
  const app = await launch(info.outputPath('app'));
  try {
    const page = await firstWindowInChinese(app);
    await seedNovel(page);
    const nav = navSeparator(page);
    const initial = await width(nav);
    const result = await nav.evaluate((element) => {
      // Hold only frames requested during these synthetic pointer events.
      const originalRequest = window.requestAnimationFrame;
      const originalCancel = window.cancelAnimationFrame;
      const frames = new Map<number, FrameRequestCallback>();
      let id = -1;
      element.setPointerCapture = () => {};
      window.requestAnimationFrame = (callback) => {
        frames.set(--id, callback);
        return id;
      };
      window.cancelAnimationFrame = (frame) => {
        if (!frames.delete(frame)) originalCancel.call(window, frame);
      };
      function fire(type: string, clientX: number) {
        element.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 9, isPrimary: true, clientX }),
        );
      }
      try {
        const sizes: number[] = [];
        for (const type of ['pointercancel', 'lostpointercapture', 'pointerup']) {
          fire('pointerdown', 30);
          fire('pointermove', 35);
          fire('pointermove', 45);
          fire('pointermove', 55);
          sizes.push(frames.size);
          fire(type, 75);
          sizes.push(frames.size);
        }
        return sizes;
      } finally {
        window.requestAnimationFrame = originalRequest;
        window.cancelAnimationFrame = originalCancel;
        Reflect.deleteProperty(element, 'setPointerCapture');
      }
    });
    expect(result).toEqual([1, 0, 1, 0, 1, 0]);
    await expectWidth(nav, initial + 45);
    await nav.press('ArrowLeft');
    await expectWidth(nav, initial + 33);
  } finally {
    await app.close();
  }
});

test('sidebar sizing preserves split preference, unsaved text and workspace settings across restart', async ({}, info) => {
  test.setTimeout(75_000);
  const root = info.outputPath('app');
  let app = await launch(root);
  try {
    let page = await firstWindowInChinese(app);
    await manualSaves(page);
    const bookId = await seedNovel(page);
    await button(page, 'AI').click();
    await expect(modeButton(page, '分屏')).toHaveAttribute('aria-pressed', 'true');
    const source = page.getByRole('textbox', { name: 'Markdown 编辑器' });
    const preview = page.getByRole('region', { name: 'Markdown 预览' });
    await expect(source).toBeVisible();
    await expect(preview).toBeVisible();
    const nav = navSeparator(page);
    const ai = aiSeparator(page);
    const initialNav = await width(nav);
    const initialAI = await width(ai);
    const navMax = Number(await nav.getAttribute('aria-valuemax'));
    await drag(page, nav, 500, () => expectWidth(nav, navMax));
    await expectWidth(nav, navMax);
    await expectWidth(ai, initialAI);
    const fallback = page.getByText('空间不足，暂以源码显示');
    await expect(fallback).toBeVisible();
    // Releasing capture stops resizing even as the pointer continues to move.
    await page.mouse.move(500, 390);
    await expectWidth(nav, navMax);
    await drag(page, nav, initialNav + 24 - navMax);
    await nav.press('ArrowLeft');
    await expectWidth(nav, initialNav + 12);
    await expectWidth(ai, initialAI);
    await drag(page, ai, 56, () => expectWidth(ai, initialAI - 56));
    await ai.press('ArrowLeft');
    const preferredAI = initialAI - 44;
    await expectWidth(ai, preferredAI);
    await expectWidth(nav, initialNav + 12);
    await expect(modeButton(page, '分屏')).toHaveAttribute('aria-pressed', 'true');

    await source.fill('## 留在本机界面中的草稿\n\n尚未显式保存。');
    await resize(app, page, 760, 540);
    await expect(fallback).toBeVisible();
    await expect(nav).toBeInViewport();
    await expect(ai).toBeInViewport();
    expect(await width(nav)).toBeLessThan(initialNav + 12);
    expect(await width(ai)).toBeLessThan(preferredAI);
    await expect(page.getByLabel('查找章节')).toBeInViewport({ ratio: 1 });
    await expect(button(page, '保存')).toBeInViewport({ ratio: 1 });
    await expect(button(page, '保存')).toBeEnabled();
    await expect(button(page, '发送')).toBeInViewport({ ratio: 1 });
    await expect(source).toContainText('尚未显式保存。');
    for (const name of ['源码', '分屏', '预览']) {
      await expect(modeButton(page, name)).toBeInViewport({ ratio: 1 });
    }
    await expectFixedRoot(page);

    await resize(app, page, 1320, 900);
    await expect(preview.getByRole('heading', { name: '留在本机界面中的草稿' })).toBeVisible();
    await expectWidth(nav, initialNav + 12);
    await expectWidth(ai, preferredAI);
    await resize(app, page, 760, 540);
    await expect(fallback).toBeVisible();
    await modeButton(page, '预览').click();
    await expect(preview.getByRole('heading', { name: '留在本机界面中的草稿' })).toBeVisible();
    await expect(source).toBeHidden();
    await resize(app, page, 1320, 900);
    await expect(modeButton(page, '预览')).toHaveAttribute('aria-pressed', 'true');
    await button(page, '关闭 AI 侧栏').click();
    await expect(ai).toBeHidden();
    await button(page, 'AI').click();
    await expectWidth(ai, preferredAI);
    const saved = await rpc<Manuscript>(page, 'book.doc.read', {
      bookId,
      doc: { type: 'chapter', id: 'chapter-one' },
    });
    expect(saved.body).toBe(longBody);

    await app.close();
    app = await launch(root);
    page = await app.firstWindow();
    await openNovel(page);
    await button(page, 'AI').click();
    await expectWidth(navSeparator(page), initialNav + 12);
    await expectWidth(aiSeparator(page), preferredAI);
    await expect(modeButton(page, '预览')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Markdown 预览' })).toContainText('第 64 段');
    await expectFixedRoot(page);
  } finally {
    await app.close();
  }
});

test('resizing and reopening AI retains an unsent draft, attachments and reading position', async ({}, info) => {
  test.setTimeout(75_000);
  const server = createServer(async (request, response) => {
    for await (const _ of request) {
      /* Read the complete local fixture request. */
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of [
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: longBody } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      { type: 'message_stop' },
    ]) {
      response.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  let app: ElectronApplication | undefined;
  try {
    app = await launch(info.outputPath('app'));
    const page = await firstWindowInChinese(app);
    await seedNovel(page);
    const profile = await rpc<ModelProfile>(page, 'profiles.save', {
      name: '布局验收模型',
      model: `fixture-${'long-model-name-'.repeat(7)}row`,
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      protocol: 'messages',
      apiKey: 'fixture-key',
    });
    await button(page, 'AI').click();
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    const field = panel.getByLabel('给 Agent 的消息');
    const composerField = panel.locator('.composer-field');
    const feed = panel.getByRole('region', { name: '对话消息' });
    await expectComposerSelection(panel, profile.model);
    await composerField.screenshot({ path: info.outputPath('composer-wide-light.png') });
    await field.fill('生成用于验收缩放的长回复');
    await button(panel, '发送').click();
    const bottomGap = () =>
      feed.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop);
    const marker = feed.locator('p').filter({ hasText: /^第 32 段/ });
    await expect(feed).toContainText('第 64 段');
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);

    const attachment = info.outputPath('缩放参考.md');
    await writeFile(attachment, '布局测试的合成参考文档', 'utf8');
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, attachment);
    await button(panel, '添加参考文件').click();
    const removeAttachment = button(panel, '移除参考文件 缩放参考.md');
    await expect(removeAttachment).toBeVisible();
    const draft = '未发送的下一条消息'.repeat(10);
    const height = () => field.evaluate((el) => el.clientHeight);
    const initialHeight = await height();
    await field.fill(draft);
    expect(await height()).toBeGreaterThan(initialHeight);
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);
    const ai = aiSeparator(page);
    await drag(page, ai, -110);
    await expect.poll(height).toBe(initialHeight);
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);

    await marker.evaluate((node) => {
      const scroller = node.closest('.chat-feed')!;
      scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 20;
    });
    await expect(marker).toBeInViewport();
    await drag(page, ai, 100);
    await expect.poll(height).toBeGreaterThan(initialHeight);
    await expect(marker).toBeInViewport();
    const readingTop = () => feed.evaluate((el) => el.scrollTop);
    const top = await readingTop();
    await field.clear();
    expect(await height()).toBe(initialHeight);
    await field.fill(draft);
    await expect(marker).toBeInViewport();
    expect(await readingTop()).toBe(top);
    const context = await panel.locator('.session-context strong').textContent();
    await resize(app, page, 760, 540);
    await expect(composerField).toBeInViewport({ ratio: 1 });
    await expect(composerField.locator('.composer-model-trigger')).toContainText(profile.model);
    await expect(composerField.locator('.composer-attachments .attachment')).toHaveCount(1);
    await button(panel, '关闭 AI 侧栏').click();
    await button(page, 'AI').click();
    await expect(panel.locator('.session-context strong')).toHaveText(context!);
    await expect(field).toHaveValue(draft);
    expect(await height()).toBeGreaterThan(initialHeight);
    await expect(removeAttachment).toBeVisible();
    await expect(button(panel, '发送')).toBeInViewport({ ratio: 1 });
    await expect(button(panel, '发送')).toBeEnabled();
    await expectFixedRoot(page);
    await button(page, '设置').click();
    await button(page, '主题').click();
    await button(page, '夜间').click();
    await button(page, '返回小说').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(button(panel, '发送')).toBeInViewport({ ratio: 1 });
    const picker = await openComposerModelPicker(panel);
    await expect(picker).toBeInViewport({ ratio: 1 });
    const pickerBounds = (await picker.boundingBox())!;
    const fieldBounds = (await composerField.boundingBox())!;
    expect(pickerBounds.x).toBeGreaterThanOrEqual(fieldBounds.x - 1);
    expect(pickerBounds.x + pickerBounds.width).toBeLessThanOrEqual(
      fieldBounds.x + fieldBounds.width + 1,
    );
    expect(pickerBounds.y + pickerBounds.height).toBeLessThanOrEqual(fieldBounds.y + 1);
    await panel.screenshot({ path: info.outputPath('composer-minimum-dark.png') });
  } finally {
    await app?.close();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
