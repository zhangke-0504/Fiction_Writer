import { parser } from '@lezer/markdown';
import { DiagnosticFailure } from '../diagnostics/trace.js';

export const patchFragmentLimit = 600;

export type ProseEdit = { quote: string; replacement: string; part?: string };
export type ParagraphBlockEdit = { from: number; to: number; replacement: string; part?: string };
export type IndexedParagraph = { index: number; start: number; end: number; text: string };
export type ParagraphSpanRef = Pick<IndexedParagraph, 'index' | 'start' | 'end'>;
export type ParagraphGapEdit = {
  paragraphGap: { leftQuote: string; rightQuote: string; blankLines: 1 };
  part?: string;
};
type ParagraphGapLineBreaks = { beforeLf: number; afterLf: number };
export type PatchEvidence = { chapterId: string; revision: string; quote: string };

const paragraphLabelPattern = /(^|\r?\n[ \t]*\r?\n)(?:\[P\d+续?\]\s*)+/gu;

export function stripParagraphPrefix(text: string) {
  return text.replace(paragraphLabelPattern, '$1');
}

/** Parse top-level non-empty blocks separated by blank lines into 1-based indexed paragraphs. */
export function indexChapterParagraphs(body: string): IndexedParagraph[] {
  const blocks: IndexedParagraph[] = [];
  const separator = /\r?\n[ \t]*\r?\n/g;
  let cursor = 0;
  let index = 1;
  for (const match of body.matchAll(separator)) {
    const end = match.index;
    if (end > cursor && body.slice(cursor, end).trim()) {
      blocks.push({ index: index++, start: cursor, end, text: body.slice(cursor, end) });
    }
    cursor = end + match[0].length;
  }
  if (cursor < body.length && body.slice(cursor).trim()) {
    blocks.push({ index: index++, start: cursor, end: body.length, text: body.slice(cursor) });
  }
  return blocks;
}

/** Render a UTF-16 slice `[rangeStart, rangeStart + slice.length)` using full-chapter paragraph spans. */
export function formatNumberedSlice(
  slice: string,
  rangeStart: number,
  spans: readonly ParagraphSpanRef[],
): string {
  if (!slice || !spans.length) return slice;
  const rangeEnd = rangeStart + slice.length;
  let cursor = rangeStart;
  let out = '';
  for (const span of spans) {
    if (span.end <= rangeStart) continue;
    if (span.start >= rangeEnd) break;
    if (span.start > cursor) {
      out += slice.slice(cursor - rangeStart, span.start - rangeStart);
      cursor = span.start;
    }
    const segEnd = Math.min(span.end, rangeEnd);
    const segment = slice.slice(cursor - rangeStart, segEnd - rangeStart);
    out += cursor === span.start ? `[P${span.index}] ${segment}` : `[P${span.index}续] ${segment}`;
    cursor = segEnd;
  }
  if (cursor < rangeEnd) out += slice.slice(cursor - rangeStart);
  return out;
}

/** Render chapter prose with stable `[Pn]` markers for a given UTF-16 slice `[rangeStart, rangeEnd)`. */
export function formatNumberedChapter(body: string, rangeStart = 0, rangeEnd = body.length): string {
  const slice = body.slice(rangeStart, rangeEnd);
  if (!slice) return slice;
  return formatNumberedSlice(slice, rangeStart, indexChapterParagraphs(body));
}

export function exactRange(body: string, quote: string, reason = 'patch_anchor') {
  const start = quote.trim() ? body.indexOf(quote) : -1;
  if (start < 0 || body.indexOf(quote, start + 1) >= 0)
    throw new DiagnosticFailure(reason, '短原文找不到或出现不止一次，请读取当前版本后补充唯一原文。');
  return { start, end: start + quote.length };
}

/** Resolve the original separator without asking the model to reproduce it. */
export function expandParagraphGap(
  body: string,
  { paragraphGap: { leftQuote, rightQuote }, part }: ParagraphGapEdit,
): { edit: ProseEdit; lineBreaks: ParagraphGapLineBreaks } {
  let match: [from: number, to: number] | undefined;
  for (let left = parser.parse(body).topNode.firstChild; left; left = left.nextSibling) {
    const right = left.nextSibling;
    if (left.name !== 'Paragraph' || right?.name !== 'Paragraph') continue;
    // Lezer can include the CR of a CRLF separator in the preceding paragraph.
    const end = body[left.to - 1] === '\r' && body[left.to] === '\n' ? left.to - 1 : left.to;
    const quoteStart = end - leftQuote.length;
    if (
      quoteStart < left.from ||
      right.from + rightQuote.length > right.to ||
      !body.startsWith(leftQuote, quoteStart) ||
      !body.startsWith(rightQuote, right.from)
    )
      continue;
    if (match)
      throw new DiagnosticFailure('patch_anchor', '两侧短文命中多处相邻段落，请补充唯一的段尾或段首。');
    match = [end, right.from];
  }
  if (!match)
    throw new DiagnosticFailure('patch_anchor', '找不到对应的相邻正文段落，请回读原样的段尾和段首。');
  const separator = body.slice(...match);
  if (!/^\n{2,}$/u.test(separator))
    throw new DiagnosticFailure(
      'patch_scope',
      '段间空白收尾只支持连续的 LF，不改含 CR、空格或 Tab 的分隔。',
    );
  return {
    edit: {
      quote: leftQuote + separator + rightQuote,
      replacement: `${leftQuote}\n\n${rightQuote}`,
      part,
    },
    lineBreaks: { beforeLf: separator.length, afterLf: 2 },
  };
}

/** Replace non-overlapping inclusive 1-based paragraph ranges `[from, to]` against one snapshot. */
export function patchBodyByBlocks(body: string, blocks: readonly ParagraphBlockEdit[]): string {
  if (!blocks.length) throw new DiagnosticFailure('patch_scope', '请至少提供一个要修订的段落区间。');
  const paragraphs = indexChapterParagraphs(body);
  if (!paragraphs.length)
    throw new DiagnosticFailure('patch_scope', '当前章节正文为空，无法按段落编号修订。');
  const total = paragraphs.length;
  const normalized = blocks
    .map((block) => {
      const { from, to } = block;
      if (
        !Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) ||
        from < 1 ||
        to < from ||
        to > total
      )
        throw new DiagnosticFailure(
          'patch_anchor',
          `段落区间 [${from}, ${to}] 超出当前章有效范围 [1, ${total}]。`,
        );
      if (typeof block.replacement !== 'string' || /[\p{Surrogate}]/u.test(block.replacement))
        throw new DiagnosticFailure('patch_scope', '替换正文包含无效字符。');
      const cleaned = stripParagraphPrefix(block.replacement);
      return { from, to, replacement: cleaned };
    })
    .sort((a, b) => a.from - b.from);

  for (let i = 1; i < normalized.length; i++) {
    if (normalized[i].from <= normalized[i - 1].to)
      throw new DiagnosticFailure('patch_anchor', '同批段落区间存在重叠，未提交。');
  }

  let cursor = 0;
  let result = '';
  for (const { from, to, replacement } of normalized) {
    let start = paragraphs[from - 1].start;
    let end = paragraphs[to - 1].end;
    if (!replacement.trim()) {
      // Deleting paragraphs: absorb one adjacent separator so we don't leave double blank lines.
      const trailing = body.slice(end).match(/^\r?\n[ \t]*\r?\n/);
      if (trailing) {
        end += trailing[0].length;
      } else if (start > cursor) {
        const leading = body.slice(cursor, start).match(/\r?\n[ \t]*\r?\n$/);
        if (leading) start -= leading[0].length;
      }
      result += body.slice(cursor, start);
      cursor = end;
      continue;
    }
    result += body.slice(cursor, start) + replacement;
    cursor = end;
  }
  result += body.slice(cursor);
  if (!result.trim()) throw new DiagnosticFailure('patch_scope', '修订不能清空整章正文。');
  if (result === body) throw new DiagnosticFailure('patch_scope', '修订未产生实际正文变化。');
  return result;
}

/** Validate every range against one unmodified snapshot before composing the new body. */
export function patchBody(body: string, edits: readonly ProseEdit[]) {
  if (
    !edits.length ||
    edits.some(
      ({ quote, replacement }) =>
        !quote.trim() || quote === replacement || /[\p{Surrogate}]/u.test(quote + ' ' + replacement),
    )
  )
    throw new DiagnosticFailure('patch_scope', '修订须有实际变化，且旧文不能为空。');
  const ranges = edits
    .map((edit) => ({ ...edit, ...exactRange(body, edit.quote) }))
    .sort((a, b) => a.start - b.start);
  let cursor = 0,
    result = '';
  for (const { start, end, replacement } of ranges) {
    if (start < cursor) throw new DiagnosticFailure('patch_anchor', '同批旧文范围交叠，未提交。');
    result += body.slice(cursor, start) + replacement;
    cursor = end;
  }
  result += body.slice(cursor);
  if (result === body || !result.trim())
    throw new DiagnosticFailure('patch_scope', '修订不能清空正文或提交无实际变化的版本。');
  return result;
}
