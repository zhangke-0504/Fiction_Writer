import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ModelProfile } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

test('Harness keeps each session model across library navigation and restart', async ({}, info) => {
  test.setTimeout(90_000);
  const models: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    const { model, messages } = JSON.parse(body) as {
      model: string;
      messages: { role: string; content: string }[];
    };
    const dreams = messages.some(
      ({ role, content }) => role === 'system' && content.includes('你在整理同一本书'),
    );
    if (!dreams) models.push(model);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = {
      choices: [
        { index: 0, delta: { content: dreams ? 'null' : '会话配置测试通过' }, finish_reason: 'stop' },
      ],
    };
    response.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const root = info.outputPath('app');
  const launch = () =>
    electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
  let app: ElectronApplication | undefined;
  try {
    app = await launch();
    let page = await firstWindowInChinese(app);
    const title = '会话配置验收';
    const [first, second] = await page.evaluate(
      async ({ port, title }) => {
        await window.fw.request('book.create', { title, summary: '临时小说。' });
        const profiles: ModelProfile[] = [];
        for (const model of ['fixture-one', 'fixture-two']) {
          profiles.push(
            await window.fw.request<ModelProfile>('profiles.save', {
              name: model,
              model,
              baseUrl: `http://127.0.0.1:${port}/v1`,
              protocol: 'chat',
              apiKey: 'fixture-key',
            }),
          );
        }
        return profiles;
      },
      { port, title },
    );
    const enter = async () => {
      await page.getByRole('button', { name: title, exact: true }).click();
      await page.getByRole('button', { name: 'AI', exact: true }).click();
      return page.getByRole('complementary', { name: 'AI 面板' });
    };
    let panel = await enter();
    const profile = () => panel.getByLabel('模型', { exact: true });
    const history = () => panel.getByRole('button', { name: 'Session 历史', exact: true }).click();
    const openSession = (name: RegExp) => panel.getByRole('button', { name }).click();
    const send = async (prompt: string) => {
      await panel.getByRole('textbox', { name: '给 Agent 的消息' }).fill(prompt);
      await panel.getByRole('button', { name: '发送', exact: true }).click();
      await expect(panel.getByLabel('对话消息').getByText(prompt, { exact: true })).toBeVisible();
      await expect(panel.getByRole('status')).toHaveText(/^已完成/);
    };

    await expect(profile()).toHaveValue(first.id);
    await send('仅讨论会话甲');
    await panel.getByRole('button', { name: '新建会话', exact: true }).click();
    await expect(profile()).toHaveValue(first.id);
    await send('仅讨论会话乙');

    await history();
    await openSession(/^仅讨论会话甲/);
    await profile().selectOption(second.id);
    await page.getByRole('button', { name: '返回书库', exact: true }).click();
    expect(models).toEqual([first.model, first.model]);

    panel = await enter();
    await openSession(/^仅讨论会话甲/);
    await expect(profile()).toHaveValue(second.id);
    await history();
    await openSession(/^仅讨论会话乙/);
    await expect(profile()).toHaveValue(first.id);
    await history();
    await openSession(/^仅讨论会话甲/);
    await expect(profile()).toHaveValue(second.id);

    await app.close();
    app = undefined;
    app = await launch();
    page = await firstWindowInChinese(app);
    panel = await enter();
    await openSession(/^仅讨论会话甲/);
    await expect(profile()).toHaveValue(second.id);
    await send('延续会话甲');
    expect(models).toEqual([first.model, first.model, second.model]);
  } finally {
    try {
      await app?.close();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

test('deleting a model does not interrupt its active run or remove session history', async ({}, info) => {
  const release = Promise.withResolvers<void>();
  const models: string[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    models.push((JSON.parse(body) as { model: string }).model);
    await release.promise;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = { choices: [{ index: 0, delta: { content: '模型运行完成' }, finish_reason: 'stop' }] };
    response.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  let app: ElectronApplication | undefined;
  try {
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: info.outputPath('app') },
    });
    const page = await firstWindowInChinese(app);
    const title = '删除配置回归';
    const [first, second] = await page.evaluate(
      async ({ title, baseUrl }) => {
        await window.fw.request('book.create', { title, summary: '临时小说。' });
        const profiles: ModelProfile[] = [];
        for (const model of ['fixture-first', 'fixture-second']) {
          profiles.push(
            await window.fw.request<ModelProfile>('profiles.save', {
              name: model,
              model,
              baseUrl,
              protocol: 'chat',
              apiKey: 'synthetic-delete-run-key',
            }),
          );
        }
        return profiles;
      },
      { title, baseUrl },
    );
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    const profile = panel.getByLabel('模型', { exact: true });
    const send = async (prompt: string) => {
      await panel.getByRole('textbox', { name: '给 Agent 的消息' }).fill(prompt);
      await panel.getByRole('button', { name: '发送', exact: true }).click();
    };
    await button(title).click();
    await button('AI').click();
    await expect(profile).toHaveValue(first.id);
    await send('删除前的会话');
    await expect.poll(() => models).toEqual([first.model]);
    await button('设置').click();
    await button('模型配置').click();
    const remove = button(`删除配置 ${first.name}`);
    await remove.click();
    await expect(remove).toHaveCount(0);
    await button('书库').click();
    await button(title).click();
    await button('AI').click();
    await panel.getByRole('button', { name: /^删除前的会话/ }).click();
    await expect(panel.getByRole('button', { name: '停止', exact: true })).toBeVisible();
    release.resolve();
    await expect(panel.getByLabel('对话消息').getByText('模型运行完成', { exact: true })).toBeVisible();
    await expect(panel.getByRole('status')).toHaveText(/^已完成/);
    await expect(profile).toHaveValue(second.id);
    await expect(profile.locator('option')).toHaveCount(1);
    await send('删除后的会话');
    await expect.poll(() => models).toEqual([first.model, second.model]);
    await expect(panel.getByRole('status')).toHaveText(/^已完成/);
  } finally {
    release.resolve();
    try {
      await app?.close();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});
