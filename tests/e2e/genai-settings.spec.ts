import { modelFixtureRpc } from './model-fixtures';
import { test, expect, _electron as electron } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { ModelProfile } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

test('a legacy profile and new vendor form can use GenAI at the submitted address', async ({}, info) => {
  test.setTimeout(90_000);
  const key = 'synthetic-GenAI-key';
  const wire: { path?: string; authenticated: boolean }[] = [];
  let failTools = false;
  const server = createServer(async (req, res) => {
    const authenticated = req.headers['x-goog-api-key'] === key && !req.headers.authorization;
    wire.push({ path: req.url, authenticated });
    if (req.method !== 'POST' || !authenticated) return void res.writeHead(401).end();
    let raw = '';
    for await (const bytes of req) raw += bytes;
    const body = JSON.parse(raw);
    if (failTools && body.tools) return void res.writeHead(400).end();
    const part = body.contents.at(-1).parts[0];
    const result = part.functionResponse?.response;
    const reply = result
      ? { text: result.value }
      : body.tools
        ? { functionCall: { name: 'fixture_value', args: {} }, thoughtSignature: 'synthetic-signature' }
        : { text: 'FW_OK' };
    const event = { candidates: [{ content: { role: 'model', parts: [reply] }, finishReason: 'STOP' }] };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify(event)}\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = info.outputPath('data');
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}/gateway/v1`;
  const path = join(root, 'state', 'profiles.json');
  const launch = () =>
    electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    app = await launch();
    let page = await firstWindowInChinese(app);
    const custom = {
      name: 'Existing custom',
      baseUrl,
      model: 'custom-model',
      providerId: 'custom',
      protocol: 'responses',
      manualLimits: { contextWindow: 1000, maxOutputTokens: 200 },
    };
    const saved = await modelFixtureRpc<ModelProfile>(page, 'profiles.save', {
      ...custom,
      apiKey: key,
    });
    const before = await readFile(path, 'utf8');
    const button = (name: string | RegExp) =>
      page.getByRole('button', { name, exact: typeof name === 'string' });
    const openModels = async () => {
      await button('设置').click();
      await button('模型配置').click();
    };
    const advanced = () => page.getByText('高级选项', { exact: true }).click();
    const protocol = () => page.getByLabel('上游协议');
    const passed = () => expect(page.getByRole('status')).toHaveText('已连接 · 流式工具往返通过');
    await openModels();
    await expect(button('已有配置')).toHaveAttribute('aria-current', 'true');
    await expect(button('自定义配置')).toHaveCount(0);
    await button('编辑配置 Existing custom').click();
    await advanced();
    await expect(protocol()).toHaveValue('responses');
    await protocol().selectOption('genai');
    await expect(page.getByLabel('API 请求地址')).toHaveValue(baseUrl);
    await expect(page.getByLabel('请求模型')).toHaveValue(custom.model);
    await expect(page.getByLabel('API Key')).toHaveValue('');
    failTools = true;
    await button('测试连接').click();
    await expect(page.getByRole('status')).toContainText('已连接 · 工具往返未通过');
    expect(await readFile(path, 'utf8')).toBe(before);
    failTools = false;
    await button('测试连接').click();
    await passed();
    expect(await readFile(path, 'utf8')).toBe(before);
    await button('保存').click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    const [after] = JSON.parse(await readFile(path, 'utf8')).profiles;
    expect(after).toMatchObject({
      id: saved.id,
      protocol: 'genai',
      models: [{ model: custom.model, manualLimits: custom.manualLimits }],
    });
    expect(after.id).toBe(saved.id);

    await page
      .getByRole('navigation', { name: '客户端分类' })
      .getByRole('button', { name: 'Gemini CLI', exact: true })
      .click();
    await button('自定义配置').click();
    await advanced();
    await expect(protocol()).toHaveValue('genai');
    await expect(page.getByLabel('API 请求地址')).toHaveValue('');
    await page.getByLabel('名称').fill('Gemini gateway');
    await page.getByLabel('API 请求地址').fill(baseUrl);
    await button('添加模型').click();
    await page.getByLabel('请求模型').fill('built-in-model');
    await page.getByLabel('API Key').fill(key);
    await protocol().selectOption({ label: 'Gemini 原生（GenAI）' });
    await button('测试连接').click();
    await passed();
    await button('保存').click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    expect(wire).toEqual([
      ...Array(5).fill({
        path: '/gateway/v1/models/custom-model:streamGenerateContent?alt=sse',
        authenticated: true,
      }),
      ...Array(3).fill({
        path: '/gateway/v1/models/built-in-model:streamGenerateContent?alt=sse',
        authenticated: true,
      }),
    ]);

    await app.close();
    app = await launch();
    page = await firstWindowInChinese(app);
    await openModels();
    await page
      .getByRole('navigation', { name: '客户端分类' })
      .getByRole('button', { name: 'Gemini CLI', exact: true })
      .click();
    await button('编辑配置 Gemini gateway').click();
    await advanced();
    await expect(protocol()).toHaveValue('genai');
    expect(await modelFixtureRpc<ModelProfile[]>(page, 'profiles.list')).toEqual([
      expect.objectContaining({
        id: saved.id,
        providerId: 'custom',
        protocol: 'genai',
        manualLimits: custom.manualLimits,
      }),
      expect.objectContaining({
        name: 'Gemini gateway',
        providerId: 'custom',
        clientFamilyId: 'gemini-cli',
        protocol: 'genai',
        baseUrl,
      }),
    ]);
  } finally {
    await app?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
