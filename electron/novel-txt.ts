import { basename } from 'node:path';
import { TransferError } from './transfer-path.js';
import { maxDocBytes } from './documents.js';

export interface TxtChapter {
  title: string;
  body: string;
}
export interface TxtBook {
  title: string;
  author?: string;
  chapters: TxtChapter[];
  automatic: boolean;
}

export function decodeTxt(bytes: Uint8Array) {
  const bom =
    bytes[0] === 255 && bytes[1] === 254
      ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255
        ? 'utf-16be'
        : bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191
          ? 'utf-8'
          : undefined;
  for (const encoding of bom ? [bom] : ['utf-8', 'gb18030']) {
    const pieces: string[] = [];
    try {
      const decoder = new TextDecoder(encoding, { fatal: true });
      for (let i = 0; i < bytes.length; i += 131072)
        pieces.push(decoder.decode(bytes.subarray(i, i + 131072), { stream: true }));
      pieces.push(decoder.decode());
    } catch {
      continue;
    }
    const text = pieces.join('').replace(/\r\n?/g, '\n');
    if (text.includes('\0')) throw new TransferError('encoding');
    // A few stray control characters occur even in otherwise valid UTF-8 novels.
    let controls = 0;
    for (const _ of text.matchAll(/[\x01-\x08\x0b\x0e-\x1f]/g)) {
      if (++controls * 1000 > text.length) throw new TransferError('encoding');
    }
    if (!text.trim()) throw new TransferError('empty');
    return text;
  }
  throw new TransferError('encoding');
}
export function fileInfo(file: string) {
  const name = basename(file)
    .replace(/\.txt$/i, '')
    .trim();
  const parts =
    /^(.+?)\s*[-—]\s*作者[：:]\s*(.+)$/.exec(name) ?? /^([^_]+)_([\p{Script=Han}]{1,12})$/u.exec(name);
  return { title: parts?.[1].trim() || name || '未命名小说', author: parts?.[2].trim() };
}

// Only title lines are escaped. A separator absent from every source line leaves prose literal.
const encodeTitle = (text: string) =>
  text.replaceAll('\\', '\\\\').replaceAll('\r', '\\r').replaceAll('\n', '\\n');
const decodeTitle = (text: string) =>
  text.replace(/\\([\\rn])/g, (_, c) => (c === 'r' ? '\r' : c === 'n' ? '\n' : '\\'));
export function* encodeTxt(title: string, chapters: readonly TxtChapter[]) {
  const taken = new Set<number>();
  for (const chapter of chapters) {
    for (const m of chapter.body.matchAll(/^-{12,}$/gm)) taken.add(m[0].length);
    if (/^-+$/.test(chapter.title)) taken.add(chapter.title.length);
  }
  let size = 12;
  while (taken.has(size)) size++;
  const divider = '\r\n\r\n' + '-'.repeat(size) + '\r\n\r\n';
  yield '《' + encodeTitle(title) + '》';
  for (const chapter of chapters)
    yield divider + encodeTitle(chapter.title) + '\r\n\r\n' + chapter.body.replace(/\r\n?|\n/g, '\r\n');
}
function writerBook(text: string): TxtBook | undefined {
  const header = /^《([^\n]+)》(?:\n\n(-{12,})\n\n|$)/.exec(text);
  if (!header) return;
  const title = decodeTitle(header[1]);
  if (!title.trim() || title.length > 500) return;
  const chapters: TxtChapter[] = [];
  if (header[2]) {
    const sections = text.slice(header[0].length).split('\n\n' + header[2] + '\n\n');
    for (const section of sections) {
      const end = section.indexOf('\n');
      if (end < 1 || section[end + 1] !== '\n') return;
      const name = decodeTitle(section.slice(0, end)),
        body = section.slice(end + 2);
      if (!name.trim() || name.length > 500 || Buffer.byteLength(body) > maxDocBytes) return;
      chapters.push({ title: name, body });
    }
  }
  return { title, chapters, automatic: false };
}

// Each split slices a single source interval, including all whitespace up to the next interval.
function partition(text: string, natural: boolean) {
  if ((!natural || text.length <= 20000) && Buffer.byteLength(text) <= maxDocBytes) return [text];
  let visible = 0;
  for (const char of text) if (!/\s/u.test(char)) visible++;
  const parts: string[] = [];
  const split = natural && visible > 20000;
  let from = 0;
  while (from < text.length) {
    const goal =
      split && visible > 12000
        ? Math.round(visible / Math.max(2, Math.round(visible / 10000)))
        : Infinity;
    let pos = from,
      chars = 0,
      bytes = 0,
      best = from,
      bestCount = 0,
      rank = 0;
    for (; pos < text.length;) {
      const cp = text.codePointAt(pos)!;
      const char = String.fromCodePoint(cp);
      bytes += Buffer.byteLength(char);
      if (bytes > maxDocBytes) break;
      pos += char.length;
      if (!/\s/u.test(char)) chars++;
      // Named chapters split only at the byte limit. Prefer a nearby natural break there, too.
      const nearLimit = goal === Infinity && bytes >= maxDocBytes * 0.9;
      if (nearLimit || (chars >= 8000 && goal !== Infinity)) {
        const score =
          char === '\n'
            ? text[pos - 2] === '\n'
              ? 5
              : 4
            : /[。！？!?…]/.test(char)
              ? 3
              : /[；，;,]/.test(char)
                ? 2
                : 1;
        if (
          score > rank ||
          (score === rank && (nearLimit || Math.abs(chars - goal) < Math.abs(bestCount - goal)))
        ) {
          best = pos;
          bestCount = chars;
          rank = score;
        }
        if (goal !== Infinity && chars >= 12000) break;
      }
    }
    if (best > from && pos < text.length) {
      pos = best;
      chars = bestCount;
    }
    parts.push(text.slice(from, pos));
    visible -= chars;
    from = pos;
  }
  return parts;
}

interface Boundary {
  start: number;
  body: number;
  title?: string;
}
function separated(text: string): Boundary[] | undefined {
  const groups = new Map<string, number[]>();
  for (const m of text.matchAll(/^(?:-{4,}|={4,})[ \t]*$/gm)) {
    const key = m[0].trimEnd();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m.index);
  }
  const group = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (!group || group[1].length < 2) return;
  const offsets = group[1];
  const blocks = offsets.map((start, i) => {
    const end = offsets[i + 1] ?? text.length;
    const after = text.indexOf('\n', start);
    let body = after < 0 ? end : after + 1;
    if (text[body] === '\n') body++;
    const sample = text.slice(body, Math.min(end, body + 505));
    const candidate = /^([^\s\n][^\n]{0,499})\n\n/.exec(sample);
    const title = candidate?.[1].trim();
    return { start, body, candidate, title };
  });
  // A single scene break is not evidence of a chapter. Accept short headings only
  // when their position repeats and their shape is distinct from the surrounding prose.
  const titled = blocks.filter(
    (b) => b.title && b.title.length <= 80 && !/[。！？!?；，]$/.test(b.title),
  );
  const stable = titled.length >= blocks.length * 0.65;
  if (!stable && text.slice(0, offsets[0]).trim() && offsets.length < 3) return;
  return blocks.map(({ start, body, candidate, title }) => {
    if (stable && title && candidate && (title.length <= 80 || headingKind(title)))
      return { start, body: body + candidate[0].length, title };
    return { start, body };
  });
}
function headingKind(line: string) {
  if (!line || line.length > 100 || /[。；，]$/.test(line)) return;
  const normal = line.normalize('NFKC');
  if (
    /^(?:第[零〇一二三四五六七八九十百千万两\d]+[卷章回节](?!讲述|写的|里的|中的|提到|说的)|chapter\s+\d+\b)/i.test(
      normal,
    )
  )
    return 'chapter';
  if (
    /^(?:序[章幕言]?|楔子|前言|尾声|番外|后记|终章|完本感言)(?:$|[\s：:一二三四五六七八九十\d])/.test(
      normal,
    )
  )
    return 'extra';
  if (/^(?:\d{1,5}(?![\d年月日])|[一二三四五六七八九十百]+、)/.test(normal)) return 'numeric';
}
function headings(text: string): Boundary[] {
  const found: (Boundary & { kind: string })[] = [];
  for (let start = 0; start < text.length;) {
    const at = text.indexOf('\n', start),
      end = at < 0 ? text.length : at;
    if (end - start <= 120) {
      const title = text.slice(start, end).trim(),
        kind = headingKind(title);
      if (kind) found.push({ start, body: end + (at < 0 ? 0 : 1), title, kind });
    }
    start = end + 1;
  }
  const numeric = found.filter((b) => b.kind === 'numeric');
  const supported = numeric.filter((b, i) => {
    const prose = text.slice(b.body, numeric[i + 1]?.start).trim();
    return (
      prose.length > 0 &&
      (b.start === 0 ||
        text[b.start - 2] === '\n' ||
        text[b.body] === '\n' ||
        prose.length >= 30 ||
        /^\d{3,}/.test(b.title!))
    );
  }).length;
  return found.filter(
    (b) =>
      b.kind !== 'numeric' ||
      (supported >= 2 &&
        supported >= numeric.length * 0.6 &&
        !/^(?:19|20)\d{2}(?:\s|$)/.test(b.title!) &&
        !/^\d+[.)、]\s+/.test(b.title!)),
  );
}

export function parseTxt(decoded: string, file: string): TxtBook {
  const writer = writerBook(decoded);
  if (writer) return writer;
  const book: TxtBook = { ...fileInfo(file), chapters: [], automatic: false };
  let text = decoded;
  for (let i = 0; i < 2; i++) {
    const m =
      /^\s*(?:(书名|作品名|作者)[：:][ \t　]*([^\n]{1,500})|《([^\n]{1,500})》)[ \t]*(?:\n|$)/.exec(
        text,
      );
    if (!m || !(m[2] ?? m[3]).trim()) break;
    if (m[1] === '作者') book.author = m[2].trim();
    else book.title = (m[2] ?? m[3]).trim();
    text = text.slice(m[0].length);
  }
  if (!text.trim()) throw new TransferError('empty');
  const bounds = separated(text) ?? headings(text);
  let indented = 0,
    lines = 0;
  for (const line of text.matchAll(/^[ \t　]*\S/gm)) {
    lines++;
    if (/^ {4}\S/.test(line[0])) indented++;
  }
  const proseIndent = indented >= 2 && indented >= lines * 0.8 && !/^(?:\x60{3}|~~~)/m.test(text);
  function add(name: string | undefined, source: string, natural = false) {
    const body = proseIndent ? source.replace(/^ {4}(?=\S)/gm, '　　') : source;
    const pieces = partition(body, natural);
    if (pieces.reduce((n, piece) => n + piece.length, 0) !== body.length)
      throw new TransferError('invalid');
    if (!name || pieces.length > 1) book.automatic = true;
    pieces.forEach((part, index) => {
      const suffix = '（续 ' + index + '）';
      const title = !name
        ? natural && pieces.length === 1
          ? '正文'
          : '正文 ' + String(book.chapters.length + 1).padStart(3, '0')
        : !index
          ? name
          : name.slice(0, 500 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
      book.chapters.push({ title, body: part });
    });
  }
  if (!bounds.length) add(undefined, text, true);
  else {
    const intro = text.slice(0, bounds[0].start);
    if (intro.trim()) add('前文', intro);
    bounds.forEach(({ title, body }, i) => {
      const end = bounds[i + 1]?.start ?? text.length;
      if (body < bounds[i].start || body > end) throw new TransferError('invalid');
      // Consume only the structural newline before the next boundary, never trim the prose.
      add(
        title,
        text.slice(body, end < text.length && end > body && text[end - 1] === '\n' ? end - 1 : end),
      );
    });
  }
  return book;
}
