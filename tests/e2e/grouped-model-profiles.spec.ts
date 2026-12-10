import { modelFixtureRpc } from './model-fixtures';
import { test, expect, _electron as electron, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { BookSummary, ModelProfile, RuntimeView } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);

test('custom provider groups preserve a novel session and send its chosen effort', async ({}, info) => {
  test.setTimeout(90_000);
  const root = info.outputPath('app');
  const profileFile = join(root, 'state', 'profiles.json');
  const wire: { protocol: 'responses' | 'genai'; effort: unknown }[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const bytes of req) raw += bytes;
    const body = JSON.parse(raw);
    const responses = req.url === '/gateway/v1/responses';
    if (!responses && req.url !== '/gateway/v1/models/gemini-4-neon:streamGenerateContent?alt=sse')
      return void res.writeHead(404).end();
    const instruction: string = responses ? body.instructions : body.systemInstruction?.parts[0].text;
    const dreams = instruction?.includes('你在整理同一本书');
    if (!dreams)
      wire.push(
        responses
          ? { protocol: 'responses', effort: body.reasoning?.effort }
          : {
              protocol: 'genai',
              effort: body.generationConfig?.thinkingConfig?.thinkingLevel,
            },
      );
    const text = dreams ? 'null' : responses ? 'Responses fixture 完成' : 'GenAI fixture 完成';
    const events = responses
      ? [
          { type: 'response.output_text.delta', delta: text },
          { type: 'response.completed', response: { output: [] } },
        ]
      : [{ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] }];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/gateway/v1`;
  const launch = () =>
    electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    app = await launch();
    let page = await firstWindowInChinese(app);
    const neon = await rpc<ModelProfile>(page, 'profiles.save', {
      name: 'Neon custom',
      model: 'gemini-4-neon',
      baseUrl,
      protocol: 'genai',
      providerId: 'custom',
      providerGroupId: 'antigravity',
      manualLimits: { contextWindow: 120_000, maxOutputTokens: 12_000 },
      apiKey: 'fixture-secret',
    });
    const title = '配置分组验收';
    const book = await rpc<BookSummary>(page, 'book.create', { title, summary: '临时小说。' });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const groups = () => page.getByRole('navigation', { name: '客户端分类' });
    const group = (name: string) => groups().getByRole('button', { name, exact: true });
    const openSettings = async () => {
      await button('设置').click();
      await button('模型配置').click();
    };
    const openAi = async () => {
      await button(title).click();
      await button('AI').click();
      return page.getByRole('complementary', { name: 'AI 面板' });
    };
    await openSettings();
    await group('Codex').click();
    await expect(group('Codex')).toHaveAttribute('aria-current', 'true');
    await expect(page.getByText('Neon custom', { exact: true })).toHaveCount(0);
    await button('自定义配置').click();
    await expect(page.getByLabel('API 请求地址')).toHaveValue('');
    await page.getByText('高级选项', { exact: true }).click();
    await expect(page.getByLabel('上游协议')).toHaveValue('responses');
    await page.getByLabel('名称').fill('Sol custom');
    await button('添加模型').click();
    await page.getByLabel('请求模型').fill('gpt-6.2-sol');
    await page.getByLabel('API 请求地址').fill(baseUrl);
    await page.getByLabel('API Key').fill('fixture-secret');
    await button('思考等级').click();
    for (const option of ['低', '高'])
      await page.getByRole('checkbox', { name: option, exact: true }).uncheck();
    await page.keyboard.press('Escape');
    await button('保存').click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    const [, codex] = await rpc<ModelProfile[]>(page, 'profiles.list');
    expect(codex).toMatchObject({
      name: 'Sol custom',
      providerId: 'custom',
      providerGroupId: 'codex',
      protocol: 'responses',
    });
    await button('书库').click();
    let panel = await openAi();
    const model = () => panel.getByLabel('模型', { exact: true });
    const thinking = () => panel.getByLabel('思考等级');
    const sessionView = () =>
      rpc<RuntimeView>(page, 'runtime.snapshot', { bookId: book.id }).then(
        ({ sessions }) => sessions[0],
      );
    const send = async (prompt: string, count: number) => {
      await panel.getByLabel('给 Agent 的消息').fill(prompt);
      await panel.getByRole('button', { name: '发送', exact: true }).click();
      await expect
        .poll(async () => {
          const selected = await sessionView();
          return [
            selected?.messages.filter(({ role }) => role === 'user').length,
            selected?.run?.status,
          ];
        })
        .toEqual([count, 'completed']);
    };
    await expect(model().locator('option:checked')).toHaveText(neon.model);
    await expect(thinking()).toHaveValue('high');
    await rpc(page, 'profiles.activate', { id: codex.id });
    await expect(model().locator('option:checked')).toHaveText(codex.model);
    await expect(thinking()).toHaveValue('medium');
    await expect(thinking().locator('option')).toHaveText(['中', '超高', '最高']);
    await thinking().selectOption('xhigh');
    await send('验证首轮选择的配置', 1);
    expect(wire).toEqual([{ protocol: 'responses', effort: 'xhigh' }]);
    const {
      session: { id: sessionId },
    } = await sessionView();
    await rpc(page, 'profiles.activate', { id: neon.id });
    await expect(model().locator('option:checked')).toHaveText(neon.model);
    await expect(thinking()).toHaveValue('high');
    await openSettings();
    await group('Antigravity').click();
    await expect(group('已有配置')).toHaveCount(0);
    await expect(button('编辑配置 Sol custom')).toHaveCount(0);
    const before = JSON.parse(await readFile(profileFile, 'utf8')).profiles;
    await button('编辑配置 Neon custom').click();
    await expect(page.getByRole('combobox', { name: '客户端分类' })).toHaveValue('antigravity');
    await page.getByRole('combobox', { name: '客户端分类' }).selectOption('gemini-cli');
    await page.getByLabel('名称').fill('Neon edited');
    await button('保存').click();
    await expect(button('编辑配置 Neon edited')).toBeFocused();
    expect(JSON.parse(await readFile(profileFile, 'utf8')).profiles).toEqual([
      { ...before[0], name: 'Neon edited', clientFamilyId: 'gemini-cli' },
      before[1],
    ]);
    expect(wire).toHaveLength(1);
    await app.close();
    app = undefined;
    app = await launch();
    page = await firstWindowInChinese(app);
    panel = await openAi();
    await panel.getByRole('button', { name: /^验证首轮选择的配置/ }).click();
    await expect(model().locator('option:checked')).toHaveText(neon.model);
    await expect(thinking()).toHaveValue('high');
    await rpc(page, 'profiles.activate', { id: codex.id });
    await expect(model().locator('option:checked')).toHaveText(codex.model);
    await thinking().selectOption('max');
    await rpc(page, 'profiles.activate', { id: neon.id });
    await expect(model().locator('option:checked')).toHaveText(neon.model);
    await expect(thinking()).toHaveValue('high');
    await expect(thinking().locator('option')).toHaveCount(4);
    await thinking().selectOption('xhigh');
    await send('验证重新打开后的原生思考档位', 2);
    expect((await sessionView()).session.id).toBe(sessionId);
    expect(wire).toEqual([
      { protocol: 'responses', effort: 'xhigh' },
      { protocol: 'genai', effort: 'XHIGH' },
    ]);
  } finally {
    await app?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
