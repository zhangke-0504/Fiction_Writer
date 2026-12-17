// Run npm run build and node tests/e2e/editing-probes.mjs before enabling these tests.
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EditReviewSnapshot } from '../../shared/edit-review';
import { firstWindowInChinese } from './interface-language';
import { manualSaves } from './workspace-ipc';

const enabled = process.env.FW_E2E_EDITING_PERF === '1';
const show = process.env.FW_E2E_SHOW_WINDOW === '1';
const unthrottled = !show && process.env.FW_E2E_UNTHROTTLED === '1';
const samples = Number(process.env.FW_E2E_EDITING_SAMPLES ?? 30);
const title = '稿件输入测量';
const scenarios = [
  { name: 'source-50k', mode: '源码', size: 50_000, chapters: 100, chapterSize: 3000 },
  { name: 'split-200k', mode: '分屏', size: 200_000, chapters: 1000, chapterSize: 5000 },
  { name: 'preview-outline', mode: '预览', size: 50_000, chapters: 100, chapterSize: 3000 },
  { name: 'split-review', mode: '分屏', size: 50_000, chapters: 100, chapterSize: 3000, review: true },
] as const;

function syntheticText(seed: number, size: number) {
  const chars = '山川湖海风雨晴雪晨昏昼夜日月星光天地人间';
  return Array.from({ length: size }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return chars[(seed >>> 16) % chars.length];
  }).join('');
}

const blocks = (seed: number, size: number) =>
  syntheticText(seed, size)
    .match(/.{1,160}/gu)!
    .join('\n\n');

async function seed(root: string, scenario: (typeof scenarios)[number]) {
  const book = join(root, 'library', 'atlas');
  const chapters = join(book, 'chapters');
  const chapterBody = blocks(20261217, scenario.size);
  const heading = (n: number) => `第${n}节`;
  const review = 'review' in scenario;
  const previous = Array.from(
    { length: 120 },
    (_, i) => `## ${heading(i + 1)}\n\n港口仍旧熄灭。\n\n${blocks(20261217 + i, 430)}`,
  ).join('\n\n');
  const revised = previous.replaceAll('仍旧熄灭', '重新点亮');
  const outlineBody = review
    ? previous
    : `# 测试大纲\n\n| 角色 | 动作 |\n| --- | --- |\n| 船长 | 靠岸 |\n\n- 港口\n  - 灯塔\n\n> 远航\n\n\`\`\`md\n正文示例\n\`\`\`\n\n<!-- 隐藏标记 -->\n\n${chapterBody}`;
  await mkdir(chapters, { recursive: true });
  await writeFile(join(book, 'book.md'), `---\ntitle: ${title}\n---\n简介`);
  await writeFile(join(book, 'outline.md'), outlineBody);
  for (let i = 0; i < scenario.chapters; i += 25)
    await Promise.all(
      Array.from({ length: Math.min(25, scenario.chapters - i) }, (_, offset) => {
        const number = i + offset + 1;
        const body = number === 1 ? chapterBody : blocks(20261217 + number, scenario.chapterSize);
        return writeFile(
          join(chapters, `${number}.md`),
          `---\ntitle: 测量章节${number}\norder: ${number}\n---\n${body}`,
        );
      }),
    );
  return { book, chapterBody, revised };
}

type Metric = { count: number; ms: number };

function measureEditing() {
  // CodeMirror exposes the view through its content tile. Use it only in this
  // opt-in fixture to time transactions without changing the shipped build.
  const body = document.querySelector('.cm-content') as HTMLElement & {
    cmTile: {
      root: {
        view: {
          state: { doc: { length: number; toString(): string } };
          dispatchTransactions(...args: unknown[]): void;
        };
      };
    };
  };
  const { view } = body.cmTile.root;
  const original = view.dispatchTransactions;
  const prototype = Object.getPrototypeOf(view.state.doc);
  const stringify = prototype.toString;
  const snapshot = (): string => stringify.call(view.state.doc);
  const normalize = String.prototype.normalize;
  const from = Array.from;
  const query = Element.prototype.querySelectorAll;
  const anchor = '[data-source-start]';
  const started = performance.now();
  let inputAt = 0;
  let endInput = 0;
  let commit = 0;
  let lastPreview = 0;
  let editing = 0;
  let previewBeforeLast = 0;
  const measures: Record<string, Metric> = {};
  const record = (name: string, then: number) => {
    const value = (measures[name] ??= { count: 0, ms: 0 });
    value.count++;
    value.ms += performance.now() - then;
  };
  Object.assign(window, {
    fwEditingMetric: (name: string, then = performance.now()) => record(name, then),
  });
  function input() {
    inputAt = performance.now();
    previewBeforeLast = measures.previewCommits?.count ?? 0;
    commit = lastPreview = 0;
  }
  body.addEventListener('beforeinput', input, { capture: true });
  view.dispatchTransactions = function (...args) {
    const then = performance.now();
    const previous = view.state.doc;
    original.apply(this, args);
    if (view.state.doc !== previous) {
      record('transaction', then);
      if (inputAt) {
        endInput = performance.now() - inputAt;
        editing++;
      }
    }
  };
  prototype.toString = function () {
    const then = performance.now();
    const result = stringify.call(this);
    record('documentStrings', then);
    return result;
  };
  String.prototype.normalize = function (form) {
    const then = performance.now();
    const value = normalize.call(this, form);
    if (/^测量章节\d+$/u.test(String(this))) record('titleNormalizations', then);
    return value;
  };
  Array.from = function (this: ArrayConstructor, value: Iterable<unknown>, ...args: unknown[]) {
    const then = performance.now();
    const result = Reflect.apply(from, this, [value, ...args]);
    if (typeof value === 'string' && value.length > 25_000) record('wholeBodyArrays', then);
    return result;
  } as typeof Array.from;
  Element.prototype.querySelectorAll = function (selector: string) {
    const then = performance.now();
    const result = query.call(this, selector);
    if (selector === anchor) record('anchorTraversals', then);
    return result;
  };
  const meta = document.querySelector('.editor-meta')!;
  const preview = document.querySelector('.markdown-preview')!;
  const commitObserver = new MutationObserver(() => {
    if (inputAt) commit = performance.now() - inputAt;
    record('statusCommits', performance.now());
  });
  const previewObserver = new MutationObserver(() => {
    if (inputAt) lastPreview = performance.now() - inputAt;
    record('previewCommits', performance.now());
  });
  commitObserver.observe(meta, { subtree: true, childList: true, characterData: true });
  previewObserver.observe(preview, { subtree: true, childList: true, characterData: true });
  const longTasks: number[] = [];
  const tasks = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) longTasks.push(entry.duration);
  });
  tasks.observe({ type: 'longtask', buffered: false });
  return {
    snapshot,
    result: () => ({
      elapsed: performance.now() - started,
      endInput,
      commit,
      lastPreview,
      editing,
      previewBeforeLast,
      measures,
      longTasks,
    }),
    dispose() {
      tasks.disconnect();
      previewObserver.disconnect();
      commitObserver.disconnect();
      body.removeEventListener('beforeinput', input, { capture: true });
      view.dispatchTransactions = original;
      prototype.toString = stringify;
      String.prototype.normalize = normalize;
      Array.from = from;
      Element.prototype.querySelectorAll = query;
      Reflect.deleteProperty(window, 'fwEditingMetric');
    },
  };
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const mode = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Markdown 显示模式' }).getByRole('button', { name, exact: true });
const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);

for (const scenario of scenarios) {
  test(`editing performance ${scenario.name}`, async ({}, info) => {
    test.skip(!enabled, 'Set FW_E2E_EDITING_PERF=1 to record local performance.');
    test.setTimeout(120_000 + samples * 5000);
    expect(Number.isInteger(samples) && samples > 0).toBe(true);
    const root = info.outputPath('app');
    const fixture = await seed(root, scenario);
    const target = join(
      fixture.book,
      scenario.mode === '预览' || 'review' in scenario ? 'outline.md' : 'chapters/1.md',
    );
    const app = await electron.launch({
      args: ['.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_TEST_ROOT: root,
        FW_E2E_SHOW_WINDOW: show ? '1' : '0',
        FW_E2E_UNTHROTTLED: unthrottled ? '1' : '0',
        FW_E2E_READ_PROBE: '1',
      },
    });
    try {
      const page = await firstWindowInChinese(app);
      const win = await app.browserWindow(page);
      await win.evaluate((window) => window.setSize(1430, 870));
      await expect.poll(() => win.evaluate((window) => window.isVisible())).toBe(show);
      const environment = await app.evaluate(({ app }) => ({
        electron: process.versions.electron,
        unthrottled: app.commandLine.hasSwitch('disable-frame-rate-limit'),
      }));
      expect(environment.unthrottled).toBe(unthrottled);
      await manualSaves(page);
      if ('review' in scenario) {
        const session = await rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
          bookId: 'atlas',
          chapterId: '1',
          addSubject: false,
          reviewOutline: fixture.revised,
        });
        await expect
          .poll(
            async () =>
              (
                await rpc<EditReviewSnapshot>(page, 'review.snapshot', {
                  bookId: 'atlas',
                  ...session,
                })
              ).runs[0]?.pending,
            { timeout: 30000 },
          )
          .toBe(120);
        await button(page, title).click();
        await button(page, 'AI').click();
        await button(page, 'Session 历史').click();
        await page.locator('.session-link').filter({ hasText: '测试章节续写' }).click();
      } else await button(page, title).click();

      const rows = page.locator('.chapter-row button');
      await expect(rows).toHaveCount(scenario.chapters, { timeout: 20000 });
      if (scenario.mode === '预览' || 'review' in scenario) await button(page, '大纲').click();
      else {
        await page.locator('.chapter-search').fill('测量章节');
        await rows.first().dispatchEvent('click');
      }
      await mode(page, scenario.mode).click();
      const body = page.getByLabel('Markdown 编辑器', { exact: true });
      const preview = page.getByRole('region', { name: 'Markdown 预览', exact: true });

      if ('review' in scenario) {
        await expect(page.locator('.edit-review-added-line').first()).toBeVisible();
        await expect(preview).toContainText('重新点亮');
      }
      const original = await readFile(target, 'utf8');
      const isolated = await page.context().newCDPSession(page);
      await isolated.send('Performance.enable');
      const metrics = async () =>
        Object.fromEntries(
          (await isolated.send('Performance.getMetrics')).metrics.map(({ name, value }) => [
            name,
            value,
          ]),
        );
      const actualViewport = await page.evaluate(() => ({
        viewport: [innerWidth, innerHeight, devicePixelRatio],
        theme: document.documentElement.dataset.theme,
      }));
      const paint = { count: 0, ms: 0 };
      isolated.on('Tracing.dataCollected', ({ value }) => {
        for (const event of value)
          if (event.name === 'Paint' && event.ph === 'X' && typeof event.dur === 'number') {
            paint.count++;
            paint.ms += event.dur / 1000;
          }
      });
      await isolated.send('Tracing.start', { categories: 'devtools.timeline' });
      const rounds = [];
      if (scenario.mode === '预览') {
        await expect(preview.locator('table')).toBeVisible();
        await expect(body).toBeHidden();
        for (let i = 0; i < samples; i++) {
          const before = await metrics();
          const seek = await preview.evaluate(async (pane, step) => {
            const start = performance.now();
            pane.scrollTop = ((pane.scrollHeight - pane.clientHeight) * ((step % 5) + 1)) / 5;
            await new Promise(requestAnimationFrame);
            return performance.now() - start;
          }, i);
          const after = await metrics();
          rounds.push({ seek, layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000 });
        }
      } else {
        await body.focus();
        await body.press('Control+End');
        const probe = await page.evaluateHandle(measureEditing);
        try {
          const baseline = await probe.evaluate((probe) => probe.snapshot());
          expect(baseline).toBe('review' in scenario ? fixture.revised : fixture.chapterBody);
          let prefix = baseline;
          let suffix = '';
          // Edit a pending range in the audit scenario. Other scenarios cover an end insertion.
          if ('review' in scenario) {
            // The selection is set against the actual CodeMirror document for the measured batch.
            const position = baseline.indexOf('重新点亮') + 2;
            prefix = baseline.slice(0, position);
            suffix = baseline.slice(position);
            await body.evaluate((node, at) => {
              const { view } = (
                node as HTMLElement & { cmTile: { root: { view: { dispatch(spec: unknown): void } } } }
              ).cmTile.root;
              view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
            }, position);
          }
          for (let i = 0; i < samples; i++) {
            const inserted = String.fromCodePoint(0x3400 + i);
            const before = await metrics();
            await page.keyboard.insertText(inserted);
            prefix += inserted;
            await expect
              .poll(() =>
                probe.evaluate((probe, expected) => probe.snapshot() === expected, prefix + suffix),
              )
              .toBe(true);
            if (scenario.mode === '分屏')
              await expect(preview).toContainText(prefix.slice(-Math.min(12, i + 1)), {
                timeout: 20000,
              });
            const latest = await probe.evaluate((probe) => probe.result());
            expect(latest.editing).toBe(i + 1);
            expect(latest.commit).toBeGreaterThan(0);
            if (scenario.mode === '分屏') expect(latest.lastPreview).toBeGreaterThan(0);
            const after = await metrics();
            rounds.push({
              ...latest,
              layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
              styleMs: (after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000,
            });
          }
          if (scenario.mode === '分屏')
            expect(
              (await probe.evaluate((probe) => probe.result())).measures.parse?.count,
              'First build the instrumented renderer with node tests/e2e/editing-probes.mjs',
            ).toBeGreaterThan(0);
        } finally {
          await probe.evaluate((probe) => probe.dispose());
          await probe.dispose();
        }
      }
      const traced = new Promise<void>((resolve) =>
        isolated.once('Tracing.tracingComplete', () => resolve()),
      );
      await isolated.send('Tracing.end');
      await traced;
      const switches: number[] = [];
      if (scenario.name === 'source-50k') {
        for (let i = 0; i < samples; i++) {
          const number = (i % 2) + 2;
          const expected = blocks(20261217 + number, scenario.chapterSize);
          const elapsed = await rows.nth(number - 1).evaluate((row, expected) => {
            const start = performance.now();
            return new Promise<number>((resolve) => {
              const observer = new MutationObserver(() => {
                const node = document.querySelector<HTMLElement>('.cm-content[contenteditable=true]');
                if (!node) return;
                const { view } = (
                  node as HTMLElement & {
                    cmTile: { root: { view: { state: { doc: { toString(): string } } } } };
                  }
                ).cmTile.root;
                if (view.state.doc.toString() !== expected) return;
                observer.disconnect();
                resolve(performance.now() - start);
              });
              observer.observe(document.body, { subtree: true, childList: true, attributes: true });
              (row as HTMLButtonElement).click();
            });
          }, expected);
          await body.focus();
          await body.press('Control+Home');
          await page.keyboard.insertText('校');
          await expect(body).toContainText('校');
          await body.press('Control+z');
          await expect(body).not.toContainText('校');
          switches.push(elapsed);
        }
      }
      expect(await readFile(target, 'utf8')).toBe(original);
      const memory = () =>
        app.evaluate(({ app, BrowserWindow }) => {
          const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
          return app.getAppMetrics().find((metric) => metric.pid === pid)!.memory;
        });
      const beforeLeave = await memory();
      await button(page, '书库').click();
      await expect(button(page, title)).toBeVisible({ timeout: 20000 });
      console.log(
        'editing metrics',
        JSON.stringify({
          scenario: scenario.name,
          show,
          ...environment,
          ...actualViewport,
          samples,
          beforeLeave,
          afterLeave: await memory(),
          paint,
          switches,
          rounds,
        }),
      );
    } finally {
      await app.close();
    }
  });
}

test('editing performance sustained split typing', async ({}, info) => {
  test.skip(!enabled || !show, 'Run with both FW_E2E_EDITING_PERF=1 and FW_E2E_SHOW_WINDOW=1.');
  test.setTimeout(120_000);
  const root = info.outputPath('app');
  const scenario = scenarios[1];
  const fixture = await seed(root, scenario);
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_E2E: '1',
      FW_TEST_ROOT: root,
      FW_E2E_READ_PROBE: '1',
      FW_E2E_UNTHROTTLED: '0',
    },
  });
  try {
    const page = await firstWindowInChinese(app);
    const win = await app.browserWindow(page);
    await win.evaluate((window) => window.setSize(1430, 870));
    await expect.poll(() => win.evaluate((window) => window.isVisible())).toBe(true);
    await manualSaves(page);
    await button(page, title).click();
    const rows = page.locator('.chapter-row button');
    await expect(rows).toHaveCount(scenario.chapters, { timeout: 20000 });
    await rows.first().dispatchEvent('click');
    const body = page.getByLabel('Markdown 编辑器', { exact: true });
    const preview = page.getByRole('region', { name: 'Markdown 预览', exact: true });
    await expect(preview).toContainText(fixture.chapterBody.slice(-30));
    await body.focus();
    await body.press('Control+End');
    const probe = await page.evaluateHandle(measureEditing);
    try {
      const burst = Array.from({ length: 60 }, (_, i) => String.fromCodePoint(0x3400 + i)).join('');
      for (const ch of burst) await page.keyboard.insertText(ch);
      const inputMs = await probe.evaluate((probe) => probe.result().elapsed);
      await expect(preview).toContainText(burst, { timeout: 20000 });
      const report = await probe.evaluate((probe) => probe.result());
      expect(await probe.evaluate((probe) => probe.snapshot())).toBe(fixture.chapterBody + burst);
      expect(report.editing).toBe(burst.length);
      console.log('burst metrics', JSON.stringify({ inputMs, ...report }));
    } finally {
      await probe.evaluate((probe) => probe.dispose());
      await probe.dispose();
    }
  } finally {
    await app.close();
  }
});
