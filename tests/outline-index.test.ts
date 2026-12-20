import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parser } from '@lezer/markdown';
import type { Manuscript } from '../shared/contracts.js';
import { chapterContext } from '../electron/agent/chapter-context.js';
import { indexOutline } from '../electron/agent/outline-index.js';
import { storyVisibility } from '../electron/agent/story-visibility.js';
import { WorkspaceService } from '../electron/workspace.js';

function chapters(count: number): Manuscript[] {
  return Array.from({ length: count }, (_, index) => ({
    type: 'chapter',
    id: `chapter-${index + 1}`,
    fields: { title: `窗口 ${index + 1}`, order: (index + 1) * 10 },
    revision: 'first',
    body: '',
  }));
}

const chapterHeader = '| 章节 | 标题 | 核心事件 |\n| --- | --- | --- |';
const secret = '## 全书悬念线\n\n- **终极揭秘**：END_SECRET';
const dictionaryHeader =
  '| 名词/事实 | 首现章节 | 读者已知 | 完整真相 | 计划揭示 |\n| --- | --- | --- | --- | --- |';
const dictionary = `## 设定与事实词典\n\n${dictionaryHeader}\n| 车票 | 第2章 | LATE_ENTRY | PRIVATE_TERM | 第8章 |`;

function outline(rows: Manuscript[], marked = false) {
  const plans = rows.map(({ id, fields }, i) => {
    const event = `EVENT_${i + 1}_ONLY ${i === 1 ? '车票' : ''}`;
    return marked
      ? `<!-- chapter:${id} -->\n\n${event}`
      : `| 第${i + 1}章 | ${fields.title} | ${event} |`;
  });
  return [
    '## 章节规划',
    marked ? plans.join('\n\n') : [chapterHeader, ...plans].join('\n'),
    secret,
    dictionary,
  ].join('\n\n');
}

test('ten-chapter books use just the matching plan from marked sections or a plain table', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-outline-index-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: root });
  await workspace.init();
  for (const marked of [false, true]) {
    const { id } = await workspace.createBook({ title: '旧车票', summary: '一张来历不明的旧车票。' });
    const initial = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
    const rows = chapters(10);
    const body = outline(rows, marked);
    const clue = { type: 'clue', id: 'ticket' } as const;
    const saved = await workspace.writeChanges(id, [
      { ...initial, expect: initial.revision, body },
      ...rows.map(({ id, type, fields, body }) => ({ id, type, fields, body, expect: null })),
      {
        ...clue,
        expect: null,
        fields: { title: '车票', setupChapterId: rows[1].id, payoffChapterId: rows[7].id },
        body: 'MIXED_SURFACE_AND_PAYOFF',
      },
    ]);
    assert.equal(saved.error, undefined);
    const before = await workspace.readDocument(id, initial);
    const mixed = await workspace.readDocument(id, clue);
    const first = await workspace.readAll(id);
    const read = (docs: Manuscript[], i: number) =>
      JSON.stringify(
        chapterContext(
          docs,
          docs.find((d) => d.id === rows[i].id)!,
        ).blocks,
      );
    assert.doesNotMatch(read(first.documents, 1), /MIXED_SURFACE_AND_PAYOFF/);
    const staged = await workspace.writeChanges(id, [
      {
        ...mixed,
        expect: mixed.revision,
        body: '## 可见线索\nTICKET_SURFACE\n\n## 回收真相\n揭示事实：TICKET_PAYOFF',
      },
    ]);
    assert.equal(staged.error, undefined);
    const { documents } = await workspace.readAll(id);
    for (const i of [0, 1, 4, 7, 9]) {
      const actual = read(documents, i);
      assert.deepEqual(actual.match(/EVENT_\d+_ONLY/gu), [`EVENT_${i + 1}_ONLY`]);
      assert.doesNotMatch(actual, /END_SECRET|PRIVATE_TERM|LATE_ENTRY/);
      if (i === 1) assert.match(actual, /TICKET_SURFACE/);
      if (i < 7) assert.doesNotMatch(actual, /TICKET_PAYOFF/);
      if (i === 7) assert.match(actual, /TICKET_PAYOFF/);
    }
    assert.deepEqual(await workspace.readDocument(id, initial), before);
  }
});

test('the same saved outline acquires real chapter associations as the catalog is created in batches', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-beat-index-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: root });
  await workspace.init();
  const { id } = await workspace.createBook({ title: '雨季', summary: '一场大雨。' });
  const initial = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
  const body = [
    chapterHeader,
    '| 第1章 <!-- beat:gate --> | 旧名 | 窗外的雨 |',
    '| 第2章 <!-- beat:street --> | 旧名 | 远方的桥 |',
    '| 第3章 <!-- beat:arrival --> | 旧名 | 港口的船 |',
  ].join('\n');
  assert.equal((await workspace.writeDocument(id, { ...initial, body })).error, undefined);
  const before = await workspace.readDocument(id, initial);
  const rows = chapters(3);
  const beats = ['gate', 'street', 'arrival'];
  for (const [i, row] of rows.entries()) {
    const next = {
      type: row.type,
      id: row.id,
      fields: { ...row.fields, beatIds: [beats[i]] },
      body: '',
      expect: null,
    };
    assert.equal((await workspace.writeChanges(id, [next])).error, undefined);
    const { documents } = await workspace.readAll(id);
    const current = documents.find((doc) => doc.id === row.id)!;
    const plans = chapterContext(documents, current).blocks.filter(({ group }) => group === 'outline');
    assert.equal(plans.length, 1);
    const [source] = plans[0].sources!;
    assert.equal(plans[0].planKind, 'beat');
    assert.equal(source.revision, before.revision);
    assert.equal(body.slice(...source.range!), ['窗外的雨', '远方的桥', '港口的船'][i]);
  }
  assert.deepEqual(await workspace.readDocument(id, initial), before);
});

test('a staged glossary distinguishes explicit surfaces from mutable knowledge and hidden truth', () => {
  const rows = chapters(10);
  const body = [
    '## 章节规划',
    '',
    chapterHeader,
    '|第2章|窗口 2|检查车票。|',
    '|第5章|窗口 5|车票透光有缺口。|',
    '|第8章|窗口 8|揭秘车票用途。|',
    '',
    '## 设定与事实词典',
    '',
    '| 名词/事实 | 首现章节 | 表象 | 读者已知 | 完整真相 | 计划揭示 |',
    '|---|---|---|---|---|---|',
    '|车票|第2章|票角发黄|车票透光有缺口|同一秘密|第8章|',
    '|另一张票|第2章|无关表象|同排期|同一秘密|第8章|',
    '|车票|第8章|楼下站台|旧版谜底|同一秘密|第8章|',
    '|车票|第2章||无排期的未来真相|—|—|',
    '|车票|第2章||二十岁|—|—|',
    '|车票|第2章||二十三岁|刻在背面|第9章|',
  ].join('\n');
  const clue: Manuscript = {
    type: 'clue',
    id: 'ticket',
    body: '## 回收真相\n同一秘密',
    revision: 'one',
    fields: { setupChapterId: rows[1].id, payoffChapterId: rows[7].id },
  };
  const index = indexOutline(body, rows);
  const read = (n: number, cues = '车票') => {
    const target = rows[n - 1];
    const parts = index.forChapter(target, storyVisibility([clue], rows, target), cues).parts;
    for (const part of parts) assert.equal(body.slice(...part.range), part.text);
    return parts.map((p) => p.text);
  };
  assert.deepEqual(read(1), []);
  assert.deepEqual(read(2, ''), ['检查车票。', '票角发黄', '二十岁']);
  assert.deepEqual(read(5), ['车票透光有缺口。', '票角发黄', '二十岁']);
  assert.deepEqual(read(7), ['票角发黄', '二十岁']);
  rows[4].body = '<!-- reveal:ticket -->\n\n车票透光有缺口。';
  assert.deepEqual(read(8), ['揭秘车票用途。', '票角发黄', '楼下站台', '二十岁']);
  rows[4].body = '车票透光有缺口。';
  assert.deepEqual(read(7), ['票角发黄', '车票透光有缺口', '二十岁']);
  assert.deepEqual(read(8), ['揭秘车票用途。', '票角发黄', '车票透光有缺口', '楼下站台', '二十岁']);
  assert.deepEqual(read(2), ['检查车票。', '票角发黄', '二十岁']);
});

test('plain prose is clipped after filtering, broken tables never become a summary', () => {
  const rows = chapters(1);
  const body =
    '起句。\n\n<!-- reveal:key -->\n\n' + '保密'.repeat(1600) + '\n\n接续。' + '文'.repeat(2393) + '🎫';
  const selected = selection(body, rows);
  assert.ok(selected.parts.every((part) => part.kind === 'summary'));
  assert.deepEqual(
    selected.parts.map((p) => p.text),
    ['起句。', '接续。' + '文'.repeat(2393)],
  );
  for (const broken of [
    '起句。\n\n## 章节规划\n\n| 章节 |',
    '|章节|标题|核心事件|\n|---|---|\n|第1章|窗口 1|错位|',
    '|标题|核心事件|\n|---|---|\n|窗口 1|缺少章号|',
    '## 全书悬念线\n\n终极揭秘：未公开',
    '~~~\n<!-- chapter:chapter-1 -->\n伪标记\n~~~',
    '> <!-- chapter:chapter-1 -->\n> 伪标记',
  ])
    assert.deepEqual(selection(broken, rows).parts, []);
});

for (const count of [100, 500])
  test('index once and read source positions in a ' + count + '-chapter outline', (t) => {
    const rows = chapters(count);
    const doc: Manuscript = {
      type: 'outline',
      id: 'outline',
      revision: 'first',
      fields: {},
      body: outline(rows),
    };
    const parsing = t.mock.method(Object.getPrototypeOf(parser), 'parse');
    const actual = indexOutline(doc.body, rows, doc);
    rows.forEach((row, i) => {
      const parts = actual.forChapter(row, storyVisibility([], rows, row)).parts;
      assert.equal(parts.length, 1);
      assert.equal(parts[0].text, doc.body.slice(...parts[0].range));
      assert.equal(parts[0].text, 'EVENT_' + (i + 1) + '_ONLY' + (i === 1 ? ' 车票' : ''));
      if (i === rows.length - 1) assert.ok(parts[0].range[0] > 2400);
    });
    const target = rows.at(-1)!;
    const select = (current: Manuscript[]) =>
      indexOutline(doc.body, current, doc).forChapter(target, storyVisibility([], current, target));
    assert.deepEqual(select([target, ...rows.slice(0, -1)]).parts, []);
    assert.equal(parsing.mock.callCount(), 1);
    doc.body = doc.body.replace('EVENT_' + count + '_ONLY', 'REVISED');
    doc.revision = 'next';
    assert.equal(select(rows).parts[0].text, 'REVISED');
    assert.equal(parsing.mock.callCount(), 2);
  });

function selection(body: string, rows: Manuscript[], number = 1) {
  const target = rows[number - 1];
  const selected = indexOutline(body, rows).forChapter(target, storyVisibility([], rows, target));
  for (const { text, range } of selected.parts) assert.equal(body.slice(...range), text);
  return selected;
}

test('GFM cells preserve source ranges, escaped pipes, links, empty cells and reordered columns on Windows', () => {
  const rows = chapters(4);
  const body = [
    '## 章节规划',
    '',
    '章名 | 核心事件 | 承接 | 章节 | 悬念钩子 | 完整真相 | 其他',
    ':---- | ----: | ---- | ---- | :----: | --- | ---',
    '窗口 １ | A🎫\\|B `<!-- chapter:chapter-2 -->` | | 第一章 | 看[旧车票](subjects/ticket.md) | SECRET | OTHER',
    '窗口 ２ | 逆光 | 余晖 | 第二章 | [上一章](chapters/chapter-1.md) | SECRET | OTHER',
    '窗口 ３ | 早班车 | | [第三章](./chapters/chapter-3.md) | | SECRET | OTHER',
    '窗口 ４ | 夜车 | | 第４章 <!-- chapter:chapter-4 --> | | SECRET | OTHER',
    '',
    '## 全书悬念线',
    '',
    '<!-- chapter:chapter-1 -->',
    '',
    'PRIVATE',
    '',
    '## 设定与事实词典',
    '',
    '<!-- chapter:chapter-1 -->',
    '',
    'DICTIONARY_PRIVATE',
  ].join('\r\n');
  const choose = (i: number) => selection(body, rows, i).parts.map(({ text, kind }) => [kind, text]);
  assert.deepEqual(choose(1), [
    ['legacy', 'A🎫\\|B `<!-- chapter:chapter-2 -->`'],
    ['legacy', '看[旧车票](subjects/ticket.md)'],
  ]);
  assert.deepEqual(choose(2), [
    ['legacy', '逆光'],
    ['legacy', '余晖'],
    ['legacy', '[上一章](chapters/chapter-1.md)'],
  ]);
  assert.deepEqual(choose(3), [['link', '早班车']]);
  assert.deepEqual(choose(4), [['chapter', '夜车']]);
});

test('a standalone ID before the chapter heading selects its body and stops at the next section', () => {
  const rows = chapters(3);
  rows[1].fields.beatIds = ['ticket'];
  const body = [
    '## 章节规划',
    '<!-- chapter:chapter-1 -->',
    '',
    '## 第1章 雨夜',
    '- **场景**：车站。',
    '',
    '<!-- beat:ticket -->',
    '### 第 2 章 旧票',
    '- **场景**：售票处。',
    '',
    '### 第三章 后续',
    '不同章节的事件。',
    '<!-- chapter:chapter-3 -->',
    '## 全书悬念线',
    '最终真相。',
  ].join('\r\n');
  assert.deepEqual(
    selection(body, rows, 1).parts.map((p) => p.text),
    ['- **场景**：车站。'],
  );
  assert.deepEqual(
    selection(body, rows, 2).parts.map((p) => p.text),
    ['- **场景**：售票处。'],
  );
  assert.deepEqual(selection(body, rows, 3).parts, []);
});

test('mixed sections respect list markers, table boundaries, explicit ownership and reliable beats', () => {
  const rows = chapters(5);
  rows[0].fields.beatIds = ['rain', 'rain'];
  rows[2].fields.beatIds = ['door'];
  const body = [
    '## 公共设定',
    '',
    '雨季。',
    '',
    '## 章节规划',
    '',
    '<!-- beat:rain -->',
    '港口。',
    '',
    '- <!-- chapter:chapter-1 --> 车站。',
    '- <!-- chapter:chapter-2 --> 候车室。',
    '',
    chapterHeader,
    '|第1章 |窗口 1|WEAKER_MATCH|',
    '|第3章 <!-- beat:door --> |窗口 3|开门。|',
    '|第4章 |窗口 4|穿过。|',
    '|[第5章](chapters/chapter-5.md) |窗口 5|银线。|',
    '',
    '> <!-- chapter:chapter-1 --> 伪标记。',
    '',
    '~~~',
    '<!-- chapter:chapter-1 --> 伪标记。',
    '~~~',
    '',
    '<!-- chapter:chapter-1 -->',
    '尾声。',
    '',
    '### 其他安排',
    'OTHER_PLAN',
  ].join('\n');
  const choose = (i: number) => selection(body, rows, i).parts.map(({ text, kind }) => [kind, text]);
  const common = ['common', '雨季。'];
  assert.deepEqual(choose(1), [
    common,
    ['beat', '港口。'],
    ['chapter', '车站。'],
    ['chapter', '尾声。'],
  ]);
  assert.deepEqual(choose(2), [common, ['chapter', '候车室。']]);
  assert.deepEqual(choose(3), [common, ['beat', '开门。']]);
  assert.deepEqual(choose(4), [common, ['legacy', '穿过。']]);
  assert.deepEqual(choose(5), [common, ['link', '银线。']]);
});

test('a chapter number repeated in the catalog title must agree and leave a unique title', () => {
  const rows = chapters(3);
  rows[0].fields.title = '第一章 雨夜';
  const body = chapterHeader + '\n|第1章|雨夜|雨夜行程|';
  assert.deepEqual(
    selection(body, rows).parts.map((p) => p.text),
    ['雨夜行程'],
  );
  assert.equal(selection(body.replace('雨夜|', '第二章 雨夜|'), rows).reason, 'conflict');
  rows[1].fields.title = '第二章 雨夜';
  assert.equal(selection(body, rows).reason, 'conflict');
  rows[0].fields.title = '第二章 雨夜';
  assert.equal(selection(body, rows).reason, 'conflict');
});

test('only a unique ordinal and normalized title qualify as a temporary identity', () => {
  const rows = chapters(3);
  const first = '|第1章|窗口 1|第一窗|';
  const body = [chapterHeader, first, '|第2章|窗口 2|第二窗|'].join('\n');
  const check = (value: string, docs = rows, index = 1, reason = 'conflict') => {
    const selected = selection(value, docs, index);
    assert.equal(selected.reason, reason);
    assert.deepEqual(selected.parts, []);
  };
  check(body, [rows[1], rows[0], rows[2]]);
  check(body, [rows[2], ...rows.slice(0, 2)], 2);
  check(body, [{ ...rows[0], fields: { title: '窗口 １新' } }, ...rows.slice(1)]);
  check(body, [rows[0], rows[1], { ...rows[2], fields: { title: '窗口　１' } }]);
  check(body + '\n' + first);
  check(body + '\n\n## 第二卷\n\n' + chapterHeader + '\n|第1章|窗口 3|歧义|');
  check(body.replace('第1章', ''));
  check(body.replace('窗口 1', ''));
  check(body.replace('第1章', '[第1章](chapters/chapter-1.md) <!-- chapter:chapter-2 -->'));
  const linked = body.replace('第1章', '[第1章](chapters/chapter-1.md)');
  const rebuilt = [{ ...rows[0], id: 'new-id' }, ...rows.slice(1)];
  check(linked, rebuilt, 1, 'invalid');
  check(linked, rebuilt, 3, 'missing');
  check(body.replace('第1章', '第1章 <!-- chapter:deleted -->'), rows, 1, 'invalid');
  const renamed = { ...rows[0], fields: { title: '改名', order: 40 } };
  assert.deepEqual(
    selection(linked, [rows[1], rows[2], renamed], 3).parts.map((p) => p.text),
    ['第一窗'],
  );
  assert.deepEqual(
    selection(body, rows).parts.map((p) => p.text),
    ['第一窗'],
  );
});
