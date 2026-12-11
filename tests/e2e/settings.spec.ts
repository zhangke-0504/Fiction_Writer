import { modelFixtureRpc } from './model-fixtures';
import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CheckResult, ModelProfile, RuntimeView, Session } from '../../shared/contracts';
import { expectComposerSelection } from './composer-controls';
import { firstWindowInChinese } from './interface-language';

test('encrypted profiles, routing selection, effort fallback and attachment snapshot', async ({}, testInfo) => {
  test.setTimeout(90_000);
  const requests: { url?: string; body: any }[] = [];
  const draftRequests: { model: string; authorized: boolean }[] = [];
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const key = 'test-config-secret-not-real';
  const draftKey = 'test-draft-secret-not-real';
  const server = createServer(async (req, res) => {
    let source = '';
    for await (const bytes of req) source += bytes;
    const body = JSON.parse(source);
    if (req.url === '/draft/v1/chat/completions') {
      const authorized = req.headers.authorization === `Bearer ${draftKey}`;
      draftRequests.push({ model: body.model, authorized });
      if (!authorized) {
        res.writeHead(401).end();
        return;
      }
      const last = body.messages.at(-1);
      const callsTool = body.tools?.length && last.role !== 'tool';
      const delta = callsTool
        ? {
            tool_calls: [
              { index: 0, id: 'fixture-call', function: { name: 'fixture_value', arguments: '{}' } },
            ],
          }
        : { content: last.role === 'tool' ? JSON.parse(last.content).value : 'FW_OK' };
      const event = { choices: [{ index: 0, delta, finish_reason: callsTool ? 'tool_calls' : 'stop' }] };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
      return;
    }
    const system =
      body.system ?? body.messages.find(({ role }: { role: string }) => role === 'system')?.content;
    const dreaming = JSON.stringify(system ?? '').includes('你在整理同一本书');
    if (!dreaming) requests.push({ url: req.url, body });
    if (req.headers.authorization !== `Bearer ${key}` && req.headers['x-api-key'] !== key) {
      res.writeHead(401);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (event: unknown) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    if (req.url?.endsWith('chat/completions') && dreaming) {
      send({ choices: [{ index: 0, delta: { content: 'null' }, finish_reason: 'stop' }] });
    } else if (req.url?.endsWith('chat/completions')) {
      send({
        choices: [
          {
            index: 0,
            delta: { reasoning_content: 'native state not persisted', content: '第一段' },
            finish_reason: null,
          },
        ],
      });
      await wait;
      send({ choices: [{ index: 0, delta: { content: '已完成' }, finish_reason: 'stop' }] });
    } else {
      send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      send({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: dreaming ? 'null' : '第二模型' },
      });
      send({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
      send({ type: 'message_stop' });
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as import('node:net').AddressInfo).port;
  const root = testInfo.outputPath('app'),
    dir = testInfo.outputPath('code');
  await mkdir(dir, { recursive: true });
  const text = join(dir, 'info.md');
  await writeFile(text, '最初版本', 'utf8');
  const launch = () =>
    electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
    });
  let app = await launch();
  try {
    let page = await firstWindowInChinese(app);
    const request = <T>(method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '模型配置', exact: true }).click();
    const groups = page.getByRole('navigation', { name: '模型厂商' });
    const deepSeek = groups.getByRole('button', { name: 'DeepSeek', exact: true });
    await expect(deepSeek).toHaveAttribute('aria-current', 'true');
    const deepSeekLogo = deepSeek.locator('img');
    await expect(deepSeekLogo).toBeVisible();
    await expect
      .poll(() => deepSeekLogo.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await page.getByRole('button', { name: '新建', exact: true }).click();
    await expect(page.getByLabel('API 请求地址')).toHaveValue('https://api.deepseek.com/anthropic');
    await expect(page.getByLabel('请求模型')).toHaveCount(0);
    await groups.getByRole('button', { name: '自定义厂商', exact: true }).click();
    await page.getByRole('button', { name: '新建', exact: true }).click();
    await page.getByLabel('名称').fill('测试供应商 A');
    await page.getByRole('button', { name: '添加模型' }).click();
    await page.getByLabel('请求模型').fill('test-a');
    await page.getByLabel('API Key').fill(key);
    await page.getByLabel('API 请求地址').fill(`http://127.0.0.1:${port}/one/v1`);
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    await expect(page.getByLabel('API Key')).toHaveCount(0);
    await deepSeek.click();
    await expect(page.getByRole('button', { name: '编辑配置 测试供应商 A', exact: true })).toHaveCount(
      0,
    );
    await page.getByRole('button', { name: '新建', exact: true }).click();
    await page.getByLabel('名称').fill('测试供应商 B');
    await page.getByRole('button', { name: '添加模型' }).click();
    await page.getByLabel('请求模型').fill('test-b');
    await page.getByLabel('API Key').fill(key);
    await page.getByLabel('API 请求地址').fill(`http://127.0.0.1:${port}/two/v1`);
    await page.getByText('高级选项', { exact: true }).click();
    await page.getByLabel('上游协议').selectOption('messages');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    const editB = page.getByRole('button', { name: '编辑配置 测试供应商 B', exact: true });
    await expect(editB).toBeFocused();
    await expect(editB.locator('..').locator('.model-vendor-logo img')).toBeVisible();
    await expect(page.getByLabel('API 请求地址')).toHaveCount(0);
    await editB.click();
    await expect(page.getByLabel('API Key')).toHaveValue('');
    let profiles = await request<ModelProfile[]>('profiles.list');
    const a = profiles.find((p) => p.model === 'test-a')!,
      b = profiles.find((p) => p.model === 'test-b')!;
    await expect(page.getByLabel('上下文窗口（token）')).toHaveAttribute('placeholder', '64,000');
    expect(a).toMatchObject({ providerId: 'custom', vendorId: 'custom' });
    expect(b).toMatchObject({ providerId: 'custom', vendorId: 'deepseek' });
    expect(b.capabilities).toMatchObject({
      contextWindow: 64_000,
      maxOutputTokens: 8_192,
      source: 'generic-fallback',
    });
    expect(requests).toHaveLength(0);
    expect(JSON.stringify(profiles)).not.toContain(key);
    const profileFile = join(root, 'state', 'profiles.json');
    const savedProfiles = await readFile(profileFile, 'utf8');
    expect(savedProfiles).not.toContain(key);
    await page.getByLabel('请求模型').fill('draft-b');
    await page.getByLabel('API Key').fill(draftKey);
    await page.getByLabel('API 请求地址').fill(`http://127.0.0.1:${port}/draft/v1`);
    await page.getByText('高级选项', { exact: true }).click();
    await page.getByLabel('上游协议').selectOption('chat');
    await page.getByRole('button', { name: '测试连接', exact: true }).click();
    await expect(page.getByText('已连接 · 流式工具往返通过', { exact: true })).toBeVisible();
    expect(draftRequests).toEqual(Array(3).fill({ model: 'draft-b', authorized: true }));
    expect(await request<ModelProfile[]>('profiles.list')).toEqual(profiles);
    expect(await readFile(profileFile, 'utf8')).toBe(savedProfiles);
    await page.reload();
    profiles = await request('profiles.list');
    expect(profiles).toHaveLength(2);
    const first = await request<{ id: string }>('book.create', {
      title: '配置信息 A',
      summary: '书 A',
    });
    const second = await request<{ id: string }>('book.create', {
      title: '配置信息 B',
      summary: '书 B',
    });
    const unrelated = await request<Session>('session.create', { cwd: dir });
    const enter = async (title: string) => {
      await page.getByRole('button', { name: `${title}`, exact: true }).click();
      await page.getByRole('button', { name: 'AI', exact: true }).click();
      return page.getByRole('complementary', { name: 'AI 面板' });
    };
    const sessionsFor = async (bookId: string) =>
      (await request<RuntimeView>('runtime.snapshot', { bookId })).sessions;
    const panel = await enter('配置信息 A');
    await expect(panel.locator('.composer-model-trigger')).toBeVisible();
    expect(await sessionsFor(first.id)).toEqual([]);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, text);
    await panel.getByRole('button', { name: '添加参考文件' }).click();
    const attachment = panel.getByText('info.md', { exact: true });
    await expect(attachment).toBeVisible();
    await request('profiles.activate', { id: a.id });
    await expectComposerSelection(panel, a.model, '使用模型默认值');
    const composer = panel.getByLabel('给 Agent 的消息');
    const send = panel.getByRole('button', { name: '发送' });
    await composer.fill('使用我的参考文件');
    await unlink(text);
    await send.click();
    await expect(panel.getByText(/无法附加文件/)).toBeVisible();
    await expect(composer).toHaveValue('使用我的参考文件');
    await expect(attachment).toBeVisible();
    const rejected = await sessionsFor(first.id);
    expect(rejected).toHaveLength(1);
    const id = rejected[0].session.id;
    expect(rejected[0].messages).toEqual([]);
    expect(id).not.toBe(unrelated.id);
    expect(await sessionsFor(second.id)).toEqual([]);
    expect(requests).toHaveLength(0);
    await writeFile(text, '最初版本', 'utf8');
    await send.click();
    await expect(panel.getByText('第一段', { exact: true })).toBeVisible();
    expect((await sessionsFor(first.id)).map(({ session }) => session.id)).toEqual([id]);
    await request('profiles.activate', { id: b.id });
    await expectComposerSelection(panel, b.model, '使用模型默认值');
    await writeFile(text, '已变更', 'utf8');
    release();
    await expect(panel.getByText('第一段已完成', { exact: true })).toBeVisible();
    expect(requests[0].url).toBe('/one/v1/chat/completions');
    expect(
      requests[0].body.tools.map((tool: { function: { name: string } }) => tool.function.name),
    ).toContain('tool_search');
    expect(JSON.stringify(requests[0].body.tools)).not.toContain('read_file');
    expect(JSON.stringify(requests[0].body.tools)).toMatch(/skill_search|skill_load|book_get_context/);
    await expect(panel.getByLabel('写作动作')).toHaveCount(0);
    expect(
      requests[0].body.messages.find((message: { role: string }) => message.role === 'system')?.content,
    ).toContain('最初版本');
    expect(requests[0].body.messages.at(-1).content).toBe('使用我的参考文件');
    expect(requests[0].body.reasoning_effort).toBeUndefined();
    await expect(panel.getByText(/使用模型默认思考设置/)).toBeVisible();
    await panel.getByLabel('给 Agent 的消息').fill('下一轮');
    await panel.getByRole('button', { name: '发送' }).click();
    await expect(panel.getByText('第二模型', { exact: true })).toBeVisible();
    expect(requests[1].url).toBe('/two/v1/messages');
    const wire = JSON.stringify(requests[1].body);
    expect(wire).toContain('第一段已完成');
    expect(wire).not.toContain('native state');
    expect(wire).not.toContain('info.md');
    const disk = await readFile(join(root, 'state', 'sessions', `${id}.jsonl`), 'utf8');
    expect(disk).not.toContain('native state');
    expect(disk).not.toContain(key);
    const expectComplete = (bookId: string, count: number) =>
      expect
        .poll(async () => {
          const session = (await request<RuntimeView>('runtime.snapshot', { bookId })).sessions[0];
          return (
            session && [session.run?.status, session.messages.filter((m) => m.role === 'user').length]
          );
        })
        .toEqual(['completed', count]);
    await expectComplete(first.id, 2);
    await page.getByRole('button', { name: '返回书库' }).click();
    const secondPanel = await enter('配置信息 B');
    await expect(secondPanel.getByText('使用我的参考文件', { exact: true })).toHaveCount(0);
    await expect(secondPanel.getByText(unrelated.label, { exact: true })).toHaveCount(0);
    await request('profiles.activate', { id: a.id });
    await expectComposerSelection(secondPanel, a.model);
    await secondPanel.getByLabel('给 Agent 的消息').fill('用同一配置处理另一本书');
    await secondPanel.getByRole('button', { name: '发送' }).click();
    await expectComplete(second.id, 1);
    expect(requests[2].url).toBe('/one/v1/chat/completions');
    expect(JSON.stringify(requests[2].body)).not.toContain('最初版本');
    expect(JSON.stringify(requests[2].body)).not.toContain('使用我的参考文件');

    await app.close();
    app = await launch();
    page = await app.firstWindow();
    const reopened = await enter('配置信息 A');
    await reopened.getByRole('button', { name: /^使用我的参考文件/ }).click();
    await expect(reopened.getByRole('button', { name: '删除会话 使用我的参考文件' })).toBeVisible();
    await expectComposerSelection(reopened, a.model);
    await reopened.getByLabel('给 Agent 的消息').fill('重启后仍使用同一个密钥');
    await reopened.getByRole('button', { name: '发送' }).click();
    await expectComplete(first.id, 3);
    expect(requests[3].url).toBe('/one/v1/chat/completions');
    expect(requests.map(({ body }) => body.max_tokens)).toEqual([8_192, 8_192, 8_192, 8_192]);
    const reopenedProfiles = await request<ModelProfile[]>('profiles.list');
    expect(reopenedProfiles.find((p) => p.id === a.id)?.capabilities).toEqual(a.capabilities);
    expect(reopenedProfiles.find((p) => p.id === b.id)?.capabilities).toEqual(b.capabilities);
    expect(JSON.stringify(reopenedProfiles)).not.toContain(key);
    for (const book of [first, second]) {
      const memory = join(root, 'library', book.id, '.fiction-writer', 'memory.json');
      // Startup Dreams can record a cursor, but no explicit memory tool was called.
      const saved = await readFile(memory, 'utf8').then(
        (contents) => JSON.parse(contents),
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        },
      );
      expect(saved?.conventions ?? []).toEqual([]);
      expect(saved?.dreams?.notes ?? []).toEqual([]);
    }
  } finally {
    release();
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('model settings opens at the active vendor and preserves explicit vendor navigation', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await firstWindowInChinese(app);
    const rpc = <T>(method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
    const deepSeek = await rpc<ModelProfile>('profiles.save', {
      name: 'DeepSeek vendor selection',
      model: 'deepseek-selection-fixture',
      baseUrl: 'http://127.0.0.1:9/deepseek/v1',
      protocol: 'chat',
      providerId: 'deepseek',
      vendorId: 'deepseek',
      apiKey: 'synthetic-key',
    });
    const openAi = await rpc<ModelProfile>('profiles.save', {
      name: 'OpenAI vendor selection',
      model: 'openai-selection-fixture',
      baseUrl: 'http://127.0.0.1:9/openai/v1',
      protocol: 'chat',
      providerId: 'custom',
      vendorId: 'openai',
      apiKey: 'synthetic-key',
    });
    await rpc('profiles.activate', { id: openAi.id });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const groups = () => page.getByRole('navigation', { name: '模型厂商' });
    const selectedVendor = () => groups().locator('[aria-current="true"]');

    await button('设置').click();
    await button('模型配置').click();
    await expect(selectedVendor()).toHaveText(/OpenAI API/);
    await groups().getByRole('button', { name: 'DeepSeek', exact: true }).click();
    await button('常规').click();
    await button('模型配置').click();
    await expect(selectedVendor()).toHaveText(/DeepSeek/);

    await button('书库').click();
    await button('设置').click();
    await button('模型配置').click();
    await expect(selectedVendor()).toHaveText(/OpenAI API/);

    await rpc('profiles.activate', { id: deepSeek.id });
    await rpc('profiles.delete', { id: deepSeek.id });
    await button('书库').click();
    await button('设置').click();
    await button('模型配置').click();
    await expect(selectedVendor()).toHaveText(/OpenAI API/);
  } finally {
    await app.close();
  }
});

test('model settings report deletion and save failures in their respective views', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  try {
    const page = await firstWindowInChinese(app);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const model = page.getByLabel('请求模型');
    const profileFile = join(root, 'state', 'profiles.json');
    const backup = join(root, 'state', 'profiles-before-failure.json');
    const ids = await (async () => {
      const ids: string[] = [];
      for (const name of ['配置甲', '配置乙', '配置丙']) {
        const { id } = await modelFixtureRpc<ModelProfile>(page, 'profiles.save', {
          name,
          model: `fixture-${ids.length}`,
          baseUrl: 'http://127.0.0.1:9/v1',
          protocol: 'chat',
          providerId: 'deepseek',
          vendorId: 'deepseek',
          apiKey: `synthetic-delete-key-${ids.length}`,
        });
        ids.push(id);
      }
      return ids;
    })();
    await button('设置').click();
    await button('模型配置').click();
    await expect(button('编辑配置 配置甲')).toBeVisible();
    await expect(model).toHaveCount(0);
    const removeB = button('删除配置 配置乙');
    await expect(removeB).toBeVisible();
    await removeB.press('Enter');
    await expect(removeB).toHaveCount(0);
    await expect(model).toHaveCount(0);
    const remaining = JSON.parse(await readFile(profileFile, 'utf8')).profiles as { id: string }[];
    expect(remaining.map(({ id }) => id)).toEqual([ids[0], ids[2]]);

    await rename(profileFile, backup);
    await mkdir(profileFile);
    try {
      await button('删除配置 配置甲').click();
      await expect(page.getByRole('alert')).toHaveText('无法删除模型配置，请检查数据目录后重试。');
      await expect(button('删除配置 配置甲')).toBeEnabled();
      await expect(model).toHaveCount(0);
      await button('编辑配置 配置甲').click();
      await model.fill('unsaved-model');
      await button('保存').click();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(model).toHaveValue('unsaved-model');
      await button('返回').click();
      await expect(page.getByText('fixture-0', { exact: true })).toHaveCount(0);
      await button('编辑配置 配置甲').click();
      await expect(page.getByLabel('请求模型')).toHaveValue('fixture-0');
      await button('返回').click();
    } finally {
      await rmdir(profileFile);
      await rename(backup, profileFile);
    }
    await button('删除配置 配置甲').click();
    await expect(button('删除配置 配置甲')).toHaveCount(0);
    await expect(button('编辑配置 配置丙')).toBeVisible();
    await expect(model).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await button('删除配置 配置丙').click();
    await expect(page.getByRole('heading', { name: 'DeepSeek', exact: true })).toBeVisible();
    await expect(button('新建')).toBeVisible();
    await expect(page.getByRole('button', { name: /^删除配置 / })).toHaveCount(0);
    expect(JSON.parse(await readFile(profileFile, 'utf8'))).toEqual({
      version: 2,
      activeProfileId: null,
      profiles: [],
    });
  } finally {
    await app.close();
  }
});

test('custom model limits round-trip and never gate or trigger discovery during connection tests', async ({}, info) => {
  test.setTimeout(65_000);
  const root = info.outputPath('app');
  const profileFile = join(root, 'state', 'profiles.json');
  const key = 'synthetic-custom-limits-key';
  const requests: { method?: string; url?: string; model?: string; maxTokens?: number }[] = [];
  const server = createServer(async (req, res) => {
    const entry: (typeof requests)[number] = { method: req.method, url: req.url };
    requests.push(entry);
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(404).end();
      return;
    }
    if (req.headers.authorization !== `Bearer ${key}`) {
      res.writeHead(401).end();
      return;
    }
    let source = '';
    for await (const bytes of req) source += bytes;
    const body = JSON.parse(source);
    entry.model = body.model;
    entry.maxTokens = body.max_tokens;
    const last = body.messages.at(-1);
    const callsTool = body.tools?.length && last.role !== 'tool';
    const delta = callsTool
      ? {
          tool_calls: [
            { index: 0, id: 'fixture-call', function: { name: 'fixture_value', arguments: '{}' } },
          ],
        }
      : { content: last.role === 'tool' ? JSON.parse(last.content).value : 'FW_OK' };
    const event = { choices: [{ index: 0, delta, finish_reason: callsTool ? 'tool_calls' : 'stop' }] };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as import('node:net').AddressInfo).port;
  const launch = () =>
    electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    app = await launch();
    let page = await firstWindowInChinese(app);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const advanced = () => page.getByText('高级选项', { exact: true }).click();
    const context = () => page.getByLabel('上下文窗口（token）');
    const output = () => page.getByLabel('单次最大输出（token）');
    const request = <T>(method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
    const openModels = async () => {
      await button('设置').click();
      await button('模型配置').click();
    };
    const connectionPassed = () =>
      expect(page.getByText('已连接 · 流式工具往返通过', { exact: true })).toBeVisible();
    await openModels();
    await button('自定义厂商').click();
    await button('新建').click();
    await advanced();
    await expect(context()).toHaveCount(0);
    await expect(output()).toHaveCount(0);
    await expect(page.getByLabel('上游协议')).toHaveValue('chat');
    await page.getByLabel('上游协议').selectOption('chat');
    await page.getByLabel('名称').fill('自定义额度测试');
    await button('添加模型').click();
    await page.getByLabel('请求模型').fill('limits-fixture');
    await page.getByLabel('API Key').fill(key);
    await page.getByLabel('API 请求地址').fill(`http://127.0.0.1:${port}/v1`);
    await expect(context()).toHaveAttribute('placeholder', '64,000');
    await expect(output()).toHaveAttribute('placeholder', '8,192');
    await expect(context()).toHaveValue('');
    await expect(output()).toHaveValue('');
    await context().fill('0');
    await button('保存').click();
    await expect(page.getByRole('alert')).toHaveText('上下文窗口必须是正整数（token）');
    await button('测试连接').click();
    await connectionPassed();
    expect(requests).toHaveLength(3);
    expect(await request('profiles.list')).toEqual([]);
    await expect(readFile(profileFile, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    // These valid values are too small for the ordinary budget once its input reserve is applied.
    await context().fill('1000');
    await output().fill('200');
    await button('保存').click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    await button('编辑配置 自定义额度测试').click();
    await expect(context()).toHaveValue('1000');
    await expect(output()).toHaveValue('200');
    expect(requests).toHaveLength(3);
    const [saved] = await request<ModelProfile[]>('profiles.list');
    expect(saved).toMatchObject({
      providerId: 'custom',
      vendorId: 'custom',
      manualLimits: { contextWindow: 1_000, maxOutputTokens: 200 },
    });
    const beforeProbe = await readFile(profileFile, 'utf8');
    expect(await request<CheckResult>('profiles.check', { id: saved.id })).toEqual({
      connection: true,
      tools: true,
    });
    expect(await readFile(profileFile, 'utf8')).toBe(beforeProbe);
    expect(requests).toEqual(
      Array(6).fill({
        method: 'POST',
        url: '/v1/chat/completions',
        model: 'limits-fixture',
        maxTokens: 1_024,
      }),
    );

    await app.close();
    app = undefined;
    app = await launch();
    page = await firstWindowInChinese(app);
    await openModels();
    await button('编辑配置 自定义额度测试').click();
    await advanced();
    await expect(context()).toHaveValue('1000');
    await expect(output()).toHaveValue('200');
    await context().fill('');
    await button('保存').click();
    await expect(button('编辑配置 自定义额度测试')).toBeFocused();
    await button('编辑配置 自定义额度测试').click();
    await expect(page.getByLabel('上下文窗口（token）')).toHaveAttribute('placeholder', '64,000');
    await expect(output()).toHaveValue('200');
    const [updated] = await request<ModelProfile[]>('profiles.list');
    expect(updated.id).toBe(saved.id);
    expect(updated.manualLimits).toEqual({ maxOutputTokens: 200 });
    expect(requests).toHaveLength(6);
  } finally {
    await app?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('vendor and profile panes scroll independently and Back restores the list position and focus', async ({}, info) => {
  const root = info.outputPath('app');
  await mkdir(join(root, 'state'), { recursive: true });
  const records = Array.from({ length: 24 }, (_, i) => ({
    id: `fixture-${i}`,
    name: `测试配置 ${i}`,
    model: `model-${i}`,
    providerId: 'deepseek',
    protocol: 'messages',
    baseUrl: 'https://local-fixture.invalid/v1',
    cipher: 'opaque-fixture',
  }));
  const profileFile = join(root, 'state', 'profiles.json');
  await writeFile(profileFile, JSON.stringify(records), 'utf8');
  const app = await electron.launch({
    args: ['--disable-smooth-scrolling', '.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  try {
    const page = await firstWindowInChinese(app);
    const window = await app.browserWindow(page);
    const dimensions = await window.evaluate((win) => {
      win.setSize(1080, 540);
      return win.getContentSize();
    });
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(dimensions);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('设置').click();
    await button('模型配置').click();
    const vendors = page.getByRole('navigation', { name: '模型厂商' });
    const list = page.getByRole('region', { name: '供应商配置' });
    const top = (region: typeof list) => region.evaluate((node) => node.scrollTop);
    const atBottom = (region: typeof list) =>
      region.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop);
    const heading = page.getByRole('heading', { name: 'DeepSeek', exact: true });
    await expect(heading).toBeVisible();
    const headingBox = await heading.boundingBox();
    const categories = page.getByRole('navigation', { name: '设置分类' });
    const categoryBox = await categories.boundingBox();
    await expect(list.getByRole('listitem')).toHaveCount(24);
    await expect(button('新建')).toHaveCount(1);
    await expect(page.getByLabel('API 请求地址')).toHaveCount(0);

    await vendors.hover();
    await page.mouse.wheel(0, 3000);
    await expect.poll(() => top(vendors)).toBeGreaterThan(0);
    await expect.poll(() => atBottom(vendors)).toBeLessThanOrEqual(1);
    const vendorOffset = await top(vendors);
    expect(await top(list)).toBe(0);

    await list.hover();
    await page.mouse.wheel(0, 5000);
    await expect.poll(() => top(list)).toBeGreaterThan(0);
    await expect.poll(() => atBottom(list)).toBeLessThanOrEqual(1);
    expect(await top(vendors)).toBe(vendorOffset);
    expect(await heading.boundingBox()).toEqual(headingBox);
    expect(await categories.boundingBox()).toEqual(categoryBox);
    expect(await page.evaluate(() => document.scrollingElement?.scrollTop)).toBe(0);

    const edit = button('编辑配置 测试配置 23');
    await expect(edit).toBeInViewport({ ratio: 1 });
    const listOffset = await top(list);
    await edit.press('Enter');
    await expect(button('返回')).toBeFocused();
    await expect(list).toHaveCount(0);
    await expect(button('新建')).toHaveCount(0);
    const form = page.getByRole('region', { name: '配置表单' });
    await expect(form.getByLabel('请求模型')).toHaveValue('model-23');
    await form.getByLabel('请求模型').fill('discarded-draft');
    await button('返回').click();
    await expect(edit).toBeFocused();
    expect(await top(list)).toBe(listOffset);
    expect(await top(vendors)).toBe(vendorOffset);
    await edit.click();
    await expect(form.getByLabel('请求模型')).toHaveValue('model-23');
    expect(JSON.parse(await readFile(profileFile, 'utf8'))).toEqual(records);
  } finally {
    await app.close();
  }
});
