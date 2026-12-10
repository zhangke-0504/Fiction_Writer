import { modelFixtureRpc } from './model-fixtures';
import { _electron as electron, expect, test } from '@playwright/test';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import type { ModelProfile, RuntimeView, Session } from '../../shared/contracts.js';
import { firstWindowInChinese } from './interface-language.js';

declare global {
  var fwTestRevealPaths: string[];
}

test('saved attachment cards resolve the original file after restart', async ({}, info) => {
  const root = info.outputPath('app');
  const first = join(info.outputPath('a'), '样文.txt');
  const second = join(info.outputPath('b'), '样文.txt');
  await Promise.all([
    mkdir(info.outputPath('a'), { recursive: true }),
    mkdir(info.outputPath('b'), { recursive: true }),
  ]);
  const small = 'SMALL_REFERENCE_TEXT';
  const large = 'LARGE_REFERENCE_NEVER_IN_REQUEST'.repeat(4_000);
  await Promise.all([writeFile(first, small), writeFile(second, large)]);
  const wires: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const wire = Buffer.concat(chunks).toString('utf8');
    const dreams = wire.includes('你在整理同一本书');
    if (!dreams) wires.push(wire);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(
      'data: ' +
        JSON.stringify({
          choices: [{ index: 0, delta: { content: dreams ? 'null' : '已读' }, finish_reason: 'stop' }],
        }) +
        '\n\ndata: [DONE]\n\n',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const launch = () =>
    electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
  let app = await launch();
  let page = await firstWindowInChinese(app);
  const rpc = <T>(method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
  try {
    const address = server.address() as import('node:net').AddressInfo;
    const profile = await rpc<ModelProfile>('profiles.save', {
      name: 'attachment fixture',
      model: 'attachment-fixture',
      protocol: 'chat',
      baseUrl: 'http://127.0.0.1:' + address.port + '/v1',
      apiKey: 'fixture-token',
    });
    const { id: bookId } = await rpc<{ id: string }>('book.create', {
      title: '附件持久化',
      summary: '附件测试',
    });
    const { id } = await rpc<Session>('session.create', { bookId });
    const state = async () =>
      (await rpc<RuntimeView>('runtime.snapshot')).sessions.find((v) => v.session.id === id);
    const send = async (prompt: string, attachments?: string[]) => {
      const { runId } = await rpc<{ runId: string }>('session.start', {
        id,
        profileId: profile.id,
        prompt,
        attachments,
      });
      await expect
        .poll(async () => {
          const run = (await state())?.run;
          return run?.id === runId && run.status;
        })
        .toBe('completed');
    };
    await send('查看这两个参考文件', [first, second]);
    expect(wires.at(-1)).toContain(small);
    expect(wires.at(-1)).not.toContain('LARGE_REFERENCE_NEVER_IN_REQUEST');
    const stored = await readFile(join(root, 'state', 'sessions', id + '.jsonl'), 'utf8');
    expect(stored).not.toContain(small);
    expect(stored).not.toContain('LARGE_REFERENCE_NEVER_IN_REQUEST');
    await app.close();
    app = await launch();
    page = await firstWindowInChinese(app);
    // Observe the Electron shell boundary without opening a native window.
    await app.evaluate(({ shell }) => {
      globalThis.fwTestRevealPaths = [];
      shell.showItemInFolder = (item: string) => {
        globalThis.fwTestRevealPaths.push(item);
      };
    });
    await page.getByRole('button', { name: '附件持久化', exact: true }).click();
    await page.getByRole('button', { name: 'AI', exact: true }).click();
    await page.getByText('查看这两个参考文件', { exact: true }).click();
    const cards = page.getByRole('button', { name: '在文件夹中定位 样文.txt', exact: true });
    await expect(cards).toHaveCount(2);
    await cards.nth(0).click();
    await cards.nth(1).focus();
    await cards.nth(1).press('Enter');
    await expect.poll(() => app.evaluate(() => globalThis.fwTestRevealPaths)).toEqual([first, second]);
    await unlink(second);
    await cards.nth(1).click();
    await expect(page.getByText('原附件路径不可用')).toBeVisible();
    await expect(cards).toHaveCount(2);
    await send('一个无关的新问题');
    expect(wires.at(-1)).not.toContain(small);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
