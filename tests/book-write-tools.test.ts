import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import {
  bookReadTools,
  readBookContext,
  type BookContextArgs,
} from '../electron/agent/book-read-tools.js';
import { recallBookMemory } from '../electron/agent/book-memory.js';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import { BookWork } from '../electron/agent/book-work.js';
import type { ModelProvider, ModelRequest } from '../electron/agent/model.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import type { TaskOutcome } from '../shared/contracts.js';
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
import { transfer } from './manuscript-race-fixture.js';
import { RunManager, type RunContext } from '../electron/agent/runs.js';
import { ScriptedProvider, type Script } from '../electron/agent/scripted.js';
import { projectReadResult } from '../electron/agent/tool-context.js';
import { webResearchTools, webSourceFingerprint } from '../electron/agent/web-research.js';
import { Journal } from '../electron/journal.js';
import { ReadProbe } from '../electron/read-probe.js';
import { EditReviewStore } from '../electron/edit-review.js';
import { WorkspaceService } from '../electron/workspace.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import { captureWritingRequests } from './writing-request-fixture.js';
import { DiagnosticFailure } from '../electron/diagnostics/trace.js';

async function fixture(t: TestContext, observeReview = false) {
  const root = await mkdtemp(join(tmpdir(), 'fw-book-write-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const review = observeReview ? new EditReviewStore(join(root, 'state')) : undefined;
  await review?.init();
  const notifications: string[] = [];
  const workspace = new WorkspaceService({
    libraryRoot: join(root, 'library'),
    review,
    onChange: observeReview ? (_id, _docs, changeId) => notifications.push(changeId) : undefined,
  });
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
  return { workspace, id, runs, session, tool, execute, root, review, notifications };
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

test('inventory and delivery counts survive body eviction without reading the whole book', async (t) => {
  const { id, session, runs, workspace } = await fixture(t);
  const signal = new AbortController().signal;
  const probe = new ReadProbe();
  const ws = new WorkspaceService({
    libraryRoot: workspace.libraryRoot,
    probe,
    indexBudgets: { bodies: 800 },
  });
  await ws.init();
  const chapters = Array.from({ length: 10 }, (_, i) => ({
    type: 'chapter' as const,
    id: 'n' + i,
    expect: null,
    fields: { order: i + 1, title: '标题' },
    body: i === 0 ? ' \t\r\n' : '🔑'.repeat(500),
  }));
  assert.equal((await workspace.writeChanges(id, chapters)).committed.length, 10);
  const summary = () => readBookContext(ws, id, { index: 'summary' }, signal);
  const cold = await summary();
  assert.ok('chapters' in cold.value);
  assert.deepEqual(cold.value.chapters, { catalog: 10, withProse: 9, withoutProse: 1 });
  await probe.run('warm', async () => {
    assert.deepEqual(await summary(), cold);
    ws.discardIndex(true);
    assert.deepEqual(await summary(), cold);
    for (const delivery of ['catalog', 'prose']) {
      const work = new BookWork(ws, id);
      runs.start(session.id, delivery, async (ctx) => {
        await work.tool().execute({ summary: delivery, chapters: 10, delivery }, ctx);
        await work.finish(ctx);
      });
      await expectCompleted(runs, session.id);
      assert.equal(
        runs.get(session.id).run?.taskOutcome,
        delivery === 'prose' ? 'incomplete' : undefined,
      );
    }
  });
  for (const op of ['full', 'decode', 'parse']) assert.equal(probe.inspect()['io:warm:' + op] ?? 0, 0);
  const current = await workspace.readDocument(id, chapters[1]);
  assert.ok(
    (await workspace.writeChanges(id, [{ ...current, expect: current.revision, body: '   ' }])).committed
      .length,
  );
  const next = await probe.run('changed', summary);
  assert.ok('chapters' in next.value && next.value.chapters.withProse === 8);
  assert.equal(probe.inspect()['io:changed:full'], 1);
  ws.discardIndex();
  assert.deepEqual(await probe.run('rebuilt', summary), next);
  assert.equal(probe.inspect()['io:rebuilt:full'], 12);
});

test('metadata pages use verified facts; only eligible page members supply text', async (t) => {
  const { workspace, id } = await fixture(t);
  const signal = new AbortController().signal;
  const probe = new ReadProbe();
  const ws = new WorkspaceService({ libraryRoot: workspace.libraryRoot, probe });
  const direct = new WorkspaceService({ libraryRoot: workspace.libraryRoot, directReads: true });
  await Promise.all([ws.init(), direct.init()]);
  const outline = await workspace.readDocument(id, { type: 'outline', id: 'outline' });
  const chapters = Array.from({ length: 63 }, (_, i) => ({
    type: 'chapter' as const,
    id: 'row' + i,
    expect: null,
    fields: { title: '长'.repeat(130), order: i + 1 },
    body: i ? '正文' : '   ',
  }));
  const assets = Array.from({ length: 46 }, (_, i) => ({
    type: 'subject' as const,
    id: 'row' + String(i).padStart(2, '0'),
    expect: null,
    fields: { name: '资料', kind: 'item' as const },
    body: i === 0 ? '资料'.repeat(3200) : '短资料',
  }));
  assert.equal((await workspace.writeChanges(id, [...chapters, ...assets])).error, undefined);
  const file = join(ws.bookRoot(id), 'outline.md');
  await writeFile(file, '<!-- beat:z -->\n<!-- beat:a -->\n<!-- beat:z -->');
  const stamp = (id: string) => ({ id, revision: outline.revision, status: 'committed' as const });
  const get = (args: BookContextArgs, service = ws, budget = 16000) =>
    readBookContext(service, id, args, signal, stamp, budget);
  await get({ index: 'summary' });
  ws.discardIndex(true);
  await probe.run('catalog', async () => {
    for (const args of [
      { index: 'chapters' },
      { index: 'chapters', offset: 60 },
      { index: 'beats' },
      { index: 'subjects' },
      {},
    ] as BookContextArgs[]) {
      for (const limit of [16000, 230]) {
        const actual = await get(args, ws, limit);
        assert.deepEqual(actual, await get(args, direct, limit));
        assert.doesNotMatch(JSON.stringify(actual), /"(?:references|body|beats)":/);
      }
    }
    const beats = await get({ index: 'beats' });
    assert.ok('rows' in beats.value);
    assert.deepEqual(beats.value.rows, [{ id: 'z' }, { id: 'a' }]);
    const index = await get({ index: 'chapters' });
    assert.ok('rows' in index.value);
    assert.deepEqual(index.value.rows[0], {
      id: 'row0',
      title: '长'.repeat(120),
      order: 1,
      hasBody: false,
      humanization: 'revision_changed',
    });
    await assert.rejects(get({ documentId: 'row10' }), /不唯一/);
  });
  assert.equal(probe.inspect()['io:catalog:full'] ?? 0, 0);
  const args = { type: 'subject' as const, offset: 45, includeBodies: true };
  assert.deepEqual(await probe.run('short', () => get(args)), await get(args, direct));
  assert.equal(probe.inspect()['io:short:full'], 1);
  const only = await probe.run('only', () => get({ documentId: 'row1' }));
  assert.ok('document' in only.value && only.value.document.body === '正文');
  assert.equal(probe.inspect()['io:only:full'], 1);
  // Change the selected body between the fact pass and its strong reread.
  const pause = probe.pause.bind(probe);
  let changed = false;
  t.mock.method(probe, 'pause', async (point: string, signal?: AbortSignal) => {
    if (point === 'indexed' && !changed) {
      changed = true;
      await writeFile(file, '改过的大纲');
    }
    return pause(point, signal);
  });
  const outlineArgs = { type: 'outline' as const, includeBodies: true };
  assert.deepEqual(await get(outlineArgs), await get(outlineArgs, direct));
  assert.ok(changed);
});

test('each automatically placed chapter checks the current saved catalog before commit', async (t) => {
  const { execute, workspace, id } = await fixture(t);
  const create = (id: string) => ({ type: 'chapter', id, action: 'create', fields: { title: id } });
  const result = await execute([create('one'), create('two')]);
  assert.equal(result.failure, undefined);
  const list = async () =>
    (await workspace.readFacts(id)).documents
      .filter((d) => d.type === 'chapter')
      .map((d) => [d.id, d.fields.order]);
  assert.deepEqual(await list(), [
    ['one', 1],
    ['two', 2],
  ]);
  const write = workspace.writeChanges.bind(workspace);
  let touched = false;
  t.mock.method(workspace, 'writeChanges', async (...args: Parameters<typeof write>) => {
    const file = join(workspace.bookRoot(id), 'chapters', 'one.md');
    await writeFile(file, (await readFile(file, 'utf8')) + '外部编辑');
    touched = true;
    return write(...args);
  });
  await execute([create('three')]);
  assert.ok(touched);
  assert.deepEqual(await list(), [
    ['one', 1],
    ['two', 2],
  ]);
});

for (const via of ['strong', 'desktop'] as const)
  test(
    'a transfer between fact batches cannot fulfill a two-chapter prose delivery: ' + via,
    async (t) => {
      const { ws, book, signal, during, probe } = await transfer(t, 'diagnostics', false);
      const summary = () => readBookContext(ws, book, { index: 'summary' }, signal);
      await summary();
      ws.discardIndex(true);
      const outcomes: string[] = [];
      const ctx = {
        session: { bookId: book },
        signal,
        authorLine: 0,
        saveBookWorkNote: async () => {},
        taskOutcome: (value: string) => outcomes.push(value),
      } as unknown as RunContext;
      const finish = async (delivery: 'prose' | 'catalog', chapters: number) => {
        const work = new BookWork(ws, book);
        await work.tool().execute({ summary: delivery, chapters, delivery }, ctx);
        await work.finish(ctx);
      };
      await during(() => finish('prose', 2), via);
      assert.deepEqual(outcomes, ['incomplete']);
      await probe.run('settled', async () => {
        await finish('catalog', 6);
        assert.deepEqual(outcomes, ['incomplete']);
        const { value } = await summary();
        assert.ok('chapters' in value);
        assert.deepEqual(value.chapters, { catalog: 6, withProse: 1, withoutProse: 5 });
        const page = await readBookContext(ws, book, { index: 'chapters' }, signal);
        assert.ok('rows' in page.value);
        assert.deepEqual(
          page.value.rows.filter((row) => 'hasBody' in row && row.hasBody).map((row) => row.id),
          ['ch-6'],
        );
      });
      assert.equal(probe.inspect()['io:settled:full'] ?? 0, 0);
    },
  );

for (const index of ['summary', 'chapters'] as const)
  test(
    'a rejected desktop save corrects an active ' + index + ' without a later changed chapter',
    async (t) => {
      const { ws, book, signal, during } = await transfer(t, 'diagnostics', false);
      const read = () => readBookContext(ws, book, { index }, signal);
      await read();
      const page = await during(read, 'desktop', 'onlyFirst');
      assert.deepEqual(page, await read());
      if ('chapters' in page.value)
        assert.deepEqual(page.value.chapters, { catalog: 6, withProse: 0, withoutProse: 6 });
      else {
        assert.ok('rows' in page.value);
        assert.equal(page.value.rows.length, 6);
        assert.ok(page.value.rows.every((row) => 'hasBody' in row && row.hasBody === false));
      }
    },
  );

for (const query of ['summary', 'chapters', 'prose', 'catalog'] as const)
  test('a missing member confirmed during ' + query + ' removes a chapter from delivery', async (t) => {
    const { ws, book, signal, removeDuring } = await transfer(t, 'diagnostics', false);
    await ws.readFacts(book, signal);
    ws.discardIndex(true);
    if (query === 'summary' || query === 'chapters') {
      const page = await removeDuring(() => readBookContext(ws, book, { index: query }, signal));
      if ('chapters' in page.value)
        assert.deepEqual(page.value.chapters, { catalog: 5, withProse: 0, withoutProse: 5 });
      else {
        assert.ok('rows' in page.value);
        assert.deepEqual(
          page.value.rows.map((d) => d.id),
          ['ch-2', 'ch-3', 'ch-4', 'ch-5', 'ch-6'],
        );
        assert.ok(page.value.rows.every((d) => 'hasBody' in d && !d.hasBody));
      }
    } else {
      const outcomes: string[] = [];
      const ctx = {
        session: { bookId: book },
        signal,
        authorLine: 0,
        saveBookWorkNote: async () => {},
        taskOutcome: (v: string) => outcomes.push(v),
      } as unknown as RunContext;
      const work = new BookWork(ws, book);
      await work
        .tool()
        .execute({ summary: query, delivery: query, chapters: query === 'catalog' ? 6 : 1 }, ctx);
      await removeDuring(() => work.finish(ctx));
      assert.deepEqual(outcomes, ['incomplete']);
    }
    assert.equal((await ws.readAll(book)).documents.filter((d) => d.type === 'chapter').length, 5);
  });

for (const repair of ['original', 'reordered', 'patch'] as const)
  test('one stale description is not settled by another update to that card: ' + repair, async (t) => {
    const { workspace, id, runs, session, tool, execute, root } = await fixture(t);
    await execute([newSubject('one', 'corrupted')]);
    const ref = { type: 'subject' as const, id: 'one' };
    const read = () => workspace.readDocument(id, ref);
    const outcomes: string[] = [];
    runs.start(session.id, 'Edit two fields and prepare a chapter', async (ctx) => {
      const work = new BookWork(workspace, id);
      const save = work.observe(tool);
      const change = { ...ref, action: 'update', revision: (await read()).revision };
      await work.tool().execute({ summary: 'plan', delivery: 'catalog', chapters: 1 }, ctx);
      await assert.rejects(
        save.execute(
          {
            operations: [
              { ...change, fields: { name: 'new' } },
              { ...change, body: 'corrected' },
              { type: 'chapter', action: 'create', fields: { title: 'One', order: 1 }, id: 'first' },
            ],
          },
          ctx,
        ),
        { diagnosticReason: 'partial_write' },
      );
      await work.finish(ctx);
      outcomes.push(runs.get(session.id).run!.taskOutcome!);
      await save.execute(
        { operations: [{ ...change, fields: { name: 'again' }, revision: (await read()).revision }] },
        ctx,
      );
      await work.finish(ctx);
      outcomes.push(runs.get(session.id).run!.taskOutcome!);
      const { revision } = await read();
      if (repair === 'patch') {
        const patch = bookChapterTools(workspace, id, new ScriptedProvider([]), skills, 'update').find(
          (t) => t.name === 'book_patch_asset',
        )!;
        await work
          .observe(patch)
          .execute({ kind: ref.type, id: ref.id, revision, quote: 'rup', replacement: 'rec' }, ctx);
      } else {
        const operation =
          repair === 'reordered'
            ? { body: 'corrected', revision, action: 'update', ...ref }
            : { ...change, body: 'corrected', revision };
        await save.execute({ operations: [operation] }, ctx);
      }
      await work.finish(ctx);
      outcomes.push(runs.get(session.id).run!.taskOutcome!);
    });
    await expectCompleted(runs, session.id);
    assert.deepEqual(outcomes, ['partial', 'partial', 'fulfilled']);
    assert.equal((await read()).body, 'corrected');
    const restored = new RunManager(join(root, 'state'), new Journal(() => {}));
    await restored.init();
    assert.equal(restored.get(session.id).run?.taskOutcome, 'fulfilled');
    runs.start(session.id, 'Discuss the earlier note', async (ctx) =>
      new BookWork(workspace, id).finish(ctx),
    );
    await expectCompleted(runs, session.id);
    assert.equal(runs.get(session.id).run?.taskOutcome, undefined);
  });

for (const mode of ['replace', 'append'] as const)
  for (const second of ['independent', 'resume', 'new run'] as const)
    test('same chapter ' + mode + ': ' + second, async (t) => {
      const { workspace, id, runs, session } = await fixture(t);
      const ref = { type: 'chapter' as const, id: 'first' };
      const initial = await workspace.writeChanges(id, [
        { ...ref, fields: { order: 1, title: 'First' }, body: '起点。', expect: null },
      ]);
      assert.equal(initial.error, undefined);
      let revision = (await workspace.readDocument(id, ref)).revision;
      let generated = 0;
      const output = ['雨停了。', '雪落了。'];
      const author = '按安排写两次。';
      const reply = (text: string) => ({ role: 'assistant' as const, text, calls: [] });
      const run = async (count: number) => {
        let requested = 0;
        const provider: ModelProvider = new ScriptedProvider(
          Array.from({ length: 6 }, () => ({ tools, history }) => {
            if (!tools.length) return reply(output[generated++]);
            const last = history.at(-1);
            if (last?.role === 'tool') {
              assert.ok(last.result.ok);
              revision = (last.result.value as { revision: string }).revision;
            }
            if (requested++ === count) return reply('done');
            return {
              ...reply(''),
              calls: [
                {
                  id: 'publish' + requested,
                  name: 'book_generate_chapter',
                  args: JSON.stringify({
                    chapterId: ref.id,
                    mode,
                    revision,
                    direction: generated ? '写雪' : '写雨',
                    ...(generated > 0 && second === 'resume' && { resume: true }),
                  }),
                },
              ],
            };
          }),
        );
        runs.start(session.id, author, async (ctx) => {
          await runAgent(
            ctx,
            provider,
            '',
            [],
            author,
            bookChapterTools(workspace, id, provider, skills, author),
          );
        });
        await expectCompleted(runs, session.id);
      };
      if (second === 'new run') {
        await run(1);
        await run(1);
      } else await run(2);
      const expected = second === 'resume' ? 1 : 2;
      assert.equal(generated, expected);
      const saved = await workspace.readDocument(id, ref);
      assert.equal(saved.revision, revision);
      assert.equal(
        saved.body.trim(),
        mode === 'replace'
          ? output[expected - 1]
          : ['起点。', ...output.slice(0, expected)].join('\n\n'),
      );
      const receipts = (await readFile(join(runs.directory, session.id + '.jsonl'), 'utf8'))
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => JSON.parse(line).toolReceipt ?? []);
      assert.deepEqual(
        receipts.map((r) => r.commitCount),
        [1, expected - 1],
      );
      assert.equal(receipts[expected - 1].commits[0].revision, revision);
    });

test('two independent gaps on one document require two matching effects', async (t) => {
  const { workspace, id, session, runs, execute, tool } = await fixture(t);
  await execute([newSubject('one')]);
  const ref = { type: 'subject' as const, id: 'one' };
  const outcomes: string[] = [];
  runs.start(session.id, 'update both', async (ctx) => {
    const work = new BookWork(workspace, id);
    const save = work.observe(tool);
    await work.tool().execute({ summary: 'catalog', chapters: 1, delivery: 'catalog' }, ctx);
    const stale = { ...ref, action: 'update', revision: '0'.repeat(64) };
    await assert.rejects(
      save.execute(
        {
          operations: [
            { ...stale, fields: { name: 'target' } },
            { ...stale, body: 'target' },
            { type: 'chapter', id: 'one', action: 'create', fields: { order: 1, title: 'one' } },
          ],
        },
        ctx,
      ),
      { diagnosticReason: 'partial_write' },
    );
    for (const op of [{ body: 'target' }, { fields: { name: 'target', kind: 'character' } }]) {
      await save.execute(
        {
          operations: [{ ...stale, revision: (await workspace.readDocument(id, ref)).revision, ...op }],
        },
        ctx,
      );
      await work.finish(ctx);
      outcomes.push(runs.get(session.id).run!.taskOutcome!);
    }
  });
  await expectCompleted(runs, session.id);
  assert.deepEqual(outcomes, ['partial', 'fulfilled']);
});

for (const observation of ['stale', 'truncated', 'unrelated', 'current'] as const)
  test('a repaired card needs a current and complete handoff: ' + observation, async (t) => {
    const { workspace, id, session, runs, execute, tool } = await fixture(t);
    await execute([newSubject('one'), newSubject('other', 'fixed')]);
    const ref = { type: 'subject' as const, id: 'one' };
    const read = () => workspace.readDocument(id, ref);
    runs.start(session.id, 'correct description', async (ctx) => {
      const work = new BookWork(workspace, id);
      await work.tool().execute({ summary: 'catalog', delivery: 'catalog', chapters: 1 }, ctx);
      await assert.rejects(
        work.observe(tool).execute(
          {
            operations: [
              { ...ref, revision: '0'.repeat(64), action: 'update', body: 'fixed' },
              { type: 'chapter', id: 'start', action: 'create', fields: { title: 'start' } },
            ],
          },
          ctx,
        ),
        { diagnosticReason: 'partial_write' },
      );
      const author = async (body: string) => {
        const doc = await read();
        assert.equal(
          (await workspace.writeChanges(id, [{ ...doc, expect: doc.revision, body }])).error,
          undefined,
        );
      };
      await author(observation === 'truncated' ? 'fixed extra' : 'fixed');
      const reader = work.observe(
        bookReadTools(workspace, id).find((t) => t.name === 'book_get_context')!,
      );
      const value = await reader.execute(
        { type: ref.type, documentId: observation === 'unrelated' ? 'other' : 'one', length: 5 },
        ctx,
      );
      reader.onResultSent?.({ ok: true, value }, () => {});
      if (observation === 'stale') await author('different');
      await work.finish(ctx);
    });
    await expectCompleted(runs, session.id);
    assert.equal(
      runs.get(session.id).run?.taskOutcome,
      observation === 'current' ? 'fulfilled' : 'partial',
    );
  });

test('a chapter count without delivery and an unrelated rename do not manufacture a goal', async (t) => {
  const { workspace, id, session, runs, execute, tool } = await fixture(t);
  await execute([newSubject('one')]);
  const ref = { type: 'subject' as const, id: 'one' };
  const before = await workspace.readDocument(id, ref);
  runs.start(session.id, 'rename and keep a note', async (ctx) => {
    const work = new BookWork(workspace, id);
    await work.tool().execute({ summary: 'twenty chapters', chapters: 20 }, ctx);
    await work.observe(tool).execute(
      {
        operations: [{ ...ref, action: 'update', revision: before.revision, fields: { name: 'new' } }],
      },
      ctx,
    );
    await work.finish(ctx);
  });
  await expectCompleted(runs, session.id);
  assert.equal((await workspace.readDocument(id, ref)).fields.name, 'new');
  assert.equal(runs.get(session.id).run?.taskOutcome, undefined);
});

const deliveryCall = (id: string, name: string, args: object) => ({
  role: 'assistant' as const,
  text: '',
  calls: [{ id, name, args: JSON.stringify(args) }],
});
const applyCall = (id: string, ...operations: object[]) =>
  deliveryCall(id, 'book_apply_changes', { operations });
const catalogItem = {
  type: 'chapter',
  id: 'delivered',
  fields: { order: 1, title: 'One' },
  action: 'create',
};
const staleBase = '0'.repeat(64);
const endDelivery = { role: 'assistant' as const, text: 'done', calls: [] };
function previousResult({ history }: ModelRequest) {
  const last = history.at(-1);
  assert.equal(last?.role, 'tool');
  return last.result;
}
async function settleDelivery(
  f: Awaited<ReturnType<typeof fixture>>,
  steps: Script[],
  expected: TaskOutcome,
  chapters = 1,
  patches = false,
) {
  const { workspace, id, session, tool, runs, root } = f;
  const work = new BookWork(workspace, id);
  const provider = new ScriptedProvider(steps);
  const prompt = chapters ? '保存目录和指定资料。' : '更新指定资料。';
  const trace = collectDiagnostics();
  const { runId } = runs.start(
    session.id,
    prompt,
    async (ctx) => {
      if (chapters) await work.tool().execute({ summary: prompt, delivery: 'catalog', chapters }, ctx);
      await runAgent(
        ctx,
        provider,
        '',
        [],
        prompt,
        [
          tool,
          ...bookReadTools(workspace, id),
          ...(patches ? bookChapterTools(workspace, id, provider, skills, prompt) : []),
        ].map((t) => work.observe(t)),
      );
      await work.finish(ctx);
    },
    'default',
    trace.report,
  );
  await expectCompleted(runs, session.id);
  assert.equal(steps.length, 0);
  if (patches) {
    assert.deepEqual(trace.rejected, []);
    assert.doesNotMatch(JSON.stringify(trace.rows), /ORIGINAL_MARK|PATCH_MARK|ANCHOR_MARK/);
  }
  const file = join(runs.directory, session.id + '.jsonl');
  const raw = await readFile(file, 'utf8');
  const reopened = new RunManager(join(root, 'state'), new Journal(() => {}));
  await reopened.init();
  assert.equal(await readFile(file, 'utf8'), raw);
  assert.deepEqual(
    [runs, reopened].map((m) => m.get(session.id).run?.taskOutcome),
    [expected, expected],
  );
  return raw
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      const r = JSON.parse(line).toolReceipt as ToolReceipt | undefined;
      return r?.runId === runId ? [r] : [];
    });
}
for (const mode of ['first success', 'name', 'body', 'unrelated', 'restored', 'all lost'] as const) {
  test('current evidence after a material commit: ' + mode, async (t) => {
    const f = await fixture(t);
    await f.execute([newSubject('one', 'initial')]);
    const ref = { type: 'subject' as const, id: 'one' };
    const read = () => f.workspace.readDocument(f.id, ref);
    const changes = { ...ref, action: 'update', fields: { name: 'target' }, body: 'desired' };
    const catalog = mode !== 'all lost';
    const original = await read();
    const immediate = mode === 'first success' || !catalog;
    let written = '';
    const steps: Script[] = [
      () =>
        applyCall(
          'start',
          { ...changes, revision: immediate ? original.revision : staleBase },
          ...(catalog ? [catalogItem] : []),
        ),
    ];
    if (!immediate)
      steps.push((req) => {
        assert.equal(previousResult(req).reason, 'partial_write');
        return applyCall('repair', { ...changes, revision: original.revision });
      });
    steps.push(
      async (req) => {
        assert.equal(previousResult(req).ok, true);
        const doc = await read();
        written = doc.revision;
        assert.equal(doc.fields.name, 'target');
        assert.equal(doc.body, 'desired');
        const fields = { ...doc.fields };
        if (mode === 'name' || !catalog) fields.name = original.fields.name;
        if (mode === 'unrelated') fields.kind = 'item';
        const body = mode === 'name' || mode === 'unrelated' ? doc.body : original.body;
        const result = await f.workspace.writeChanges(f.id, [
          { ...ref, expect: doc.revision, fields, body },
        ]);
        assert.equal(result.error, undefined);
        return deliveryCall('see', 'book_get_context', { type: ref.type, documentId: ref.id });
      },
      async (req) => {
        const page = previousResult(req).value as {
          pageState: string;
          document: { body: string; revision: string };
        };
        const current = await read();
        assert.equal(page.pageState, 'complete');
        assert.equal(page.document.revision, current.revision);
        assert.equal(page.document.body, current.body);
        return mode === 'restored'
          ? applyCall('restore', { ...changes, revision: current.revision })
          : endDelivery;
      },
    );
    if (mode === 'restored')
      steps.push((req) => {
        assert.ok(previousResult(req).ok);
        return endDelivery;
      });
    const expected = !catalog
      ? 'incomplete'
      : mode === 'restored' || mode === 'unrelated'
        ? 'fulfilled'
        : 'partial';
    const receipts = await settleDelivery(f, steps, expected, Number(catalog));
    assert.equal(receipts[immediate ? 0 : 1].commits[0].revision, written);
    assert.deepEqual(
      receipts.map((r) => r.commitCount),
      [...(immediate ? [1 + Number(catalog)] : [1, 1]), 0, ...(mode === 'restored' ? [1] : [])],
    );
  });
}

for (const order of [
  'full',
  'full metadata',
  'metadata full',
  'full metadata metadata',
  'metadata',
  'truncated',
] as const) {
  test('same revision delivery evidence: ' + order, async (t) => {
    const f = await fixture(t);
    await f.execute([newSubject('one', 'initial')]);
    const ref = { type: 'subject' as const, id: 'one' };
    const stale = { ...ref, action: 'update', revision: staleBase };
    const steps: Script[] = [
      () =>
        applyCall(
          'start',
          { ...stale, fields: { name: 'target' } },
          { ...stale, body: 'desired' },
          catalogItem,
        ),
    ];
    const reads = order.split(' ');
    let revision = '';
    for (const [i, read] of reads.entries())
      steps.push(async (req) => {
        if (!i) {
          assert.equal(previousResult(req).reason, 'partial_write');
          const doc = await f.workspace.readDocument(f.id, ref);
          assert.equal(
            (
              await f.workspace.writeChanges(f.id, [
                {
                  ...ref,
                  expect: doc.revision,
                  fields: { ...doc.fields, name: 'target' },
                  body: 'desired',
                },
              ])
            ).error,
            undefined,
          );
          revision = (await f.workspace.readDocument(f.id, ref)).revision;
        } else assert.ok(previousResult(req).ok);
        return deliveryCall(
          'read' + i,
          'book_get_context',
          read === 'metadata'
            ? {}
            : { type: ref.type, documentId: ref.id, ...(read === 'truncated' && { length: 3 }) },
        );
      });
    steps.push((req) => {
      assert.ok(previousResult(req).ok);
      return endDelivery;
    });
    const rows = await settleDelivery(f, steps, reads.includes('full') ? 'fulfilled' : 'partial');
    assert.equal((await f.workspace.readDocument(f.id, ref)).revision, revision);
    assert.deepEqual(
      rows.map((r) => r.commitCount),
      [1, ...reads.map(() => 0)],
    );
  });
}

test('late evidence from an older revision cannot erase the current observation or supply a missing part', async (t) => {
  const f = await fixture(t);
  await f.execute([newSubject('one', 'initial')]);
  const ref = { type: 'subject' as const, id: 'one' };
  const stale = { ...ref, action: 'update', revision: staleBase };
  for (const latestBody of ['different', 'desired']) {
    const work = new BookWork(f.workspace, f.id);
    f.runs.start(f.session.id, 'update', async (ctx) => {
      await work.tool().execute({ summary: 'catalog', delivery: 'catalog', chapters: 1 }, ctx);
      const reader = work.observe(
        bookReadTools(f.workspace, f.id).find((t) => t.name === 'book_get_context')!,
      );
      await assert.rejects(
        work.observe(f.tool).execute(
          {
            operations: [
              { ...stale, fields: { name: 'target' } },
              { ...stale, body: 'desired' },
              ...(latestBody === 'different' ? [catalogItem] : [newSubject('another')]),
            ],
          },
          ctx,
        ),
        { diagnosticReason: 'partial_write' },
      );
      const authorRead = async (name: string, body: string) => {
        const doc = await f.workspace.readDocument(f.id, ref);
        assert.equal(
          (
            await f.workspace.writeChanges(f.id, [
              { ...ref, fields: { ...doc.fields, name }, expect: doc.revision, body },
            ])
          ).error,
          undefined,
        );
        return reader.execute({ type: ref.type, documentId: ref.id }, ctx);
      };
      const old = await authorRead('old', 'desired');
      const current = await authorRead('target', latestBody);
      for (const value of [current, old]) reader.onResultSent?.({ ok: true, value }, () => {});
      await work.finish(ctx);
    });
    await expectCompleted(f.runs, f.session.id);
    assert.equal(
      f.runs.get(f.session.id).run?.taskOutcome,
      latestBody === 'desired' ? 'fulfilled' : 'partial',
    );
  }
});

for (const mode of ['start', 'end', 'middle', 'retry', 'substring', 'truncated', 'stale'] as const) {
  test('outline addition: ' + mode, async (t) => {
    const f = await fixture(t, true);
    const ref = { type: 'outline' as const, id: 'outline' };
    const read = () => f.workspace.readDocument(f.id, ref);
    const addition = 'addition-marker\n\nsecond paragraph';
    const change = { ...ref, action: 'update', append: '  ' + addition + '\n' };
    const body =
      mode === 'start'
        ? addition + '\n\nrest'
        : mode === 'end'
          ? 'first\n\n' + addition + '   '
          : mode === 'substring'
            ? 'prefix ' + addition + ' end'
            : mode === 'truncated'
              ? addition + '\n\nmore'
              : 'first\n\n' + addition + '\n\nrest';
    const author = async (body: string) => {
      const doc = await read();
      assert.equal(
        (await f.workspace.writeChanges(f.id, [{ ...doc, expect: doc.revision, body }])).error,
        undefined,
      );
    };
    let revision = '';
    const steps: Script[] = [
      () => applyCall('start', { ...change, revision: staleBase }, catalogItem),
      async (req) => {
        assert.equal(previousResult(req).reason, 'partial_write');
        await author(body);
        revision = (await read()).revision;
        f.notifications.length = 0;
        return deliveryCall('read', 'book_get_context', {
          type: ref.type,
          documentId: ref.id,
          ...(mode === 'truncated' && { length: addition.length }),
        });
      },
      async (req) => {
        const page = previousResult(req).value as { document: { revision: string }; pageState: string };
        assert.equal(page.document.revision, revision);
        assert.equal(page.pageState, mode === 'truncated' ? 'partial' : 'complete');
        if (mode === 'stale') {
          await author('different');
          revision = (await read()).revision;
        }
        return mode === 'retry' ? applyCall('check', { ...change, revision }) : endDelivery;
      },
    ];
    if (mode === 'retry')
      steps.push((req) => {
        const result = previousResult(req).value as { results: { status: string }[] };
        assert.equal(result.results[0].status, 'unchanged');
        return endDelivery;
      });
    const expected = ['substring', 'truncated', 'stale'].includes(mode) ? 'partial' : 'fulfilled';
    const rows = await settleDelivery(f, steps, expected);
    assert.deepEqual(
      rows.map((r) => r.commitCount),
      mode === 'retry' ? [1, 0, 0] : [1, 0],
    );
    assert.equal((await read()).revision, revision);
    assert.deepEqual(f.review!.snapshot({ bookId: f.id }).runs, []);
    assert.equal(f.notifications.length, mode === 'stale' ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(rows), /addition-marker/);
  });
}

for (const [field, mode] of [
  ['setupChapterId', 'removed'],
  ['setupChapterId', 'retry'],
  ['payoffChapterId', 'removed'],
  ['setupBeatId', 'removed'],
  ['payoffBeatId', 'removed'],
  ['setupChapterId', 'present'],
  ['setupChapterId', 'omitted'],
  ['setupChapterId', 'stale'],
  ['setupChapterId', 'other gap'],
] as const) {
  test('clue association ' + field + ': ' + mode, async (t) => {
    const f = await fixture(t, true);
    const ref = { type: 'clue' as const, id: 'thread' };
    const read = () => f.workspace.readDocument(f.id, ref);
    const outline = await f.workspace.readDocument(f.id, { type: 'outline', id: 'outline' });
    const target = field.endsWith('BeatId') ? 'beat' : 'prior';
    const seeded = await f.workspace.writeChanges(f.id, [
      { ...outline, expect: outline.revision, body: '<!-- beat:beat -->' },
      { type: 'chapter', id: 'prior', expect: null, fields: { title: 'Prior', order: 2 }, body: '' },
      { ...ref, expect: null, fields: { title: 'Thread', [field]: target }, body: 'original' },
    ]);
    assert.equal(seeded.error, undefined);
    const change = { ...ref, action: 'update', fields: { [field]: null } };
    const author = async (remove: boolean) => {
      const doc = await read();
      const fields = { ...doc.fields };
      if (remove) delete fields[field];
      else fields[field] = target;
      assert.equal(
        (await f.workspace.writeChanges(f.id, [{ ...doc, expect: doc.revision, fields }])).error,
        undefined,
      );
    };
    let revision = '';
    const steps: Script[] = [
      () =>
        applyCall(
          'start',
          { ...change, revision: staleBase },
          ...(mode === 'other gap'
            ? [{ ...ref, action: 'update', body: 'desired', revision: staleBase }]
            : []),
          catalogItem,
        ),
      async (req) => {
        assert.equal(previousResult(req).reason, 'partial_write');
        if (mode !== 'present') await author(true);
        revision = (await read()).revision;
        f.notifications.length = 0;
        return deliveryCall('read', 'book_get_context', {
          type: ref.type,
          documentId: ref.id,
          ...(mode === 'omitted' && { revision: staleBase }),
        });
      },
      async (req) => {
        const page = previousResult(req).value as {
          document: { fields?: Record<string, string>; revision: string };
          pageState: string;
        };
        assert.equal(page.document.revision, revision);
        if (mode === 'omitted') assert.equal(page.document.fields, undefined);
        else {
          assert.ok(page.document.fields);
          assert.equal(page.document.fields[field], mode === 'present' ? target : undefined);
        }
        if (mode === 'stale') {
          await author(false);
          revision = (await read()).revision;
        }
        return mode === 'retry' ? applyCall('check', { ...change, revision }) : endDelivery;
      },
    ];
    if (mode === 'retry')
      steps.push((req) => {
        const result = previousResult(req).value as { results: { status: string }[] };
        assert.equal(result.results[0].status, 'unchanged');
        return endDelivery;
      });
    const rows = await settleDelivery(
      f,
      steps,
      ['removed', 'retry'].includes(mode) ? 'fulfilled' : 'partial',
      2,
    );
    assert.deepEqual(
      rows.map((r) => r.commitCount),
      mode === 'retry' ? [1, 0, 0] : [1, 0],
    );
    assert.equal((await read()).revision, revision);
    assert.deepEqual(f.review!.snapshot({ bookId: f.id }).runs, []);
    assert.equal(f.notifications.length, mode === 'stale' ? 1 : 0);
  });
}

for (const previous of ['written', 'conflict'] as const)
  test(
    'an intentional outline edit can extend a replacement or repair an addition: ' + previous,
    async (t) => {
      const f = await fixture(t);
      const ref = { type: 'outline' as const, id: 'outline' };
      const read = () => f.workspace.readDocument(f.id, ref);
      const change = { ...ref, action: 'update' };
      const revision = (await read()).revision;
      const first =
        previous === 'written' ? { body: 'begin', revision } : { append: 'end', revision: staleBase };
      const steps: Script[] = [
        () => applyCall('first', { ...change, ...first }, catalogItem),
        async (req) => {
          assert.equal(previousResult(req).ok, previous === 'written');
          return applyCall('second', {
            ...change,
            revision: (await read()).revision,
            ...(previous === 'written' ? { append: 'end' } : { body: 'begin\n\nend' }),
          });
        },
        (req) => {
          assert.ok(previousResult(req).ok);
          return previous === 'written'
            ? deliveryCall('read', 'book_get_context', { type: ref.type, documentId: ref.id })
            : endDelivery;
        },
      ];
      if (previous === 'written')
        steps.push((req) => {
          assert.ok(previousResult(req).ok);
          return endDelivery;
        });
      await settleDelivery(f, steps, 'fulfilled');
      assert.equal((await read()).body, 'begin\n\nend');
    },
  );

const targetCard = { type: 'subject', id: 'target-card' } as const;
const readCard = (id: string, args: BookContextArgs = {}) =>
  deliveryCall(id, 'book_get_context', { type: targetCard.type, documentId: targetCard.id, ...args });

for (const variant of ['same revision', 'metadata', 'truncated', 'full', 'restored', 'alone'] as const) {
  test('a contradicted delivery cannot revive after a narrow reread: ' + variant, async (t) => {
    const f = await fixture(t);
    await f.execute([newSubject(targetCard.id, 'initial')]);
    const read = () => f.workspace.readDocument(f.id, targetCard);
    const initial = await read();
    const catalog = variant !== 'alone';
    let submitted = '',
      reverted = '';
    const steps: Script[] = [
      () =>
        applyCall(
          'save',
          { ...targetCard, action: 'update', revision: initial.revision, body: 'wanted' },
          ...(catalog ? [catalogItem] : []),
        ),
      async (req) => {
        assert.ok(previousResult(req).ok);
        const doc = await read();
        submitted = doc.revision;
        assert.equal(doc.body, 'wanted');
        assert.equal(
          (await f.workspace.writeDocument(f.id, { ...doc, body: 'reverted' })).error,
          undefined,
        );
        return readCard('counter');
      },
      async (req) => {
        const doc = await read();
        reverted = doc.revision;
        const page = previousResult(req).value as { document: { revision: string; body: string } };
        assert.equal(page.document.revision, reverted);
        assert.equal(page.document.body, 'reverted');
        if (variant !== 'same revision') {
          assert.equal(
            (
              await f.workspace.writeChanges(f.id, [
                {
                  ...doc,
                  expect: doc.revision,
                  fields: { ...doc.fields, kind: 'item' },
                  body: variant === 'restored' ? 'wanted' : doc.body,
                },
              ])
            ).error,
            undefined,
          );
        }
        if (variant === 'truncated') return readCard('narrow', { length: 2 });
        if (variant === 'full' || variant === 'restored') return readCard('latest');
        return deliveryCall('metadata', 'book_get_context', {});
      },
      async (req) => {
        const current = await read();
        const page = previousResult(req).value as {
          document?: { revision: string; body?: string };
          documents?: { id: string; revision: string; body?: string }[];
        };
        const doc = page.document ?? page.documents?.find((row) => row.id === targetCard.id);
        assert.equal(doc?.revision, current.revision);
        assert.equal(current.revision === reverted, variant === 'same revision');
        assert.equal(
          doc?.body,
          variant === 'truncated'
            ? 're'
            : variant === 'full' || variant === 'restored'
              ? current.body
              : undefined,
        );
        assert.equal(current.body, variant === 'restored' ? 'wanted' : 'reverted');
        return endDelivery;
      },
    ];
    const expected = !catalog ? 'incomplete' : variant === 'restored' ? 'fulfilled' : 'partial';
    const rows = await settleDelivery(f, steps, expected, Number(catalog));
    assert.deepEqual(
      rows.map((r) => r.commitCount),
      [1 + Number(catalog), 0, 0],
    );
    assert.equal(rows[0].commits[0].revision, submitted);
  });
}

for (const variant of [
  'once',
  'unchanged',
  'stale',
  'stale and read',
  'read then stale',
  'already met',
  'reverted',
  'different goal',
] as const) {
  test('duplicate attempts preserve the effective submission: ' + variant, async (t) => {
    const f = await fixture(t, true);
    const already = variant === 'already met';
    await f.execute([newSubject(targetCard.id, already ? 'wanted' : 'initial'), catalogItem]);
    const read = () => f.workspace.readDocument(f.id, targetCard);
    const original = await read();
    const change = { ...targetCard, revision: original.revision, action: 'update', body: 'wanted' };
    const retry = variant !== 'once' && !already;
    const readAfter = variant === 'stale and read' || variant === 'reverted';
    let written = '';
    const steps: Script[] = [
      () => applyCall('save', change),
      async (req) => {
        assert.ok(previousResult(req).ok);
        const doc = await read();
        written = doc.revision;
        assert.equal(doc.body, 'wanted');
        if (!retry) return endDelivery;
        if (variant === 'read then stale') return readCard('before');
        if (variant === 'unchanged') return applyCall('again', { ...change, revision: written });
        if (variant === 'different goal')
          return applyCall('other', {
            ...targetCard,
            action: 'update',
            revision: original.revision,
            fields: { name: 'other' },
          });
        return applyCall('again', change);
      },
    ];
    if (variant === 'read then stale')
      steps.push((req) => {
        assert.ok(previousResult(req).ok);
        return applyCall('again', change);
      });
    if (retry)
      steps.push(async (req) => {
        const result = previousResult(req);
        if (variant === 'unchanged')
          assert.equal(
            (result.value as { results: { status: string }[] }).results[0].status,
            'unchanged',
          );
        else assert.equal(result.reason, 'conflict');
        if (variant === 'reverted')
          assert.equal(
            (await f.workspace.writeDocument(f.id, { ...(await read()), body: 'reverted' })).error,
            undefined,
          );
        return readAfter ? readCard('after') : endDelivery;
      });
    if (readAfter)
      steps.push((req) => {
        assert.equal(
          (previousResult(req).value as { document: { body: string } }).document.body,
          variant === 'reverted' ? 'reverted' : 'wanted',
        );
        return endDelivery;
      });
    const expected = already
      ? 'no_write_needed'
      : variant === 'reverted'
        ? 'incomplete'
        : variant === 'different goal'
          ? 'partial'
          : 'fulfilled';
    const rows = await settleDelivery(f, steps, expected);
    assert.equal(rows.length, 1 + Number(retry) + Number(readAfter || variant === 'read then stale'));
    assert.deepEqual(
      rows.flatMap((r) => r.commits).map((r) => r.revision),
      already ? [] : [written],
    );
    if (retry)
      assert.equal(
        rows[variant === 'read then stale' ? 2 : 1].outcome,
        variant === 'unchanged' ? 'ok' : 'failed',
      );
  });
}

const originalPatch = 'ANCHOR_MARK: ORIGINAL_MARK。';
const wantedPatch = 'ANCHOR_MARK: PATCH_MARK。';
const following = '独立的一段。';
const oldText = originalPatch + '\n\n' + following;
const newText = wantedPatch + '\n\n' + following;
const wordPatch = { quote: 'ORIGINAL_MARK', replacement: 'PATCH_MARK' };
const firstBlock = { from: 1, to: 1, replacement: '[P1] ' + wantedPatch };

// Real tool, receipt, author change and projected read. No manuscript or raw anchors in diagnostics.
async function localEdit(
  t: TestContext,
  scenario: {
    type: 'chapter' | 'subject' | 'clue';
    initial?: string;
    args: object;
    changed?: string;
    current?: string;
    conflict?: boolean;
    truncate?: boolean;
    restore?: boolean;
    expected: 'partial' | 'fulfilled';
  },
) {
  const f = await fixture(t, true);
  const { type, initial = oldText, changed = newText, current = changed, expected, conflict } = scenario;
  const ref = { type, id: 'original' };
  const chapter = type === 'chapter';
  const read = () => f.workspace.readDocument(f.id, ref);
  const fields = chapter
    ? { title: 'original', order: 2 }
    : type === 'subject'
      ? { name: 'original', kind: 'character' as const }
      : { title: 'original' };
  assert.equal(
    (await f.workspace.writeChanges(f.id, [{ ...ref, fields, body: initial, expect: null }])).error,
    undefined,
  );
  const base = await read();
  const tool = chapter ? 'book_patch_chapter' : 'book_patch_asset';
  const args = {
    ...(chapter ? { chapterId: ref.id } : { kind: type, id: ref.id }),
    revision: conflict ? staleBase : base.revision,
    ...scenario.args,
  };
  f.notifications.length = 0;
  let revision = '';
  const steps: Script[] = [
    () => applyCall('catalog', catalogItem),
    (req) => {
      assert.ok(previousResult(req).ok);
      return deliveryCall('patch', tool, args);
    },
    async (req) => {
      const patch = previousResult(req);
      if (conflict) assert.equal(patch.reason, 'conflict');
      else assert.ok(patch.ok, patch.reason ?? 'expected a patch');
      const saved = await read();
      revision = saved.revision;
      assert.equal(saved.body, conflict ? initial : changed);
      assert.equal(f.notifications.length, conflict ? 1 : 2);
      if (conflict) assert.equal(f.review!.snapshot({ bookId: f.id }).runs.length, 0);
      if (current !== saved.body)
        assert.equal(
          (await f.workspace.writeDocument(f.id, { ...saved, body: current })).error,
          undefined,
        );
      f.notifications.length = 0;
      return deliveryCall('read', 'book_get_context', {
        type,
        documentId: ref.id,
        ...(scenario.truncate && { length: 6 }),
      });
    },
    async (req) => {
      const page = previousResult(req).value as { document: { revision: string }; pageState: string };
      assert.equal(page.document.revision, (await read()).revision);
      assert.equal(page.pageState, scenario.truncate ? 'partial' : 'complete');
      return endDelivery;
    },
  ];
  if (scenario.restore)
    steps.splice(3, 0, async (req) => {
      const page = previousResult(req).value as { document: { revision: string } };
      const doc = await read();
      assert.equal(page.document.revision, doc.revision);
      assert.equal(doc.body, initial);
      assert.equal((await f.workspace.writeDocument(f.id, { ...doc, body: changed })).error, undefined);
      f.notifications.length = 0;
      return deliveryCall('restored', 'book_get_context', { type, documentId: ref.id });
    });
  const rows = await settleDelivery(f, steps, expected, chapter ? 2 : 1, true);
  assert.deepEqual(
    rows.map((r) => r.commitCount),
    [1, conflict ? 0 : 1, 0, ...(scenario.restore ? [0] : [])],
  );
  assert.equal(rows[1].outcome, conflict ? 'failed' : 'ok');
  if (!conflict) assert.equal(rows[1].commits[0].revision, revision);
  assert.doesNotMatch(JSON.stringify(rows), /ORIGINAL_MARK|PATCH_MARK|ANCHOR_MARK/);
  assert.equal((await read()).body, scenario.restore ? changed : current);
  assert.equal(f.notifications.length, 0);
}

for (const kind of ['blocks', 'edits', 'subject', 'clue'] as const) {
  for (const mode of ['keep', 'other', 'revert', 'restore', 'author', 'elsewhere', 'clipped'] as const) {
    test('local delivery ' + kind + ' / ' + mode, async (t) => {
      const type = kind === 'subject' || kind === 'clue' ? kind : 'chapter';
      const args =
        kind === 'blocks'
          ? { blocks: [firstBlock] }
          : kind === 'edits'
            ? { edits: [wordPatch] }
            : wordPatch;
      const current =
        mode === 'revert' || mode === 'restore'
          ? oldText
          : mode === 'other'
            ? wantedPatch + '\n\n作者调整另一段。'
            : mode === 'elsewhere'
              ? originalPatch + '\n\n' + wantedPatch
              : newText;
      await localEdit(t, {
        type,
        args,
        current,
        restore: mode === 'restore',
        conflict: ['author', 'elsewhere', 'clipped'].includes(mode),
        truncate: mode === 'clipped',
        expected: ['revert', 'elsewhere', 'clipped'].includes(mode) ? 'partial' : 'fulfilled',
      });
    });
  }
}

for (const mode of ['one reverted', 'shifted', 'ambiguous'] as const)
  test('independent local blocks: ' + mode, async (t) => {
    const old = ['intro', 'old A', 'between', 'old B', 'end'];
    const next = ['intro', 'new A', 'between', 'new B', 'end'];
    const current =
      mode === 'shifted'
        ? ['new intro', ...next]
        : mode === 'ambiguous'
          ? [...next, ...next]
          : [...next.slice(0, 3), 'old B', 'end'];
    await localEdit(t, {
      type: 'chapter',
      initial: old.join('\n\n'),
      changed: next.join('\n\n'),
      current: current.join('\n\n'),
      args: {
        blocks: [
          { from: 2, to: 2, replacement: 'new A' },
          { from: 4, to: 4, replacement: 'new B' },
        ],
      },
      expected: mode === 'shifted' ? 'fulfilled' : 'partial',
    });
  });
for (const mode of ['unrelated', 'reverted', 'ambiguous'] as const)
  test('paragraph gap local delivery: ' + mode, async (t) => {
    const pair = 'one LEFT\n\nRIGHT two';
    await localEdit(t, {
      type: 'chapter',
      initial: pair.replace('\n\n', '\n\n\n'),
      changed: pair,
      current:
        mode === 'unrelated'
          ? pair + '\n\nlast'
          : mode === 'ambiguous'
            ? pair + '\n\n' + pair
            : pair.replace('\n\n', '\n\n\n'),
      args: { paragraphGap: { left: 'LEFT', right: 'RIGHT' } },
      expected: mode === 'unrelated' ? 'fulfilled' : 'partial',
    });
  });
test('a changed local phrase does not satisfy an independent full description', async (t) => {
  const f = await fixture(t);
  await f.execute([newSubject('one', oldText)]);
  const ref = { type: 'subject' as const, id: 'one' };
  const doc = await f.workspace.readDocument(f.id, ref);
  const rows = await settleDelivery(
    f,
    [
      () =>
        applyCall(
          'start',
          { ...ref, action: 'update', revision: staleBase, body: newText + ' required suffix' },
          catalogItem,
        ),
      (req) => {
        assert.equal(previousResult(req).reason, 'partial_write');
        return deliveryCall('patch', 'book_patch_asset', {
          kind: ref.type,
          id: ref.id,
          revision: doc.revision,
          ...wordPatch,
        });
      },
      (req) => {
        assert.ok(previousResult(req).ok);
        return endDelivery;
      },
    ],
    'partial',
    1,
    true,
  );
  assert.deepEqual(
    rows.map((r) => r.commitCount),
    [1, 1],
  );
  assert.equal((await f.workspace.readDocument(f.id, ref)).body, newText);
});

for (const mode of ['all', 'middle reverted'] as const)
  test('multiple exact patches in one paragraph: ' + mode, async (t) => {
    const initial = 'intro a1 then a2 next a3 end.\n\nlast';
    const changed = 'intro longer1 then longer2 next longer3 end.\n\nlast';
    const current = (mode === 'all' ? changed : changed.replace('longer2', 'a2')).replace(
      'last',
      'edited',
    );
    await localEdit(t, {
      type: 'chapter',
      initial,
      changed,
      current,
      args: { edits: [1, 2, 3].map((i) => ({ quote: 'a' + i, replacement: 'longer' + i })) },
      expected: mode === 'all' ? 'fulfilled' : 'partial',
    });
  });
for (const mode of ['delete', 'restore', 'other sentence', 'wrong phrase'] as const)
  test('local delivery within one paragraph: ' + mode, async (t) => {
    const drop = mode === 'delete' || mode === 'restore';
    const initial = originalPatch + ' Second sentence.';
    const args = { ...wordPatch, ...(drop && { replacement: '' }) };
    const changed = initial.replace(args.quote, args.replacement);
    const current =
      mode === 'restore'
        ? initial + ' Author.'
        : mode === 'wrong phrase'
          ? 'Different.\n\nWrong: PATCH_MARK。 Second sentence.'
          : changed.replace('Second', 'Another');
    await localEdit(t, {
      type: 'subject',
      initial,
      changed,
      current,
      args,
      expected: mode === 'restore' || mode === 'wrong phrase' ? 'partial' : 'fulfilled',
    });
  });
test('a second intentional local revision supersedes the same submitted phrase', async (t) => {
  const f = await fixture(t);
  await f.execute([newSubject(targetCard.id, oldText)]);
  const read = () => f.workspace.readDocument(f.id, targetCard);
  const patch = async (id: string, quote: string, replacement: string) =>
    deliveryCall(id, 'book_patch_asset', {
      kind: targetCard.type,
      id: targetCard.id,
      revision: (await read()).revision,
      quote,
      replacement,
    });
  const rows = await settleDelivery(
    f,
    [
      () => applyCall('catalog', catalogItem),
      () => patch('first', wordPatch.quote, wordPatch.replacement),
      (req) => {
        assert.ok(previousResult(req).ok);
        return patch('second', wordPatch.replacement, 'final');
      },
      (req) => {
        assert.ok(previousResult(req).ok);
        return readCard('latest');
      },
      (req) => {
        assert.ok(previousResult(req).ok);
        return endDelivery;
      },
    ],
    'fulfilled',
    1,
    true,
  );
  assert.deepEqual(
    rows.map((r) => r.commitCount),
    [1, 1, 1, 0],
  );
  assert.equal((await read()).body, newText.replace('PATCH_MARK', 'final'));
});

for (const position of ['first', 'last'] as const)
  test('an exact sentence does not own its neighbour: ' + position, async (t) => {
    const initial = position === 'first' ? originalPatch + following : following + originalPatch;
    const changed = initial.replace(originalPatch, wantedPatch);
    await localEdit(t, {
      type: 'clue',
      initial,
      changed,
      current: changed.replace(following, '作者另写的一句。'),
      args: { quote: originalPatch, replacement: wantedPatch },
      expected: 'fulfilled',
    });
  });

test('repeating a submitted patch after its old quote disappeared keeps the anchor failure and commit', async (t) => {
  const f = await fixture(t);
  await f.execute([newSubject(targetCard.id, oldText), catalogItem]);
  const read = () => f.workspace.readDocument(f.id, targetCard);
  const patch = async (id: string) =>
    deliveryCall(id, 'book_patch_asset', {
      kind: targetCard.type,
      id: targetCard.id,
      revision: (await read()).revision,
      ...wordPatch,
    });
  const rows = await settleDelivery(
    f,
    [
      () => patch('first'),
      (req) => {
        assert.ok(previousResult(req).ok);
        return patch('again');
      },
      (req) => {
        assert.equal(previousResult(req).reason, 'patch_anchor');
        return endDelivery;
      },
    ],
    'fulfilled',
    1,
    true,
  );
  assert.deepEqual(
    rows.map((r) => [r.outcome, r.commitCount]),
    [
      ['ok', 1],
      ['failed', 0],
    ],
  );
  assert.equal((await read()).body, newText);
});
