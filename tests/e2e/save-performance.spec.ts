// Opt-in. Build with npm run build and node tests/e2e/save-probes.mjs before measuring.
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { firstWindowInChinese } from './interface-language';

type Counts = Record<string, number>;
type Sample = {
  automatic: boolean;
  start: number;
  reply: number;
  end: number;
  revision: string;
  committed: boolean;
  confirmed: boolean;
  clean: boolean;
};
declare global {
  interface Window {
    fwReadMetrics(reset?: boolean): { counts: Counts; times: Counts };
    fwSaveSamples: Sample[];
    fwWatchSeq: number;
    fwLastDiagnostics?: { seq: number; at: number };
  }
}

const enabled = process.env.FW_E2E_SAVE_PERF === '1';
const reference = process.env.FW_E2E_SAVE_REFERENCE === '1';
const title = '保存工作量';
const hash = (data: string) => createHash('sha256').update(data).digest('hex');
const probe = (page: Page, args?: object) =>
  page.evaluate((args) => window.fw.request<Counts>('test.readProbe', args), args);

function chapter(n: number) {
  let seed = 20261217 + n;
  const alphabet = '山川湖海风雨晴雪晨昏昼夜日月星光天地人间';
  const text = Array.from({ length: 5000 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return alphabet[(seed >>> 16) % alphabet.length];
  });
  const link = n % 10 ? '' : '\n\n[前章](chapters/' + (n - 1) + '.md)';
  return (
    '第' +
    n +
    '章\n\n' +
    text
      .join('')
      .match(/.{1,200}/gu)!
      .join('\n\n') +
    link
  );
}

async function seed(root: string, size: number) {
  const book = join(root, 'library', 'atlas');
  const chapters = join(book, 'chapters');
  await mkdir(chapters, { recursive: true });
  await writeFile(join(book, 'book.md'), '---\ntitle: ' + title + '\n---\n简介');
  await writeFile(join(book, 'outline.md'), '大纲');
  for (let offset = 0; offset < size; offset += 25)
    await Promise.all(
      Array.from({ length: 25 }, (_, i) => {
        const n = offset + i + 1;
        return writeFile(
          join(chapters, n + '.md'),
          '---\ntitle: 测量章节' + n + '\norder: ' + n + '\n---\n' + chapter(n),
        );
      }),
    );
  return book;
}

async function launch(root: string) {
  return electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_E2E: '1',
      FW_E2E_SHOW_WINDOW: '0',
      FW_E2E_UNTHROTTLED: '0',
      FW_E2E_READ_PROBE: '1',
      FW_TEST_ROOT: root,
    },
  });
}

async function prepare(app: ElectronApplication, n: number) {
  const page = await firstWindowInChinese(app);
  const win = await app.browserWindow(page);
  await win.evaluate((win) => win.setSize(1430, 870));
  await expect(page.locator('button.book-title')).toHaveText(title);
  const environment = await page.evaluate((n) => {
    localStorage.setItem(
      'fiction-writer.reading-position.atlas',
      JSON.stringify({ doc: { type: 'chapter', id: String(n) } }),
    );
    window.fw.subscribe((event) => {
      if (event.type === 'book-change' && !event.documents && typeof event.seq === 'number')
        window.fwWatchSeq = event.seq;
    });
    return {
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      theme: document.documentElement.dataset.theme,
    };
  }, n);
  await expect.poll(async () => (await probe(page)).checks ?? 0, { timeout: 30000 }).toBeGreaterThan(0);
  return { page, environment };
}

function delta(before: Counts, after: Counts) {
  const output: Counts = {};
  for (const [key, total] of Object.entries(after)) {
    const diff = total - (before[key] ?? 0);
    if (diff) output[key] = Math.round(diff * 100) / 100;
  }
  return output;
}

async function memory(app: ElectronApplication) {
  return app.evaluate(({ app, BrowserWindow }) => {
    const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId();
    return app
      .getAppMetrics()
      .filter((item) => item.pid === pid || item.type === 'Utility')
      .map(({ pid: id, name, memory: { workingSetSize, peakWorkingSetSize } }) => ({
        name: id === pid ? 'renderer' : name,
        kib: workingSetSize,
        peakKib: peakWorkingSetSize,
      }));
  });
}

// The watcher runs on a debounce and diagnostics may wait for an idle callback.
// A momentary absence of in-flight work does not mean this change has been checked.
async function settled(page: Page, before: Counts, watched: boolean) {
  let after: Counts = {};
  await expect
    .poll(
      async () => {
        after = await probe(page);
        if (after.active || !(after['done:diagnostics'] > (before['done:diagnostics'] ?? 0)))
          return false;
        if (watched && !(after['done:watcher'] > (before['done:watcher'] ?? 0))) return false;
        return page.evaluate((watched) => {
          const done = window.fwLastDiagnostics;
          return !!done && (!watched || (window.fwWatchSeq > 0 && done.seq >= window.fwWatchSeq));
        }, watched);
      },
      { timeout: 60000, intervals: [25, 50, 75] },
    )
    .toBe(true);
  return delta(before, after);
}

async function start(page: Page, target: string, options?: object) {
  await page.evaluate(() => {
    window.fwSaveSamples = [];
    window.fwWatchSeq = 0;
    window.fwLastDiagnostics = undefined;
  });
  return probe(page, { target, ...options });
}

const editor = (page: Page) => page.locator('.cm-content[contenteditable=true]');
async function checkEditor(page: Page, expected: string) {
  await page.waitForFunction(
    (expected) => {
      const node = document.querySelector('.cm-content[contenteditable=true]') as
        | (HTMLElement & { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } })
        | null;
      return node?.cmTile.root.view.state.doc.toString() === expected;
    },
    expected,
    { polling: 25, timeout: 30000 },
  );
}

async function edit(page: Page, text: string) {
  await editor(page).press('Control+End');
  await page.keyboard.insertText(text);
}

const trigger = (page: Page, automatic: boolean) =>
  automatic
    ? page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
      })
    : page.keyboard.press('Control+s');

async function recorded(page: Page, count: number) {
  await page.waitForFunction(
    (count) =>
      window.fwSaveSamples.length >= count && window.fwSaveSamples.every((sample) => sample.end),
    count,
    { polling: 25, timeout: 90000 },
  );
  const samples = await page.evaluate(() => window.fwSaveSamples);
  expect(samples).toHaveLength(count);
  return samples;
}

async function verify(sample: Sample, path: string, body: string, automatic: boolean) {
  expect(sample).toMatchObject({ automatic, committed: true, confirmed: true, clean: true });
  const bytes = await readFile(path, 'utf8');
  expect(hash(bytes)).toBe(sample.revision);
  expect(bytes.slice(bytes.lastIndexOf('\n---\n') + 5)).toBe(body);
  return {
    write: sample.reply - sample.start,
    readback: sample.end - sample.reply,
    total: sample.end - sample.start,
  };
}

for (const size of [100, 500, 1000]) {
  test('save work and readback in ' + size + ' chapters', async ({}, info) => {
    test.skip(!enabled, 'Set FW_E2E_SAVE_PERF=1 and build the save probes to measure.');
    const rounds = Number(process.env.FW_E2E_SAVE_SAMPLES ?? (size === 1000 ? 30 : 2));
    expect(Number.isInteger(rounds) && rounds > 0).toBe(true);
    test.setTimeout(180000 + rounds * 30000);
    const root = info.outputPath('app');
    const book = await seed(root, size);
    const chapterFile = (n: number) => join(book, 'chapters', n + '.md');
    const n = size === 1000 ? 537 : 37;
    const target = 'chapter/' + n;
    const app = await launch(root);
    const results: unknown[] = [];
    let complete = false;
    try {
      const { page, environment } = await prepare(app, n);
      const initial = hash(await readFile(chapterFile(n), 'utf8'));
      results.push({
        size,
        reference,
        initial,
        ...environment,
        electron: await app.evaluate(() => process.versions.electron),
      });
      let expected = chapter(n);
      const open = () => page.locator('button.book-title').dispatchEvent('click');

      const cold = await start(page, target, { hold: 'enumerated' });
      await open();
      await checkEditor(page, expected);
      await expect.poll(async () => (await probe(page))['paused:enumerated']).toBe(1);
      await edit(page, '初');
      expected += '初';
      await trigger(page, true);
      let first: Sample;
      try {
        [first] = await recorded(page, 1);
      } finally {
        await probe(page, { release: 'enumerated' });
      }
      results.push({
        group: 'cold-save',
        ...(await verify(first, chapterFile(n), expected, true)),
        work: await settled(page, cold, true),
      });

      await page.locator('.workspace-back').dispatchEvent('click');
      await expect(page.locator('button.book-title')).toHaveText(title);
      const warm = await start(page, target);
      await open();
      await checkEditor(page, expected);
      await expect(page.locator('.chapter-row button')).toHaveCount(size, { timeout: 30000 });
      results.push({
        group: 'warm-open',
        work: await settled(page, warm, false),
        memory: await memory(app),
      });

      for (const automatic of [true, false]) {
        for (let i = 0; i < rounds; i++) {
          const before = await start(page, target, { evictBodies: !i });
          if (!reference && !i) {
            expect(before['index.bodies.evictions']).toBeGreaterThan(0);
            expect(before['index.bodies.bytes']).toBe(0);
          }
          await edit(page, '字');
          expected += '字';
          await trigger(page, automatic);
          const [sample] = await recorded(page, 1);
          const timing = await verify(sample, chapterFile(n), expected, automatic);
          await checkEditor(page, expected);
          await expect(page.locator('.editor-meta [role=status]')).toHaveText('已保存');
          const work = await settled(page, before, true);
          const diagnostics = await page.evaluate(() => window.fwLastDiagnostics!.at);
          results.push({
            group: automatic ? 'auto' : 'manual',
            ...timing,
            diagnostics: diagnostics - sample.start,
            work,
          });
          expect(work['ipc:book.doc.write']).toBe(1);
          expect(work['io:verify:full']).toBeGreaterThan(0);
          expect(work['io:document:full']).toBeGreaterThan(0);
          if (reference) expect(work['io:planning:unrelatedFull']).toBeGreaterThanOrEqual(size - 1);
          else {
            expect(work['plan:local']).toBe(1);
            expect(work['io:planning:full']).toBeGreaterThan(0);
            expect(Object.keys(work).filter((key) => key.includes(':unrelated'))).toEqual([]);
          }
        }
        results.push({
          group: automatic ? 'after-auto' : 'after-manual',
          memory: await memory(app),
          stats: await probe(page),
        });
      }

      const recovery = await start(page, target, { suppressWatch: true });
      expected += '外';
      await writeFile(chapterFile(n), (await readFile(chapterFile(n), 'utf8')) + '外');
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].webContents.send('fw:push', { type: 'focus' });
      });
      await checkEditor(page, expected);
      results.push({ group: 'focus', work: await settled(page, recovery, false) });
      await probe(page, { suppressWatch: false });

      await page.getByRole('button', { name: '大纲', exact: true }).dispatchEvent('click');
      await checkEditor(page, '大纲');
      const full = await start(page, 'outline/outline');
      await edit(page, '修改');
      await trigger(page, true);
      const [outline] = await recorded(page, 1);
      const bytes = await readFile(join(book, 'outline.md'), 'utf8');
      expect(bytes).toBe('大纲修改');
      expect(hash(bytes)).toBe(outline.revision);
      expect(outline).toMatchObject({ automatic: true, committed: true, confirmed: true, clean: true });
      const work = await settled(page, full, true);
      expect(work['plan:full']).toBe(1);
      results.push({ group: 'full', total: outline.end - outline.start, work });

      const burst = await start(page, '');
      for (let i = 1; i <= 10; i++) {
        await page
          .locator('.chapter-row button')
          .nth(i - 1)
          .dispatchEvent('click');
        await checkEditor(page, chapter(i));
        await edit(page, '快');
      }
      await trigger(page, true);
      const ten = await recorded(page, 10);
      const saves = await Promise.all(
        ten.map((sample, i) => verify(sample, chapterFile(i + 1), chapter(i + 1) + '快', true)),
      );
      results.push({
        group: 'burst',
        saves,
        work: await settled(page, burst, true),
        memory: await memory(app),
      });
      expect((await probe(page))['ipc:session.start'] ?? 0).toBe(0);
      complete = true;
    } finally {
      await writeFile(
        info.outputPath('save-metrics.json'),
        JSON.stringify({ complete, results }, null, 2),
      );
      if (!complete)
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy());
      else await app.close();
    }
  });
}

test('thousand-chapter first open, warm open and one new dependency', async ({}, info) => {
  test.skip(!enabled, 'Set FW_E2E_SAVE_PERF=1 and build the save probes to measure.');
  test.setTimeout(120000);
  const root = info.outputPath('app');
  const book = await seed(root, 1000);
  const file = join(book, 'chapters', '537.md');
  const app = await launch(root);
  try {
    const { page, environment } = await prepare(app, 537);
    const results: unknown[] = [];
    for (const group of ['first-open', 'warm-open']) {
      if (group === 'warm-open') {
        await page.locator('.workspace-back').dispatchEvent('click');
        await expect(page.locator('button.book-title')).toHaveText(title);
      }
      const before = await start(page, 'chapter/537');
      const clicked = await page.evaluate(() => {
        window.fwReadMetrics(true);
        const at = performance.now();
        document.querySelector<HTMLButtonElement>('button.book-title')!.click();
        return at;
      });
      await checkEditor(page, chapter(537));
      await expect(page.locator('.chapter-row button')).toHaveCount(1000, { timeout: 30000 });
      const work = await settled(page, before, false);
      const times = await page.evaluate(() => window.fwReadMetrics().times);
      expect(times.applied).toBeGreaterThanOrEqual(clicked);
      results.push({ group, applied: times.applied - clicked, work });
    }
    const before = await start(page, 'chapter/537', { evictBodies: true });
    const link = '[前章](chapters/536.md)';
    await edit(page, link);
    await trigger(page, true);
    const [sample] = await recorded(page, 1);
    const timing = await verify(sample, file, chapter(537) + link, true);
    const work = await settled(page, before, true);
    if (!reference) {
      expect(work['plan:local']).toBe(1);
      expect(work['io:planning:files']).toBe(2);
    }
    results.push({ group: 'link', ...timing, work });
    await writeFile(
      info.outputPath('open-metrics.json'),
      JSON.stringify({ environment, results }, null, 2),
    );
  } finally {
    await app.close();
  }
});
