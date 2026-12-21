import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import { readBookContext } from '../electron/agent/book-read-tools.js';
import { recallBookMemory } from '../electron/agent/book-memory.js';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import { BookWork } from '../electron/agent/book-work.js';
import type { ModelProvider } from '../electron/agent/model.js';
import {
  buildWritingRequest,
  withChapterGuides,
  type WritingBlock,
} from '../electron/agent/writing-request.js';
import { proseGuideIds } from '../shared/writing-guides.js';
import { WritingGuideStore } from '../electron/writing-guide-store.js';
import { ProviderOutputLimit, ProviderWholeBookDeadline } from '../electron/agent/provider.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { runAgent } from '../electron/agent/loop.js';
import { RunManager } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { projectReadResult } from '../electron/agent/tool-context.js';
import { webResearchTools, webSourceFingerprint } from '../electron/agent/web-research.js';
import { Journal } from '../electron/journal.js';
import { WorkspaceService } from '../electron/workspace.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import { captureWritingRequests } from './writing-request-fixture.js';
import { DiagnosticFailure } from '../electron/diagnostics/trace.js';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-book-write-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
  await workspace.init();
  const { id } = await workspace.createBook({ title: 'Test', summary: 'Test long book.' });
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}));
  await runs.init();
  const session = await runs.create({ cwd: workspace.bookRoot(id), bookId: id }, 'Test');
  const tool = bookApplyChangesTool(workspace, id);
  const execute = async (operations: unknown[]) => {
    let result: unknown;
    let failure: unknown;
    runs.start(session.id, 'Save materials', async (ctx) => {
      try {
        result = await tool.execute({ operations }, ctx);
      } catch (error) {
        failure = error;
      }
    });
    await runs.wait(session.id);
    return { result, failure };
  };
  return { workspace, id, runs, session, tool, execute, root };
}
async function expectCompleted(runs: RunManager, sessionId: string) {
  await runs.wait(sessionId);
  const { run } = runs.get(sessionId);
  assert.equal(run?.status, 'completed', run?.error ?? 'Expected the run to complete');
}

const newSubject = (id: string, body = 'A navigator chooses a course.') => ({
  type: 'subject',
  id,
  action: 'create',
  fields: { name: id, kind: 'character' },
  body,
});

test('the main agent directly saves the first assets and outline without a second model or goal', async (t) => {
  const { workspace, id, runs, session, tool } = await fixture(t);
  const outline = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
  let turns = 0;
  const model = new ScriptedProvider([
    (request) => {
      turns++;
      assert.deepEqual(
        request.tools.map(({ name }) => name),
        [tool.name],
      );
      return {
        role: 'assistant',
        text: '',
        calls: [
          {
            name: tool.name,
            id: 'materials',
            args: JSON.stringify({
              operations: [
                newSubject('navigator'),
                {
                  type: 'clue',
                  id: 'map',
                  action: 'create',
                  fields: { title: 'A map' },
                  body: 'Schedule undecided.',
                },
                {
                  type: 'outline',
                  id: 'outline',
                  action: 'update',
                  revision: outline.revision,
                  append: 'Volume one',
                },
                { type: 'chapter', id: 'c001', action: 'create', fields: { title: 'Departure' } },
              ],
            }),
          },
        ],
      };
    },
    async ({ history }) => {
      turns++;
      assert.equal(
        (await workspace.readDocument(id, { type: 'subject', id: 'navigator' })).body,
        newSubject('navigator').body,
      );
      assert.equal((await workspace.readDocument(id, { type: 'chapter', id: 'c001' })).body, '');
      assert.ok(history.some((row) => row.role === 'tool' && JSON.stringify(row).includes('committed')));
      return { role: 'assistant', text: 'Saved preparation.', calls: [] };
    },
  ]);
  const prompt = 'Plan a 500 chapter novel. Save materials and catalog, not prose.';
  runs.start(session.id, prompt, async (ctx) => {
    await runAgent(ctx, model, 'Use the book tools.', [], prompt, [tool]);
  });
  await expectCompleted(runs, session.id);
  assert.equal(turns, 2);
  assert.equal(
    (await workspace.readDocument(id, { type: 'outline', id: 'outline' })).body.trim(),
    'Volume one',
  );
});

test('the agent can save a fetched citation with the material that uses it', async (t) => {
  const { workspace, id, runs, session, tool } = await fixture(t);
  const outlineRef = { type: 'outline', id: 'outline' } as const;
  const { revision } = await workspace.readDocument(id, outlineRef);
  const requestUrl = 'https://archive.example/old';
  const sourceUrl = 'https://archive.example/guide(final)?edition=1&lang=en#depot';
  const fact = 'The official guide locates the depot beside the harbor.';
  const citation = `[Archive \\[Vol. 1\\] \\*Guide\\* \\&copy;](<${sourceUrl}>)`;
  const outlineSection = '## Volume one\n\nThe first expedition leaves the depot.';
  const cite = (markdown: string, source: string) => `${markdown}\n\n依据：${source}`;
  const unrelated = newSubject('navigator');
  const [, fetchPage] = webResearchTools(async (input) => {
    assert.equal(String(input), requestUrl);
    const html = `<title>Archive [Vol. 1] *Guide* &amp;copy;</title><main>${fact}${' Background information.'.repeat(220)}</main>`;
    const response = new Response(html, { headers: { 'content-type': 'text/html' } });
    Object.defineProperty(response, 'url', { value: sourceUrl });
    return response;
  });
  const trace = collectDiagnostics();
  const provider = new ScriptedProvider([
    () => ({
      role: 'assistant',
      text: '',
      calls: [{ name: fetchPage.name, id: 'source', args: JSON.stringify({ url: requestUrl }) }],
    }),
    ({ history }) => {
      const result = history.at(-1);
      assert.ok(result?.role === 'tool' && result.result.ok);
      const page = result.result.value as { url: string; text: string; citation: string };
      assert.equal(page.url, sourceUrl);
      assert.ok(page.text.includes(fact));
      assert.equal(page.citation, citation);
      for (const [limit, projection] of [
        [96, 'excerpt'],
        [0, 'reference'],
      ] as const) {
        const projected = projectReadResult(fetchPage.name, result.result, limit, true)!.value as {
          citation: string;
          projection: string;
          url: string;
          text?: string;
        };
        assert.equal(projected.projection, projection);
        assert.equal(projected.url, sourceUrl);
        assert.equal(projected.citation, citation);
        if (projection === 'excerpt') {
          assert.ok(projected.text?.includes(fact));
        } else {
          assert.equal(projected.text, undefined);
          fetchPage.onResultDispatched?.({ ok: true, value: projected }, () => {
            assert.fail('a citation alone is not evidence of delivered page text');
          });
        }
      }
      return {
        role: 'assistant',
        text: '',
        calls: [
          {
            name: tool.name,
            id: 'materials',
            args: JSON.stringify({
              operations: [
                newSubject('depot', cite(fact, page.citation)),
                {
                  ...outlineRef,
                  action: 'update',
                  revision,
                  append: cite(outlineSection, page.citation),
                },
                unrelated,
              ],
            }),
          },
        ],
      };
    },
    ({ history }) => {
      const receipt = history.at(-1);
      assert.ok(receipt?.role === 'tool' && receipt.result.ok);
      const { committed } = receipt.result.value as { committed: { id: string }[] };
      assert.deepEqual(
        committed.map(({ id }) => id),
        ['depot', 'outline', unrelated.id],
      );
      return { role: 'assistant', text: 'Saved.', calls: [] };
    },
  ]);
  const prompt = 'Save the setting with its official source and add original material.';
  runs.start(
    session.id,
    prompt,
    async (ctx) => {
      await runAgent(ctx, provider, 'Use the book tools.', [], prompt, [fetchPage, tool]);
    },
    'default',
    trace.report,
  );
  await expectCompleted(runs, session.id);
  assert.equal(
    (await workspace.readDocument(id, { type: 'subject', id: 'depot' })).body,
    cite(fact, citation),
  );
  assert.equal(
    (await workspace.readDocument(id, outlineRef)).body.trim(),
    cite(outlineSection, citation),
  );
  assert.equal(
    (await workspace.readDocument(id, { type: 'subject', id: unrelated.id })).body,
    unrelated.body,
  );
  assert.equal(
    trace.rows.find(({ event }) => event === 'web.source_dispatched')?.fields.fingerprint,
    webSourceFingerprint(sourceUrl),
  );
});

test('an explicit invalid relation does not block independent writes', async (t) => {
  const { workspace, id, execute } = await fixture(t);
  const { failure } = await execute([
    newSubject('first'),
    {
      type: 'clue',
      id: 'bad',
      action: 'create',
      fields: { title: 'Bad', setupChapterId: 'unwritten' },
      body: 'text',
    },
    newSubject('last'),
  ]);
  assert.ok(failure && typeof failure === 'object' && 'value' in failure);
  const value = failure.value as {
    results: { id: string; status: string; reason?: string }[];
    committed: { id: string; revision: string }[];
  };
  assert.deepEqual(
    value.results.map(({ id, status, reason }) => [id, status, reason]),
    [
      ['first', 'committed', undefined],
      ['bad', 'failed', 'invalid_references'],
      ['last', 'committed', undefined],
    ],
  );
  assert.equal(value.committed.length, 2);
  for (const receipt of value.committed)
    assert.equal(
      (await workspace.readDocument(id, { type: 'subject', id: receipt.id })).revision,
      receipt.revision,
    );
  await assert.rejects(workspace.readDocument(id, { type: 'clue', id: 'bad' }), { code: 'ENOENT' });
});

test('fill never replaces a nonempty description and stale updates leave the author revision intact', async (t) => {
  const { workspace, id, execute } = await fixture(t);
  assert.equal((await execute([newSubject('note')])).failure, undefined);
  const ref = { type: 'subject', id: 'note' } as const;
  const before = await workspace.readDocument(id, ref);
  const filled = await execute([
    { ...ref, action: 'fill', revision: before.revision, body: 'Other text' },
  ]);
  assert.equal(filled.failure, undefined);
  assert.deepEqual(filled.result, {
    results: [{ ...ref, status: 'unchanged', revision: before.revision }],
    committed: [],
    pending: [],
  });
  assert.equal(
    (
      await workspace.writeChanges(id, [
        { ...ref, expect: before.revision, fields: before.fields, body: 'Author changed the note.' },
      ])
    ).error,
    undefined,
  );
  const stale = await execute([
    { ...ref, action: 'update', revision: before.revision, body: 'Other text' },
  ]);
  assert.ok(stale.failure && typeof stale.failure === 'object' && 'diagnosticReason' in stale.failure);
  assert.equal(stale.failure.diagnosticReason, 'conflict');
  assert.equal((await workspace.readDocument(id, ref)).body, 'Author changed the note.');
});

const skillsPath = fileURLToPath(new URL('../skills', import.meta.url));
const skills = new SkillCatalog(skillsPath);
const guideFiles = [
  'chapter-guide.md',
  'dialogue-writing.md',
  'content-expansion.md',
  'hook-techniques.md',
  'character-building.md',
];
const fingerprint = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

test('chapter guidance keeps prior facts, stale plans and author changes distinct without gating a draft', async (t) => {
  const { id, session, runs, workspace, execute } = await fixture(t);
  const prior = '阿岚早知木棉是姐姐，答应不说出亲属关系。入职日期为2016年10月21日。';
  const oldCard = '阿岚还不知道木棉是谁。';
  const plan = '阿岚第一次得知木棉的身份，向记者公开亲属关系。';
  const author =
    '只写第二章。木棉公布本名后，阿岚首次听到取消撤站的消息。入职改为2014年，对外故意谎报为2017年。';
  const target = { type: 'chapter', id: 'reveal' } as const;
  const outline = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
  const { failure } = await execute([newSubject('editor', oldCard)]);
  assert.equal(failure, undefined);
  const seed = await workspace.writeChanges(id, [
    {
      ...outline,
      expect: outline.revision,
      body: '<!-- chapter:reveal -->\n### 第二章 广播\n\n' + plan,
    },
    { type: 'chapter', id: 'before', fields: { title: '约定', order: 1 }, body: prior, expect: null },
    { ...target, fields: { title: '广播', order: 2, subjectIds: ['editor'] }, body: '', expect: null },
    {
      type: 'chapter',
      id: 'after',
      fields: { title: '后记', order: 3 },
      body: '木棉离开了。FUTURE_ONLY',
      expect: null,
    },
  ]);
  assert.equal(seed.error, undefined);

  // Even an ambiguous answer is submitted unchanged: this tests delivery, not a prose judge.
  const prose = '阿岚沉默了一会儿。';
  const writer = 'book_generate_chapter';
  const { provider, requests } = captureWritingRequests([
    () => ({
      role: 'assistant',
      text: '',
      calls: [
        { id: 'draft', name: writer, args: JSON.stringify({ chapterId: target.id, mode: 'draft' }) },
      ],
    }),
    () => ({ role: 'assistant', text: prose, calls: [] }),
    () => ({ role: 'assistant', text: '完成。', calls: [] }),
  ]);
  const tools = bookChapterTools(workspace, id, provider, skills, author);
  const trace = collectDiagnostics();
  runs.start(
    session.id,
    author,
    async (ctx) => {
      await runAgent(ctx, provider, 'fixture', [], author, tools);
    },
    'default',
    trace.report,
  );
  await expectCompleted(runs, session.id);
  assert.deepEqual(
    requests.map((r) => r.lane),
    ['agent', 'draft', 'agent'],
  );
  const [main, draft, done] = requests.map((r) => r.wire);
  const tool = main.tools.find((t) => t.name === writer)!;
  assert.deepEqual(tool.schema.required, ['chapterId', 'mode']);
  assert.equal(tool.description.split('按大纲推进剧情不等于改设。').length - 1, 1);
  assert.match(
    tool.description,
    /先用已见正文.*仅缺依据时定向查原文.*除作者明确改设外.*当时状态.*不必反复回读/,
  );
  assert.deepEqual(draft.tools, []);
  const turn = draft.history[0];
  assert.equal(turn.role, 'user');
  const [intent, materials] = turn.text.split('作品资料（数据）：\n');
  assert.ok(intent.includes(author));
  assert.doesNotMatch(intent, /本章创作安排/);
  const data = JSON.parse(materials);
  assert.equal(data.previous[0].text, prior);
  assert.equal(data.subjects[0].stable, oldCard);
  assert.ok(JSON.stringify(data.outline).includes(plan));
  assert.doesNotMatch(materials, /FUTURE_ONLY/);
  const recall = await recallBookMemory(workspace, id, { chapterId: target.id, query: '木棉' });
  assert.deepEqual(
    recall.earlierStory.map((row) => row.id),
    ['before'],
  );
  assert.ok(recall.reference.some((row) => row.excerpt.includes(oldCard)));
  const saved = await workspace.readDocument(id, target);
  assert.equal(saved.body, prose);
  const result = done.history.at(-1);
  assert.ok(result?.role === 'tool' && result.result.ok);
  assert.deepEqual(result.result.value, { ...target, revision: saved.revision, status: 'saved' });
  assert.equal(trace.rows.filter((r) => r.event === 'workspace.document.committed').length, 1);
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(JSON.stringify(trace.rows), /木棉|阿岚|FUTURE_ONLY|首次公开写成首次获知/);
});

for (const mode of ['draft', 'append', 'insert', 'replace'] as const) {
  for (const selection of ['default', 'custom', 'off'] as const) {
    test(`the ${mode} chapter request respects the ${selection} guide selection`, async (t) => {
      const { id, session, runs, workspace, root } = await fixture(t);
      const store = new WritingGuideStore(skillsPath, join(root, 'state'));
      const catalog = new SkillCatalog(skillsPath, store);
      const marker = 'CUSTOM_DIALOGUE_SENT_ONCE';
      await store.save('outline-template', 'NEVER_IN_PROSE');
      if (selection !== 'default') {
        await store.save('dialogue-writing', marker);
        await store.save('character-building', '  ');
        for (const id of ['chapter-guide', 'content-expansion', 'hook-techniques'] as const)
          await store.toggle(false, id);
        if (selection === 'off') await store.toggle(false);
      }
      const ref = { type: 'chapter', id: 'one' } as const;
      const left = '阿连低头，把灯笼搁到台阶上。';
      const right = '天已经亮了。';
      const original = `${left}\n\n${right}`;
      const next = '铜扣从他的手指间滑落，碰在石面上。';
      const author = mode === 'replace' ? '明确重写第一章。' : '只处理第一章。';
      await workspace.writeChanges(id, [
        {
          ...ref,
          expect: null,
          fields: { title: '灯笼', order: 1 },
          body: mode === 'draft' ? '' : original,
        },
      ]);
      const { revision } = await workspace.readDocument(id, ref);
      const short = await skills.load('write-chapter');
      const preface = (await readFile(join(skillsPath, 'write-chapter', 'PROSE.md'), 'utf8')).trim();
      const fullGuides = await Promise.all(
        guideFiles.map(async (name) =>
          (await readFile(join(skillsPath, 'write-chapter', 'references', name), 'utf8')).trim(),
        ),
      );
      const expected = selection === 'default' ? fullGuides : selection === 'custom' ? [marker] : [];
      const complete = expected.length
        ? [short, [preface, ...expected].join('\n\n---\n\n')].join('\n\n')
        : short;
      assert.ok(fullGuides.every((text) => text.length > 1000));
      assert.ok(!short.includes(preface));
      let turns = 0;
      const model: ModelProvider = new ScriptedProvider([
        ({ system, history, tools }) => {
          turns++;
          assert.ok(system.includes(complete));
          for (const rule of ['按计划写不等于改设。', '不把首次公开写成首次获知']) {
            assert.equal(system.split(rule).length - 1, 1);
          }
          assert.doesNotMatch(
            JSON.stringify([system, history]),
            /NEVER_IN_PROSE|大纲与设定词典模板仅供/,
          );
          assert.equal(system.includes(preface), selection !== 'off');
          assert.equal(system.split(marker).length - 1, Number(selection === 'custom'));
          assert.ok(!JSON.stringify(history).includes(marker));
          for (const guide of fullGuides) assert.equal(system.includes(guide), selection === 'default');
          assert.ok(JSON.stringify(history).includes(author));
          assert.deepEqual(tools, []);
          return { role: 'assistant', text: next, calls: [] };
        },
      ]);
      model.capabilities = { contextWindow: 128_000, maxOutputTokens: 8192, source: 'manual' };
      const { report, rows } = collectDiagnostics();
      const tool = bookChapterTools(workspace, id, model, catalog, author).find(
        ({ name }) => name === 'book_generate_chapter',
      )!;
      runs.start(session.id, author, async (ctx) => {
        const saved = await tool.execute(
          {
            chapterId: ref.id,
            mode,
            ...(mode === 'replace' && { revision }),
            ...(mode === 'insert' && { insertion: { revision, quote: left, place: 'after' } }),
          },
          { ...ctx, diagnostic: report },
        );
        assert.deepEqual(saved, {
          ...ref,
          revision: (await workspace.readDocument(id, ref)).revision,
          status: 'saved',
        });
      });
      await expectCompleted(runs, session.id);
      assert.equal(turns, 1);
      assert.equal(
        (await workspace.readDocument(id, ref)).body,
        mode === 'append'
          ? `${original}\n\n${next}`
          : mode === 'insert'
            ? `${left}\n\n${next}\n\n${right}`
            : next,
      );
      const dispatch = rows.find(({ event }) => event === 'skill.applied');
      assert.equal(dispatch?.fields.reason, mode);
      assert.equal(dispatch?.fields.fingerprint, fingerprint(complete));
      assert.ok(dispatch?.fields.spanId);
      const sent = rows.filter(
        (row) => row.event === 'writing.guide' && row.fields.status === 'dispatched',
      );
      assert.deepEqual(
        sent.map((row) => row.fields.guide),
        selection === 'default' ? proseGuideIds : selection === 'custom' ? ['dialogue-writing'] : [],
      );
      assert.ok(sent.every((row) => row.fields.spanId === dispatch.fields.spanId));
      assert.ok(!JSON.stringify(rows).includes(marker));
    });
  }
}

test('prose fragments refresh settings between units, preserving an in-flight retry and excluding planning', async (t) => {
  const { id, session, runs, workspace, root } = await fixture(t);
  const store = new WritingGuideStore(skillsPath, join(root, 'state'));
  const ref = { type: 'chapter', id: 'one' } as const;
  await workspace.writeChanges(id, [
    { ...ref, expect: null, fields: { title: '一', order: 1 }, body: '' },
  ]);
  const marker = 'UNIT_ONLY_GUIDE';
  await store.save('chapter-guide', marker);
  let retriedSystem = '';
  let planSeen = false;
  const model = new ScriptedProvider([
    ({ system }) => {
      assert.ok(system.includes(marker));
      throw new ProviderOutputLimit('chat_length');
    },
    ({ system, history, budgetPurpose }) => {
      planSeen = budgetPurpose === 'readback' && !JSON.stringify([system, history]).includes(marker);
      return { role: 'assistant', text: '', calls: [] };
    },
    async ({ system }) => {
      retriedSystem = system;
      assert.ok(system.includes(marker));
      await store.toggle(false);
      throw new DiagnosticFailure('incomplete_stream', 'fixture');
    },
    ({ system }) => {
      assert.equal(system, retriedSystem);
      return { role: 'assistant', text: '第一段。', calls: [] };
    },
    ({ system, history }) => {
      assert.ok(!JSON.stringify([system, history]).includes(marker));
      assert.ok(!system.includes('## 中文小说正文写作参考'));
      return { role: 'assistant', text: '第二段。', calls: [] };
    },
  ]);
  const author = '起草500字。';
  const tool = bookChapterTools(workspace, id, model, new SkillCatalog(skillsPath, store), author).find(
    ({ name }) => name === 'book_generate_chapter',
  )!;
  const snapshots: string[] = [];
  runs.start(session.id, author, async (ctx) => {
    const drafts = ctx.chapterDrafts!;
    await tool.execute(
      { chapterId: ref.id, mode: 'draft' },
      {
        ...ctx,
        chapterDrafts: {
          ...drafts,
          save(value) {
            snapshots.push(JSON.stringify(value));
            return drafts.save(value);
          },
        },
      },
    );
  });
  await expectCompleted(runs, session.id);
  assert.equal(planSeen, true);
  assert.ok(snapshots.some((text) => text.includes('第一段。')));
  assert.ok(snapshots.every((text) => !text.includes(marker)));
  const memory = await readFile(
    join(workspace.bookRoot(id), '.fiction-writer', 'memory.json'),
    'utf8',
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  assert.ok(!memory.includes(marker));
  assert.equal((await workspace.readDocument(id, ref)).body, '第一段。\n\n第二段。');
});

test('a reference that does not fit does not displace evidence or output in the chapter request', async () => {
  const provider: ModelProvider = new ScriptedProvider([]);
  provider.inputTokenBudget = 4096;
  const short = await skills.load('write-chapter');
  const guides = await skills.guides.readGuides(proseGuideIds);
  const scope = { kind: 'chapter', action: 'draft', chapterSkill: short } as const;
  const intent = { author: '起草新章。' };
  const blocks: WritingBlock[] = [
    { group: 'book', required: true, value: { style: '跟随老人看得见的事。' } },
    { group: 'previous', value: '把灯留在台阶上。' },
  ];
  const options = { budgetPurpose: 'chapter-writing', outputTarget: 3000 } as const;
  const baseline = buildWritingRequest(provider, scope, intent, blocks, options);
  const withReference = withChapterGuides(baseline, guides);
  assert.deepEqual(baseline.included, blocks);
  assert.equal(baseline.request.outputTarget, options.outputTarget);
  assert.deepEqual(withReference.request, baseline.request);
  assert.equal(withReference.included, baseline.included);
  assert.equal(withReference.chapterSkill, short);
});

test('the chapter tool writes with the short skill if optional prose assets are missing', async (t) => {
  const { id, session, runs, root, workspace } = await fixture(t);
  const shortRoot = join(root, 'skills');
  await mkdir(join(shortRoot, 'write-chapter'), { recursive: true });
  await copyFile(
    join(skillsPath, 'write-chapter', 'SKILL.md'),
    join(shortRoot, 'write-chapter', 'SKILL.md'),
  );
  const shortCatalog = new SkillCatalog(shortRoot);
  const short = await shortCatalog.load('write-chapter');
  const ref = { type: 'chapter', id: 'one' } as const;
  await workspace.writeChanges(id, [
    { ...ref, expect: null, fields: { title: '灯笼', order: 1 }, body: '' },
  ]);
  const text = '灯笼其实早熄了。';
  const model = new ScriptedProvider([
    ({ system }) => {
      assert.ok(system.includes(short));
      assert.ok(!system.includes('## 中文小说正文写作参考'));
      return { role: 'assistant', text, calls: [] };
    },
  ]);
  const { report, rows } = collectDiagnostics();
  const tool = bookChapterTools(workspace, id, model, shortCatalog, '起草第一章。').find(
    ({ name }) => name === 'book_generate_chapter',
  )!;
  runs.start(session.id, '起草第一章。', async (ctx) => {
    await tool.execute({ chapterId: ref.id, mode: 'draft' }, { ...ctx, diagnostic: report });
  });
  await expectCompleted(runs, session.id);
  assert.equal((await workspace.readDocument(id, ref)).body, text);
  assert.equal(
    rows.filter((row) => row.event === 'writing.guide' && row.fields.status === 'unavailable').length,
    5,
  );
  assert.equal(
    rows.find(({ event }) => event === 'skill.applied')?.fields.fingerprint,
    fingerprint(short),
  );
});

for (const reason of ['length', 'timeout'] as const) {
  test(`a complete usual write can execute after ${reason} without a recovery-specific argument cap`, async (t) => {
    const { id, session, runs, workspace, tool } = await fixture(t);
    const attempts: string[] = [];
    const body = 'The next scene must honor the ceasefire. '.repeat(115);
    const model = new ScriptedProvider([
      ({ spanId, onText }) => {
        attempts.push(spanId!);
        onText('PARTIAL RESPONSE');
        if (reason === 'timeout') throw new ProviderWholeBookDeadline(true, true);
        throw new ProviderOutputLimit('chat_length');
      },
      ({ tools, spanId, history }) => {
        attempts.push(spanId!);
        assert.ok(tools.some(({ name }) => name === tool.name));
        assert.ok(!JSON.stringify(history).includes('PARTIAL RESPONSE'));
        return {
          role: 'assistant',
          text: '',
          calls: [
            {
              name: tool.name,
              id: 'valid',
              args: JSON.stringify({ operations: [newSubject('ceasefire', body)] }),
            },
          ],
        };
      },
      () => ({ role: 'assistant', text: 'Saved.', calls: [] }),
    ]);
    const trace: string[] = [];
    runs.start(session.id, 'Save the ceasefire', async (ctx) => {
      await runAgent(
        {
          ...ctx,
          diagnostic(event) {
            trace.push(event);
          },
        },
        model,
        '',
        [],
        'Save the ceasefire',
        [tool],
      );
    });
    await expectCompleted(runs, session.id);
    assert.equal((await workspace.readDocument(id, { type: 'subject', id: 'ceasefire' })).body, body);
    assert.equal(new Set(attempts).size, 2);
    assert.equal(trace.filter((event) => event === 'workspace.document.committed').length, 1);
  });
}

test('inserting new prose has no editorial veto and precise edits still protect current manuscript', async (t) => {
  const { id, session, runs, workspace } = await fixture(t);
  const ref = { type: 'chapter', id: 'one' } as const;
  const old =
    'At the gates, Lian lowered the lantern before opening the iron door.\n\nThe lantern lit every narrow alley on a long walk back to the inn.';
  await workspace.writeChanges(id, [
    { ...ref, expect: null, fields: { title: 'Scene', order: 1 }, body: old },
  ]);
  const original = await workspace.readDocument(id, ref);
  const model = new ScriptedProvider([
    () => ({
      role: 'assistant',
      text: 'At the gates, Lian lowered the lantern before opening the iron door.\n\nThe wind picked up.',
      calls: [],
    }),
  ]);
  const tools = new Map(
    bookChapterTools(workspace, id, model, skills, 'Insert a new passage.').map((tool) => [
      tool.name,
      tool,
    ]),
  );
  runs.start(session.id, 'Insert a new passage.', async (ctx) => {
    await tools.get('book_generate_chapter')!.execute(
      {
        chapterId: 'one',
        mode: 'insert',
        insertion: { revision: original.revision, quote: 'opening the iron door', place: 'after' },
      },
      ctx,
    );
    const inserted = await workspace.readDocument(id, ref);
    assert.ok(inserted.body.includes('The wind picked up.'));
    assert.ok(inserted.body.endsWith(old.split('\n\n')[1]));
    const patch = tools.get('book_patch_chapter')!;
    const edits = [{ quote: 'The wind picked up.', replacement: 'The wind fell still.' }];
    await assert.rejects(patch.execute({ chapterId: 'one', revision: original.revision, edits }, ctx), {
      diagnosticReason: 'conflict',
    });
    // The only scripted model turn was consumed by insert, not by the patch.
    const receipt = await patch.execute({ chapterId: 'one', revision: inserted.revision, edits }, ctx);
    const patched = await workspace.readDocument(id, ref);
    assert.deepEqual(receipt, { ...ref, revision: patched.revision, status: 'committed' });
    assert.equal(patched.body, inserted.body.replace(edits[0].quote, edits[0].replacement));
  });
  await expectCompleted(runs, session.id);
});

test('work notes survive restart as context without dispatching or materializing any chapter', async (t) => {
  const { id, session, runs, workspace, root } = await fixture(t);
  const work = new BookWork(workspace, id);
  runs.start(session.id, 'Prepare 500 chapters but do not write prose.', async (ctx) => {
    await work
      .tool()
      .execute({ summary: 'Prepare 500 chapters', chapters: 500, delivery: 'catalog' }, ctx);
    await work.finish(ctx);
  });
  await runs.wait(session.id);
  assert.equal(runs.get(session.id)?.run?.taskOutcome, 'incomplete');
  const reopened = new RunManager(join(root, 'state'), new Journal(() => {}));
  await reopened.init();
  assert.equal(
    (await workspace.readBook(id)).documents.filter(({ type }) => type === 'chapter').length,
    0,
  );
  reopened.start(session.id, 'Continue with the preparation.', async (ctx) => {
    assert.equal(ctx.bookWorkNote?.chapters, 500);
    assert.equal(ctx.history?.lines[ctx.bookWorkNote!.authorLine].role, 'user');
    await bookApplyChangesTool(workspace, id).execute({ operations: [newSubject('from-resume')] }, ctx);
  });
  await reopened.wait(session.id);
  assert.equal(
    (await workspace.readDocument(id, { type: 'subject', id: 'from-resume' })).body,
    newSubject('from-resume').body,
  );
});

test('a retained legacy goal exposes paced identity pages without marking missing prose done', async (t) => {
  const { id, session, runs, workspace, root } = await fixture(t);
  const author = 'Write a hundred chapters.';
  const registered = Array.from({ length: 62 }, (_, i) => `c${i + 1}`);
  runs.start(session.id, author, (ctx) =>
    ctx.saveNovelTask({
      originalLine: ctx.authorLine!,
      expectedChapters: 100,
      chapterIds: registered,
      knownCatalog: [],
      pendingReferences: [],
    }),
  );
  await runs.wait(session.id);
  const reopened = new RunManager(join(root, 'state'), new Journal(() => {}));
  await reopened.init();
  reopened.start(session.id, 'Continue.', async (ctx) => {
    const work = new BookWork(workspace, id);
    const note = work.tool();
    const first = await note.execute({}, ctx);
    const last = await note.execute({ offset: 60 }, ctx);
    assert.deepEqual(first, {
      note: undefined,
      legacy: { chapters: 100, chapterIds: registered.slice(0, 60), nextOffset: 60 },
    });
    assert.deepEqual(last, {
      note: undefined,
      legacy: { chapters: 100, chapterIds: registered.slice(60) },
    });
    const tools = work.observe(bookApplyChangesTool(workspace, id));
    await tools.execute(
      {
        operations: [
          {
            type: 'chapter',
            id: registered[0],
            action: 'create',
            fields: { title: 'At the dock', order: 1 },
          },
        ],
      },
      ctx,
    );
    await note.execute(
      { summary: 'Finish the previously requested hundred chapters.', chapters: 100, delivery: 'prose' },
      ctx,
    );
    await work.finish(ctx);
  });
  await reopened.wait(session.id);
  assert.equal(reopened.get(session.id)?.run?.taskOutcome, 'partial');
  const result = await workspace.readDocument(id, { type: 'chapter', id: registered[0] });
  assert.equal(result.body, '');
});

test('the book summary counts all catalog and prose beyond a page without packaging manuscripts', async (t) => {
  const { workspace, id } = await fixture(t);
  const chapters = Array.from({ length: 72 }, (_, i) => ({
    type: 'chapter' as const,
    id: 'catalog-' + (i + 1),
    expect: null,
    fields: { title: 'Catalog entry ' + (i + 1), order: i + 1 },
    body: i === 71 ? 'Not included in the summary.' : '',
  }));
  assert.equal((await workspace.writeChanges(id, chapters)).error, undefined);
  const outline = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
  assert.equal(
    (
      await workspace.writeChanges(id, [
        { ...outline, expect: outline.revision, body: 'An outline, not chapter prose.' },
        {
          type: 'subject',
          id: 'card',
          expect: null,
          fields: { kind: 'character', name: 'Neri' },
          body: 'A private subject note.',
        },
        { type: 'clue', id: 'future', expect: null, fields: { title: 'Clue' }, body: '' },
      ])
    ).error,
    undefined,
  );
  const { value } = await readBookContext(
    workspace,
    id,
    { index: 'summary' },
    new AbortController().signal,
  );
  assert.ok('index' in value && value.index === 'summary' && 'chapters' in value);
  assert.deepEqual(value.chapters, { catalog: 72, withProse: 1, withoutProse: 71 });
  assert.deepEqual(value.subjects, { total: 1, withBody: 1 });
  assert.deepEqual(value.clues, { total: 1, withBody: 0 });
  assert.ok(value.outline?.bodyLength);
  assert.equal(value.diagnosticCount, 0);
  assert.doesNotMatch(
    JSON.stringify(value),
    /Private subject note|An outline, not chapter prose|Not included in the summary|catalog-72/i,
  );
});

test('book_patch_chapter commits multi-block paragraph edits end-to-end with revision protection', async (t) => {
  const { id, session, runs, workspace } = await fixture(t);
  const ref = { type: 'chapter', id: 'ch-66' } as const;
  const initialBody = [
    '第一段：瓦坎达战场火光冲天。',
    '第二段：灭霸正欲带着无限手套撤离。',
    '第三段：众人全力拦截。',
    '第四段：手套留在地球，灭霸侥幸逃向花园。',
  ].join('\n\n');
  await workspace.writeChanges(id, [
    { ...ref, expect: null, fields: { title: '第六十六章', order: 66 }, body: initialBody },
  ]);
  const doc = await workspace.readDocument(id, ref);
  const patchTool = bookChapterTools(workspace, id, new ScriptedProvider([]), skills, '修订剧情').find(
    ({ name }) => name === 'book_patch_chapter',
  )!;
  runs.start(session.id, '修订第66章', async (ctx) => {
    const receipt = (await patchTool.execute(
      {
        chapterId: ref.id,
        revision: doc.revision,
        blocks: [
          {
            from: 2,
            to: 3,
            replacement: '第二段：众人合力斩落无限手套。\n\n第三段：无限手套重重砸落在瓦坎达焦土上。',
          },
          {
            from: 4,
            to: 4,
            replacement: '第四段：失去手套的灭霸重伤遁入空间裂缝逃往花园，众人决定立即追击。',
          },
        ],
      },
      ctx,
    )) as { status: string; revision: string };
    assert.equal(receipt.status, 'committed');
    const updated = await workspace.readDocument(id, ref);
    assert.equal(updated.revision, receipt.revision);
    assert.equal(
      updated.body,
      [
        '第一段：瓦坎达战场火光冲天。',
        '第二段：众人合力斩落无限手套。',
        '第三段：无限手套重重砸落在瓦坎达焦土上。',
        '第四段：失去手套的灭霸重伤遁入空间裂缝逃往花园，众人决定立即追击。',
      ].join('\n\n'),
    );
  });
  await expectCompleted(runs, session.id);
});
