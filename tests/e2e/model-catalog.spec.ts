import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelCatalog, RuntimeView } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';
import { catalogRpc, modelRef } from './model-fixtures';

type CreationGate = typeof globalThis & {
  modelTestCreation: { returned: boolean; release: () => void };
};

test('composer warns on submit, keeps the draft through settings, and sends the model row and its selected effort', async ({}, info) => {
  test.setTimeout(65_000);
  const requests: { model: string; reasoning?: { effort: string }; max_output_tokens?: number }[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const bytes of req) raw += bytes;
    requests.push(JSON.parse(raw));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(
      'data: {"type":"response.output_text.delta","delta":"合成回复"}\n\n' +
        'data: {"type":"response.completed","response":{"output":[]}}\n\n',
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
    page.setDefaultTimeout(8_000);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const call = <T>(method: string, args?: object) => catalogRpc<T>(page, method, args);
    const book = await call<{ id: string }>('book.create', {
      title: '模型目录夹具',
      summary: '合成测试。',
    });
    await button('模型目录夹具').click();
    await button('AI').click();
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    const draft = panel.getByLabel('给 Agent 的消息');
    const alert = panel.getByRole('alert');
    await expect(panel.getByRole('button', { name: '模型', exact: true })).toBeDisabled();
    await expect(panel.getByRole('button', { name: '思考等级' })).toBeDisabled();
    await expect(alert).toHaveCount(0);
    await draft.fill('继续保留这个草稿');
    await draft.press('Enter');
    await expect(alert).toContainText('请先在设置中启用一个模型配置');
    await expect(draft).toHaveValue('继续保留这个草稿');
    await button('发送').click();
    await expect(alert).toContainText('请先在设置中启用一个模型配置');
    expect((await call<RuntimeView>('runtime.snapshot', { bookId: book.id })).sessions).toEqual([]);

    await alert.getByRole('button').click();
    await button('OpenAI API').click();
    await button('新建').click();
    await page.getByLabel('名称').fill('Codex');
    await page.getByLabel('API 请求地址').fill(address);
    await page.getByLabel('API Key').fill('fixture-key');
    await button('保存').click();
    await button('启用').click();
    await expect(page.getByText('使用中', { exact: true })).toBeVisible();
    await button('返回小说').click();
    await expect(draft).toHaveValue('继续保留这个草稿');
    await button('发送').click();
    await expect(alert).toContainText('请先在当前配置中添加模型');
    expect(requests).toEqual([]);

    await alert.getByRole('button').click();
    await button('编辑配置 Codex').click();
    await button('添加模型').click();
    await page.getByLabel('请求模型').fill('gpt-6.2-sol');
    await page.getByLabel('单次最大输出（token）').fill('2048');
    await button('思考等级').click();
    await page.getByRole('checkbox', { name: /我确认此路由支持/ }).check();
    for (const name of ['极低', '低', '中', '高', '超高'])
      await page.getByRole('checkbox', { name, exact: true }).uncheck();
    await page.keyboard.press('Escape');
    await button('添加模型').click();
    await page.getByLabel('请求模型').last().fill('another-model');
    await button('保存').click();
    await expect(button('编辑配置 Codex')).toBeVisible();
    await button('返回小说').click();
    const picker = panel.getByRole('combobox', { name: '模型', exact: true });
    await expect(picker.locator('option:checked')).toHaveText('gpt-6.2-sol');
    await expect(panel.getByRole('combobox', { name: '思考等级' }).locator('option')).toHaveText([
      '最高',
    ]);
    await app.evaluate(({ ipcMain }) => {
      type Handler = (
        event: Electron.IpcMainInvokeEvent,
        method: string,
        args: unknown,
      ) => Promise<unknown>;
      const channel = 'fw:request';
      const original = (
        ipcMain as typeof ipcMain & { _invokeHandlers: Map<string, Handler> }
      )._invokeHandlers.get(channel)!;
      const gate = Promise.withResolvers<void>();
      const control = { returned: false, release: gate.resolve };
      (globalThis as CreationGate).modelTestCreation = control;
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, async (event, method, args) => {
        const reply = await original(event, method, args);
        if (method === 'session.create') {
          control.returned = true;
          await gate.promise;
        }
        return reply;
      });
    });
    await draft.press('Enter');
    await expect
      .poll(() => app.evaluate(() => (globalThis as CreationGate).modelTestCreation.returned))
      .toBe(true);
    await picker.selectOption({ label: 'another-model' });
    await app.evaluate(() => (globalThis as CreationGate).modelTestCreation.release());
    await expect(panel.getByText('合成回复')).toBeVisible();
    expect(requests[0]).toMatchObject({
      model: 'gpt-6.2-sol',
      reasoning: { effort: 'max' },
      max_output_tokens: 2048,
    });

    await expect(picker.locator('option:checked')).toHaveText('another-model');
    await button('书库').click();
    await button('模型目录夹具').click();
    await button('AI').click();
    await panel.getByRole('button', { name: /^继续保留这个草稿/ }).click();
    await expect(picker.locator('option:checked')).toHaveText('another-model');

    const catalog = await call<ModelCatalog>('profiles.list');
    const original = catalog.profiles[0];
    const session = (await call<RuntimeView>('runtime.snapshot', { bookId: book.id })).sessions[0]
      .session;
    await expect(
      call('session.start', {
        id: session.id,
        model: modelRef(original),
        prompt: '未勾选的档位',
        thinkingOption: 'high',
      }),
    ).rejects.toThrow(/思考/);
    const added = await call<ModelCatalog>('profiles.save', {
      name: '另一个接入',
      baseUrl: address,
      protocol: 'chat',
      apiKey: 'fixture-key',
      models: [{ model: 'gpt-6.2-sol' }, { model: 'another-model' }],
    });
    const other = added.profiles.at(-1)!;
    await call('profiles.activate', { id: other.id });
    await expect(picker.locator('option:checked')).toHaveText('gpt-6.2-sol');
    await expect(
      call('session.start', { id: session.id, model: modelRef(original), prompt: '不允许切换' }),
    ).rejects.toThrow(/模型不可用/);
    await call('profiles.activate', { id: original.id });
    await expect(picker.locator('option:checked')).toHaveText('another-model');
    expect(requests).toHaveLength(1);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('multiple legacy profiles do not prompt on open or activate a provider in English', async ({}, info) => {
  const root = info.outputPath('app');
  await mkdir(join(root, 'state'), { recursive: true });
  await writeFile(
    join(root, 'state', 'profiles.json'),
    JSON.stringify(
      ['first', 'second'].map((id) => ({
        id,
        name: id,
        model: 'same-model',
        protocol: 'chat',
        providerId: 'ollama',
        baseUrl: 'http://localhost:11434/v1',
      })),
    ),
  );
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Settings', exact: true }).waitFor();
    const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.list');
    expect(catalog.activeProfileId).toBeNull();
    expect(catalog.profiles.map((profile) => profile.models[0].model)).toEqual([
      'same-model',
      'same-model',
    ]);
    await catalogRpc(page, 'book.create', { title: '旧配置夹具', summary: '合成测试。' });
    await page.getByRole('button', { name: '旧配置夹具', exact: true }).click();
    await page.getByRole('button', { name: 'AI', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'AI Panel' });
    await expect(panel.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Model', exact: true })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Reasoning level', exact: true })).toBeDisabled();
    await panel.getByLabel('Message to Agent').fill('Keep this draft.');
    await panel.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText(
      'Enable a model configuration in Settings before sending.',
    );
    await catalogRpc(page, 'profiles.activate', { id: 'first' });
    await expect(panel.getByRole('combobox', { name: 'Model', exact: true })).toHaveValue(
      'legacy:first',
    );
    await expect(panel.getByRole('combobox', { name: 'Reasoning level' })).toBeVisible();
    await expect(panel.getByRole('alert')).toHaveCount(0);
    await expect(panel.getByLabel('Message to Agent')).toHaveValue('Keep this draft.');
  } finally {
    await app.close();
  }
});
