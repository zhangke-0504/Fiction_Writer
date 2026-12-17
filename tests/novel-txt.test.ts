import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTxt, parseTxt, encodeTxt, fileInfo } from '../electron/novel-txt.js';
import { maxDocBytes } from '../electron/documents.js';
const parse = (s: string) => parseTxt(decodeTxt(Buffer.from(s)), 'Test.txt');

test('strict encodings, BOMs, cross-chunk characters and invalid data', () => {
  const text = 'a'.repeat(131071) + '🚪\r\nx\ry\n�';
  for (const bytes of [
    Buffer.from(text),
    Buffer.from('\ufeff' + text),
    Buffer.from('\ufeff' + text, 'utf16le'),
    Buffer.from('\ufeff' + text, 'utf16le').swap16(),
  ])
    assert.equal(decodeTxt(bytes), text.replace(/\r\n?/g, '\n'));
  const stray = '甲'.repeat(2000) + '\x11';
  assert.equal(decodeTxt(Buffer.from(stray)), stray);
  assert.throws(() => decodeTxt(Buffer.from('\x01\x02\x03abc')));
  assert.equal(decodeTxt(Buffer.from('d6d0cec4', 'hex')), '中文');
  assert.equal(decodeTxt(Buffer.from('9439fc36', 'hex')), '😀');
  for (const bytes of [
    Buffer.from('efbbbf80', 'hex'),
    Buffer.from('fffe61', 'hex'),
    Buffer.from(' \n'),
    Buffer.from('a\0b'),
  ])
    assert.throws(() => decodeTxt(bytes));
});
test('metadata has conservative fallbacks, detached intro, literal whitespace', () => {
  assert.deepEqual(fileInfo('长夜-作者：甲.txt'), { title: '长夜', author: '甲' });
  assert.deepEqual(fileInfo('山_小乙.txt'), { title: '山', author: '小乙' });
  assert.equal(fileInfo('我的_第2版_校稿.txt').title, '我的_第2版_校稿');
  const book = parse('书名：长夜\n作者: 乙\n未标注的前文。\n第一章\n你好。\n第二章\n晚安');
  assert.equal(book.author, '乙');
  assert.equal(book.title, '长夜');
  assert.deepEqual(
    book.chapters.map((c) => c.title),
    ['前文', '第一章', '第二章'],
  );
  assert.equal(book.chapters.at(-1)?.body, '晚安');
  assert.equal(parse('    一段\n\n    二段').chapters[0].body, '　　一段\n\n　　二段');
  assert.equal(parse('plain\n    code\nend').chapters[0].body, 'plain\n    code\nend');
});
test('prefer repeated separators over accidental prose numbers and preserve empty volume', () => {
  const titles = ['第一卷 山', '第一卷 山 第一章', '073', '135归途', '随笔！', '073'];
  const input = titles
    .map((c, i) => '------------\n\n' + c + '\n\n' + (i ? '    text\n第一百章' : ''))
    .join('\n');
  const b = parse(input);
  assert.deepEqual(
    b.chapters.map((c) => c.title),
    titles,
  );
  assert.equal(b.chapters[0].body, '');
  assert.deepEqual(parse('=====\n\n这是第一段。\n=====\n\n接着是第二段。').chapters, [
    { title: '正文 001', body: '这是第一段。' },
    { title: '正文 002', body: '接着是第二段。' },
  ]);
});
test('headings without separators, lists and negative matches', () => {
  const titles = [
    '序章',
    '第两百零九章',
    '第０３回',
    '001 雨夜',
    '073',
    '135归途',
    'Chapter 1',
    '番外一',
  ];
  assert.deepEqual(
    parse(titles.map((c) => c + '\n\n正文。').join('\n\n')).chapters.map((c) => c.title),
    titles,
  );
  const s = '第一章讲述的是故事\n2022年\n1. A\n2. B\n----\n最后一句';
  assert.deepEqual(parse(s).chapters, [{ title: '正文', body: s }]);
});
test('automatic splitting is deterministic, complete and byte bounded', () => {
  assert.equal(parse('山'.repeat(20000)).chapters.length, 1);
  const s = '树'.repeat(9688) + '\n\n' + '江'.repeat(10313);
  const parts = parse(s).chapters;
  assert.equal(parts[0].body, '树'.repeat(9688) + '\n\n');
  assert.deepEqual(parse(s).chapters, parts);
  const long = '🚪'.repeat(1000000);
  for (const prefix of ['', '第一章\n']) {
    const b = parse(prefix + long);
    assert.ok(b.automatic);
    assert.equal(b.chapters.map((c) => c.body).join(''), long);
    assert.ok(
      b.chapters.every((c) => c.body.isWellFormed() && Buffer.byteLength(c.body) <= maxDocBytes),
    );
    assert.equal(b.chapters[0].title, prefix ? '第一章' : '正文 001');
  }
  assert.equal(parse('第一章\n' + '春'.repeat(30000)).chapters.length, 1);
});
test('Writer round trip, markdown, collisions, zero and empty chapters', () => {
  const title = 'a\\n\nb';
  const all = [
    { title: 'x', body: '\n    **literal**\n\n------------\n\n第一章\n\nlast\n\n' },
    { title: 'x', body: '' },
    { title: 'a\nb', body: '  ' },
    { title: '尾声', body: '' },
  ];
  for (const chapters of [[], all]) {
    const txt = [...encodeTxt(title, chapters)].join('');
    assert.doesNotMatch(txt, /(?<!\r)\n/);
    const result = parse(txt);
    assert.equal(result.title, title);
    assert.deepEqual(result.chapters, chapters);
  }
});

test('short numbered chapters can lack padding; empty metadata does not eat the next paragraph', () => {
  const book = parse('001 开端\n甲\n002归来\n乙');
  assert.deepEqual(book.chapters, [
    { title: '001 开端', body: '甲' },
    { title: '002归来', body: '乙' },
  ]);
  assert.equal(parse('作者：\n这一句不是作者。').chapters[0].body, '作者：\n这一句不是作者。');
  assert.equal(fileInfo('.txt').title, '未命名小说');
  const body = '2021 旧事\n\n一段话。\n\n2022 旧事\n\n另一段。';
  assert.deepEqual(parse(body).chapters, [{ title: '正文', body }]);
});

test('oversize named prose prefers a nearby paragraph and keeps the next real heading', () => {
  const first = '字'.repeat(620000) + '\n\n';
  const rest = '文'.repeat(65000);
  const chapters = parse('第一章\n' + first + rest + '\n第三章\n最后').chapters;
  assert.deepEqual(
    chapters.map((c) => c.title),
    ['第一章', '第一章（续 1）', '第三章'],
  );
  assert.equal(chapters[0].body.length, first.length);
  assert.equal(chapters[1].body.length, rest.length);
});
