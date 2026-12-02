import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BookSummary } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const categories = (page: Page) =>
  page.getByRole('navigation', { name: /^(设置分类|Settings categories)$/ });
const rpc = <T>(page: Page, method: string, args: unknown) =>
  page.evaluate(([name, payload]) => window.fw.request<T>(name, payload), [method, args] as const);
const launch = (root: string) =>
  electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });

async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  const win = await app.browserWindow(page);
  await win.evaluate((window, size) => window.setSize(...size), [width, height] as const);
  const content = await win.evaluate((window) => window.getContentSize());
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(content);
}
const style = (page: Page, selector: string, property: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name).trim(), property);
const windowMaterial = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow, nativeTheme }) => ({
    background: BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase(),
    source: nativeTheme.themeSource,
  }));
async function chooseTheme(page: Page, theme: '日间' | '夜间') {
  await button(page, '设置').click();
  await categories(page).getByRole('button', { name: '主题' }).click();
  await button(page, theme).click();
  await button(page, '书库').click();
}
async function hoveredDelete(page: Page, title: string) {
  await button(page, `${title} 的操作`).click();
  const remove = page.getByRole('menuitem', { name: '删除', exact: true });
  await remove.hover();
  const colors = await remove.evaluate((element) => {
    const computed = getComputedStyle(element);
    return { color: computed.color, background: computed.backgroundColor };
  });
  await page.keyboard.press('Escape');
  return colors;
}

test('both materials follow the theme and the window follows with it', async ({}, info) => {
  test.setTimeout(120_000);
  const root = info.outputPath('app');
  let app = await launch(root);
  try {
    let page = await firstWindowInChinese(app);
    await resize(app, page, 1320, 900);
    const title = '材质验收';
    await rpc<BookSummary>(page, 'book.create', { title, summary: '两套材质的验收数据。' });

    // Day: white paper, black ink, signal red marks, a primary action filled with ink.
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
    expect(await style(page, '.library-list', 'background-color')).toBe('rgb(255, 255, 255)');
    expect(await style(page, 'body', 'color')).toBe('rgb(17, 17, 17)');
    expect(await style(page, '.book-summary', 'color')).toBe('rgb(107, 107, 107)');
    expect(await style(page, '[role="tab"][aria-selected="true"]', 'border-bottom-color')).toBe(
      'rgb(218, 41, 28)',
    );
    expect(await style(page, '.library-list', 'border-top-color')).toBe('rgba(0, 0, 0, 0.12)');
    expect(await style(page, '.primary', 'background-color')).toBe('rgb(17, 17, 17)');
    expect(await windowMaterial(app)).toEqual({ background: '#ffffff', source: 'light' });
    expect(await hoveredDelete(page, title)).toEqual({
      color: 'rgb(179, 38, 30)',
      background: 'rgb(251, 236, 234)',
    });

    // Night: OLED black, warm white ink, champagne marks, a primary action filled with champagne.
    await chooseTheme(page, '夜间');
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
    expect(await style(page, '.library-list', 'background-color')).toBe('rgb(0, 0, 0)');
    expect(await style(page, 'body', 'color')).toBe('rgb(237, 235, 230)');
    expect(await style(page, '.book-summary', 'color')).toBe('rgb(142, 142, 138)');
    expect(await style(page, '[role="tab"][aria-selected="true"]', 'border-bottom-color')).toBe(
      'rgb(210, 182, 118)',
    );
    expect(await style(page, '.library-list', 'border-top-color')).toBe('rgba(255, 255, 255, 0.1)');
    expect(await style(page, '.primary', 'background-color')).toBe('rgb(210, 182, 118)');
    expect(await windowMaterial(app)).toEqual({ background: '#000000', source: 'dark' });
    expect(await hoveredDelete(page, title)).toEqual({
      color: 'rgb(255, 138, 122)',
      background: 'rgb(42, 23, 20)',
    });
    await button(page, '设置').click();
    await categories(page).getByRole('button', { name: '关于' }).click();
    expect(await style(page, '.settings-content', 'background-color')).toBe('rgb(0, 0, 0)');

    // The saved theme decides the material of the window that appears after a restart. The
    // renderer reports it once its fonts have settled, so the main process follows shortly after.
    await app.close();
    app = await launch(root);
    page = await app.firstWindow();
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
    await expect.poll(() => windowMaterial(app)).toEqual({ background: '#000000', source: 'dark' });
    await chooseTheme(page, '日间');
    await expect.poll(() => windowMaterial(app)).toEqual({ background: '#ffffff', source: 'light' });
  } finally {
    await app.close();
  }
});

test('interface text renders with the bundled fonts at real weights, offline and within budget', async ({}, info) => {
  test.setTimeout(90_000);
  const root = info.outputPath('app');
  const requests: string[] = [];
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    page.on('request', (request) => requests.push(request.url()));
    await resize(app, page, 1320, 900);
    const title = '字体验收';
    const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
      title,
      summary: '内置字体的验收数据。',
    });
    await page.context().setOffline(true);
    await page.reload();
    await button(page, '书库').waitFor();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.status)).toBe('loaded');

    // The renderer reports which installed font drew each node.
    const client = await page.context().newCDPSession(page);
    await client.send('DOM.enable');
    await client.send('CSS.enable');
    const families = async (selector: string, text?: string) => {
      if (text !== undefined)
        await page.evaluate(async (value) => {
          document.getElementById('font-probe')?.remove();
          const probe = document.createElement('p');
          probe.id = 'font-probe';
          probe.textContent = value;
          document.body.append(probe);
          await document.fonts.ready;
        }, text);
      const { root: document } = await client.send('DOM.getDocument');
      const { nodeId } = await client.send('DOM.querySelector', {
        nodeId: document.nodeId,
        selector,
      });
      const { fonts } = await client.send('CSS.getPlatformFontsForNode', { nodeId });
      // `isCustomFont` separates the bundled faces from fonts merely installed on the machine.
      return fonts.map((font) => `${font.isCustomFont ? 'bundled' : 'system'} ${font.familyName}`);
    };
    // The renderer reports a variable font under its default instance name, such as "Noto Sans SC Thin".
    const bundled = async (selector: string, text: string | undefined, family: string) =>
      expect((await families(selector, text)).join(' | ')).toMatch(new RegExp(`^bundled ${family}`));
    await bundled('.page-heading h1', undefined, 'Noto Sans SC');
    await bundled('.brand strong', undefined, 'Inter');
    await bundled('#font-probe', '0123456789', 'Inter');
    // Curly quotes, dashes and the ellipsis keep the full-width forms of the Chinese font.
    await bundled('#font-probe', '“引号”——省略号……', 'Noto Sans SC');
    // Ideographs the system emoji font also carries must still come from the Chinese font …
    await bundled('#font-probe', '书库名称不可前月特助入写合', 'Noto Sans SC');
    // An apostrophe stays narrow even under the Chinese interface: English names keep their own form.
    expect((await families('#font-probe', 'Martha’s')).join(' | ')).toMatch(/^bundled Inter/);
    // … while real emoji keep the system's color emoji font.
    expect((await families('#font-probe', '😀🀄🅰')).join(' | ')).toMatch(/Emoji/);

    // Intermediate weights are real weights: ink grows with every step, for Chinese and Latin alike.
    const ink = await page.evaluate(() => {
      const measure = (weight: number, text: string) => {
        const canvas = document.createElement('canvas');
        canvas.width = 1400;
        canvas.height = 160;
        const context = canvas.getContext('2d', { willReadFrequently: true })!;
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#000';
        context.font = `${weight} 100px Inter, "Noto Sans SC Variable"`;
        context.fillText(text, 0, 120);
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let dark = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] < 128) dark++;
        return dark;
      };
      const weights = [400, 500, 550, 600, 650, 700];
      return {
        weights,
        chinese: weights.map((weight) => measure(weight, '字重验收')),
        latin: weights.map((weight) => measure(weight, 'Fiction 0123')),
      };
    });
    for (const script of ['chinese', 'latin'] as const)
      for (const [index, weight] of ink.weights.entries()) {
        if (index === 0) continue;
        expect(
          ink[script][index],
          `${script} weight ${weight} should be heavier than ${ink.weights[index - 1]}`,
        ).toBeGreaterThan(ink[script][index - 1]);
      }

    // Rendered prose is labeled by its script, so its punctuation takes the right form in either language.
    await rpc(page, 'book.changes.write', {
      bookId,
      changes: [
        {
          type: 'chapter',
          id: 'chapter-zh',
          expect: null,
          fields: { title: '中文章节', order: 1 },
          body: '“夜色”——很深……',
        },
        {
          type: 'chapter',
          id: 'chapter-en',
          expect: null,
          fields: { title: 'English chapter', order: 2 },
          body: '“Night” — it’s late…',
        },
      ],
    });
    // Nothing is fetched from the network while the pages are visited.
    await button(page, title).click();
    await button(page, '中文章节').click();
    await button(page, '预览').click();
    const preview = page.locator('.markdown-preview-body');
    await expect(preview).toHaveAttribute('lang', 'zh-CN');
    expect((await families('.markdown-preview-body p')).join(' | ')).toMatch(/^bundled Noto Sans SC/);
    await button(page, 'English chapter').click();
    await expect(preview).toHaveAttribute('lang', 'en');
    expect((await families('.markdown-preview-body p')).join(' | ')).toMatch(/^bundled Inter( |$)/);
    await button(page, '大纲').click();
    await button(page, '大纲').click();
    await button(page, 'AI').click();
    await button(page, '设置').click();
    await page.evaluate(() => document.fonts.ready);
    expect(requests.filter((url) => /^https?:/i.test(url))).toEqual([]);

    // Bundled fonts are files rather than data: URLs, and stay within the budget.
    const assets = fileURLToPath(new URL('../../dist/assets/', import.meta.url));
    const names = readdirSync(assets);
    const bytes = names
      .filter((name) => name.endsWith('.woff2'))
      .reduce((sum, name) => sum + statSync(join(assets, name)).size, 0);
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThanOrEqual(6 * 1024 * 1024);
    for (const name of names.filter((item) => item.endsWith('.css')))
      expect(readFileSync(join(assets, name), 'utf8')).not.toMatch(
        /url\(data:[^)]{0,80}(woff|font|octet)/,
      );
  } finally {
    await app.close();
  }
});

test('shared chrome stays flat across pages', async ({}, info) => {
  const app = await launch(info.outputPath('app'));
  try {
    const page = await firstWindowInChinese(app);
    await resize(app, page, 1320, 900);
    const title = '外观验收';
    await rpc<BookSummary>(page, 'book.create', { title, summary: '扁平外观的验收数据。' });
    const radius = (selector: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((element) => {
          const value = parseFloat(getComputedStyle(element).borderTopLeftRadius);
          return Number.isNaN(value) ? 0 : value;
        });
    expect(await radius('.primary')).toBeLessThanOrEqual(2);
    expect(await radius('.search-box input')).toBeLessThanOrEqual(2);
    await expect(page.locator('.page-heading .eyebrow')).toHaveCount(0);
    await expect(page.locator('.book-row .book-mark')).toHaveCount(0);
    await button(page, '新建小说').click();
    expect(await radius('dialog')).toBeLessThanOrEqual(6);
    await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();

    await button(page, title).click();
    await expect(page.locator('.workspace-frame')).toHaveCSS('border-top-style', 'none');
    await expect(page.locator('.workspace-heading .book-mark')).toHaveCount(0);
    await expect(page.locator('.workspace-brand .book-mark')).toHaveCount(0);
    for (const section of ['基本信息', '主体', '伏笔', '大纲']) {
      await button(page, section).click();
      await expect(page.locator('.workspace-heading .eyebrow')).toHaveCount(0);
    }
    await button(page, '设置').click();
    await expect(page.locator('.page-heading .eyebrow')).toHaveCount(0);
    await expect(button(page, '模型配置')).toBeVisible();
  } finally {
    await app.close();
  }
});
