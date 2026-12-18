// Opt-in. Use a Windows x64 Developer shell with cl.exe and Microsoft Pinyin in Chinese mode.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { firstWindowInChinese } from './interface-language';
import { holdWorkspaceReply } from './workspace-ipc';
import type { DesktopDocumentWriteReport } from '../../shared/contracts';

type NativeTest = typeof globalThis & { testPinyin: (vk: number) => string };

for (const trigger of ['manual', 'auto', 'blur'])
  test(
    trigger === 'blur'
      ? 'Microsoft Pinyin focus loss reports composition outcome and disk write'
      : 'Microsoft Pinyin with TSF, undo, immediate chapter navigation and in-flight save ' + trigger,
    async ({}, info) => {
      test.skip(
        process.platform !== 'win32' ||
          process.arch !== 'x64' ||
          process.env.FW_E2E_PINYIN !== '1' ||
          process.env.FW_E2E_SHOW_WINDOW !== '1',
        'Requires Windows x64, Microsoft Pinyin, FW_E2E_PINYIN=1 and FW_E2E_SHOW_WINDOW=1.',
      );
      test.setTimeout(75_000);
      const root = info.outputPath('app');
      const book = join(root, 'library', 'atlas');
      const chapters = join(book, 'chapters');
      await mkdir(chapters, { recursive: true });
      const addon = info.outputPath('pinyin.node');
      execFileSync(
        'cl.exe',
        [
          '/nologo',
          '/LD',
          '/std:c++17',
          '/EHsc',
          '/O2',
          '/utf-8',
          resolve('tests/e2e/native/pinyin.cpp'),
          '/link',
          '/OUT:pinyin.node',
          'uuid.lib',
          'user32.lib',
          'ole32.lib',
        ],
        { cwd: info.outputDir, windowsHide: true, stdio: 'inherit' },
      );

      const title = '系统输入法测试';
      const file = join(chapters, '1.md');
      const header = '---\ntitle: 第一章\norder: 1\n---\n';
      const prefix = '原稿';
      const rest =
        '\n\n' + Array.from({ length: 500 }, () => '长风吹过港湾，灯塔在远处。'.repeat(10)).join('\n\n');
      const original = header + prefix + rest;
      const disk = () => readFile(file, 'utf8');
      await writeFile(join(book, 'book.md'), '---\ntitle: ' + title + '\n---\n简介');
      await writeFile(join(book, 'outline.md'), '大纲');
      await writeFile(file, original);
      await writeFile(join(chapters, '2.md'), '---\ntitle: 第二章\norder: 2\n---\n另一章');

      const app = await electron.launch({
        args: ['.'],
        env: {
          ...process.env,
          FW_E2E: '1',
          FW_TEST_ROOT: root,
          FW_E2E_SHOW_WINDOW: '1',
          FW_E2E_UNTHROTTLED: '0',
        },
      });
      try {
        const page = await firstWindowInChinese(app);
        const win = await app.browserWindow(page);
        await win.evaluate((w) => w.setSize(1430, 870));
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const body = page.locator('.cm-content');
        const first = body.locator('.cm-line').first();
        const preview = page.locator('.markdown-preview p').first();
        await button(title).click();
        await button('第一章').click();
        await expect(first).toHaveText(prefix);
        await expect(preview).toHaveText(prefix);
        await app.evaluate((_, path) => {
          const mod = { exports: {} };
          process.dlopen(mod, path);
          (globalThis as NativeTest).testPinyin = mod.exports as NativeTest['testPinyin'];
        }, addon);

        // The browser may have DOM focus but not yet own the Windows foreground text service.
        const native = async (vk: number) =>
          app.evaluate(({ BrowserWindow }, key) => {
            const windows = BrowserWindow.getAllWindows();
            if (windows.length !== 1 || !windows[0].isFocused() || !windows[0].webContents.isFocused())
              return 'test editor not focused';
            return (globalThis as NativeTest).testPinyin(key);
          }, vk);
        await body.click();
        if ((await native(0)) !== 'ready') {
          await win.evaluate((w) => w.minimize());
          await expect.poll(() => win.evaluate((w) => w.isMinimized())).toBe(true);
          await win.evaluate((w) => {
            w.restore();
            w.show();
            w.focus();
          });
          await body.click();
        }
        await body.press('Control+Home');
        await body.press('End');
        await expect.poll(() => native(0)).toBe('ready');
        const events = await body.evaluateHandle((node) => {
          const observed = { starts: 0, updates: 0, ends: 0, inputs: 0, confirmed: '' };
          node.addEventListener('compositionstart', (e) => {
            if (e.isTrusted) observed.starts++;
          });
          node.addEventListener('compositionupdate', (e) => {
            if (e.isTrusted) observed.updates++;
          });
          node.addEventListener('compositionend', (event) => {
            observed.ends++;
            observed.confirmed = (event as CompositionEvent).data;
          });
          node.addEventListener('input', (e) => {
            if (e.isTrusted && (e as InputEvent).isComposing) observed.inputs++;
          });
          return observed;
        });
        async function send(vk: number) {
          await expect(body).toBeFocused();
          expect(await native(vk)).toBe('consumed');
        }
        async function compose(text: string) {
          const before = await events.jsonValue();
          for (const letter of text) await send(letter.charCodeAt(0));
          await expect.poll(async () => (await events.jsonValue()).starts).toBe(before.starts + 1);
          await expect
            .poll(async () => (await events.jsonValue()).inputs)
            .toBeGreaterThan(before.inputs);
          expect((await events.jsonValue()).updates).toBeGreaterThan(before.updates);
          expect((await events.jsonValue()).ends).toBe(before.ends);
        }
        const hold = (hold?: boolean) =>
          page.evaluate((hold) => window.fw.request<boolean>('test.holdSave', { hold }), hold);
        await hold(true);
        try {
          await compose('PINYIN');
          if (trigger === 'blur') {
            // Observe the native result separately from explicit Escape and Space. A profile
            // can return the phonetic spelling as its final text on loss of focus.
            expect(await native(0)).toBe('ready');
            expect((await events.jsonValue()).ends).toBe(0);
            await win.evaluate((w) => w.minimize());
            await expect.poll(() => win.evaluate((w) => w.isMinimized())).toBe(true);
            await expect.poll(async () => (await events.jsonValue()).ends).toBe(1);
            const { confirmed } = await events.jsonValue();
            await page.waitForTimeout(2300);
            const attempted = await hold();
            expect((await disk()) === original).toBe(true);
            await hold(false);
            if (attempted) {
              expect(confirmed.length).toBeGreaterThan(0);
              await expect
                .poll(async () => (await disk()).endsWith('\n' + prefix + confirmed + rest))
                .toBe(true);
            }
            const spelling = /^pin'?yin$/i.test(confirmed);
            console.log('Microsoft Pinyin focus loss', { attempted, spelling, canceled: !confirmed });
            if (spelling && attempted)
              test.info().annotations.push({
                type: 'warning',
                description: 'Unselected phonetic text reached disk on blur.',
              });
            return;
          }
          // Cross the real 2-second idle deadline with the native composition still active.
          await page.waitForTimeout(2300);
          expect(await native(0), 'Focus must stay with the native test during composition').toBe(
            'ready',
          );
          expect((await events.jsonValue()).ends).toBe(0);
          expect(await hold()).toBe(false);
          expect((await disk()) === original).toBe(true);
          await send(27);
          await expect(first).toHaveText(prefix);
          await expect.poll(async () => (await events.jsonValue()).ends).toBe(1);
          await expect(preview).toHaveText(prefix);
          await compose('NIHAO');
          await send(32);
          await expect(first).toHaveText(/^原稿\p{Script=Han}+$/u);
          await expect.poll(async () => (await events.jsonValue()).ends).toBe(2);
          const saved = (await first.textContent())!;
          expect(saved === prefix + (await events.jsonValue()).confirmed).toBe(true);
          await expect(preview).toHaveText(saved);
          await body.press('Control+z');
          await expect(first).toHaveText(prefix);
          await body.press('Control+y');
          await expect(first).toHaveText(saved);
          const write = await holdWorkspaceReply(app, {
            method: 'book.doc.write',
            bookId: 'atlas',
            docId: '1',
          });
          try {
            if (trigger === 'manual') await body.press('Control+s');
            await expect.poll(() => hold(), { timeout: 10000 }).toBe(true);
            await compose('SHIJIE');
            // A consumed space key is not a commit. Navigate on the first confirmed
            // compositionend, before waiting for a React update, paint or save.
            await body.evaluate((node) => {
              const chapter = document.querySelectorAll<HTMLButtonElement>('.chapter-row button')[1];
              node.addEventListener(
                'compositionend',
                (event) => {
                  if (/^\p{Script=Han}+$/u.test((event as CompositionEvent).data))
                    setTimeout(() => chapter.click(), 0);
                },
                { once: true },
              );
            });
            await send(32);
            // Only a single-target autosave allows parallel foreground reads of another chapter.
            await expect(page.getByRole('heading', { name: '第二章', exact: true })).toBeVisible();
            if (trigger === 'auto') await expect(body).toHaveText('另一章');
            expect((await disk()) === original).toBe(true);
            await hold(false);
            const report = await write.wait<DesktopDocumentWriteReport>();
            expect(report?.committedRevision).toBeTruthy();
            expect((await disk()).endsWith('\n' + saved + rest)).toBe(true);
            await write.release();
            await expect(body).toHaveText('另一章');
            const { confirmed, ...stats } = await events.jsonValue();
            expect(stats.starts).toBe(3);
            expect(stats.ends).toBe(3);
            expect(/^\p{Script=Han}+$/u.test(confirmed)).toBe(true);
            const final = saved + confirmed;
            await expect.poll(async () => (await disk()).endsWith('\n' + final + rest)).toBe(true);
            await button('第一章').click();
            await expect(first).toHaveText(final);
            await expect(preview).toHaveText(final);
            await expect(page.locator('.editor-meta [role=status]')).toHaveText('已保存');
            expect((await disk()).endsWith('\n' + final + rest)).toBe(true);
            console.log('Microsoft Pinyin TSF', {
              ...stats,
              firstWord: saved === '原稿你好',
              bothWords: final === '原稿你好世界',
            });
          } finally {
            await write.release();
          }
        } finally {
          await hold(false);
        }
      } finally {
        await app.close();
      }
    },
  );
