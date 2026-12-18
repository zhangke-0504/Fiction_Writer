// Run on the ordinary build with FW_E2E_PRESENTATION=1 and FW_E2E_SHOW_WINDOW=1.
import { _electron as electron, expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { firstWindowInChinese } from './interface-language';
import { manualSaves } from './workspace-ipc';

type Trace = {
  name: string;
  ph: string;
  ts: number;
  pid: number;
  tid: number;
  id?: string;
  dur?: number;
  args: {
    fallback_reason?: string;
    event_timing?: { type: string };
    data?: {
      type?: string;
      duration: number;
      timeStamp: number;
      processingStart: number;
      processingEnd: number;
      commitFinishTime: number;
      nodeName?: string;
      frame: string;
    };
  };
};

const title = '上屏时间测量';
const varied = process.env.FW_E2E_PRESENTATION_GLYPHS === 'varied';
const loadFonts = process.env.FW_E2E_PRESENTATION_LOAD_FONTS === '1';
const glyphs = varied
  ? '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏闰余成岁律吕调阳云腾致雨'
  : '山川湖海风雨晴雪晨昏昼夜'.repeat(3);
const count = glyphs.length;
const enabled = process.env.FW_E2E_PRESENTATION === '1' && process.env.FW_E2E_SHOW_WINDOW === '1';

function percentiles(times: number[]) {
  times.sort((a, b) => a - b);
  const percentile = (q: number) => Number(times[Math.ceil(q * times.length) - 1].toFixed(3));
  return {
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: percentile(1),
    over32: times.filter((ms) => ms > 32).length,
    over50: times.filter((ms) => ms > 50).length,
  };
}

// Chromium can end EventTiming at a fallback time. Require actual renderer feedback,
// both event records, and a paint of the CodeMirror scroller after the glyph mutation.
function measurement(trace: Trace[], index: number) {
  const author = trace.find((e) => e.name === 'author-' + index);
  if (!author) return 'missingInput';
  const same = trace.filter((e) => e.pid === author.pid && e.tid === author.tid);
  const next = same.find((e) => e.name === 'author-' + (index + 1))?.ts ?? Infinity;
  const times = same.filter((e) => e.name === 'EventTiming' && e.ph === 'b');
  const before = times.find((e) => {
    const data = e.args.data;
    return (
      data?.type === 'beforeinput' &&
      e.ts <= author.ts &&
      author.ts <= e.ts + 1000 * (data.processingEnd - data.timeStamp) + 1
    );
  });
  if (!before) return 'missingTiming';
  const data = before.args.data!;
  const end = Math.round(before.ts + data.duration * 1000);
  const events = same.filter((e) => before.ts <= e.ts && e.ts <= end);
  const input = events.find(
    (e) =>
      e.name === 'EventTiming' &&
      e.ph === 'b' &&
      e.args.data?.type === 'input' &&
      e.args.data.frame === data.frame,
  );
  if (!input) return 'missingInputTiming';
  if (!(end < next)) return 'overlap';
  for (const event of [before, input]) {
    const info = event.args.data!;
    const start = event.ts + 1000 * (info.processingStart - info.timeStamp);
    const type = event === before ? 'BEFORE_INPUT_EVENT' : 'INPUT_EVENT';
    const processing = events.find(
      (e) =>
        e.name === 'EventProcessing' &&
        e.ph === 'b' &&
        e.args.event_timing?.type === type &&
        Math.abs(e.ts - start) <= 1,
    );
    if (!processing) return 'missingProcessing';
    if (processing.args.fallback_reason !== 'None') return 'fallback';
    if (
      !events.some((e) => e.name === 'EventTiming' && e.ph === 'e' && e.id === event.id && e.ts === end)
    )
      return 'missingEnd';
  }
  if (
    !events.some((e) => e.name === 'EventPresentation' && e.ts === end) ||
    events.some((e) => e.name === 'EventFallbackTime')
  )
    return 'missingPresentation';
  const glyph = events.find((e) => e.name === 'glyph-' + index);
  const commit = before.ts + 1000 * (data.commitFinishTime - data.timeStamp);
  if (!glyph || glyph.ts < author.ts) return 'missingVisibleGlyph';
  if (!(glyph.ts <= commit && commit <= end)) return 'noGlyphBeforeCommit';
  const paint = events.find(
    (e) =>
      e.name === 'Paint' &&
      e.ts >= glyph.ts &&
      e.ts + (e.dur ?? 0) <= commit + 1 &&
      e.args.data?.nodeName?.includes('cm-scroller') &&
      e.args.data.frame === data.frame,
  );
  if (!paint) return 'noEditorPaint';
  return {
    toGlyph: (glyph.ts - before.ts) / 1000,
    toPaint: (paint.ts - before.ts) / 1000,
    toCommit: (commit - before.ts) / 1000,
    afterCommit: (end - commit) / 1000,
    toPresentation: (end - before.ts) / 1000,
  };
}

for (const size of [3000, 200000]) {
  test(`split presentation ${size}`, async ({}, info) => {
    test.skip(!enabled, 'Requires FW_E2E_PRESENTATION=1 and FW_E2E_SHOW_WINDOW=1.');
    test.setTimeout(100_000);
    const root = info.outputPath('app');
    const book = join(root, 'library', 'atlas');
    const chapters = join(book, 'chapters');
    const prefix = '测量';
    let seed = 20261217;
    const chars = '山川湖海风雨晴雪晨昏昼夜日月星光天地人间';
    const text = Array.from({ length: size }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return chars[(seed >>> 16) % chars.length];
    })
      .join('')
      .match(/.{1,160}/gu)!
      .join('\n\n');
    await mkdir(chapters, { recursive: true });
    await writeFile(join(book, 'book.md'), `---\ntitle: ${title}\n---\n简介`);
    await writeFile(join(book, 'outline.md'), '大纲');
    await writeFile(
      join(chapters, '1.md'),
      '---\ntitle: 测试正文\norder: 1\n---\n' + prefix + '\n\n' + text,
    );
    const app = await electron.launch({
      args: ['.'],
      env: {
        ...process.env,
        FW_TEST_ROOT: root,
        FW_E2E: '1',
        FW_E2E_SHOW_WINDOW: '1',
        FW_E2E_UNTHROTTLED: '0',
      },
    });
    try {
      const page = await firstWindowInChinese(app);
      const win = await app.browserWindow(page);
      await win.evaluate((window) => window.setSize(1430, 870));
      await expect
        .poll(() => win.evaluate((window) => window.isVisible() && !window.isMinimized()))
        .toBe(true);
      expect(
        await app.evaluate(({ app }) => app.commandLine.hasSwitch('disable-frame-rate-limit')),
      ).toBe(false);
      await manualSaves(page);
      await page.getByRole('button', { name: title, exact: true }).click();
      await page.getByRole('button', { name: '测试正文', exact: true }).click();
      const body = page.getByLabel('Markdown 编辑器', { exact: true });
      const preview = page.getByRole('region', { name: 'Markdown 预览', exact: true });
      await expect(preview).toContainText(text.slice(-30));
      await body.press('Control+Home');
      await body.press('End');
      const first = body.locator('.cm-line').first();
      await expect(first).toHaveText(prefix);
      await expect(first).toBeInViewport({ ratio: 1 });
      const rendered = preview.locator('p').first();
      await expect(rendered).toHaveText(prefix);
      const viewport = await body.evaluate(
        async (node, { prefix, glyphs, loadFonts }) => {
          if (loadFonts) await document.fonts.load('400 15px "Noto Sans SC Variable"', glyphs);
          await document.fonts.ready;
          let i = -1;
          let marked = -1;
          document.fonts.addEventListener('loading', () => performance.mark('fontStart-' + i));
          document.fonts.addEventListener('loadingdone', () => performance.mark('fontDone-' + i));
          node.addEventListener('beforeinput', () => performance.mark('author-' + ++i), true);
          new MutationObserver(() => {
            if (
              i > marked &&
              document.visibilityState === 'visible' &&
              node.querySelector('.cm-line')?.textContent === prefix + glyphs.slice(0, i + 1)
            ) {
              marked = i;
              performance.mark('glyph-' + i);
            }
          }).observe(node, { childList: true, subtree: true, characterData: true });
          return [innerWidth, innerHeight, devicePixelRatio];
        },
        { prefix, glyphs, loadFonts },
      );
      const session = await page.context().newCDPSession(page);
      const trace: Trace[] = [];
      session.on('Tracing.dataCollected', ({ value }) => {
        for (const e of value) {
          if (
            typeof e.name === 'string' &&
            /^(EventTiming$|EventPresentation$|EventFallbackTime$|author-|glyph-|fontStart-|fontDone-|EventProcessing$|Paint$)/.test(
              e.name,
            )
          )
            trace.push(e as unknown as Trace);
        }
      });
      await session.send('Tracing.start', { categories: 'devtools.timeline,latency,blink.user_timing' });
      for (let i = 0; i < count; i++) {
        await page.keyboard.insertText(glyphs[i]);
        const value = prefix + glyphs.slice(0, i + 1);
        // Do not query layout while the input is awaiting presentation. These frames
        // only separate trials. All measurements come from Chromium's trace clock.
        await page.waitForFunction(
          (expected) => document.querySelector('.markdown-preview p')?.textContent === expected,
          value,
          { timeout: 5000 },
        );
        await page.evaluate(async () => {
          for (let n = 0; n < 3; n++) await new Promise(requestAnimationFrame);
        });
        await expect(first).toHaveText(value);
        await expect(first).toBeInViewport({ ratio: 1 });
      }
      // Drain pending presentation notifications before stopping the trace.
      await page.waitForTimeout(200);
      const done = new Promise<boolean>((resolve) =>
        session.once('Tracing.tracingComplete', ({ dataLossOccurred }) => resolve(dataLossOccurred)),
      );
      await session.send('Tracing.end');
      expect(await done).toBe(false);
      // Check the entire document once, outside the measured interval.
      const matches = await body.evaluate(
        (node, expected) => {
          const { view } = (
            node as HTMLElement & {
              cmTile: { root: { view: { state: { doc: { toString(): string } } } } };
            }
          ).cmTile.root;
          return view.state.doc.toString() === expected;
        },
        prefix + glyphs + '\n\n' + text,
      );
      expect(matches).toBe(true);
      const samples = Array.from({ length: count }, (_, i) => measurement(trace, i));
      const valid = samples.filter((x) => typeof x !== 'string');
      const rejected = samples.filter((x) => typeof x === 'string');
      const summary = {
        size,
        varied,
        loadFonts,
        viewport,
        total: count,
        valid: valid.length,
        rejected,
        slowInputs: samples.flatMap((s, i) =>
          typeof s !== 'string' && s.toPresentation > 50 ? [i] : [],
        ),
        fontEvents: trace.filter((e) => /^font(Start|Done)-/.test(e.name)).map((e) => e.name),
      };
      if (valid.length < 30) console.log('Insufficient samples', JSON.stringify(summary));
      expect(valid.length).toBeGreaterThanOrEqual(30);
      console.log(
        'beforeinput to Chromium presentation (ms)',
        JSON.stringify({
          ...summary,
          toGlyph: percentiles(valid.map((v) => v.toGlyph)),
          toPaint: percentiles(valid.map((v) => v.toPaint)),
          toCommit: percentiles(valid.map((v) => v.toCommit)),
          afterCommit: percentiles(valid.map((v) => v.afterCommit)),
          toPresentation: percentiles(valid.map((v) => v.toPresentation)),
        }),
      );
    } finally {
      await app.close();
    }
  });
}
