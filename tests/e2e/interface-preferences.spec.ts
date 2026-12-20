import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { BookSummary, Manuscript } from '../../shared/contracts';
import { readDiagnostics } from './diagnostic-files';
import { firstWindowInChinese } from './interface-language';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const categories = (page: Page) =>
  page.getByRole('navigation', { name: /^(设置分类|Settings categories)$/ });
const rpc = <T>(page: Page, method: string, args: unknown) =>
  page.evaluate(([name, payload]) => window.fw.request<T>(name, payload), [method, args] as const);
const launch = (root: string, extra: Record<string, string> = {}) =>
  electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0', ...extra },
  });

async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  const win = await app.browserWindow(page);
  await win.evaluate((window, size) => window.setSize(...size), [width, height] as const);
  const content = await win.evaluate((window) => window.getContentSize());
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(content);
}

test('settings defaults to the first category, keeps the model draft, and scrolls inside the content pane', async ({}, info) => {
  const app = await launch(info.outputPath('app'));
  try {
    const page = await firstWindowInChinese(app);
    await resize(app, page, 760, 540);
    await button(page, '设置').click();
    const nav = categories(page);
    await expect(nav.getByRole('button')).toHaveText([
      '常规',
      '模型配置',
      '写作指南',
      '语言',
      '主题',
      '关于',
    ]);
    const general = nav.getByRole('button', { name: '常规' });
    const models = nav.getByRole('button', { name: '模型配置' });
    await expect(general).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: '常规', exact: true })).toBeVisible();
    await models.click();
    const provider = page.getByRole('combobox', { name: '模型厂商' });
    await expect(provider).toBeVisible();
    await provider.selectOption('gemini');
    await expect(page.getByRole('heading', { name: 'Gemini', exact: true })).toBeVisible();

    await button(page, '新建').click();
    await button(page, '添加模型').click();
    const model = page.getByLabel('请求模型');
    await model.fill('unsaved-model');
    await nav.getByRole('button', { name: '写作指南' }).click();
    await expect(model).toBeHidden();
    await nav.getByRole('button', { name: '常规' }).click();
    await expect(page.getByRole('checkbox', { name: '自动续写' })).toBeChecked();
    await nav.getByRole('button', { name: '语言' }).click();
    await expect(model).toBeHidden();
    await expect(button(page, '简体中文')).toHaveAttribute('aria-pressed', 'true');
    await nav.getByRole('button', { name: '主题' }).click();
    await expect(button(page, '日间')).toHaveAttribute('aria-pressed', 'true');
    await button(page, '设置').click();
    await expect(general).toHaveAttribute('aria-current', 'page');
    await expect(model).toBeHidden();
    await models.click();
    await expect(model).toHaveValue('unsaved-model');

    await page.getByText('高级选项', { exact: true }).click();
    const save = button(page, '保存');
    const form = page.getByRole('region', { name: '配置表单' });
    await form.getByLabel('单次最大输出（token）').scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(button(page, '返回')).toBeInViewport({ ratio: 1 });
    expect(await form.evaluate((pane) => pane.scrollTop)).toBeGreaterThan(0);
    expect(await page.getByRole('region', { name: '设置详情' }).evaluate((pane) => pane.scrollTop)).toBe(
      0,
    );
    await expect(nav).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(() => {
        const root = document.scrollingElement!;
        return [root.scrollHeight - root.clientHeight, root.scrollTop];
      }),
    ).toEqual([0, 0]);

    const about = nav.getByRole('button', { name: '关于' });
    await about.click();
    await expect(about).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: '关于', exact: true })).toBeInViewport({ ratio: 1 });
    await button(page, '设置').click();
    await expect(general).toHaveAttribute('aria-current', 'page');
    await expect(model).toBeHidden();
    await models.click();
    await expect(model).toHaveValue('unsaved-model');
  } finally {
    await app.close();
  }
});

test('the AI sidebar shortcut opens models rather than the default settings category', async ({}, info) => {
  const app = await launch(info.outputPath('app'));
  try {
    const page = await firstWindowInChinese(app);
    const title = '设置入口测试';
    await rpc<BookSummary>(page, 'book.create', { title, summary: '测试设置导航。' });
    await button(page, title).click();
    await button(page, 'AI').click();
    await expect(button(page, '前往设置')).toHaveCount(0);
    await page.getByLabel('给 Agent 的消息').fill('测试模型设置快捷入口');
    await button(page, '发送').click();
    await button(page, '前往设置').click();
    await expect(button(page, '模型配置')).toHaveAttribute('aria-current', 'page');
    await expect(button(page, '新建')).toBeVisible();
  } finally {
    await app.close();
  }
});

test('General shows the default detector and restores an explicit completion choice', async ({}, info) => {
  const app = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    const completion = page.getByRole('checkbox', { name: 'Inline writing suggestions' });
    await button(page, 'Settings').click();
    await expect(button(page, 'General')).toHaveAttribute('aria-current', 'page');
    await expect(completion).toBeChecked();
    await expect(button(page, 'Free Hugging Face API')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Local model')).toHaveAttribute('aria-pressed', 'false');
    await completion.uncheck();

    await page.reload();
    await button(page, 'Settings').click();
    await expect(completion).not.toBeChecked();
  } finally {
    await app.close();
  }
});

test('General shows download retries and a diagnostic ID when they are exhausted', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await launch(root, { FW_E2E_AIGC_TIMEOUT: '1' });
  try {
    const page = await app.firstWindow();
    await button(page, 'Settings').click();
    await expect(button(page, 'Free Hugging Face API')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Local model').click();
    await expect(
      page.getByRole('status').filter({ hasText: 'Waiting for download attempt 3' }),
    ).toBeVisible();
    const error = page.getByRole('alert');
    await expect(error).toContainText('The connection to the model download service timed out.');
    await expect(error).not.toContainText('ERR_CONNECTION_TIMED_OUT');
    const id = (await error.textContent())?.match(/Diagnostic ID: ([a-f\d-]{36})/)?.[1];
    expect(id).toBeTruthy();
    await expect(button(page, 'Free Hugging Face API')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(async () => {
        const events = await readDiagnostics(root, 'backend');
        return events.find(
          ({ event, fields }) => event === 'aigc.local_prepare.finished' && fields.downloadId === id,
        )?.fields;
      })
      .toMatchObject({ phase: 'headers', outcome: 'failed', attempt: 3, reason: 'connection_timeout' });
    await button(page, 'Language').click();
    await button(page, '简体中文').click();
    await button(page, '设置').click();
    await expect(error).toContainText(`连接模型下载服务超时。请检查网络后重试。 诊断编号：${id}`);
  } finally {
    await app.close();
  }
});

test('About localizes its prose and leaves the support appeal to the README', async ({}, info) => {
  const app = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await resize(app, page, 760, 540);
    await button(page, 'Settings').click();

    const nav = categories(page);
    const details = page.getByRole('region', { name: /^(设置详情|Settings details)$/ });
    await nav.getByRole('button', { name: 'About' }).click();

    await expect(details.getByRole('heading', { name: 'About', exact: true })).toBeVisible();
    await expect(details.getByRole('paragraph')).toHaveText([
      /I’m the developer of Fiction_Writer/,
      /what line of work I could go into to make a little money if coding ever stops being my main job/,
      /a Markdown editor for writing novels first and an AI harness tool second/,
    ]);
    await expect(details).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    // The support appeal and its QR code now live in the repository README, not in the app.
    await expect(details.getByRole('img')).toHaveCount(0);
    await expect(nav).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);

    await nav.getByRole('button', { name: 'Theme' }).click();
    await button(page, 'Dark').click();
    await nav.getByRole('button', { name: 'Language' }).click();
    await button(page, '简体中文').click();
    await nav.getByRole('button', { name: '关于' }).click();

    await expect(details.getByRole('heading', { name: '关于', exact: true })).toBeVisible();
    await expect(details.getByRole('paragraph')).toHaveText([
      '各位作家大佬们好，我是Fiction_Writer的开发者。',
      '2026年已经是全员vibe coding时代了，我经常在思考如果我以后不再以敲代码作为主业，我可以选择一个什么样的赛道来挣点小钱。',
      '我非常喜欢看网络小说，所以小说是我考虑的副业方向之一。我调研过几个写小说的小伙伴，他们一致认为，AI可以作为提供灵感的工具，但是完全由ai来创作的小说读起来很平很乏味（至少2026年是这样的），所以Fiction_Writer的基调至此定下，它先是一个写小说用的markdown编辑器，然后才是一个ai harness工具。',
    ]);
    await expect(details).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(details.getByRole('img')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('Writer starts in English and restores changed language and theme preferences', async ({}, info) => {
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
    await expect(theme()).toHaveAttribute('lang', 'en');
    await expect(button(page, 'New Novel')).toBeVisible();
    await button(page, 'Settings').click();
    await categories(page).getByRole('button', { name: 'Language' }).click();
    await expect(button(page, 'English')).toHaveAttribute('aria-pressed', 'true');
    await button(page, '简体中文').click();
    await expect(theme()).toHaveAttribute('lang', 'zh-CN');
    await button(page, '书库').click();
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
    await expect(dark).toHaveCSS('background-color', 'rgba(210, 182, 118, 0.14)');
    await categories(page).getByRole('button', { name: '语言' }).click();
    await button(page, 'English').click();
    await expect(theme()).toHaveAttribute('lang', 'en');
    await expect(theme()).toHaveAttribute('dir', 'ltr');
    await expect(button(page, 'English')).toHaveAttribute('aria-pressed', 'true');
    await expect(categories(page).getByRole('button')).toHaveText([
      'General',
      'Model Configuration',
      'Writing Guides',
      'Language',
      'Theme',
      'About',
    ]);
    await expect(page.getByRole('heading', { name: 'Language', exact: true })).toBeVisible();

    await resize(app, page, 760, 540);
    await button(page, 'Settings').click();
    const modelCategory = button(page, 'Model Configuration');
    expect(await modelCategory.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await modelCategory.click();
    await button(page, 'New').click();
    await button(page, 'Add model').click();
    await expect(page.getByLabel('Request model')).toBeVisible();
    await button(page, 'Save').scrollIntoViewIfNeeded();
    await expect(button(page, 'Test Connection')).toBeAttached();
    await expect(button(page, 'Save')).toBeInViewport({ ratio: 1 });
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
    await expect(button(page, 'Go to Settings')).toHaveCount(0);
    await expect(button(page, 'Model: No model')).toBeDisabled();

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
    await expect(theme()).toHaveAttribute('lang', 'zh-CN');
    await expect(button(page, '新建小说')).toBeVisible();
  } finally {
    await app.close();
  }
});
