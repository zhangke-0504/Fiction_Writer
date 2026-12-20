// Additional opt-in cross-stage fixture. No network provider or real writer data.
import {
  _electron as electron,
  expect,
  test,
  type Page,
  type ElectronApplication,
} from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RuntimeView, TransferSnapshot, Manuscript } from '../../shared/contracts';
import type { EditReviewSnapshot } from '../../shared/edit-review';
import { firstWindowInChinese } from './interface-language';
import { catalogRpc as rpc } from './model-fixtures';

const long = Array.from({ length: 500 }, (_, i) => '远处有一道光，来自港湾。'.repeat(9) + i).join(
  '\n\n',
);
const original = Array.from(
  { length: 120 },
  (_, i) => '## 场景' + i + '\n\n港口仍旧熄灭。\n\n第' + i + '艘船离开。',
).join('\n\n');
const revised = original.replaceAll('仍旧熄灭', '重新点亮');
const chapter = (n: number, body: string) => '---\ntitle: 章节' + n + '\norder: ' + n + '\n---\n' + body;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const enabled = process.env.FW_E2E_RUNTIME_LOAD === '1';

async function seed(root: string, size: number) {
  for (const bookId of ['atlas', 'island']) {
    const book = join(root, 'library', bookId);
    const chapters = join(book, 'chapters');
    await mkdir(chapters, { recursive: true });
    await writeFile(join(book, 'book.md'), '---\ntitle: ' + bookId + '\n---\n简介');
    await writeFile(join(book, 'outline.md'), original);
    const end = bookId === 'atlas' ? size : 3;
    for (let i = 0; i < end; i += 25)
      await Promise.all(
        Array.from({ length: Math.min(end - i, 25) }, (_, index) => {
          const n = i + index + 1;
          const body =
            n === 1
              ? long
              : n <= 4
                ? '第' + n + '章原文'
                : size === 3000
                  ? '测试段落'
                  : '海上风起。'.repeat(1000);
          return writeFile(join(chapters, n + '.md'), chapter(n, body));
        }),
      );
  }
  const histories = join(root, 'state', 'sessions');
  await mkdir(histories, { recursive: true });
  for (let n = 1; n <= 100; n++) {
    const id = '10000000-0000-4000-8000-' + String(n).padStart(12, '0');
    const session = {
      id,
      bookId: 'atlas',
      label: '会话' + n,
      cwd: '.',
      updated: '2026-12-01T00:00:00Z',
    };
    await writeFile(
      join(histories, id + '.jsonl'),
      Array.from({ length: 40 }, (_, index) =>
        JSON.stringify({
          session,
          line: { role: index % 2 ? 'assistant' : 'user', text: '会话' + n + '第' + index + '条。' },
        }),
      ).join('\n') + '\n',
    );
  }
}

async function launch(root: string) {
  return electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_E2E: '1',
      FW_E2E_READ_PROBE: '1',
      FW_TEST_ROOT: root,
      FW_E2E_SHOW_WINDOW: '0',
    },
  });
}

async function footprint(app: ElectronApplication) {
  return app.evaluate(({ app, BrowserWindow }) => {
    const renderer = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
    return app
      .getAppMetrics()
      .filter((p) => p.pid === renderer || p.type === 'Utility')
      .map((p) => [
        p.pid === renderer ? 'renderer' : p.name,
        p.memory.workingSetSize,
        p.memory.peakWorkingSetSize,
      ]);
  });
}

test('S3 large catalog keeps both ends searchable and editable across repeat visits', async ({}, info) => {
  test.skip(!enabled, 'Opt-in 3,000 chapter fixture');
  test.setTimeout(180000);
  const root = info.outputPath('app');
  await seed(root, 3000);
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    const samples = [];
    const visits = Number(process.env.FW_E2E_RUNTIME_VISITS ?? 10);
    expect(Number.isSafeInteger(visits) && visits > 0).toBe(true);
    test.setTimeout(180000 + visits * 15000);
    for (let i = 0; i < visits; i++) {
      await button(page, 'atlas').click();
      const search = page.locator('.chapter-search');
      await search.fill('章节3000');
      await expect(page.locator('.chapter-row')).toHaveCount(1);
      await button(page, '章节3000').press('Enter');
      const body = page.getByLabel('Markdown 编辑器', { exact: true });
      await expect(body).toHaveText('测试段落');
      await search.fill('');
      await expect(page.locator('.chapter-row')).toHaveCount(3000);
      await page.locator('.chapter-row button').first().press('Enter');
      await expect(body).toContainText('来自港湾');
      await button(page, 'AI').click();
      await expect(page.locator('.session-link')).toHaveCount(100);
      await page
        .locator('.session-link')
        .nth(i % 100)
        .click();
      await expect(page.locator('.chat-line')).toHaveCount(40);
      await button(page, 'AI').click();
      await button(page, '返回书库').click();
      await expect(button(page, 'atlas')).toBeVisible();
      samples.push(await footprint(app));
    }
    const session = await page.context().newCDPSession(page);
    await session.send('HeapProfiler.collectGarbage');
    console.log('S3 memory KiB', JSON.stringify({ samples, afterForcedGC: await footprint(app) }));
  } finally {
    await app.close();
  }
});

test('S2/S4-S7 edit a long chapter during concurrent runs, review, file change and transfers', async ({}, info) => {
  test.skip(!enabled, 'Opt-in combined load');
  test.setTimeout(180000);
  const root = info.outputPath('app'),
    source = info.outputPath('import.txt'),
    output = info.outputPath('out.txt');
  await seed(root, 1000);
  await writeFile(source, '第一章 雨夜\n' + long + '\n第二章 晨曦\n结束');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    await app.evaluate(
      ({ dialog }, { source, output }) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
      },
      { source, output },
    );
    const tasks = async () =>
      (await rpc<TransferSnapshot>(page, 'book.transfer.list')).tasks.map((t) => t.phase);
    await rpc(page, 'test.holdTransfer', { hold: true });
    await button(page, '导入').click();
    await page.getByRole('menuitem', { name: 'TXT', exact: true }).click();
    await button(page, 'atlas 的操作').click();
    await page.getByRole('menuitem', { name: '导出', exact: true }).click();
    await page.getByRole('menuitem', { name: 'TXT', exact: true }).click();
    await expect.poll(tasks, { timeout: 45000 }).toEqual(['checking', 'checking']);
    const start = (bookId: string, chapterId: string, reviewOutline?: string) =>
      rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
        bookId,
        chapterId,
        addSubject: false,
        reviewOutline,
        plan: {
          nextBoundary: {
            chapterId: String(Number(chapterId) + 1),
            conditions: [
              {
                quote: '第' + (Number(chapterId) + 1) + '章原文',
                condition: '下一章从岸边开始，保留渡口的场景。',
              },
            ],
          },
        },
      });
    const a = await start('atlas', '2', revised);
    const reviews = async () =>
      (await rpc<EditReviewSnapshot>(page, 'review.bookSnapshot', { bookId: 'atlas' })).runs;
    await expect.poll(async () => (await reviews())[0]?.pending, { timeout: 30000 }).toBe(120);
    const b = await start('atlas', '3');
    const c = await start('island', '2');
    const state = async () =>
      (await rpc<RuntimeView>(page, 'runtime.snapshot')).sessions.filter((s) => s.run);
    await expect
      .poll(async () => (await state()).filter((s) => s.run?.preview).length, { timeout: 30000 })
      .toBe(3);
    await button(page, 'atlas').click();
    const rows = page.locator('.chapter-row button');
    await expect(rows).toHaveCount(1000);
    await rows.first().dispatchEvent('click');
    const editor = page.getByLabel('Markdown 编辑器', { exact: true });
    await expect(editor).toContainText('来自港湾');
    await editor.focus();
    await editor.press('Control+End');
    const before = await footprint(app);
    // Same-renderer clock. This is a transaction measurement, not screen presentation.
    const typing = await editor.evaluateHandle((node) => {
      const target = node as HTMLElement & {
        cmTile: {
          root: {
            view: {
              state: { doc: { length: number } };
              dispatchTransactions(...args: unknown[]): void;
            };
          };
        };
      };
      const { view } = target.cmTile.root;
      const dispatch = view.dispatchTransactions;
      const samples: number[] = [];
      let input: number | undefined;
      const start = () => {
        input = performance.now();
      };
      const longTasks: number[] = [];
      const observer = new PerformanceObserver((items) =>
        longTasks.push(...items.getEntries().map((entry) => entry.duration)),
      );
      observer.observe({ type: 'longtask' });
      node.addEventListener('beforeinput', start, true);
      view.dispatchTransactions = function (...args) {
        const length = view.state.doc.length;
        dispatch.apply(this, args);
        if (input !== undefined && view.state.doc.length === length + 1) {
          samples.push(performance.now() - input);
          input = undefined;
        }
      };
      return () => {
        node.removeEventListener('beforeinput', start, true);
        view.dispatchTransactions = dispatch;
        observer.disconnect();
        return { samples, longTasks };
      };
    });
    const at = performance.now();
    for (let i = 0; i < 30; i++) {
      if (i === 5) await writeFile(join(root, 'library/atlas/chapters/4.md'), chapter(4, '独立修改。'));
      if (i === 12) await rpc(page, 'test.holdTransfer', { hold: false });
      if (i === 18) await rpc(page, 'test.release', { ...a, step: 'next' });
      await page.keyboard.insertText('字');
    }
    const elapsed = performance.now() - at;
    const observed = await typing.evaluate((stop) => stop());
    await typing.dispose();
    expect(observed.samples).toHaveLength(30);
    const doc = (id: string) =>
      rpc<Manuscript>(page, 'book.doc.read', { bookId: 'atlas', doc: { type: 'chapter', id } });
    await rows.nth(1).dispatchEvent('click');
    await expect(editor).toContainText('潮水开始退却');
    await expect
      .poll(async () => (await doc('1')).body === long + '字'.repeat(30), { timeout: 30000 })
      .toBe(true);
    await expect(editor).toHaveAttribute('contenteditable', 'false');
    await rpc(page, 'session.stop', { id: b.sessionId });
    await rpc(page, 'test.release', { ...a, step: 'finish' });
    for (const step of ['next', 'finish']) await rpc(page, 'test.release', { ...c, step });
    await expect
      .poll(async () => (await state()).map((s) => s.run?.status).sort())
      .toEqual(['cancelled', 'completed', 'failed']);
    const final = await state();
    // Chapter 2 depends on chapter 1. The author's save must win.
    expect(final.find((s) => s.session.id === a.sessionId)?.run?.error).toContain('chapter/1');
    expect(final.find((s) => s.session.id === b.sessionId)?.run?.status).toBe('cancelled');
    expect(final.find((s) => s.session.id === c.sessionId)?.run?.status).toBe('completed');
    await expect.poll(tasks, { timeout: 30000 }).toEqual(['completed', 'completed']);
    expect((await doc('2')).body).toBe('第2章原文');
    const saved = await rpc<Manuscript>(page, 'book.doc.read', {
      bookId: 'island',
      doc: { type: 'chapter', id: '2' },
    });
    expect(saved.body.match(/潮水开始退却/g)).toHaveLength(1);
    expect((await doc('3')).body).toBe('第3章原文');
    expect((await reviews())[0]?.pending).toBeGreaterThanOrEqual(120);
    expect((await readFile(output, 'utf8')).includes('潮水开始退却')).toBe(false);
    await rows.nth(3).dispatchEvent('click');
    await expect(editor).toHaveText('独立修改。');
    await editor.press('Control+End');
    await page.keyboard.insertText('新');
    await editor.press('Control+s');
    await expect(page.locator('.editor-meta [role=status]')).toHaveText('已保存', { timeout: 15000 });
    expect((await doc('4')).body).toBe('独立修改。新');
    const after = await footprint(app);
    await editor.press('Control+End');
    await page.keyboard.insertText('末');
    const closed = app.waitForEvent('close', { timeout: 15000 });
    await (await app.browserWindow(page)).evaluate((win) => win.close());
    await closed;
    expect(
      (await readFile(join(root, 'library/atlas/chapters/4.md'), 'utf8')).endsWith('独立修改。新末'),
    ).toBe(true);
    console.log('combined metrics', JSON.stringify({ elapsed, ...observed, before, after }));
  } finally {
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy())
      .catch(() => {});
    await app.close().catch(() => {});
  }
});
