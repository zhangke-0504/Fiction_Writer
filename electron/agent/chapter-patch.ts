import { parser } from '@lezer/markdown';
import { DiagnosticFailure } from '../diagnostics/trace.js';

export const patchEntryLimit = 3;
export const patchFragmentLimit = 600;
const patchTotalLimit = 1200;

export type ProseEdit = { quote: string; replacement: string; part?: string };
export type ParagraphGapEdit = {
  paragraphGap: { leftQuote: string; rightQuote: string; blankLines: 1 };
  part?: string;
};
type ParagraphGapLineBreaks = { beforeLf: number; afterLf: number };
export type PatchEvidence = { chapterId: string; revision: string; quote: string };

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

/** Validate every range against one unmodified snapshot before composing the new body. */
export function patchBody(body: string, edits: readonly ProseEdit[]) {
  const oldLength = edits.reduce((sum, edit) => sum + edit.quote.length, 0);
  const newLength = edits.reduce((sum, edit) => sum + edit.replacement.length, 0);
  if (
    !edits.length ||
    edits.length > patchEntryLimit ||
    oldLength > patchTotalLimit ||
    newLength > patchTotalLimit ||
    oldLength * 3 > body.trim().length ||
    edits.some(
      ({ quote, replacement }) =>
        !quote.trim() ||
        quote.length > patchFragmentLimit ||
        replacement.length > patchFragmentLimit ||
        quote === replacement ||
        /[\p{Surrogate}]/u.test(quote + ' ' + replacement),
    )
  )
    throw new DiagnosticFailure('patch_scope', '修订须有实际变化，且仅限少量短文；不能用补丁覆盖整章。');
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
