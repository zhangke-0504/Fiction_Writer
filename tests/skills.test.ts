import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parser } from '@lezer/markdown';
import { runAgent } from '../electron/agent/loop.js';
import { RunManager } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { Journal } from '../electron/journal.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const catalog = new SkillCatalog(fileURLToPath(new URL('../skills', import.meta.url)));

test('the registered Skill body loads completely up to 64,000 UTF-16 code units', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-long-skill-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const name = 'write-chapter';
  const directory = join(root, name);
  await mkdir(directory);
  const fixture = new SkillCatalog(root);
  const save = (body: string) =>
    writeFile(join(directory, 'SKILL.md'), `---\nname: ${name}\ndescription: Fixture\n---\n\n${body}\n`);
  const end = 'Complete end of the instructions.';
  for (const length of [33_691, 64_000]) {
    const body = '💬'.repeat(16_000) + 'x'.repeat(length - 32_000 - end.length) + end;
    await save(body);
    assert.equal(await fixture.load(name), body);
  }
  await save('💬'.repeat(32_000) + 'x');
  await assert.rejects(fixture.load(name), /过长/);
  await assert.rejects(fixture.load(join(directory, 'SKILL.md')), /已注册/);
});

test('skill discovery ranks Chinese variants without loading instructions', async () => {
  for (const [query, expected] of [
    [
      '将希腊神话故事奥德赛写成小说，大概写10章左右。记得生成主体，伏笔和大纲和章节正文',
      'generate-novel',
    ],
    ['从大纲到正文，把这部故事改编成长篇', 'generate-novel'],
    ['根据设定生成10章内容', 'generate-novel'],
    ['生成多章内容', 'generate-novel'],
    ['把这个题材写成完整故事', 'generate-novel'],
    ['续写指定章节', 'write-chapter'],
    ['现有章节补转场', 'write-chapter'],
    ['给新章起草正文', 'write-chapter'],
    ['同步人物设定，检查伏笔和剧情一致', 'story-consistency'],
    ['检查设定', 'story-consistency'],
    ['校对大纲和人物关系', 'story-consistency'],
  ]) {
    const trace = collectDiagnostics();
    const { candidates } = await catalog.search(query, trace.report);
    assert.equal(candidates[0]?.name, expected);
    assert.deepEqual(Object.keys(candidates[0]), ['name', 'description']);
    assert.equal(
      trace.rows.some((row) => row.event === 'skill.loaded' || row.event === 'skill.applied'),
      false,
    );
    assert.deepEqual(trace.rejected, []);
  }
  assert.deepEqual(await catalog.search('completely unrelated //'), { candidates: [] });
  assert.deepEqual(await catalog.search('校对错别字'), { candidates: [] });
  for (const invalid of ['unknown', '../generate-novel', 'C:/generate-novel/SKILL.md', ''])
    await assert.rejects(catalog.load(invalid), /只能加载/);
});

test('the novel Skill presents an optional direct outline entry before detailed planning', async () => {
  const instructions = await catalog.load('generate-novel');
  const opening = instructions.split('## 先理解作者要交付什么')[0];
  assert.match(opening, /可以用一个直接的保存动作/u);
  assert.match(instructions, /book_work_note.*chapters=N.*delivery=prose/u);
  assert.match(
    instructions,
    /收齐本批终态.*先回读.*并行补派两个新任务.*不继承历史.*独立复核.*不换名重派/u,
  );
  assert.match(instructions, /chapters\.withProse.*小于 N.*继续/u);
  assert.match(
    instructions,
    /全部规划调查终态.*settled.*未证缺口.*最后相关写入回执.*再决定起草.*同一回复.*无调查不空等/u,
  );
  assert.match(instructions, /后续情节确需作者作决定时，先保存可交付的正文，再在会话里.*提出具体问题/u);
  assert.match(instructions, /`direction` 只交代本章.*不把整书任务交给本章正文模型/u);
  assert.match(instructions, /不要在章稿里询问是否继续/u);
  assert.match(instructions, /作者在同一会话补充并明确继续后.*从已提交正文接着写/u);
  assert.match(instructions, /\u76ee\u5f55\u6279\u6b21.*\u4e0d\u662f\u4ea4\u4ed8\u5b8c\u6210/u);
  assert.match(opening, /book_apply_changes.*append/u);
  assert.match(opening, /不必先生成逐章目录/u);
  assert.match(opening, /保存次序和粒度由你按故事需要决定/u);
  assert.match(instructions, /标题只有.*名称.*不能.*效果.*同版正文.*版本和潮汐条件/u);
  assert.match(instructions, /预测风暴.*本书扩写.*定向复核.*缩小结论.*未证/u);
  assert.match(instructions, /短摘足以支撑.*不必再抓.*read_task_report/u);
  assert.match(instructions, /view=points.*findingId.*只补缺口.*独立事实.*unverified/u);
});

test('the novel Skill distinguishes creation fields and keeps unresolved links explicit', async () => {
  const delivery = (await catalog.load('generate-novel')).split('## 逐项交付')[1];
  assert.match(
    delivery,
    /器具卡.*保管人、用途和地点.*先存.*伏笔.*不等校订.*作者要求.*复位.*先写.*站点卡/u,
  );
  assert.match(
    delivery,
    /不依赖保存回执.*同一次回复.*book_apply_changes.*再.*wait_tasks.*可直接等.*收到结果/u,
  );
  assert.match(
    delivery,
    /citation.*同一段落.*同一列表项.*同一表格行.*另一张卡片.*taskFindings.*不替代出处/u,
  );
  assert.match(
    delivery,
    /次数.*复位限制.*灯号.*分别引.*原创段落.*位置.*该处引用.*不必重抓.*纯原创.*可省.*必需.*未证/u,
  );
  assert.match(delivery, /主体.*fields\.name.*fields\.kind.*character.*item.*scene/u);
  assert.match(delivery, /伏笔.*fields\.title.*不能用 .*name/u);
  assert.match(delivery, /fields\.subjectIds.*已提交.*同批先保存.*未定可省略.*说明缺口/u);
  assert.match(delivery, /只修正未保存项.*不重做已提交项.*回执不全.*核实/u);
});

test('finish a joint clue from two saved subjects without moving citations into the fiction', async () => {
  const instructions = (await catalog.load('generate-novel')).replaceAll('\r\n', '\n');
  assert.match(instructions, /互补依据.*point.*findingId.*一次 .*view=findings.*不必两种都做/u);
  assert.match(instructions, /额外抓页失败.*不推翻.*许可范围内定向补查/u);
  assert.match(instructions, /再次断言.*就地引证.*原创段落.*位置.*仅回指名称/u);
  const example = instructions.split('### 两张主体卡已交')[1];
  assert.match(
    example,
    /pending.*只列本批失败项.*尚未尝试.*真实 ID.*fields\.subjectIds.*unchanged.*被拒/u,
  );
  assert.match(example, /灯号只剩索引.*复位.*一起找回.*先看回读结果.*不重抓站点/u);
  assert.match(example, /只保存剩下的伏笔.*taskFindings.*不用补写/u);
  const body = example.split('```markdown\n')[1].split('```')[0];
  const [setup, payoff] = body.split('## 回收真相');
  assert.match(setup, /^## 可见线索/u);
  assert.doesNotMatch(setup, /揭示事实|复位|每轮/u);
  assert.match(payoff, /揭示事实：.*重影/u);
  for (const part of [setup, payoff]) assert.match(part, /本书原创：/u);
  const citations: string[] = [];
  parser.parse(body).iterate({
    enter(node) {
      if (node.name !== 'Link') return;
      const url = node.node.getChild('URL');
      const paragraph = node.node.parent;
      assert.ok(url && paragraph?.name === 'Paragraph');
      const target = body.slice(url.from, url.to).replace(/^<|>$/gu, '');
      const block = body.slice(paragraph.from, paragraph.to);
      assert.match(block, /^官方设定：/u);
      if (target.endsWith('/station')) {
        assert.ok(setup.includes(block));
        assert.match(block, /灯号.*三短一长/u);
      } else {
        assert.ok(payoff.includes(block));
        assert.match(
          block,
          target.endsWith('/gauge') ? /每轮.*三次/u : /交班时.*接班的保管人.*手动复位/u,
        );
      }
      citations.push(target);
    },
  });
  assert.deepEqual(
    citations,
    ['station', 'gauge', 'correction'].map((page) => 'https://example.org/' + page),
  );
});

test('planning delegation scopes optional background without dropping author requirements', async () => {
  const instructions = await catalog.load('generate-novel');
  const planning = instructions.split('## 多项官方资料的并行取材')[1].split('## 查阅与核对官方来源')[0];
  assert.match(
    planning,
    /批量搜索前优先分工.*自己查主线器具.*start_task.*站点.*短页.*直读.*原档.*校订.*一人/u,
  );
  assert.match(
    planning,
    /brief.*你查站点，我查器具.*use.*站点卡和伏笔.*sourceScope.*本题必查点.*required/u,
  );
  assert.match(planning, /boundary.*不是分工表.*共享.*独立复核.*必查项.*列不全.*预算.*brief.*文字限制/u);
  assert.match(planning, /use.*sourceScope.*required.*主体卡.*海港版.*可用几次.*重置/u);
  assert.match(planning, /不必遍查历代持有者.*作者明确要求.*也要列为必查点/u);
  assert.match(
    planning,
    /作者限制.*planningResearch\.boundary.*listed.*明确指向.*linked.*起点.*open.*列不全.*文字限制.*网页不能扩大/u,
  );
  assert.match(planning, /deliverable.*逐点交付.*可直接答完.*unverified.*其他点继续查/u);
  assert.match(
    planning,
    /view=search.*scope=target.*literal.*view=findings.*point.*私有回看.*不等于主 Agent 已读/u,
  );
  assert.match(planning, /view=links.*入口.*已有目的地址直接读具体页正文.*异址同文.*不能补足缺证/u);
  assert.match(
    planning,
    /只缺同版重置条件.*原 ID.*无可查路径.*unverified\.reason.*progress.*整项.*partial/u,
  );
  assert.match(planning, /noneVisible.*不默认重抓.*unknown.*导航区.*未装入不等于没有/u);
  assert.match(
    planning,
    /同一次模型返回.*task_report.*progress.*再.*web_fetch.*收到正文.*代表 ID 不等于已答.*不为中报/u,
  );
  assert.match(planning, /claim.*直接支持.*保留原 ID.*只写重置.*同一短摘.*可合写/u);
  assert.match(planning, /代表 ID 不是全部出处.*read_task_report.*按点或 ID.*分别.*引用.*缩小结论/u);
  assert.match(planning, /42.*编号.*不能.*作用和例外/u);
  assert.match(planning, /短摘足以支撑.*不必再抓.*不必等子任务统一交稿才保存独立材料/u);
});

test('Humanizer is discoverable and keeps the complete adapted rule set', async () => {
  assert.equal((await catalog.search('给章节降 AI 味')).candidates[0]?.name, 'humanizer');
  const instructions = await catalog.load('humanizer');
  assert.ok(instructions.length > 20_000);
  assert.deepEqual(
    [...instructions.matchAll(/^### (\d+)\./gmu)].map((match) => Number(match[1])),
    Array.from({ length: 26 }, (_, i) => i + 1),
  );
  assert.match(instructions, /## When not to act/u);
});

test('the same agent selects a skill, rejects an invalid path, and applies only the sent result', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-skill-agent-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runs = new RunManager(root, new Journal(() => {}));
  await runs.init();
  const session = await runs.create({ cwd: root, bookId: 'fixture' }, 'fixture');
  const trace = collectDiagnostics();
  const use = (id: string, name: string, args: object) => ({
    role: 'assistant' as const,
    text: '',
    calls: [{ id, name, args: JSON.stringify(args) }],
  });
  const model = new ScriptedProvider([
    () => use('search', 'skill_search', { query: '整本小说 伏笔' }),
    ({ history }) => {
      assert.match(JSON.stringify(history.at(-1)), /generate-novel/);
      assert.doesNotMatch(JSON.stringify(history.at(-1)), /instructions/);
      return use('path', 'skill_load', { name: '../generate-novel' });
    },
    ({ history }) => {
      assert.match(JSON.stringify(history.at(-1)), /"ok":false/);
      return use('load', 'skill_load', { name: 'generate-novel' });
    },
    ({ history }) => {
      const loaded = JSON.stringify(history.at(-1));
      assert.match(loaded, /"instructions":/);
      assert.match(loaded, /标题只有.*名称.*效果.*同版正文/u);
      return { role: 'assistant', text: '测试完成', calls: [] };
    },
  ]);
  const applied: string[] = [];
  runs.start(
    session.id,
    '整本小说',
    async (ctx) => {
      await runAgent(
        ctx,
        model,
        '',
        [],
        '整本小说',
        catalog.tools((name) => applied.push(name)),
      );
    },
    'high',
    trace.report,
  );
  await runs.wait(session.id);
  const run = runs.get(session.id).run;
  assert.equal(run?.status, 'completed', run?.error ?? 'Skill run did not complete');
  assert.deepEqual(applied, ['generate-novel']);
  const loaded = trace.rows.filter((row) => row.event === 'skill.loaded');
  assert.equal(loaded.length, 1);
  const adoption = trace.rows.find((row) => row.event === 'skill.applied')!;
  assert.equal(loaded[0].fields.fingerprint, adoption.fields.fingerprint);
  assert.equal(loaded[0].fields.callId, adoption.fields.callId);
  assert.notEqual(loaded[0].fields.spanId, adoption.fields.spanId);
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(JSON.stringify(trace.rows), /整本小说|伏笔|\.\.\/generate-novel/);
});
