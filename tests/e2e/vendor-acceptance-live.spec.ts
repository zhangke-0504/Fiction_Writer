import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdir, mkdtempDisposable, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  BookSummary,
  ModelCatalog,
  ModelCatalogConnection,
  RuntimeView,
} from '../../shared/contracts';
import { parseStoredProfiles } from '../../electron/agent/profile-records';
import { readDiagnostics } from './diagnostic-files';
import { firstWindowInChinese } from './interface-language';
import { catalogRpc } from './model-fixtures';

const targets = [
  { name: 'ds_for_test', vendorId: 'deepseek', label: 'DeepSeek' },
  { name: 'gpt_for_test', vendorId: 'openai', label: 'OpenAI API' },
  { name: 'gemini_for_test', vendorId: 'gemini', label: 'Gemini' },
] as const;
const source = 'data/state/profiles.json';

test.describe('real model vendor acceptance', () => {
  // Windows only. Real provider requests can incur charges. The two stages can also be
  // selected separately to resume an interrupted acceptance without repeating paid probes.
  test.skip(
    process.env.FW_LIVE_VENDOR_ACCEPTANCE !== '1' || process.platform !== 'win32',
    'Requires explicit Windows live opt-in',
  );
  test.describe.configure({ mode: 'serial' });
  let temp: Awaited<ReturnType<typeof mkdtempDisposable>> | undefined;
  let raw: Buffer | undefined;
  let app: ElectronApplication | undefined;
  let page: Page;
  let root: string;
  let connections: ModelCatalogConnection[];
  const checkedRefs = new Map<string, string>();
  const call = <T>(method: string, args?: object) => catalogRpc<T>(page, method, args);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const openModels = async () => {
    await button('设置').click();
    await button('模型配置').click();
  };
  const openVendor = (label: string) =>
    page
      .getByRole('navigation', { name: '模型厂商' })
      .getByRole('button', { name: label, exact: true })
      .click();
  const rowFor = (name: string) =>
    page.getByRole('listitem').filter({ has: button(`检测连接：${name}`) });

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    raw = await readFile(source);
    const input = parseStoredProfiles(raw.toString('utf8'));
    const profiles = targets.map(({ name }) => {
      const matches = input.profiles.filter((profile) => profile.name === name);
      if (matches.length !== 1 || !matches[0].cipher || !matches[0].models.length)
        throw new Error(`Missing or ambiguous saved connection: ${name}`);
      return matches[0];
    });
    const encryptionState =
      process.env.FW_LIVE_VENDOR_ENCRYPTION_STATE ??
      join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State');
    const { os_crypt } = JSON.parse(await readFile(encryptionState, 'utf8'));
    if (!os_crypt || typeof os_crypt !== 'object' || Array.isArray(os_crypt))
      throw new Error('The saved Electron encryption state is unavailable.');
    temp = await mkdtempDisposable(join(await realpath(tmpdir()), 'fw-vendor-live-'));
    root = temp.path;
    const state = join(root, 'state');
    const chromium = join(root, 'electron-user-data');
    await Promise.all([mkdir(state), mkdir(chromium)]);
    await Promise.all([
      writeFile(join(chromium, 'Local State'), JSON.stringify({ os_crypt }), {
        flag: 'wx',
        mode: 0o600,
      }),
      writeFile(
        join(state, 'profiles.json'),
        JSON.stringify({
          ...input,
          profiles,
          activeProfileId: profiles.some(({ id }) => id === input.activeProfileId)
            ? input.activeProfileId
            : null,
        }),
        { flag: 'wx', mode: 0o600 },
      ),
    ]);
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
    page = await firstWindowInChinese(app);
    await openModels();
    const loaded = await call<ModelCatalog>('profiles.list');
    connections = targets.map((target, index) => {
      const original = profiles[index];
      const selected = loaded.profiles.find(({ id }) => id === original.id);
      const identities = (models: typeof original.models) =>
        JSON.stringify(models.map(({ id, model }) => [id, model]));
      if (
        !selected ||
        selected.vendorId !== target.vendorId ||
        selected.protocol !== original.protocol ||
        selected.baseUrl !== original.baseUrl ||
        identities(selected.models) !== identities(original.models)
      )
        throw new Error(`Saved connection did not retain the expected identity: ${target.name}`);
      return selected;
    });
  });

  test.afterAll(async () => {
    try {
      await app?.close();
      if (raw && !(await readFile(source)).equals(raw))
        throw new Error('The original configuration changed during acceptance.');
    } finally {
      await temp?.remove();
    }
  });

  test('saved first-model probes by vendor', async () => {
    test.setTimeout(5 * 60_000);
    const failed = [];
    for (const [index, target] of targets.entries()) {
      await openVendor(target.label);
      const row = rowFor(target.name);
      const previous = (await readDiagnostics(root, 'backend')).length;
      await row.getByRole('button', { name: `检测连接：${target.name}`, exact: true }).click();
      const status = row.getByRole('status');
      await expect
        .poll(
          async () => {
            if (await row.getByRole('alert').count()) return 'finished';
            return /检测(通过|未通过)/.test(
              (await status.textContent({ timeout: 500 }).catch(() => '')) ?? '',
            )
              ? 'finished'
              : 'running';
          },
          { timeout: 75_000, message: `${target.name}: saved check did not finish` },
        )
        .toBe('finished');
      const passed = await status.evaluateAll(
        (nodes, model) =>
          nodes.some((node) =>
            node.textContent?.startsWith(`首模型 ${model} · 检测通过 · 已连接 · 流式工具往返通过`),
          ),
        connections[index].models[0].model,
      );
      const events = (await readDiagnostics(root, 'backend')).slice(previous);
      const probe = events.findLast(({ event }) => event === 'probe.finished');
      if (probe?.fields.profileRef) checkedRefs.set(target.name, probe.fields.profileRef);
      const requestId =
        probe?.fields.requestId ??
        events.findLast(({ fields }) => fields.method === 'profiles.check')?.fields.requestId;
      const problem = probe?.fields.reason;
      console.log(
        `${target.name}: ${target.label}, first-model check ${passed ? 'passed' : 'failed'}${problem ? ` (${problem})` : ''}${!passed && requestId ? ` [${requestId}]` : ''}`,
      );
      if (!passed) failed.push(target.name);
    }
    expect(failed, 'Real probe acceptance failed; see per-connection statuses.').toEqual([]);
  });

  test('new novel sessions answer the greeting', async () => {
    test.setTimeout(21 * 60_000);
    await button('书库').click();
    const title = '模型厂商验收空白小说';
    const book = await call<BookSummary>('book.create', {
      title,
      summary: '用于验证模型连接，不含章节。',
    });
    await button(title).click();
    await button('AI').click();
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    const sessions = async () =>
      (await call<RuntimeView>('runtime.snapshot', { bookId: book.id })).sessions;
    const failed: string[] = [];
    for (const [index, target] of targets.entries()) {
      await openModels();
      await openVendor(target.label);
      const row = rowFor(target.name);
      const activate = row.getByRole('button', { name: '启用', exact: true });
      if (await activate.count()) await activate.click();
      await expect(row.getByText('使用中', { exact: true })).toBeVisible();
      await button('返回小说').click();
      await panel.getByRole('button', { name: '新建会话', exact: true }).click();
      const selector = panel.getByRole('combobox', { name: '模型', exact: true });
      await selector.selectOption(connections[index].models[0].id);
      await expect(selector).toHaveValue(connections[index].models[0].id);
      const known = new Set((await sessions()).map(({ session }) => session.id));
      await panel.getByLabel('给 Agent 的消息').fill('你好');
      await panel.getByRole('button', { name: '发送', exact: true }).click();
      const newest = async () => (await sessions()).find(({ session }) => !known.has(session.id));
      const done = await expect
        .poll(
          async () => {
            const view = await newest();
            return !!view?.run && view.run.status !== 'running';
          },
          { timeout: 360_000, intervals: [250, 500, 1000, 2000] },
        )
        .toBe(true)
        .then(
          () => true,
          () => false,
        );
      const view = await newest();
      if (!done && view?.run?.status === 'running') await call('session.stop', { id: view.session.id });
      const runId = view?.run?.id;
      const reply =
        done &&
        view?.run?.status === 'completed' &&
        view.messages.some(({ role, text }) => role === 'assistant' && !!text.trim()) &&
        view.messages
          .filter(({ role }) => role === 'user')
          .map(({ text }) => text)
          .join('\n') === '你好';
      const profileRef = checkedRefs.get(target.name);
      const contacted =
        !!runId &&
        (await expect
          .poll(
            async () =>
              (await readDiagnostics(root, 'backend')).some(
                ({ event, fields }) =>
                  event === 'model.http' &&
                  fields.runId === runId &&
                  fields.httpStatus === 200 &&
                  (!profileRef || fields.profileRef === profileRef),
              ),
            { timeout: 5000 },
          )
          .toBe(true)
          .then(
            () => true,
            () => false,
          ));
      const success = reply && contacted;
      console.log(
        `${target.name}: new-session greeting ${success ? 'passed' : 'failed'}${!success && runId ? ` [${runId}]` : ''}`,
      );
      if (!success) failed.push(target.name);
    }
    expect(failed, 'Real Session acceptance failed; see per-connection statuses.').toEqual([]);
  });
});
