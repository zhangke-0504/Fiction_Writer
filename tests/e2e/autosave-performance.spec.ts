import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { firstWindowInChinese } from './interface-language';
import { manualSaves } from './workspace-ipc';

async function countRequests(app: ElectronApplication) {
  await app.evaluate(({ ipcMain }) => {
    const channel = 'fw:request';
    const handler = (
      ipcMain as typeof ipcMain & {
        _invokeHandlers: Map<
          string,
          (e: Electron.IpcMainInvokeEvent, method: string, args: unknown) => unknown
        >;
      }
    )._invokeHandlers.get(channel)!;
    const counts: Record<string, number> = {};
    Object.assign(globalThis, { saveCounts: counts });
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (e, method: string, args: unknown) => {
      if (method.startsWith('book.')) counts[method] = (counts[method] ?? 0) + 1;
      return handler(e, method, args);
    });
  });
  return () =>
    app.evaluate(
      () => (globalThis as typeof globalThis & { saveCounts: Record<string, number> }).saveCounts,
    );
}

test('thousand-chapter editing and foreground navigation with auto-save off and on', async ({}, info) => {
  test.setTimeout(150000);
  for (const auto of [false, true]) {
    const root = info.outputPath(auto ? 'enabled' : 'manual'),
      book = join(root, 'library', 'atlas'),
      chapters = join(book, 'chapters');
    await mkdir(chapters, { recursive: true });
    await writeFile(join(book, 'book.md'), '---\ntitle: 千章测试\n---\n简介');
    await writeFile(join(book, 'outline.md'), '大纲');
    for (let i = 0; i < 1000; i += 25)
      await Promise.all(
        Array.from({ length: 25 }, (_, j) => {
          const n = i + j + 1;
          return writeFile(
            join(chapters, n + '.md'),
            '---\ntitle: 章节测试' + n + '\norder: ' + n + '\n---\n正文' + n,
          );
        }),
      );
    const app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
    try {
      const page = await firstWindowInChinese(app);
      if (!auto) await manualSaves(page);
      await page.getByRole('button', { name: '千章测试', exact: true }).dispatchEvent('click');
      const rows = page.locator('.chapter-row button'),
        body = page.getByLabel('Markdown 编辑器');
      await expect(rows).toHaveCount(1000, { timeout: 20000 });
      await page.locator('.chapter-search').fill('章节测试');
      await rows.first().dispatchEvent('click');
      await expect(body).toHaveText('正文1');
      await body.focus();
      await body.press('Control+End');
      const counts = await countRequests(app);
      const metrics = await page.evaluateHandle(() => {
        const metrics = { matches: 0, other: 0 };
        const original = String.prototype.normalize;
        String.prototype.normalize = function (form) {
          if (/^章节测试\d+$/.test(String(this))) metrics.matches++;
          return original.call(this, form);
        };
        window.fw.subscribe((e) => {
          if (e.type === 'book-change' && !e.autosaveId) metrics.other++;
        });
        return metrics;
      });
      const started = performance.now();
      for (let i = 0; i < 10; i++) await page.keyboard.insertText('字');
      await expect(body).toHaveText('正文1' + '字'.repeat(10));
      const typingMs = Math.round(performance.now() - started);
      const caret = await page.evaluate(() => document.getSelection()?.anchorOffset);
      if (auto)
        await expect(page.locator('.editor-meta [role=status]')).toHaveText('已保存', {
          timeout: 15000,
        });
      // Include the filesystem watcher's independent notification in this observation.
      await page.waitForTimeout(600);
      await expect(body).toBeFocused();
      expect(await page.evaluate(() => document.getSelection()?.anchorOffset)).toBe(caret);
      const beforeSwitch = await counts(),
        observed = await metrics.jsonValue();
      expect(observed.matches).toBe(0);
      expect(beforeSwitch['book.doc.write'] ?? 0).toBe(auto ? 1 : 0);
      expect(beforeSwitch['book.navigation.read'] ?? 0).toBeLessThanOrEqual(observed.other);
      expect(beforeSwitch['book.doc.read'] ?? 0).toBeLessThanOrEqual(observed.other + Number(auto));
      await page.keyboard.insertText('续');
      const begin = performance.now();
      await rows.nth(1).dispatchEvent('click');
      await expect(body).toHaveText('正文2', { timeout: 15000 });
      await body.focus();
      await body.press('Control+End');
      await page.keyboard.insertText('入');
      await expect(body).toHaveText('正文2入');
      console.log(
        'autosave metrics',
        JSON.stringify({
          auto,
          typingMs,
          switchAndInputMs: Math.round(performance.now() - begin),
          beforeSwitch,
          ...observed,
        }),
      );
    } finally {
      await app.close();
    }
  }
});
