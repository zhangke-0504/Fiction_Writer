import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Keep the generator independent of both versions' Markdown serializers.
export const seed = 20261229;
export const book = 'harbor';
export const session = '00000000-0000-4000-8000-000020261229';
export const chapter = (n: number) => ({ type: 'chapter' as const, id: `ch-${n}` });
export const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const sizes = [
  [100, 5000],
  [1000, 1000],
  [1000, 5000],
] as const;
export const phases = ['first', 'repeat', 'changed', 'evictBodies', 'discard'] as const;
export const queries = ['银簪', '潮汐'];
export const prompt = '把第一章第二段的铜铃改成银铃。其他文字保持不变。';
export const prose = (i: number) => `岸边的灯又亮了。船工在第${i}道闸前停船。`;
export const opening = '夜潮靠岸。\n\n铜铃响了。\n\n' + '船帆拂过灯影。'.repeat(320);
export const paths = {
  direct: ['patch'],
  investigate: ['read', 'search', 'neighbors', 'reread', 'expand', 'patch'],
  recover: ['normal', 'reopen', 'resume', 'rewrite', 'external'],
};
export const matrix = {
  B1: [
    'summary, search',
    'first → repeat → one edit → body eviction → discard',
    'catalog, diagnostics, ranges, cursor',
  ],
  B2: [
    'recall, snapshot',
    'same phases; move timeline and edit sources',
    'rank, provenance, disclosure, sidecar',
  ],
  B3: [
    'choices, chapters, window, assembly',
    'fixed replies; reread, delegate, cross round 200',
    'tools, handoffs, receipts, text',
  ],
  B4: [
    'recovery',
    'chapter 36 afterReplace before receipt; restart',
    'no unintended dispatch or replacement',
  ],
  B5: [
    'Playwright (explicit)',
    'source/split, review, load, visibility',
    'editing, preview, memory and traffic',
  ],
  B6: [
    'distribution (explicit)',
    'package, clean install and upgrade separately',
    'payload, identity, retained data',
  ],
};
export const policy = {
  unit: 'one case per fresh process and fixture; no OS cache flush',
  warmup: 'only preceding steps within the same case',
  screen: 3,
  measure: 30,
  noise:
    'freeze same-machine max absolute paired A/A delta per metric before A/B; no claim below noise or without calibration',
};
export function chapterFile(n: number, body: string, order = n) {
  return `---\ntitle: 第${n}章\norder: ${order}\nid: ${chapter(n).id}\n---\n${body}`;
}
export function passage(n: number, units: number) {
  const block =
    '潮汐来过。' + '云层散开。'.repeat(62) + (n % 4 ? '银簪失踪。' : '灯光熄灭。') + '\r\n\r\n';
  return block.repeat(Math.ceil(units / block.length)).slice(0, units);
}
export async function seedBook(
  library: string,
  n: number,
  content: (index: number) => string,
  id = book,
) {
  const root = join(library, id);
  for (const folder of ['chapters', 'subjects', 'foreshadowing'])
    await mkdir(join(root, folder), { recursive: true });
  const digest = createHash('sha256');
  async function put(name: string, bytes: string) {
    digest.update(name).update('\0').update(bytes).update('\0');
    await writeFile(join(root, name), bytes);
  }
  await put('book.md', `---\ntitle: 港口\nid: ${id}\n---\n海港故事。`);
  await put('outline.md', '');
  for (let i = 1; i <= n; i++) await put(`chapters/${chapter(i).id}.md`, chapterFile(i, content(i)));
  return digest.digest('hex');
}
