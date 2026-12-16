import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  expandParagraphGap,
  formatNumberedChapter,
  indexChapterParagraphs,
  patchBody,
  patchBodyByBlocks,
  type ParagraphGapEdit,
  type ProseEdit,
} from '../electron/agent/chapter-patch.js';

const padding = '这是保留的段落。'.repeat(30);
const raw = '保留开场。\r\n\r\n坏日期是星期三，预留短句。\r\n\r\n保留结尾。' + padding;

test('indexes top-level paragraphs and preserves consistent numbering across slice ranges', () => {
  const text = '第一段开场。\n\n第二段交锋。\n\n第三段转折。\n\n第四段收尾。';
  const paragraphs = indexChapterParagraphs(text);
  assert.deepEqual(
    paragraphs.map(({ index, text }) => [index, text]),
    [
      [1, '第一段开场。'],
      [2, '第二段交锋。'],
      [3, '第三段转折。'],
      [4, '第四段收尾。'],
    ],
  );
  assert.equal(
    formatNumberedChapter(text),
    '[P1] 第一段开场。\n\n[P2] 第二段交锋。\n\n[P3] 第三段转折。\n\n[P4] 第四段收尾。',
  );
  const offset = text.indexOf('第三段');
  assert.equal(
    formatNumberedChapter(text, offset, text.length),
    '[P3] 第三段转折。\n\n[P4] 第四段收尾。',
  );
});

test('patchBodyByBlocks supports multi-block edits, full-chapter replacement, deletion, and prefix stripping', () => {
  const fiveParagraphs = [
    '第一段：瓦坎达防线摇摇欲坠。',
    '第二段：灭霸正准备带着手套撤离。',
    '第三段：雷神一斧劈落。',
    '第四段：手套连同断臂留在了地上。',
    '第五段：灭霸借空间裂缝逃向花园。',
  ].join('\n\n');

  // 1. Multiple non-contiguous blocks exceeding old 3-entry / 1200-char limits, plus multi-paragraph prefix stripping
  const longReplacement = '扩展后的新段落。'.repeat(160); // > 1280 chars
  const multiPatched = patchBodyByBlocks(fiveParagraphs, [
    { from: 1, to: 1, replacement: '[P1] 第一段：瓦坎达战场烟尘弥漫。' },
    { from: 2, to: 3, replacement: `[P2续] ${longReplacement}\n\n[P3] 补充衔接段。` },
    { from: 4, to: 4, replacement: '第四段：无限手套被众人在地球当场截留。' },
    { from: 5, to: 5, replacement: '第五段：赤手的灭霸侥幸逃向花园，众人随即展开追杀。' },
  ]);
  assert.equal(
    multiPatched,
    [
      '第一段：瓦坎达战场烟尘弥漫。',
      longReplacement,
      '补充衔接段。',
      '第四段：无限手套被众人在地球当场截留。',
      '第五段：赤手的灭霸侥幸逃向花园，众人随即展开追杀。',
    ].join('\n\n'),
  );

  // 2. Deleting paragraphs collapses adjacent separator cleanly
  const deletedMiddle = patchBodyByBlocks(fiveParagraphs, [{ from: 2, to: 3, replacement: '' }]);
  assert.equal(
    deletedMiddle,
    [
      '第一段：瓦坎达防线摇摇欲坠。',
      '第四段：手套连同断臂留在了地上。',
      '第五段：灭霸借空间裂缝逃向花园。',
    ].join('\n\n'),
  );

  // 3. Full chapter replacement [1, N] without 1/3 body cap
  const rewritten = patchBodyByBlocks(fiveParagraphs, [
    { from: 1, to: 5, replacement: '整章重写后的新开场。\n\n整章重写后的新收束。' },
  ]);
  assert.equal(rewritten, '整章重写后的新开场。\n\n整章重写后的新收束。');
});

test('patchBodyByBlocks rejects invalid, overlapping, empty-body, or no-op ranges atomically', () => {
  const body = '段落一。\n\n段落二。\n\n段落三。';
  for (const [reason, blocks] of [
    ['patch_scope', []],
    ['patch_anchor', [{ from: 0, to: 1, replacement: '改' }]],
    ['patch_anchor', [{ from: 3, to: 2, replacement: '改' }]],
    ['patch_anchor', [{ from: 1, to: 4, replacement: '改' }]],
    [
      'patch_anchor',
      [
        { from: 1, to: 2, replacement: '甲' },
        { from: 2, to: 3, replacement: '乙' },
      ],
    ],
    ['patch_scope', [{ from: 1, to: 3, replacement: '   ' }]],
    ['patch_scope', [{ from: 2, to: 2, replacement: '段落二。' }]],
  ] as const) {
    assert.throws(() => patchBodyByBlocks(body, blocks), { diagnosticReason: reason });
  }
});

test('composes several exact local replacements against one snapshot, including deletion and large edits', () => {
  assert.equal(
    patchBody(raw, [
      { quote: '，预留短句', replacement: '' },
      { quote: '星期三', replacement: '星期五' },
    ]),
    raw.replace('，预留短句', '').replace('星期三', '星期五'),
  );
  assert.equal(patchBody(raw, [{ quote: raw, replacement: '整章重写' }]), '整章重写');
});

for (const [reason, edits] of [
  ['patch_anchor', [{ quote: '不存在', replacement: '' }]],
  ['patch_anchor', [{ quote: '这是保留的段落', replacement: '不写' }]],
  [
    'patch_anchor',
    [
      { quote: '日期是星期', replacement: '日期是星期' + '五' },
      { quote: '星期三', replacement: '星期五' },
    ],
  ],
  ['patch_scope', [{ quote: '星期三', replacement: '星期三' }]],
  ['patch_scope', [{ quote: '', replacement: '新段落' }]],
] as [string, ProseEdit[]][]) {
  test('rejects ' + reason + ' for ' + edits[0].quote.slice(0, 20), () => {
    assert.throws(() => patchBody(raw, edits), { diagnosticReason: reason });
  });
}

const gapEdit: ParagraphGapEdit = {
  paragraphGap: { leftQuote: '黑暗中等候。', rightQuote: '钟声响起时，', blankLines: 1 },
  part: 'spacing',
};
const left = '他独自留在台阶的黑暗中等候。';
const right = '钟声响起时，他终于放下手上的东西。';
const sixLf = '\n'.repeat(6);
const adjacent = left + sixLf + right;

test('expands only the selected gap into an exact local patch and preserves the remaining bytes', () => {
  const untouched = `\n\n${padding}\r\n\r\n保留 CRLF。${sixLf}这处也有六个 LF，仍保持原样。\n`;
  const original = adjacent + untouched;
  const { edit, lineBreaks } = expandParagraphGap(original, gapEdit);
  const { leftQuote, rightQuote } = gapEdit.paragraphGap;
  assert.deepEqual(edit, {
    quote: leftQuote + sixLf + rightQuote,
    replacement: `${leftQuote}\n\n${rightQuote}`,
    part: 'spacing',
  });
  assert.deepEqual(lineBreaks, { beforeLf: 6, afterLf: 2 });
  assert.equal(patchBody(original, [edit]), `${left}\n\n${right}${untouched}`);
});

for (const [name, body] of [
  ['missing end', `不同的结尾。${sixLf}${right}`],
  ['left quote is not a suffix', `${left}并没有结束。${sixLf}${right}`],
  ['right quote is not a prefix', `${left}${sixLf}不是开头的${right}`],
  ['an intervening block', `${left}\n\n***\n\n${right}`],
  ['one paragraph', `${left}\n${right}`],
  ['a fenced code block', `\`\`\`\n${adjacent}\n\`\`\``],
  ['a nested list', `- ${left}${sixLf}  ${right}`],
  ['repeated pair with different separator lengths', `${adjacent}\n\n${left}\n\n${right}`],
]) {
  test(`rejects an unlocatable or ambiguous paragraph gap: ${name}`, () => {
    assert.throws(() => expandParagraphGap(body, gapEdit), { diagnosticReason: 'patch_anchor' });
  });
}

for (const [name, separator] of [
  ['CRLF', '\r\n'.repeat(6)],
  ['mixed line endings starting with CRLF', '\r\n\n\n'],
  ['mixed line endings ending with CRLF', '\n\n\r\n'],
  ['space-only blank line', '\n \n\n'],
  ['tab-only blank line', '\n\t\n\n'],
]) {
  test(`rejects an unsupported paragraph separator: ${name}`, () => {
    assert.throws(() => expandParagraphGap(left + separator + right, gapEdit), {
      diagnosticReason: 'patch_scope',
    });
  });
}

test('a same-width gap expands to an unchanged edit, not a patch', () => {
  const body = `${left}\n\n${right}\n\n${padding}`;
  const { edit, lineBreaks } = expandParagraphGap(body, gapEdit);
  assert.deepEqual(lineBreaks, { beforeLf: 2, afterLf: 2 });
  assert.equal(edit.quote, edit.replacement);
  assert.throws(() => patchBody(body, [edit]), { diagnosticReason: 'patch_scope' });
});

test('the expanded quote still obeys the ordinary global uniqueness and local size limits', () => {
  const repeatedQuote = `${adjacent}\n\n\`\`\`\n${adjacent}\n\`\`\`\n\n${padding}`;
  const { edit } = expandParagraphGap(repeatedQuote, gapEdit);
  assert.throws(() => patchBody(repeatedQuote, [edit]), { diagnosticReason: 'patch_anchor' });
});
