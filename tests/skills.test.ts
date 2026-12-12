import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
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
  assert.match(instructions, /chapters\.withProse.*小于 N.*继续/u);
  assert.match(instructions, /后续情节确需作者作决定时，先保存可交付的正文，再在会话里.*提出具体问题/u);
  assert.match(instructions, /`direction` 只交代本章.*不把整书任务交给本章正文模型/u);
  assert.match(instructions, /不要在章稿里询问是否继续/u);
  assert.match(instructions, /作者在同一会话补充并明确继续后.*从已提交正文接着写/u);
  assert.match(instructions, /\u76ee\u5f55\u6279\u6b21.*\u4e0d\u662f\u4ea4\u4ed8\u5b8c\u6210/u);
  assert.match(opening, /book_apply_changes.*append/u);
  assert.match(opening, /不必先生成逐章目录/u);
  assert.match(opening, /保存次序和粒度由你按故事需要决定/u);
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
      assert.match(JSON.stringify(history.at(-1)), /"instructions":/);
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
  assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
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
