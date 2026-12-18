import type { Locator, Page } from '@playwright/test';

export function contrast(a: number[], b: number[]) {
  const luminance = (rgb: number[]) =>
    rgb.slice(0, 3).reduce((sum, channel, i) => {
      const srgb = channel / 255;
      const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][i];
    }, 0);
  const values = [luminance(a), luminance(b)];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

type Point = { offset: number; x: number; y: number; caretX: number };

// Sample spaces rather than glyphs, including text split by nested editor decorations.
export function spaceRows(line: Locator) {
  return line.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const rows = new Map<number, Point[]>();
    let offset = 0;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (text.parentElement?.closest('[aria-hidden=true]')) continue;
      for (const match of text.textContent!.matchAll(/ /g)) {
        range.setStart(text, match.index);
        range.setEnd(text, match.index + 1);
        const box = range.getBoundingClientRect();
        if (box.width < 2) continue;
        const row = rows.get(box.top) ?? [];
        row.push({
          offset: offset + match.index,
          x: Math.floor(box.left + box.width / 2),
          y: Math.floor(box.top + box.height / 2),
          caretX: box.left + 0.5,
        });
        rows.set(box.top, row);
      }
      offset += text.textContent!.length;
    }
    return [...rows.values()];
  });
}

export async function dragSelection(page: Page, start: Point, end: Point) {
  await page.mouse.move(start.caretX, start.y);
  await page.mouse.down();
  await page.mouse.move(end.caretX, end.y, { steps: 3 });
  await page.mouse.up();
}

export async function sampleBackgrounds(page: Page, samples: Point[], path?: string) {
  const png = (await page.screenshot({ scale: 'css', path })).toString('base64');
  return page.evaluate(
    async ({ png, samples }) => {
      const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      return samples.map(({ x, y }) => Array.from(ctx.getImageData(x, y, 1, 1).data));
    },
    { png, samples },
  );
}
