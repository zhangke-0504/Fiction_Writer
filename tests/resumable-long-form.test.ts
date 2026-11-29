import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inputEstimate, planModelBudget } from '../electron/agent/context-budget.js';
import { runAgent } from '../electron/agent/loop.js';
import type { AssistantTurn, ModelProvider } from '../electron/agent/model.js';
import { NovelTools } from '../electron/agent/novel-tools.js';
import { ProviderOutputLimit } from '../electron/agent/provider.js';
import { RunManager } from '../electron/agent/runs.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { BookTaskScope } from '../electron/agent/task-scope.js';
import { Journal } from '../electron/journal.js';
import { WorkspaceService } from '../electron/workspace.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const reply = (text: string): AssistantTurn => ({ role: 'assistant', text, calls: [] });
function use(id: string, name: string, args: object): AssistantTurn {
  return { ...reply(''), calls: [{ id, name, args: JSON.stringify(args) }] };
}

for (const total of [100, 1_000]) {
  test(`one live Run delivers all ${total} chapters after independent output limits`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'fw-long-form-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
    await workspace.init();
    const book = await workspace.createBook({ title: '旧港记事', summary: '青铜印的来历。' });
    const runs = new RunManager(join(root, 'state'), new Journal(() => {}));
    await runs.init();
    const session = await runs.create({ cwd: workspace.bookRoot(book.id), bookId: book.id }, 'test');
    const skills = new SkillCatalog('skills');
    const ids = Array.from({ length: total }, (_, i) => `ch-${String(i + 1).padStart(4, '0')}`);
    const early = '我把那枚边缘带缺口的青铜印留在账簿背后的夹层。EARLY_SEAL';
    assert.equal(
      (
        await workspace.writeChanges(book.id, [
          {
            type: 'chapter',
            id: ids[0],
            expect: null,
            fields: { title: '旧账簿', order: 1 },
            body: early,
          },
        ])
      ).error,
      undefined,
    );
    const original = await workspace.readDocument(book.id, { type: 'chapter', id: ids[0] });
    const diskReads = t.mock.method(
      workspace as unknown as { readAt(...args: unknown[]): Promise<unknown> },
      'readAt',
    );
    const prompt = `写一部完整的 ${total} 章小说，沿用现有第一章，用第一人称，在最后一章回收第一章账簿里青铜印的伏笔。`;
    const trace = collectDiagnostics();
    const outer: Array<{ response: AssistantTurn; chapter?: number; limit?: boolean }> = [];
    const add = (response: AssistantTurn) => outer.push({ response });
    add(
      use('scope', 'book_task_scope', {
        items: [{ operation: 'novel.register', id: book.id, count: total, purpose: '交付完整小说' }],
      }),
    );
    add(use('skill', 'skill_load', { name: 'generate-novel' }));
    for (let offset = 0; offset < total; offset += 32)
      add(
        use(`register-${offset}`, 'book_get_context', {
          novelGoal: {
            action: 'register',
            chapterOffset: offset,
            chapterIds: ids.slice(offset, offset + 32),
          },
        }),
      );
    for (let offset = 1; offset < total; offset += 32)
      add(
        use(`catalog-${offset}`, 'book_apply_changes', {
          operations: ids.slice(offset, offset + 32).map((id, i) => ({
            type: 'chapter',
            id,
            action: 'create',
            fields: { title: `篇章 ${offset + i + 1}`, order: offset + i + 1 },
          })),
        }),
      );
    add(use('outline-read', 'book_get_context', { type: 'outline', documentId: 'outline' }));
    const sectionWidth = total === 100 ? 1 : 32;
    for (let offset = 0; offset < total; offset += sectionWidth) {
      const section = ids
        .slice(offset, offset + sectionWidth)
        .map((id) => `<!-- chapter:${id} -->\n我沿着旧港的变化推进寻找青铜印的故事。`)
        .join('\n\n');
      add(
        use(`outline-${offset}`, 'book_apply_changes', {
          operations: [
            {
              type: 'outline',
              id: 'outline',
              action: 'update',
              ...(offset ? { append: section } : { body: section }),
            },
          ],
        }),
      );
    }
    add(
      use('subjects', 'book_generate_assets', {
        kind: 'subject',
        action: 'create',
        targets: [
          { id: 'seal', fields: { name: '青铜印', kind: 'item' } },
          { id: 'archivist', fields: { name: '守账人', kind: 'character' } },
        ],
      }),
    );
    add(
      use('clue', 'book_generate_assets', {
        kind: 'clue',
        action: 'create',
        targets: [
          {
            id: 'ledger-seal',
            fields: {
              title: '账簿里的青铜印',
              setupChapterId: ids[0],
              payoffChapterId: ids.at(-1),
              subjectIds: ['seal'],
            },
          },
        ],
      }),
    );
    for (let chapter = 2; chapter <= total; chapter++) {
      const last = chapter === total;
      const response = use(`draft-${chapter}`, 'book_generate_chapter', {
        chapterId: ids[chapter - 1],
        mode: 'draft',
        ...(last && {
          direction: '必须查阅第一章账簿背后夹层的青铜印原文再回收伏笔，承接上一章。',
          clueIds: ['ledger-seal'],
        }),
      });
      if (chapter === 5 || chapter === total - 1) outer.push({ response, chapter, limit: true });
      outer.push({ response, chapter });
    }
    add(reply('我已将整部作品保存。'));

    let activeChapter = 0;
    let unit = 0;
    let assetAttempt = 0;
    let outerDispatches = 0;
    let checkedLateEvidence = false;
    const assetIds = ['seal', 'archivist', 'ledger-seal'];
    const descriptions = [
      '## 稳定设定\n一枚边缘有缺口的青铜印，放在账簿夹层。',
      '## 稳定设定\n守账人负责旧港账簿，熟悉货物登记。',
      '## 可见线索\n我在账簿夹层发现缺角形状。\n\n## 回收真相\n缺角形状与码头的刻印相合，指明铜印归属。',
    ];
    const model: ModelProvider = {
      effort: 'high',
      async turn(req) {
        req.signal.throwIfAborted();
        req.onDispatch?.(req.spanId!);
        assert.ok(
          inputEstimate(req.system, req.history, req.tools) <=
            planModelBudget(model, req.budgetPurpose, req.outputTarget).inputTokens,
        );
        const firstTool = req.tools[0]?.name;
        if (req.tools.length === 1 && firstTool === 'check_book_scope')
          return use('approve', firstTool, { allowed: true });
        if (req.tools.length === 1 && firstTool === 'submit_story_descriptions') {
          const index = assetAttempt++ - 1;
          if (index < 0) throw new ProviderOutputLimit('chat_length');
          assert.ok(index < assetIds.length, 'no duplicate asset model request');
          return use(`asset-${index}`, firstTool, {
            items: [{ id: assetIds[index], body: descriptions[index] }],
          });
        }
        if (req.tools.length === 1 && firstTool === 'submit_chapter_beats')
          return use('beats', firstTool, { first: '沿着前文发展行动', second: '写完行动结果' });
        if (req.tools.length === 1 && firstTool === 'book_read_chapter')
          return use('early-readback', firstTool, { chapterId: ids[0], query: '账簿', length: 150 });
        if (req.directProse) {
          assert.ok(activeChapter >= 2);
          const round = unit++;
          if (activeChapter === total - 1 && round < 2) {
            req.onText('TRUNCATED_CHAPTER_CANDIDATE');
            throw new ProviderOutputLimit('responses_max_output_tokens');
          }
          if (activeChapter === total) {
            const evidence = JSON.stringify(req.history);
            assert.match(evidence, /EARLY_SEAL/u);
            assert.match(evidence, new RegExp(`正文 ${total - 1} 分段 3`, 'u'));
            assert.ok(evidence.includes(original.revision));
            assert.match(evidence, /第一人称/u);
            checkedLateEvidence = true;
          }
          return reply(`我走进旧港。正文 ${activeChapter} 分段 ${round + 1}。`);
        }
        outerDispatches++;
        const priorTool = req.history.filter((turn) => turn.role === 'tool').at(-1);
        if (priorTool) assert.equal(priorTool.result.ok, true, JSON.stringify(priorTool.result));
        const step = outer.shift();
        assert.ok(step, 'one author message should drive the goal to delivery');
        if (step.limit) {
          req.onText('TRUNCATED_OUTER_CANDIDATE');
          throw new ProviderOutputLimit();
        }
        if (step.chapter) {
          activeChapter = step.chapter;
          unit = 0;
        }
        assert.ok(step.response.calls.every(({ args }) => args.length <= 8_000));
        return step.response;
      },
    };
    runs.start(
      session.id,
      prompt,
      async (ctx) => {
        const scope = new BookTaskScope(ctx, prompt, model);
        const novel = new NovelTools(workspace, book.id, model, skills, { authorPrompt: prompt, scope });
        novel.captureStart((await workspace.readAll(book.id)).documents);
        await runAgent(
          ctx,
          model,
          'OUTER WRITING FIXTURE',
          [],
          prompt,
          [
            scope.tool(async () => (await workspace.readIndexed(book.id)).documents),
            ...skills.tools((name) => novel.skillApplied(name)),
            ...novel.tools(),
          ],
          novel,
        );
        await novel.assertFinished(ctx);
      },
      'high',
      trace.report,
    );
    await runs.wait(session.id);
    const state = runs.get(session.id);
    assert.equal(
      state.run?.status,
      'completed',
      JSON.stringify({
        error: state.run?.error,
        progress: state.run?.progress?.done,
        next: outer[0]?.response.calls[0]?.id,
        activeChapter,
        assetAttempt,
        recent: trace.rows.slice(-9).map(({ event, fields }) => ({
          event,
          lane: fields.lane,
          reason: fields.reason,
          estimatedInput: fields.estimatedInput,
        })),
      }),
    );
    assert.equal(state.run?.progress?.done, total);
    assert.ok(checkedLateEvidence);
    assert.ok(outerDispatches > 200);
    assert.ok(
      diskReads.mock.callCount() < total * 24,
      `avoidable Markdown loads: ${diskReads.mock.callCount()}`,
    );
    assert.equal(state.messages.filter(({ role }) => role === 'user').length, 1);
    assert.ok(trace.rows.filter(({ event }) => event === 'loop.window.started').length >= 2);
    assert.deepEqual(
      [
        ...new Set(
          trace.rows
            .filter(({ event }) => event === 'loop.window.started')
            .map(({ fields }) => fields.runId),
        ),
      ],
      [state.run?.id],
    );
    assert.doesNotMatch(JSON.stringify([state.messages, trace.rows]), /TRUNCATED_.*_CANDIDATE/u);
    assert.deepEqual(await workspace.readDocument(book.id, original), original);
    const { documents } = await workspace.readIndexed(book.id);
    const chapters = documents.filter(({ type }) => type === 'chapter');
    assert.deepEqual(
      chapters.map(({ id }) => id),
      ids,
    );
    chapters
      .slice(1)
      .forEach(({ body }, i) => assert.match(body, new RegExp(`正文 ${i + 2} 分段`, 'u')));
    assert.equal(chapters.at(-2)!.body.match(/正文 \d+ 分段 \d+/gu)?.length, 3);
    const chapterCommits = trace.rows.filter(
      ({ event, fields }) =>
        event === 'workspace.document.committed' &&
        fields.docType === 'chapter' &&
        fields.lane === 'draft',
    );
    assert.equal(chapterCommits.length, total - 1);
    assert.equal(new Set(chapterCommits.map(({ fields }) => fields.documentRef)).size, total - 1);
  });
}
