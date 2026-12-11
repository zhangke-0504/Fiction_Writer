import { _electron as electron, expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { ModelCatalog } from '../../shared/contracts';
import { catalogRpc } from './model-fixtures';
import { firstWindowInChinese } from './interface-language';

test('a saved profile tests just its first model without enabling it or changing its settings', async ({}, info) => {
  test.setTimeout(75_000);
  const key = 'fixture-saved-check';
  const calls: { method?: string; path?: string; model?: string; key?: string }[] = [];
  let outcome: 'pass' | 'text-fails' | 'tool-fails' | 'late' = 'pass';
  let release = () => {};
  let lateReply = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const server = createServer(async (req, res) => {
    const request = {
      method: req.method,
      path: req.url,
      key: req.headers.authorization,
      model: undefined as string | undefined,
    };
    calls.push(request);
    if (req.method === 'GET') return void res.writeHead(404).end();
    let raw = '';
    for await (const bytes of req) raw += bytes;
    const body = JSON.parse(raw);
    request.model = body.model;
    if (outcome === 'late') {
      await gate;
      lateReply = true;
      return void res.writeHead(400).end();
    }
    if (outcome === 'text-fails' || (outcome === 'tool-fails' && body.tools))
      return void res.writeHead(400).end();
    const continued = body.messages.at(-1)?.role === 'tool';
    const delta = continued
      ? { content: 'FW_TOOL_OK' }
      : body.tools
        ? {
            tool_calls: [
              {
                index: 0,
                id: 'tool-1',
                type: 'function',
                function: { name: 'fixture_value', arguments: '{}' },
              },
            ],
          }
        : { content: 'FW_OK' };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(
      `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: continued || !body.tools ? 'stop' : 'tool_calls' }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const root = info.outputPath('app');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  try {
    const page = await firstWindowInChinese(app);
    const call = <T>(method: string, args?: object) => catalogRpc<T>(page, method, args);
    const input = { baseUrl, protocol: 'chat', apiKey: key, vendorId: 'custom' };
    const active = (
      await call<ModelCatalog>('profiles.save', {
        ...input,
        name: 'Active',
        models: [{ model: 'active' }],
      })
    ).profiles[0];
    await call('profiles.activate', { id: active.id });
    const catalog = await call<ModelCatalog>('profiles.save', {
      ...input,
      name: 'Candidate',
      models: [{ model: 'z-first' }, { model: 'a-second' }],
    });
    const candidate = catalog.profiles[1];
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '模型配置', exact: true }).click();
    const before = await readFile(join(root, 'state', 'profiles.json'), 'utf8');
    const button = page.getByRole('button', { name: '检测连接：Candidate', exact: true });
    const row = page.getByRole('listitem').filter({ has: button });
    const status = row.getByRole('status');
    await button.click();
    await expect(status).toHaveText('首模型 z-first · 检测通过 · 已连接 · 流式工具往返通过');
    await page.screenshot({ path: info.outputPath('vendor-connection-check.png') });
    outcome = 'text-fails';
    await button.click();
    await expect(status).toContainText('首模型 z-first · 检测未通过 · 连接未通过');
    outcome = 'tool-fails';
    await button.click();
    await expect(status).toContainText('首模型 z-first · 检测未通过 · 已连接 · 工具往返未通过');
    expect(calls).toEqual(
      Array(6).fill({
        method: 'POST',
        path: '/v1/chat/completions',
        model: 'z-first',
        key: `Bearer ${key}`,
      }),
    );
    expect(await readFile(join(root, 'state', 'profiles.json'), 'utf8')).toBe(before);
    expect((await call<ModelCatalog>('profiles.list')).activeProfileId).toBe(active.id);

    outcome = 'late';
    await button.click();
    await expect.poll(() => calls.length).toBe(7);
    await expect(status).toContainText('正在检测首模型 z-first');
    await call('profiles.save', {
      ...candidate,
      models: [{ model: 'replacement' }, candidate.models[1]],
    });
    await expect(status).toHaveCount(0);
    await expect(row.locator('.settings-profile-summary')).toHaveText('Candidate');
    release();
    await expect.poll(() => lateReply).toBe(true);
    await expect(button).toBeEnabled();
    await expect(status).toHaveCount(0);
    await row.getByRole('button', { name: '编辑配置 Candidate', exact: true }).click();
    const modelIds = page.getByRole('textbox', { name: '请求模型', exact: true });
    await expect(modelIds.nth(0)).toHaveValue('replacement');
    await expect(modelIds.nth(1)).toHaveValue('a-second');
    await page.getByRole('button', { name: '返回', exact: true }).click();

    const empty = (
      await call<ModelCatalog>('profiles.save', { ...input, name: 'Empty', models: [] })
    ).profiles.at(-1)!;
    const emptyButton = page.getByRole('button', { name: '检测连接：Empty', exact: true });
    await expect(emptyButton).toBeDisabled();
    await expect(emptyButton).toHaveAccessibleDescription('请先添加模型');
    await expect(call('profiles.check', { profileId: empty.id })).rejects.toThrow();
    expect(calls).toHaveLength(7);
  } finally {
    release();
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
