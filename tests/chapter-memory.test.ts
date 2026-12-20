import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { chapterMemoryQuery, recallBookMemory, saveBookDreams } from '../electron/agent/book-memory.js';
import { storyVisibility } from '../electron/agent/story-visibility.js';
import { projectReadResult } from '../electron/agent/tool-context.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { Change, Manuscript } from '../shared/contracts.js';

const key = '旧车票';
const truth = '旧车票压痕是地下站台的坐标';
const masked = '<!-- reveal:ticket -->\n\n';
const names = ['开门', '逆光', '进站', '归途', '尾声'];
const chapter = (n: number) => ({ type: 'chapter' as const, id: 'c' + n });
const clue = { type: 'clue', id: 'ticket' } as const;
const outline = { type: 'outline', id: 'outline' } as const;
const earlier = `旧车票正面沾着雨水。\n\n${masked}${'密文'.repeat(540)}旧车票未公开档案\n\n旧车票背面破损。`;
const plan = [
  '## 章节规划',
  '|章节|标题|核心事件|悬念钩子|',
  '|---|---|---|---|',
  '|第2章|逆光|旧车票落在桌上。|<!-- reveal:ticket --> 旧车票引出[陌生人](subjects/other.md)|',
  '|第3章|进站|旧车票还原真相。|车门关上|',
  '',
  '## 全书悬念线',
  '终极揭秘是旧车票的最后一班列车。',
  '',
  '## 设定与事实词典',
  '|名词/事实|首现章节|读者已知|完整真相|计划揭示|',
  '|---|---|---|---|---|',
  '|旧车票|第2章|旧车票更新后的谜底|旧车票词典真相|第3章|',
].join('\n');

async function fixture(t: TestContext) {
  const libraryRoot = await mkdtemp(join(tmpdir(), 'writer-chapter-memory-'));
  t.after(() => rm(libraryRoot, { recursive: true, force: true }));
  const ws = new WorkspaceService({ libraryRoot });
  const direct = new WorkspaceService({ libraryRoot, directReads: true });
  await ws.init();
  await direct.init();
  const create = async (body = earlier) => {
    const { id } = await ws.createBook({ title: '同书名', summary: '列车进站。' });
    const write = async (changes: Change[]) =>
      assert.equal((await ws.writeChanges(id, changes)).error, undefined);
    await write(
      names.map((title, i) => ({
        ...chapter(i + 1),
        fields: { title, order: i + 1 },
        expect: null,
        body: i === 0 ? body : i === 4 ? '旧车票后章正文。' : '',
      })),
    );
    await write([
      {
        type: 'subject',
        id: 'other',
        expect: null,
        fields: { name: '陌生人', kind: 'character' },
        body: '只有隐藏链接提及此人。',
      },
      {
        type: 'subject',
        id: 'keeper',
        expect: null,
        fields: { name: truth, kind: 'character' },
        body: `## 稳定设定\n旧车票由守门人保管。${truth}。旧车票放在抽屉。\n\n## 计划\n旧车票的未来安排。`,
      },
      {
        ...clue,
        expect: null,
        fields: { title: truth, setupChapterId: 'c2', payoffChapterId: 'c3' },
        body: `## 可见线索\n逆光检查旧车票。\n\n## 回收真相\n揭示事实：${truth}。`,
      },
    ]);
    const draft = await ws.readDocument(id, outline);
    await write([{ ...draft, expect: draft.revision, body: plan }]);
    return id;
  };
  const id = await create();
  const recall = (n?: number, service = ws, book = id) =>
    recallBookMemory(service, book, {
      chapterId: n ? chapter(n).id : undefined,
      query: key,
      limit: 20,
    });
  return { ws, id, create, recall, direct };
}

test('targeted recall selects visible plan and clue ranges before clipping, ranking and projection', async (t) => {
  const { ws, id, recall } = await fixture(t);
  const { documents } = await ws.readAll(id);
  const before = await recall(1);
  assert.equal(before.plans.filter((item) => item.type === 'clue').length, 0);
  const payoff = await recall(3);
  assert.ok(payoff.plans.some((row) => row.type === 'clue' && row.excerpt.includes(truth)));
  assert.doesNotMatch(JSON.stringify(payoff.earlierStory), /未公开档案|密文/);
  const early = await recall(2);
  assert.deepEqual(
    early.earlierStory.map((row) => row.excerpt),
    ['旧车票正面沾着雨水。', '旧车票背面破损。'],
  );
  assert.ok(early.plans.some((row) => row.type === 'outline' && row.excerpt.includes('旧车票落在桌上')));
  assert.ok(early.plans.some((row) => row.type === 'clue' && row.excerpt.includes('逆光检查')));
  assert.deepEqual(
    early.reference.map((row) => row.excerpt),
    ['旧车票由守门人保管。', '旧车票放在抽屉。'],
  );
  assert.doesNotMatch(
    JSON.stringify(early),
    /密文|未公开|陌生人|坐标|还原真相|词典真相|更新后的谜底|最后一班|未来安排|后章正文/,
  );
  for (const row of [...early.earlierStory, ...early.plans, ...early.reference]) {
    const doc = documents.find((doc) => doc.type === row.type && doc.id === row.id)!;
    assert.equal(row.revision, doc.revision);
    assert.equal(row.excerpt, doc.body.slice(...row.range));
  }
  for (const limit of [0, 100, 300, 1200]) {
    const page = projectReadResult('book_memory_recall', { ok: true, value: early }, limit)!;
    assert.ok(page.cost <= limit);
    assert.doesNotMatch(JSON.stringify(page), /密文|未公开|坐标|词典真相|最后一班/);
  }
  const all = await recall();
  assert.match(JSON.stringify(all.plans), /词典真相/);
  assert.match(JSON.stringify(all.plans), /坐标/);
  assert.deepEqual(all.earlierStory, []);
});

test('query enrichment removes hidden cues before the first and last character budgets', async (t) => {
  const { ws, id } = await fixture(t);
  const { documents } = await ws.readAll(id);
  const target = documents.find((doc) => doc.id === 'c2')!;
  const generated = chapterMemoryQuery(
    documents,
    target,
    `起始指令\n\n${masked}${'隐藏字句'.repeat(350)}\n\n末尾指令`,
  );
  assert.match(generated, /起始指令/);
  assert.match(generated, /末尾指令/);
  assert.match(generated, /逆光检查/);
  assert.match(generated, /旧车票落在桌上/);
  assert.doesNotMatch(generated, /隐藏字句|陌生人|坐标|还原真相|更新后的谜底/);
  const signal = new AbortController().signal;
  await saveBookDreams(ws, id, { notes: ['常用白描', truth], through: {} }, signal);
  const tool = await recallBookMemory(ws, id, { query: key, chapterId: 'c2', includeDreamNotes: true });
  assert.deepEqual(tool.dreamNotes, ['常用白描']);
  const auto = await recallBookMemory(ws, id, {
    query: generated,
    chapterId: 'c2',
    storyOnly: true,
    includeDreamNotes: true,
    limit: 1,
  });
  assert.equal(auto.earlierStory.length, 1);
  assert.deepEqual(auto.plans, []);
  assert.deepEqual(auto.reference, []);
  assert.equal(auto.dreamNotes, undefined);
});

test('repeated recall rechecks clue anchors, dictionary edits, chapter order, source revisions and book identity', async (t) => {
  const { ws, id, recall, create, direct } = await fixture(t);
  const verified = async (n: number) => {
    const actual = await recall(n);
    assert.deepEqual(actual, await recall(n, direct));
    return actual;
  };
  const change = async (doc: Manuscript, body: string, fields = doc.fields) => {
    assert.equal(
      (await ws.writeChanges(id, [{ ...doc, body, fields, expect: doc.revision }])).error,
      undefined,
    );
  };
  assert.match(JSON.stringify((await verified(3)).plans), /坐标/);
  assert.doesNotMatch(JSON.stringify(await verified(2)), /坐标/);
  const ticket = await ws.readDocument(id, clue);
  await change(ticket, ticket.body, { ...ticket.fields, payoffChapterId: 'c4' });
  assert.doesNotMatch(JSON.stringify(await verified(3)), /坐标/);
  assert.match(JSON.stringify((await verified(4)).plans), /坐标/);
  const first = await ws.readDocument(id, chapter(1));
  await change(first, '旧车票重新盖章。');
  assert.match(JSON.stringify((await verified(2)).earlierStory), /重新盖章/);
  const next = await ws.readDocument(id, chapter(1));
  await change(next, next.body, { ...next.fields, order: 6 });
  assert.deepEqual((await verified(2)).earlierStory, []);
  assert.doesNotMatch(JSON.stringify((await verified(2)).plans), /落在桌上/);
  const old = await ws.readDocument(id, outline);
  await change(old, old.body.replace('词典真相', '新词典真相').replace('第2章', '第1章'));
  assert.doesNotMatch(JSON.stringify(await verified(2)), /新词典真相/);
  assert.match(JSON.stringify((await recall()).plans), /新词典真相/);
  const other = await create('旧车票另一部书的开头。');
  assert.match(JSON.stringify((await recall(2, ws, other)).earlierStory), /另一部书/);
  assert.doesNotMatch(JSON.stringify(await verified(2)), /另一部书/);
});

test('chapter-specific memory only uses the due portion of a multi-stage visible section', async (t) => {
  const { ws, id } = await fixture(t);
  const ticket = await ws.readDocument(id, clue);
  const updated = await ws.writeDocument(id, {
    ...ticket,
    fields: { ...ticket.fields, title: '后续密码', setupChapterId: 'c2', payoffChapterId: 'c5' },
    body: '## 可见线索\n第2章：旧车票上有折痕；第四章旧车票显出后续密码。\n\n## 回收真相\n旧车票标明坐标。',
  });
  assert.equal(updated.error, undefined);
  const read = async (n: number) =>
    (
      await recallBookMemory(ws, id, { chapterId: chapter(n).id, query: '旧车票', limit: 20 })
    ).plans.filter((row) => row.type === 'clue');
  assert.match(JSON.stringify(await read(4)), /后续密码/);
  const before = await read(2);
  assert.match(JSON.stringify(before), /折痕/);
  assert.doesNotMatch(JSON.stringify(before), /后续密码|坐标/);
  assert.match(JSON.stringify(await read(5)), /坐标/);
});

test('protected facts need prior prose after payoff and never imply the whole plan is established', () => {
  const chapters: Manuscript[] = names.map((title, i) => ({
    ...chapter(i + 1),
    fields: { order: i + 1, title },
    body: '',
    revision: '1',
  }));
  const note: Manuscript = {
    ...clue,
    fields: { title: '旧车票', setupChapterId: 'c2', payoffChapterId: 'c3' },
    body: `保密事实：${truth}。`,
    revision: '1',
  };
  const visibility = (n: number) => storyVisibility([note], chapters, chapters[n - 1]);
  const planText = `${masked}${truth}。隐藏补充。`;
  assert.match(visibility(3).visible(planText), /隐藏补充/);
  assert.equal(visibility(4).visible(truth), '');
  chapters[2].body = planText;
  assert.equal(visibility(4).visible(truth), '');
  chapters[2].body = `她终于开口：“${truth}。”`;
  assert.equal(visibility(4).visible(truth), truth);
  assert.equal(visibility(4).visible(planText), '');
  assert.equal(visibility(2).visible(truth), '');
  assert.equal(visibility(2).visible(`[${truth}](subjects/other.md)`), '');
  assert.equal(visibility(2).visible(`**${truth}**`), '');
  note.body = '揭示事实：第一扇门藏在背面；票号对应了出站日期。印章来自失踪的站长。';
  assert.equal(
    visibility(2).visible('车站很安静。第一扇门藏在背面；票号对应了出站日期。印章来自失踪的站长。'),
    '车站很安静。',
  );
  assert.equal(visibility(2).visible('失踪的站长。'), '失踪的站长。');
  assert.equal(visibility(3).visible('票号对应了出站日期。'), '票号对应了出站日期。');
  const body = `公开句。\n\n${masked}秘密句。\n\n末尾句。`;
  const window = visibility(2).ranges(body);
  assert.deepEqual(window([body.indexOf('秘密句'), body.indexOf('末尾句')]), []);
  const fragments = visibility(2).parts({ text: body, range: [7, body.length + 7] });
  assert.deepEqual(
    fragments.map((item) => item.text),
    ['公开句。', '末尾句。'],
  );
  for (const part of fragments) assert.equal((' '.repeat(7) + body).slice(...part.range), part.text);
});
