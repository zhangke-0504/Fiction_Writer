import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { BookSummary, Manuscript } from '../../shared/contracts';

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

test('settings defaults to models, keeps the model draft, and scrolls inside the content pane', async ({}, info) => {
  const app = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await resize(app, page, 760, 540);
    await rpc<BookSummary>(page, 'book.create', { title: '设置入口测试', summary: '测试设置导航。' });
    await button(page, '设置').click();
    const nav = categories(page);
    await expect(nav.getByRole('button')).toHaveText(['模型配置', '语言', '主题']);
    const models = nav.getByRole('button', { name: '模型配置' });
    await expect(models).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: '选择供应商' })).toBeVisible();

    await page.getByRole('button', { name: /自定义配置/ }).click();
    const model = page.getByLabel('模型 ID');
    await model.fill('unsaved-model');
    await nav.getByRole('button', { name: '语言' }).click();
    await expect(model).toBeHidden();
    await expect(button(page, '简体中文')).toHaveAttribute('aria-pressed', 'true');
    await nav.getByRole('button', { name: '主题' }).click();
    await expect(button(page, '日间')).toHaveAttribute('aria-pressed', 'true');
    await button(page, '设置').click();
    await expect(models).toHaveAttribute('aria-current', 'page');
    await expect(model).toHaveValue('unsaved-model');

    await page.getByText('高级选项', { exact: true }).click();
    const save = button(page, '保存配置');
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    const details = page.getByRole('region', { name: '设置详情' });
    expect(await details.evaluate((pane) => pane.scrollTop)).toBeGreaterThan(0);
    await expect(nav).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(() => {
        const root = document.scrollingElement!;
        return [root.scrollHeight - root.clientHeight, root.scrollTop];
      }),
    ).toEqual([0, 0]);

    await button(page, '书库').click();
    await button(page, '设置入口测试').click();
    await button(page, 'AI').click();
    await button(page, '前往设置').click();
    await expect(models).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: '选择供应商' })).toBeVisible();
  } finally {
    await app.close();
  }
});

test('theme and interface language apply across Writer and survive restarting in both directions', async ({}, info) => {
  test.setTimeout(90_000);
  const root = info.outputPath('app');
  const title = '夜色样书';
  const heading = '夜间排版示例';
  let app = await launch(root);
  try {
    let page = await app.firstWindow();
    await resize(app, page, 1320, 900);
    const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
      title,
      summary: '保留这段原文。',
    });
    const doc = { type: 'outline', id: 'outline' } as const;
    const outline = await rpc<Manuscript>(page, 'book.doc.read', { bookId, doc });
    await rpc(page, 'book.doc.write', {
      bookId,
      doc: { ...outline, body: `# ${heading}\n\n\`\`\`text\n原文\n\`\`\`` },
    });
    const theme = () => page.locator('html');
    const background = (selector: string) =>
      page.locator(selector).evaluate((element) => getComputedStyle(element).backgroundColor);
    const editor = '.markdown-editor .cm-editor';
    const code = '.markdown-preview pre';
    const headingColor = () =>
      page
        .locator('.cm-line span')
        .filter({ hasText: heading })
        .first()
        .evaluate((element) => getComputedStyle(element).color);

    await expect(theme()).toHaveCSS('color-scheme', 'light');
    await expect(theme()).toHaveAttribute('lang', 'zh-CN');
    await expect(button(page, '新建小说')).toBeVisible();
    const lightLibrary = await background('.library-list');
    await button(page, title).click();
    await button(page, '大纲').click();
    await expect(page.locator(code)).toContainText('原文');
    const lightEditor = await background(editor);
    const lightCode = await background(code);
    const lightHeading = await headingColor();

    await button(page, '设置').click();
    await categories(page).getByRole('button', { name: '主题' }).click();
    const dark = button(page, '夜间');
    await dark.click();
    await expect(theme()).toHaveCSS('color-scheme', 'dark');
    await expect(dark).toHaveAttribute('aria-pressed', 'true');
    await expect(dark).toHaveCSS('background-color', 'rgb(59, 41, 37)');
    await categories(page).getByRole('button', { name: '语言' }).click();
    await button(page, 'English').click();
    await expect(theme()).toHaveAttribute('lang', 'en');
    await expect(theme()).toHaveAttribute('dir', 'ltr');
    await expect(button(page, 'English')).toHaveAttribute('aria-pressed', 'true');
    await expect(categories(page).getByRole('button')).toHaveText([
      'Model Configuration',
      'Language',
      'Theme',
    ]);
    await expect(page.getByRole('heading', { name: 'Language', exact: true })).toBeVisible();

    await resize(app, page, 760, 540);
    await button(page, 'Settings').click();
    const modelCategory = button(page, 'Model Configuration');
    expect(await modelCategory.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.getByRole('button', { name: /Custom Profile/ }).click();
    await expect(page.getByLabel('Model ID')).toBeVisible();
    await button(page, 'Save Profile').scrollIntoViewIfNeeded();
    await expect(button(page, 'Test Connection and Tools')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Save Profile')).toBeInViewport({ ratio: 1 });
    await button(page, 'Library').click();
    await expect(page.getByPlaceholder('Search by title or author')).toBeVisible();
    await expect(page.getByText('1 novel', { exact: true })).toBeVisible();
    expect(await background('.library-list')).not.toBe(lightLibrary);
    await button(page, `Actions for ${title}`).click();
    await expect(page.getByText('Open Local Folder', { exact: true })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');

    await button(page, 'New Novel').click();
    const dialog = page.getByRole('dialog', { name: 'New Novel' });
    await expect(dialog.getByLabel('Novel title')).toBeVisible();
    await dialog.getByRole('button', { name: 'Create Novel' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Novel title is required');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await resize(app, page, 1320, 900);
    await button(page, title).click();
    await button(page, 'Outline').click();
    await expect(button(page, 'Split')).toBeVisible();
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(page.locator(code)).toContainText('原文');
    expect(await background(editor)).not.toBe(lightEditor);
    expect(await background(code)).not.toBe(lightCode);
    expect(await headingColor()).not.toBe(lightHeading);
    await button(page, 'AI').click();
    await expect(button(page, 'Send')).toBeVisible();
    await expect(button(page, 'Close AI Sidebar')).toHaveAttribute('title', 'Close AI Sidebar');
    await expect(button(page, 'Go to Settings')).toBeVisible();

    await app.close();
    app = await launch(root);
    page = await app.firstWindow();
    await expect(theme()).toHaveCSS('color-scheme', 'dark');
    await expect(theme()).toHaveAttribute('lang', 'en');
    await expect(button(page, 'New Novel')).toBeVisible();
    await button(page, 'Settings').click();
    await categories(page).getByRole('button', { name: 'Theme' }).click();
    await expect(button(page, 'Dark')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Light').click();
    await expect(theme()).toHaveCSS('color-scheme', 'light');
    await categories(page).getByRole('button', { name: 'Language' }).click();
    await expect(button(page, 'English')).toHaveAttribute('aria-pressed', 'true');
    await button(page, '简体中文').click();
    await expect(theme()).toHaveAttribute('lang', 'zh-CN');
    await expect(button(page, '设置')).toBeVisible();

    await app.close();
    app = await launch(root);
    page = await app.firstWindow();
    await expect(theme()).toHaveCSS('color-scheme', 'light');
    await expect(button(page, '新建小说')).toBeVisible();
  } finally {
    await app.close();
  }
});
