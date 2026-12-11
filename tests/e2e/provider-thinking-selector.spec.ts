import { modelFixtureRpc } from './model-fixtures';
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { BookSummary, ModelProfile, RuntimeView } from '../../shared/contracts.js';
import {
  composerThinkingOptions,
  expectComposerSelection,
  selectComposerThinking,
} from './composer-controls';
import { firstWindowInChinese } from './interface-language.js';

const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);

test('switching the enabled provider in Settings changes the composer but not the active Run', async ({}, info) => {
  test.setTimeout(90_000);
  const root = info.outputPath('app');
  const folder = join(root, 'state');
  await mkdir(folder, { recursive: true });
  const deepSeek = {
    id: randomUUID(),
    name: 'DeepSeek selector fixture',
    model: 'deepseek-flash',
    providerId: 'deepseek',
    protocol: 'messages',
    baseUrl: 'https://api.deepseek.com/anthropic',
    // Only select this synthetic config. Real dispatch is prohibited in this fixture.
    cipher: 'invalid-fixture-cipher',
  } as const;
  const local = {
    id: randomUUID(),
    name: 'Local fixture route',
    model: 'unlisted',
    providerId: 'ollama',
    protocol: 'chat',
  } as const;
  let started = 0;
  let release!: () => void;
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  const server = createServer(async (req, res) => {
    for await (const _ of req) {
      /* Drain fixture request. */
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (value: string, stop: string | null) =>
      res.write(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: value }, finish_reason: stop }] })}\n\n`,
      );
    if (++started === 1) {
      send('夹具正在运行', null);
      await resume;
    }
    send('夹具完成', 'stop');
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await writeFile(
      join(folder, 'profiles.json'),
      JSON.stringify([
        deepSeek,
        { ...local, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` },
      ]),
      { flag: 'wx', encoding: 'utf8' },
    );
    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
    try {
      const page = await firstWindowInChinese(app);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const profileList = await rpc<ModelProfile[]>(page, 'profiles.list');
      expect(profileList.map(({ id }) => id)).toEqual([deepSeek.id, local.id]);
      const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
        title: '档位选择夹具',
        summary: '本地 fixture。',
      });
      await page.getByRole('button', { name: '档位选择夹具', exact: true }).click();
      await page.getByRole('button', { name: 'AI', exact: true }).click();
      const panel = page.getByRole('complementary', { name: 'AI 面板' });
      await rpc(page, 'profiles.activate', { id: deepSeek.id });
      await expectComposerSelection(panel, deepSeek.model, '高');
      await expect(await composerThinkingOptions(panel)).toHaveCount(3);
      await selectComposerThinking(panel, '最高');
      const attachment = info.outputPath('reference.md');
      await writeFile(attachment, 'Synthetic attachment.', 'utf8');
      await app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      }, attachment);
      await panel.getByRole('button', { name: '添加参考文件' }).click();
      await rpc(page, 'profiles.activate', { id: local.id });
      await expectComposerSelection(panel, local.model, '使用模型默认值');
      await expect(await composerThinkingOptions(panel)).toHaveCount(1);
      await expect(panel.getByText('reference.md', { exact: true })).toBeVisible();
      await panel.getByLabel('给 Agent 的消息').fill('仅讨论档位夹具，不要写入。');
      await panel.getByRole('button', { name: '发送', exact: true }).click();
      await expect(panel.getByText('夹具正在运行', { exact: true })).toBeVisible();
      await button('设置').click();
      await button('模型配置').click();
      await page
        .getByRole('navigation', { name: '模型厂商' })
        .getByRole('button', { name: 'DeepSeek', exact: true })
        .click();
      const row = page.getByRole('listitem').filter({ hasText: deepSeek.name });
      await row.getByRole('button', { name: '启用', exact: true }).click();
      await expect(row.getByText('使用中', { exact: true })).toBeVisible();
      await button('返回小说').click();
      await button('Session 历史').click();
      await panel.getByRole('button', { name: /^仅讨论档位夹具/ }).click();
      await expectComposerSelection(panel, deepSeek.model, '高');
      await expect(panel.getByRole('button', { name: '停止', exact: true })).toBeEnabled();
      await selectComposerThinking(panel, '低');
      const view = () =>
        rpc<RuntimeView>(page, 'runtime.snapshot', { bookId }).then(({ sessions }) => sessions[0]);
      const active = await view();
      expect(active.run).toMatchObject({ status: 'running', thinkingOption: 'default' });
      expect(active.messages[0].attachments?.map(({ name }) => name)).toEqual(['reference.md']);
      release();
      await expect.poll(async () => (await view()).run?.status).toBe('completed');
      expect((await view()).run).toMatchObject({ id: active.run?.id, thinkingOption: 'default' });
      expect(started).toBe(1);

      await selectComposerThinking(panel, '最高');
      await expectComposerSelection(panel, deepSeek.model, '最高');
      await page.getByRole('button', { name: '返回书库', exact: true }).click();
      await page.getByRole('button', { name: '档位选择夹具', exact: true }).click();
      await page.getByRole('button', { name: 'AI', exact: true }).click();
      const reopened = page.getByRole('complementary', { name: 'AI 面板' });
      await reopened.getByRole('button', { name: /^仅讨论档位夹具/ }).click();
      await expectComposerSelection(reopened, deepSeek.model, '最高');
      await reopened.getByRole('button', { name: '新建会话', exact: true }).click();
      await expectComposerSelection(reopened, deepSeek.model, '最高');
    } finally {
      release();
      await app.close();
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
