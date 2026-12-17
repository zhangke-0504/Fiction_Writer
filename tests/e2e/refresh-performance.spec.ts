import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

type Counters = Record<string, number>;
declare global {
  interface Window {
    fwReadMetrics(reset?: boolean): { counts: Counters; times: Counters };
    fwWarmEditor(): void;
  }
}

const show = process.env.FW_E2E_SHOW_WINDOW === '1';
const unthrottled = !show && process.env.FW_E2E_UNTHROTTLED === '1';
const strategy = process.env.FW_E2E_EDITOR_LOAD ?? 'B';
const warm = Number(process.env.FW_E2E_WARM_OPENS ?? 1);
const title = '性能测试';

// Strategy C is experimental. No idle work is scheduled in the installed app.
function scheduleIdlePreload(leaveImmediately = false) {
  const shelf = document.querySelector('.library')!;
  const observer = new MutationObserver(() => {
    if (shelf.isConnected) return;
    observer.disconnect();
    cancelIdleCallback(id);
    performance.mark('idleCancelled');
  });
  const id = requestIdleCallback(() => {
    observer.disconnect();
    if (shelf.isConnected) window.fwWarmEditor();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  if (leaveImmediately)
    document.querySelector<HTMLButtonElement>('.topbar nav button:last-child')!.click();
}

function launch(root: string) {
  return electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_E2E: '1',
      FW_TEST_ROOT: root,
      FW_E2E_READ_PROBE: '1',
      FW_E2E_SHOW_WINDOW: show ? '1' : '0',
      FW_E2E_UNTHROTTLED: unthrottled ? '1' : '0',
    },
  });
}

async function seed(root: string, scenario: 'S0' | 'S1') {
  const count = scenario === 'S0' ? 1000 : 100;
  const book = join(root, 'library', 'atlas');
  await mkdir(join(book, 'chapters'), { recursive: true });
  const synopsis = '简介';
  await writeFile(join(book, 'book.md'), `---\ntitle: ${title}\n---\n${synopsis}`);
  await writeFile(join(book, 'outline.md'), '大纲');
  let state = 20261217;
  const alphabet = '山川湖海风雨晴雪晨昏昼夜日月星光天地人间';
  function character() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return alphabet[state % alphabet.length];
  }
  let expected = synopsis;
  for (let offset = 0; offset < count; offset += 25)
    await Promise.all(
      Array.from({ length: 25 }, (_, index) => {
        const n = offset + index + 1;
        const body = scenario === 'S0' ? '正文' + n : Array.from({ length: 3000 }, character).join('');
        if (n === 1 && scenario === 'S1') expected = body;
        return writeFile(
          join(book, 'chapters', n + '.md'),
          `---\ntitle: 章节测试${n}\norder: ${n}\n---\n${body}`,
        );
      }),
    );
  const target = join(book, scenario === 'S0' ? 'book.md' : 'chapters/1.md');
  const initial = await readFile(target, 'utf8');
  expect(initial.endsWith('\n' + expected)).toBe(true);
  return { count, expected, target, initial };
}

async function memory(app: ElectronApplication) {
  return app.evaluate(({ app, BrowserWindow }) => {
    const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
    const { workingSetSize, peakWorkingSetSize } = app
      .getAppMetrics()
      .find((item) => item.pid === pid)!.memory;
    return { rendererKiB: workingSetSize, peakRendererKiB: peakWorkingSetSize };
  });
}

async function sample(page: Page, count: number, expected: string) {
  // Observe the two independently usable surfaces inside the renderer. The host
  // verifies the contents and tests input without waiting for navigation to finish.
  const { click, prior } = await page.evaluate(() => {
    const { moduleRequest, moduleReady } = window.fwReadMetrics().times;
    window.fwReadMetrics(true);
    performance.clearMarks('navigation');
    performance.clearMarks('editable');
    const target = document.querySelector<HTMLButtonElement>('button.book-title')!;
    let rows = false,
      editor = false;
    const observer = new MutationObserver(() => {
      if (
        !rows &&
        document.querySelector('.chapter-search:enabled') &&
        document.querySelector('.chapter-row button:enabled')
      ) {
        performance.mark('navigation');
        rows = true;
      }
      if (!editor && document.querySelector('.cm-content[contenteditable=true]')) {
        performance.mark('editable');
        editor = true;
      }
      if (rows && editor) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const start = performance.now();
    target.click();
    return { click: start, prior: { moduleRequest, moduleReady } };
  });
  const editor = page.locator('.cm-content[contenteditable=true]');
  await expect(editor).toHaveText(expected);
  await editor.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText('字');
  await expect(editor).toHaveText('字' + expected);
  const verified = await page.evaluate(() => performance.now());
  await page.keyboard.press('Control+z');
  await expect(editor).toHaveText(expected);
  const chapters = page.locator('.chapter-row button');
  await expect(chapters).toHaveCount(count, { timeout: 20000 });
  await expect(chapters.last()).toContainText('章节测试' + count);
  await expect(page.locator('.chapter-search')).toBeEnabled();
  await expect(page.locator('.markdown-workspace-split')).toHaveCount(1);
  await page.waitForFunction(() => window.fwReadMetrics().times.frameCallback !== undefined);
  const times = await page.evaluate(() => ({
    ...window.fwReadMetrics().times,
    editable: performance.getEntriesByName('editable')[0].startTime,
    navigation: performance.getEntriesByName('navigation')[0].startTime,
  }));
  expect(times.documentReady).toBeGreaterThanOrEqual(click);
  expect(times.applied).toBeGreaterThanOrEqual(times.documentReady);
  expect(times.editorMounted).toBeLessThanOrEqual(times.applied);
  const back = await page.evaluate(() => {
    window.fwReadMetrics(true);
    const button = document.querySelector<HTMLButtonElement>('.workspace-back')!;
    const start = performance.now();
    button.click();
    return start;
  });
  await expect(page.locator('button.book-title:enabled')).toHaveText(title);
  await page.waitForFunction(() => window.fwReadMetrics().times.libraryReady !== undefined);
  const libraryReady = await page.evaluate(() => window.fwReadMetrics().times.libraryReady);
  return {
    ...Object.fromEntries(
      Object.entries({ ...prior, ...times, verified })
        .filter(([, at]) => at !== undefined)
        .map(([key, at]) => [key, Math.round(at - click)]),
    ),
    libraryReturn: Math.round(libraryReady - back),
  };
}

for (const scenario of ['S0', 'S1'] as const) {
  test(`${scenario} first and warm opens keep the selected document editable`, async ({}, info) => {
    expect(Number.isInteger(warm) && warm > 0).toBe(true);
    expect(['A', 'B', 'C']).toContain(strategy);
    test.setTimeout(60000 + warm * 15000);
    const root = info.outputPath('app');
    const { count, expected, target, initial } = await seed(root, scenario);
    const app = await launch(root);
    try {
      const page = await app.firstWindow();
      const windowHandle = await app.browserWindow(page);
      await expect.poll(() => windowHandle.evaluate((win) => win.isVisible())).toBe(show);
      const flags = await app.evaluate(({ app }) => ({
        unthrottled: app.commandLine.hasSwitch('disable-frame-rate-limit'),
        electron: process.versions.electron,
      }));
      expect(flags.unthrottled).toBe(unthrottled);
      await expect(page.locator('button.book-title:enabled')).toHaveText(title, { timeout: 20000 });
      await page.waitForFunction(() => window.fwReadMetrics().times.libraryReady !== undefined);
      const environment = await page.evaluate(
        ({ scenario, strategy }) => {
          if (scenario === 'S1')
            localStorage.setItem(
              'fiction-writer.reading-position.atlas',
              JSON.stringify({ doc: { type: 'chapter', id: '1' } }),
            );
          if (strategy === 'A') Object.assign(window, { fwLoadOnDemand: true });
          return {
            viewport: [innerWidth, innerHeight, devicePixelRatio],
            theme: document.documentElement.dataset.theme,
            firstLibrary: Math.round(window.fwReadMetrics().times.libraryReady),
          };
        },
        { scenario, strategy },
      );
      const stats = () => page.evaluate(() => window.fw.request<Counters>('test.readProbe'));
      if (strategy === 'C') await page.evaluate(scheduleIdlePreload);
      const startup = await stats();
      expect(startup.library).toBeGreaterThanOrEqual(1);
      expect(startup.navigation ?? 0).toBe(0);
      expect(startup.document ?? 0).toBe(0);
      expect(await page.locator('.cm-content').count()).toBe(0);
      const rounds = [];
      for (let i = 0; i <= warm; i++) {
        const times = await sample(page, count, expected);
        rounds.push({ ...times, ...(await memory(app)) });
      }
      expect(await readFile(target, 'utf8')).toBe(initial);
      const { counts } = await page.evaluate(() => window.fwReadMetrics());
      expect(counts.moduleRequest).toBe(1);
      expect(counts.moduleReady).toBe(1);
      expect(counts.editorMounted).toBe(rounds.length);
      const work = await stats();
      expect(work.navigation).toBeGreaterThanOrEqual(rounds.length);
      expect(work['ipc:book.doc.write'] ?? 0).toBe(0);
      expect(work['ipc:session.start'] ?? 0).toBe(0);
      console.log(
        'refresh metrics',
        JSON.stringify({
          scenario,
          strategy,
          show,
          ...flags,
          ...environment,
          rounds,
          counts,
          startup,
          work,
        }),
      );
    } finally {
      await app.close();
    }
  });
}

test('leaving the library cancels the experimental idle preload before it can run', async ({}, info) => {
  const app = await launch(info.outputPath('app'));
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => window.fwReadMetrics().times.libraryReady !== undefined);
    await page.evaluate(scheduleIdlePreload, true);
    await page.waitForFunction(() => performance.getEntriesByName('idleCancelled').length === 1);
    await expect(page.locator('.library')).toHaveCount(0);
    const { counts } = await page.evaluate(() => window.fwReadMetrics());
    expect(counts.moduleRequest ?? 0).toBe(0);
    expect(counts.editorMounted ?? 0).toBe(0);
  } finally {
    await app.close();
  }
});
