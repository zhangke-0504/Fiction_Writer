// Build via npm run build and node tests/e2e/runtime-probes.mjs, then set FW_E2E_RUNTIME_PERF=1.
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { firstWindowInChinese } from './interface-language';
import { catalogRpc, modelRef, saveModelFixture } from './model-fixtures';
import { holdWorkspaceReply } from './workspace-ipc';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const phases = ['open', 'hidden'] as const;
declare global {
  interface Window {
    fwChatWork: Record<string, number>;
  }
}

async function seed(root: string, count: number) {
  const cwd = join(root, 'library', 'atlas');
  const history = join(root, 'state', 'sessions');
  await mkdir(cwd, { recursive: true });
  await mkdir(history, { recursive: true });
  await writeFile(join(cwd, 'book.md'), '---\ntitle: 对照作品\n---\n简介');
  await writeFile(join(cwd, 'outline.md'), '大纲');
  for (let i = 1; i <= count; i++) {
    const session = {
      bookId: 'atlas',
      cwd,
      id: id(i),
      label: '旧会话',
      updated: new Date(1700000000000 + i).toISOString(),
    };
    const lines = Array.from({ length: 40 }, (_, j) => {
      const role = ['user', 'tool', 'tool', 'assistant'][j % 4];
      const text =
        role === 'tool'
          ? j % 4 === 1
            ? '运行 book_get_context'
            : 'book_get_context · 已完成'
          : (j === 0 ? '会话' + i + '号' : '第' + j + '条') + ' 测试历史。'.repeat(8);
      return JSON.stringify({ session, line: { role, text } });
    });
    await writeFile(join(history, session.id + '.jsonl'), lines.join('\n') + '\n');
  }
}

test('a hidden conversation keeps its reading position and reconciles a deletion through the old protocol', async ({}, info) => {
  test.skip(process.env.FW_E2E_RUNTIME_REFERENCE === '1', 'Checks the scoped reader only');
  test.setTimeout(90000);
  const root = info.outputPath('app');
  await seed(root, 40);
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_TEST_ROOT: root, FW_E2E: '1', FW_E2E_READ_PROBE: '1' },
  });
  try {
    const page = await firstWindowInChinese(app);
    const ai = page.getByRole('button', { name: 'AI', exact: true });
    await page.locator('.book-title').click();
    const pending = await holdWorkspaceReply(app, {
      method: 'runtime.project',
      bookId: 'atlas',
      runtimeScope: 'panel',
      phase: 'before',
    });
    const list = page.locator('.session-list');
    try {
      await ai.click();
      await pending.wait();
      await expect(page.locator('.session-loading [role=status]')).toBeVisible();
      await expect(list).toHaveCount(0);
    } finally {
      await pending.release();
    }
    await expect(list.locator('.session-link')).toHaveCount(40);
    await list.evaluate((e) => {
      e.scrollTop = 250;
      e.dispatchEvent(new Event('scroll'));
    });
    await ai.click();
    await ai.click();
    await expect.poll(() => list.evaluate((e) => e.scrollTop)).toBe(250);
    await page.locator('.session-link').filter({ hasText: '会话1号' }).click();
    const feed = page.locator('.chat-feed');
    const disclosure = feed.locator('details').first();
    await disclosure.locator('summary').click();
    await feed.evaluate((e) => {
      e.scrollTop = 80;
      e.dispatchEvent(new Event('scroll'));
    });
    await ai.click();
    await ai.click();
    await expect(disclosure).toHaveJSProperty('open', true);
    await expect.poll(() => feed.evaluate((e) => e.scrollTop)).toBe(80);
    await ai.click();
    await catalogRpc(page, 'session.delete', { id: id(1) });
    // Incompatible readers can still recover via runtime.snapshot. Hold this
    // boundary to ensure stale session actions do not survive a close/reopen.
    const held = await holdWorkspaceReply(app, {
      method: 'runtime.project',
      bookId: 'atlas',
      runtimeScope: 'panel',
      phase: 'before',
      beforeReply: { result: { protocol: -1 } },
    });
    try {
      await ai.click();
      await held.wait();
      await expect(page.locator('.session-context .destructive')).toBeDisabled();
    } finally {
      await held.release();
    }
    await expect(list.locator('.session-link')).toHaveCount(39);
    await expect(list.locator('.session-link').filter({ hasText: '会话1号' })).toHaveCount(0);
    const counts = await catalogRpc<Record<string, number>>(page, 'test.readProbe');
    expect(counts['ipc:runtime.snapshot']).toBeGreaterThan(0);
  } finally {
    await app.close();
  }
});

const reset = (page: Page) =>
  page.evaluate(() => {
    window.fwChatWork = {
      reads: 0,
      snapshots: 0,
      bytes: 0,
      renders: 0,
      renderMs: 0,
      groups: 0,
      sorts: 0,
      markdown: 0,
      pushes: 0,
    };
  });
const collect = (page: Page) => page.evaluate(() => window.fwChatWork);

for (const count of [1, 10, 100]) {
  test('fixed chat traffic with ' + count + ' sessions', async ({}, info) => {
    test.skip(process.env.FW_E2E_RUNTIME_PERF !== '1', 'Opt-in runtime measurement');
    test.setTimeout(90000);
    const root = info.outputPath('app');
    await seed(root, count);
    const chunks = phases.map(() => Promise.withResolvers<void>());
    const sent = phases.map(() => Promise.withResolvers<number>());
    const finish = Promise.withResolvers<void>();
    const server = createServer(async (req, res) => {
      for await (const _ of req) {
        /* drain synthetic request */
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (event: object) => res.write('data: ' + JSON.stringify(event) + '\n\n');
      send({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: '流式开始。' },
      });
      for (const i of [0, 1]) {
        await chunks[i].promise;
        for (let j = 0; j < 12; j++) {
          await delay(55);
          send({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: '持续更新' + i + '-' + j + '。' },
          });
        }
        sent[i].resolve(performance.now());
      }
      await finish.promise;
      send({ type: 'content_block_stop', index: 0 });
      send({ type: 'message_delta', delta: { stop_reason: 'end_turn' } });
      send({ type: 'message_stop' });
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const app = await electron.launch({
      args: ['.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_E2E_SHOW_WINDOW: '0',
        FW_E2E_READ_PROBE: '1',
        FW_TEST_ROOT: root,
      },
    });
    try {
      const page = await firstWindowInChinese(app);
      const profile = await saveModelFixture(page, {
        name: '测试',
        model: 'fixture',
        protocol: 'messages',
        apiKey: 'fixture',
        baseUrl: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1',
      });
      await page.locator('.book-title').click();
      const toggle = page.getByRole('button', { name: 'AI', exact: true });
      await reset(page);
      await page.evaluate(() => {
        window.fw.subscribe((e) => {
          if (e.type === 'runtime-change') window.fwChatWork.pushes++;
        });
      });
      await toggle.click();
      await expect(page.locator('.session-link')).toHaveCount(count);
      await page.locator('.session-link').filter({ hasText: '会话1号' }).click();
      await expect(page.locator('.tool-activity')).toHaveCount(10);
      const initial = await collect(page);
      expect(initial.groups).toBeGreaterThan(0);
      await catalogRpc(page, 'session.start', {
        id: id(1),
        prompt: '本地测量',
        model: modelRef(profile),
      });
      const last = page.locator('.chat-line.assistant').last();
      await expect(last).toContainText('流式开始');
      const groups: Record<string, unknown> = { initial };
      for (const i of [0, 1]) {
        if (i === 1) await toggle.click();
        await reset(page);
        const start = performance.now();
        chunks[i].resolve();
        const ended = await sent[i].promise;
        await page.waitForFunction((n) => window.fwChatWork.pushes >= n, 12, {
          timeout: 5000,
          polling: 10,
        });
        if (i === 0)
          await page.waitForFunction(
            () => document.querySelector('.chat-feed')?.textContent?.includes('持续更新0-11。'),
            null,
            { polling: 5 },
          );
        else await delay(150);
        const observed = performance.now();
        const measurements = await collect(page);
        if (process.env.FW_E2E_RUNTIME_REFERENCE !== '1') {
          expect(measurements.snapshots).toBe(0);
          expect(measurements.groups).toBe(0);
          if (i === 1) expect(measurements).toMatchObject({ sorts: 0, markdown: 0 });
        }
        groups[phases[i]] = {
          ...measurements,
          duration: observed - start,
          observedAfterLast: observed - ended,
        };
      }
      finish.resolve();
      await toggle.click();
      await expect(last).toContainText('持续更新1-11。');
      await expect(page.locator('.run-status')).toContainText('已完成');
      await expect(page.locator('.chat-line.assistant')).toHaveCount(11);
      console.log('chat metrics', JSON.stringify({ count, ...groups }));
    } finally {
      finish.resolve();
      chunks.forEach((g) => g.resolve());
      await app.close();
      server.closeAllConnections();
      server.close();
    }
  });
}
