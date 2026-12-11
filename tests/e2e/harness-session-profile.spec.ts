import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ModelCatalog } from '../../shared/contracts';
import {
  expectComposerSelection,
  selectComposerModel,
  selectComposerThinking,
} from './composer-controls';
import { catalogRpc, saveModelFixture } from './model-fixtures';
import { firstWindowInChinese } from './interface-language';

test('all sessions of a book share one model and effort after reentry and restart', async ({}, info) => {
  test.setTimeout(120_000);
  const sent: { model: string; effort?: string }[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    const { model, reasoning_effort, messages } = JSON.parse(body) as {
      model: string;
      reasoning_effort?: string;
      messages: { role: string; content: string }[];
    };
    const dreams = messages.some(
      ({ role, content }) => role === 'system' && content.includes('你在整理同一本书'),
    );
    if (!dreams) sent.push({ model, effort: reasoning_effort });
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
    await catalogRpc(page, 'book.create', { title, summary: '临时小说。' });
    const otherTitle = '独立的会话配置';
    await catalogRpc(page, 'book.create', { title: otherTitle, summary: '另一部小说。' });
    const draft = {
      name: 'multi-model fixture',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      protocol: 'chat' as const,
      apiKey: 'fixture-key',
      models: ['fixture-one', 'fixture-two'].map((model) => ({
        model,
        manualThinking: true,
        confirmManualThinking: true,
        thinkingOptions: ['low', 'high', 'max'],
        defaultThinkingOption: 'high',
      })),
    };
    const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.save', draft);
    const connection = catalog.profiles[0];
    const [first, second] = connection.models;
    await catalogRpc(page, 'profiles.activate', { id: connection.id });
    const enter = async (book = title) => {
      await page.getByRole('button', { name: book, exact: true }).click();
      await page.getByRole('button', { name: 'AI', exact: true }).click();
      return page.getByRole('complementary', { name: 'AI 面板' });
    };
    let panel = await enter();
    const history = () => panel.getByRole('button', { name: 'Session 历史', exact: true }).click();
    const openSession = (name: RegExp) => panel.getByRole('button', { name }).click();
    const send = async (prompt: string) => {
      await panel.getByRole('textbox', { name: '给 Agent 的消息' }).fill(prompt);
      await panel.getByRole('button', { name: '发送', exact: true }).click();
      await expect(panel.getByLabel('对话消息').getByText(prompt, { exact: true })).toBeVisible();
      await expect(panel.getByRole('status')).toHaveText(/^已完成/);
    };

    await expectComposerSelection(panel, first.model, '高');
    await selectComposerThinking(panel, '低');
    await send('仅讨论会话甲');
    await panel.getByRole('button', { name: '新建会话', exact: true }).click();
    await expectComposerSelection(panel, first.model, '低');
    await send('仅讨论会话乙');

    await history();
    await openSession(/^仅讨论会话甲/);
    await selectComposerModel(panel, second.model);
    await expectComposerSelection(panel, second.model, '高');
    await selectComposerThinking(panel, '最高');
    await page.getByRole('button', { name: '返回书库', exact: true }).click();
    expect(sent).toEqual([
      { model: first.model, effort: 'low' },
      { model: first.model, effort: 'low' },
    ]);

    panel = await enter();
    await openSession(/^仅讨论会话乙/);
    await expectComposerSelection(panel, second.model, '最高');
    await history();
    await openSession(/^仅讨论会话甲/);
    await expectComposerSelection(panel, second.model, '最高');
    await page.getByRole('button', { name: '返回书库', exact: true }).click();
    panel = await enter(otherTitle);
    await expectComposerSelection(panel, first.model, '高');

    await app.close();
    app = undefined;
    app = await launch();
    page = await firstWindowInChinese(app);
    panel = await enter();
    await openSession(/^仅讨论会话甲/);
    await expectComposerSelection(panel, second.model, '最高');
    await send('延续会话甲');
    expect(sent.at(-1)).toEqual({ model: second.model, effort: 'max' });

    await catalogRpc(page, 'profiles.save', {
      ...draft,
      id: connection.id,
      models: [
        { ...draft.models[0], id: first.id },
        { ...draft.models[1], id: second.id, thinkingOptions: ['low', 'high'] },
      ],
    });
    await expectComposerSelection(panel, second.model, '高');
    await send('档位变更后再发送');
    expect(sent.at(-1)).toEqual({ model: second.model, effort: 'high' });
  } finally {
    try {
      await app?.close();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});

test('switching, editing and deleting the active connection do not change a tool continuation', async ({}, info) => {
  test.setTimeout(75_000);
  const release = Promise.withResolvers<void>();
  const requests: { model: string; output: number; key?: string; toolResult: boolean }[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    const wire = JSON.parse(body) as {
      model: string;
      max_tokens: number;
      messages: { role: string; content: string }[];
    };
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const finish = (delta: object, finish_reason: string) =>
      response.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\ndata: [DONE]\n\n`,
      );
    if (
      wire.messages.some(
        ({ role, content }) => role === 'system' && content.includes('你在整理同一本书'),
      )
    )
      return finish({ content: 'null' }, 'stop');
    requests.push({
      model: wire.model,
      output: wire.max_tokens,
      key: request.headers.authorization,
      toolResult: wire.messages.at(-1)?.role === 'tool',
    });
    if (requests.length === 1) {
      await release.promise;
      return finish(
        {
          tool_calls: [
            {
              index: 0,
              id: 'read-fixture',
              type: 'function',
              function: { name: 'book_get_context', arguments: '{}' },
            },
          ],
        },
        'tool_calls',
      );
    }
    return finish({ content: '模型运行完成' }, 'stop');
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
    await catalogRpc(page, 'book.create', { title, summary: '临时小说。' });
    const save = (model: string, maxOutputTokens: number) =>
      saveModelFixture(
        page,
        {
          name: model,
          model,
          baseUrl,
          protocol: 'chat',
          apiKey: model,
          manualLimits: { maxOutputTokens },
        },
        false,
      );
    const first = await save('fixture-first', 4000);
    const second = await save('fixture-second', 6000);
    await catalogRpc(page, 'profiles.activate', { id: first.id });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    const send = async (prompt: string) => {
      await panel.getByRole('textbox', { name: '给 Agent 的消息' }).fill(prompt);
      await panel.getByRole('button', { name: '发送', exact: true }).click();
    };
    await button(title).click();
    await button('AI').click();
    await expectComposerSelection(panel, first.models[0].model);
    await send('删除前的会话');
    const original = { model: 'fixture-first', output: 4000, key: 'Bearer fixture-first' };
    await expect.poll(() => requests).toEqual([{ ...original, toolResult: false }]);
    await catalogRpc(page, 'profiles.activate', { id: second.id });
    await catalogRpc(page, 'profiles.save', {
      id: first.id,
      name: first.name,
      baseUrl,
      protocol: 'chat',
      apiKey: 'replacement-key',
      models: [
        {
          id: first.models[0].id,
          model: first.models[0].model,
          manualLimits: { maxOutputTokens: 5000 },
        },
      ],
    });
    await catalogRpc(page, 'profiles.activate', { id: first.id });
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
    expect(requests).toEqual([
      { ...original, toolResult: false },
      { ...original, toolResult: true },
    ]);
    await expect(panel.locator('.composer-model-trigger')).toBeDisabled();
    await catalogRpc(page, 'profiles.activate', { id: second.id });
    await expectComposerSelection(panel, second.models[0].model);
    await send('删除后的会话');
    await expect
      .poll(() => requests.at(-1))
      .toEqual({
        model: 'fixture-second',
        output: 6000,
        key: 'Bearer fixture-second',
        toolResult: false,
      });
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
