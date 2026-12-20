import { _electron as electron, expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ModelCatalog } from '../../shared/contracts';
import { modelVendor, modelVendors } from '../../shared/model-vendors';
import { catalogRpc } from './model-fixtures';
import { firstWindowInChinese } from './interface-language';

test('vendor logos and presets load locally and the model picker adds, refreshes and replaces without losing the draft', async ({}, info) => {
  test.setTimeout(180_000);
  const requests: { method?: string; key?: string; url?: string }[] = [];
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const server = createServer(async (req, res) => {
    requests.push({ method: req.method, key: req.headers.authorization, url: req.url });
    if (req.headers.authorization === 'Bearer no-directory') return void res.writeHead(404).end();
    if (req.headers.authorization === 'Bearer delayed') await wait;
    if (res.destroyed) return;
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        data: [
          { id: 'gpt-6.1-sol', context_window: 140_000, max_output_tokens: 5000 },
          { id: 'gpt-6.2-sol', context_window: 125_000 },
          { id: 'gpt-6.1-sol' },
          { id: req.headers.authorization === 'Bearer delayed' ? 'stale' : 'other' },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: info.outputPath('app') },
  });
  try {
    const page = await firstWindowInChinese(app);
    const win = await app.browserWindow(page);
    const resize = async (width: number, height = 830) => {
      const content = await win.evaluate(
        (win, [width, height]) => {
          win.setSize(width, height);
          return win.getContentSize();
        },
        [width, height] as const,
      );
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(content);
    };
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await resize(1280);
    await button('设置').click();
    await button('模型配置').click();
    const nav = page.getByRole('navigation', { name: '模型厂商' });
    await expect(nav.getByRole('button')).toHaveText(modelVendors.map(({ label }) => label));
    const logos = nav.locator('.model-vendor-logo img');
    await expect(logos).toHaveCount(22);
    const loaded = () =>
      logos.evaluateAll((nodes) =>
        nodes.every((node) => {
          const image = node as HTMLImageElement;
          return image.naturalWidth > 0 && image.src.startsWith('file:');
        }),
      );
    await expect.poll(loaded).toBe(true);
    await page.screenshot({ path: info.outputPath('vendor-list-light.png') });
    for (const { id, label } of modelVendors) {
      await nav
        .getByRole('button', { name: label, exact: true })
        .evaluate((node) => (node as HTMLButtonElement).click());
      await button('新建').evaluate((node) => (node as HTMLButtonElement).click());
      await expect(page.getByLabel('API 请求地址')).toHaveValue(modelVendor(id).baseUrl ?? '');
      await expect(page.getByLabel('API Key')).toHaveValue('');
      await expect(page.getByLabel('请求模型')).toHaveCount(0);
      await expect(page.locator('select[name=protocol]')).toHaveValue(modelVendor(id).protocol);
      await expect(page.locator('select[name=protocol] option')).toHaveCount(4);
      await expect(page.locator('input[name=notes],input[name=website]')).toHaveCount(0);
      await expect(page.getByRole('combobox', { name: '客户端分类' })).toHaveCount(0);
      await button('返回').evaluate((node) => (node as HTMLButtonElement).click());
    }
    await button('主题').click();
    await button('夜间').click();
    await button('模型配置').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(loaded).toBe(true);
    await nav.getByRole('button', { name: 'OpenAI API', exact: true }).click();
    await page.screenshot({ path: info.outputPath('vendor-list-dark.png') });
    await button('新建').click();
    await page.getByLabel('名称').fill('Gateway');
    await page.getByLabel('API 请求地址').fill(address);
    expect(requests).toEqual([]);
    await page.getByLabel('API Key').fill('no-directory');
    const dialog = page.getByRole('dialog');
    await button('选择模型').click();
    await expect(dialog.getByText('这个接入没有可用的模型目录，可以手动填写。')).toBeVisible();
    await page.keyboard.press('Escape');
    await button('添加模型').click();
    await page.getByLabel('请求模型').fill('manual-entry');
    await expect(page.getByLabel('请求模型')).toHaveValue('manual-entry');
    await button('移除模型').click();
    expect(requests.map(({ method, url }) => [method, url])).toEqual([['GET', '/v1/models']]);
    requests.length = 0;
    await page.getByLabel('API Key').fill('delayed');
    await button('选择模型').click();
    await expect(dialog.getByText('正在获取模型列表…')).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByLabel('API Key').fill('current');
    await button('选择模型').click();
    await expect(dialog.getByRole('checkbox', { name: 'gpt-6.1-sol', exact: true })).toBeVisible();
    release();
    await expect(dialog.getByText('stale', { exact: true })).toHaveCount(0);
    await dialog.getByRole('searchbox').fill('sol');
    await expect(dialog.getByRole('checkbox')).toHaveCount(2);
    await expect(dialog.getByText(/140,000|5,000|思考等级/)).toHaveCount(0);
    await expect(dialog.getByText(/Writer 已知的协议映射/)).toHaveCount(0);
    await dialog.screenshot({ path: info.outputPath('directory-wide-dark.png') });
    await dialog.getByRole('checkbox', { name: 'gpt-6.1-sol', exact: true }).check();
    // Add an id-only model alongside the one with explicit endpoint limits.
    await dialog.getByRole('searchbox').fill('other');
    await dialog.getByRole('checkbox', { name: 'other', exact: true }).check();
    await dialog.getByRole('button', { name: '添加已选模型' }).click();
    const first = page.getByRole('group', { name: 'gpt-6.1-sol', exact: true });
    const context = first.getByLabel('上下文窗口（token）');
    const output = first.getByLabel('单次最大输出（token）');
    await expect(context).toHaveAttribute('placeholder', '140,000');
    await expect(output).toHaveAttribute('placeholder', '5,000');
    expect(Math.abs((await context.boundingBox())!.y - (await output.boundingBox())!.y)).toBeLessThan(3);
    expect(
      Math.abs(
        (await context.boundingBox())!.y -
          (await first.getByRole('button', { name: '思考等级' }).boundingBox())!.y,
      ),
    ).toBeLessThan(8);
    await output.fill('2048');
    await first.getByRole('button', { name: '思考等级' }).click();
    await expect(page.locator('.model-thinking-select:popover-open')).toBeInViewport({ ratio: 1 });
    await page.getByRole('checkbox', { name: /我确认此路由支持/ }).check();
    for (const name of ['极低', '低']) await page.getByRole('checkbox', { name, exact: true }).uncheck();
    await page.getByLabel('默认档位').selectOption('max');
    await page.screenshot({ path: info.outputPath('models-wide-dark.png') });
    await page.keyboard.press('Escape');
    await button('选择模型').click();
    await expect(dialog.getByRole('checkbox', { name: 'gpt-6.1-sol', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: '刷新列表' }).click();
    await expect.poll(() => requests.length).toBe(3);
    await page.keyboard.press('Escape');
    await expect(output).toHaveValue('2048');
    await button('保存').click();
    // The click starts an asynchronous save. Wait for the saved row before reading the catalog.
    const summary = page.getByRole('listitem').filter({ hasText: 'Gateway' });
    await expect(summary.locator('.settings-profile-summary')).toHaveText('Gateway');
    const saved = (await catalogRpc<ModelCatalog>(page, 'profiles.list')).profiles[0];
    expect(saved.models[0].thinking.defaultOption).toBe('max');
    expect(saved.models[0].thinking.options).toEqual(['medium', 'high', 'xhigh', 'max']);
    expect(saved.models[0].baseLimits.contextWindow).toBe(140_000);
    await summary.screenshot({ path: info.outputPath('profile-wide-dark.png') });
    await button('编辑配置 Gateway').click();
    await first.getByRole('button', { name: '从列表替换模型' }).click();
    await dialog.getByRole('button', { name: 'gpt-6.1-sol', exact: true }).click();
    await expect(output).toHaveValue('2048');
    await first.getByRole('button', { name: '从列表替换模型' }).click();
    await expect(dialog.getByRole('button', { name: 'other', exact: true })).toBeDisabled();
    await dialog.getByRole('button', { name: 'gpt-6.2-sol', exact: true }).click();
    await expect(page.getByLabel('单次最大输出（token）').first()).toHaveValue('');
    await resize(760);
    await page
      .getByRole('group', { name: 'gpt-6.2-sol', exact: true })
      .getByRole('button', { name: '思考等级' })
      .click();
    await expect(page.locator('.model-thinking-select:popover-open')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('checkbox', { name: /我确认此路由支持/ })).not.toBeChecked();
    await page.getByRole('checkbox', { name: /我确认此路由支持/ }).check();
    await expect(page.getByRole('checkbox', { name: '低', exact: true })).toBeChecked();
    await expect(page.getByLabel('默认档位')).toHaveValue('');
    await page.screenshot({ path: info.outputPath('models-narrow-dark.png') });
    await page.keyboard.press('Escape');
    await button('保存').click();
    await expect(button('编辑配置 Gateway')).toBeFocused();
    const replaced = (await catalogRpc<ModelCatalog>(page, 'profiles.list')).profiles[0];
    expect(replaced.models[0].id).not.toBe(saved.models[0].id);
    expect(replaced.models[0].baseLimits.contextWindow).toBe(125_000);
    expect(replaced.models[1].id).toBe(saved.models[1].id);
    expect(requests.map(({ method, url }) => [method, url])).toEqual(
      Array(4).fill(['GET', '/v1/models']),
    );
    await resize(760, 540);
    await button('主题').click();
    await button('日间').click();
    await button('模型配置').click();
    await expect(summary).toBeInViewport({ ratio: 1 });
    await summary.screenshot({ path: info.outputPath('profile-minimum-light.png') });
    await button('编辑配置 Gateway').click();
    await button('选择模型').click();
    await expect(dialog.getByRole('checkbox', { name: 'gpt-6.1-sol', exact: true })).toBeVisible();
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await dialog.screenshot({ path: info.outputPath('directory-minimum-light.png') });
  } finally {
    release();
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
