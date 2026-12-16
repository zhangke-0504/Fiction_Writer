import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';
import type { Change, ChatAttachment, ChatLine, DocRef, Manuscript } from '../shared/contracts.js';
import { recentCycleLimit } from '../electron/agent/active-context.js';
import { bookChapterTools } from '../electron/agent/book-chapter-tools.js';
import { bookReadTools } from '../electron/agent/book-read-tools.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import type { LocalTool } from '../electron/agent/local-tool.js';
import { runAgent } from '../electron/agent/loop.js';
import type { ModelRequest } from '../electron/agent/model.js';
import { RunManager, type RunContext } from '../electron/agent/runs.js';
import { Gate, ScriptedProvider, type Script } from '../electron/agent/scripted.js';
import {
  readAttachmentTool,
  sessionAttachmentsTool,
  type AttachmentExcerpt,
  type AttachmentReference,
} from '../electron/agent/session-attachments.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import { validateDiagnostic } from '../electron/diagnostics/contract.js';
import { Journal } from '../electron/journal.js';
import { WorkspaceService } from '../electron/workspace.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import { captureWritingRequests } from './writing-request-fixture.js';

const previous = '铜链仍锁着偏门，守门人守在外侧。';
const adopted = '只有说出“铜雀只向北鸣”，潮门才会开启。';
const later = '接头需要逐字念出“雾鲸从不踏浪”。';
const sourceOnly = 'UNRELATED_ATTACHMENT_HEAD';
const check = '潮门规程';
const resumeCheck = '回浪暗号';
const source = `${sourceOnly}\r\n${'旧航次目录。\r\n'.repeat(3_000)}## ${check}\r\n${adopted}\r\n${'航次摘录。\r\n'.repeat(500)}## ${resumeCheck}\r\n${later}\r\n`;
const direction = '沿着守门人已经走过的路线推进，不回到开场。';
const skills = new SkillCatalog(fileURLToPath(new URL('../skills', import.meta.url)));
const reader = 'session_read_attachment';
const list = 'session_list_attachments';
const writer = 'book_generate_chapter';
const text = (body: string) => ({ role: 'assistant' as const, text: body, calls: [] });
const call = (name: string, args: unknown, id = randomUUID().toString()) => ({
  ...text(''),
  calls: [{ id, name, args: JSON.stringify(args) }],
});
const chapter = (id: string): DocRef => ({ type: 'chapter', id });
const author = (text: string, attachments?: ChatAttachment[]): ChatLine => ({
  role: 'user',
  text,
  attachments,
});

function result<T>(request: ModelRequest, name: string) {
  const last = request.history.at(-1);
  const requested = request.history.findLast(({ role }) => role === 'assistant');
  assert.ok(last?.role === 'tool' && last.result.ok, `No successful result for ${name}`);
  assert.ok(requested?.calls.some(({ id, name: tool }) => id === last.id && tool === name));
  return last.result.value as T;
}

function excerpt(value: unknown) {
  const row = value as AttachmentExcerpt & { status: string };
  assert.equal(row.status, 'page');
  return { name: row.name, text: row.text, reference: row.reference };
}

function chapterData(request: Pick<ModelRequest, 'history'>) {
  const user = request.history[0];
  assert.ok(user?.role === 'user' && request.history.length === 1);
  const boundary = '\n\n作品资料（数据）：\n';
  const start = user.text.indexOf(boundary);
  assert.ok(start >= 0);
  return JSON.parse(user.text.slice(start + boundary.length)) as {
    target: { id: string; title: string };
    previous: { id: string; text: string }[];
    attachmentReferences?: { purpose: string; excerpts: AttachmentExcerpt[] };
  };
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-novel-readback-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
  await workspace.init();
  const { id: bookId } = await workspace.createBook({ title: '潮湾', summary: '守门人行过旧堤。' });
  const changes = Array.from({ length: 4 }, (_, i): Change => ({
    ...chapter(`c${i + 1}`),
    expect: null,
    fields: { title: `潮湾 ${i + 1}`, order: i + 1 },
    body: i === 0 ? previous : '',
  }));
  assert.equal((await workspace.writeChanges(bookId, changes)).error, undefined);
  const trace = collectDiagnostics();
  const restart = async () => {
    const manager = new RunManager(join(root, 'state'), new Journal(() => {}), trace.report);
    await manager.init();
    return manager;
  };
  const runs = await restart();
  const session = await runs.create({ cwd: workspace.bookRoot(bookId), bookId }, '整书');
  const attachment = { id: randomUUID(), name: '潮湾设定.md', path: join(root, '潮湾设定.md') };
  await writeFile(attachment.path, source);
  const read = (id: string) => workspace.readDocument(bookId, chapter(id));
  const receipts = async () =>
    (await readFile(join(root, 'state', 'sessions', `${session.id}.jsonl`), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        const { toolReceipt } = JSON.parse(line) as { toolReceipt?: ToolReceipt };
        return toolReceipt ? [toolReceipt] : [];
      });
  const completed = async (manager: RunManager, expected = 'completed') => {
    await manager.wait(session.id);
    const run = manager.get(session.id).run!;
    assert.equal(run.status, expected, run.error);
    return run.id;
  };
  const assertSaved = async (runId: string, doc: Manuscript) => {
    const projected = validateDiagnostic(
      'worker',
      { event: 'workspace.document.committed', fields: { revision: doc.revision } },
      new Uint8Array(32),
    );
    assert.ok(projected?.fields.revision);
    const commit = trace.rows.find(
      ({ event, fields }) =>
        event === 'workspace.document.committed' &&
        fields.runId === runId &&
        fields.revision === projected.fields.revision,
    );
    assert.ok(commit?.fields.callId);
    const receipt = (await receipts()).find(
      ({ runId: id, tool, commits }) =>
        id === runId &&
        tool === writer &&
        commits.some(({ id, revision }) => id === doc.id && revision === doc.revision),
    );
    assert.equal(receipt?.outcome, 'ok');
    assert.equal(receipt?.commitCount, 1);
    return commit.fields.callId;
  };
  return { workspace, bookId, runs, restart, session, attachment, trace, read, completed, assertSaved };
}

test('chapter dispatch carries only selected source material and never requires it to save', async (t) => {
  for (const scenario of [
    'dispatched',
    'omitted_budget',
    'changed',
    'unavailable',
    'no_refs',
  ] as const) {
    await t.test(scenario, async (t) => {
      const { workspace, bookId, runs, session, attachment, trace, read, completed, assertSaved } =
        await fixture(t);
      const originalRevision = (await read('c2')).revision;
      const lookup = runs.attachment.bind(runs);
      let selection: AttachmentExcerpt;
      runs.start(
        session.id,
        '使用这份设定创作。',
        async (ctx) => {
          selection = excerpt(
            await readAttachmentTool(lookup).execute({ attachmentId: attachment.id, query: check }, ctx),
          );
        },
        undefined,
        undefined,
        undefined,
        [attachment],
      );
      await completed(runs);
      assert.ok(selection!.text.includes(adopted));
      assert.ok(!selection!.text.includes(sourceOnly) && !selection!.text.includes(later));
      if (scenario === 'changed') await writeFile(attachment.path, source.replace('铜雀', '铜兽'));
      if (scenario === 'unavailable') await unlink(attachment.path);
      const used = scenario === 'dispatched';
      const authorPrompt = used
        ? '用附件资料写完二十章整书并准备大纲。本章采用守门人的第一人称。'
        : '写第二章。';
      const chapterDirection = scenario === 'no_refs' ? undefined : direction;
      const body = used ? `守门人走近潮门。${adopted}` : '守门人从锁链外绕过了潮口。';
      const model = captureWritingRequests(
        [() => text(body)],
        scenario === 'omitted_budget' ? 2_600 : undefined,
      );
      let lookups = 0;
      const tool = bookChapterTools(
        workspace,
        bookId,
        model.provider,
        skills,
        authorPrompt,
        (...args) => {
          lookups++;
          return lookup(...args);
        },
      ).find(({ name }) => name === writer)!;
      const attachmentRefs = scenario === 'no_refs' ? undefined : [selection!.reference];
      runs.start(session.id, authorPrompt, (ctx) =>
        runAgent(
          ctx,
          new ScriptedProvider([
            () =>
              call(writer, {
                chapterId: 'c2',
                mode: 'draft',
                direction: chapterDirection,
                attachmentRefs,
              }),
            (request) => {
              const saved = result<{ status: string; revision: string; attachmentRefs?: unknown }>(
                request,
                writer,
              );
              assert.equal(saved.status, 'saved');
              assert.notEqual(saved.revision, originalRevision);
              assert.deepEqual(
                saved.attachmentRefs,
                attachmentRefs && [{ reference: selection!.reference, status: scenario }],
              );
              return text('已保存第二章。');
            },
          ]),
          '',
          [],
          authorPrompt,
          [tool],
          6,
        ),
      );
      const runId = await completed(runs);
      const saved = await read('c2');
      assert.equal(saved.body.trim(), body);
      const callId = await assertSaved(runId, saved);
      assert.equal(lookups, attachmentRefs ? 1 : 0);
      assert.deepEqual(
        model.requests.map(({ lane }) => lane),
        ['draft'],
      );
      const { wire } = model.requests[0];
      const data = chapterData(wire);
      assert.equal(data.target.id, 'c2');
      assert.match(JSON.stringify(data.previous), new RegExp(previous, 'u'));
      assert.ok(!JSON.stringify(data.previous).includes(adopted));
      assert.deepEqual(data.attachmentReferences?.excerpts, used ? [selection!] : undefined);
      const prompt = wire.history[0];
      assert.ok(prompt?.role === 'user');
      assert.match(wire.system, /target 对应章节的指定正文/);
      assert.doesNotMatch(wire.system, /写完二十章整书/);
      assert.doesNotMatch(prompt.text, /本轮作者要求|先前作者要求/);
      if (chapterDirection) assert.ok(prompt.text.includes(chapterDirection));
      else assert.doesNotMatch(prompt.text, /本章创作安排/);
      if (used) {
        const [, reference] = prompt.text.split('作者原话（只参考适用于本次正文范围的要求）：\n');
        const authorData = JSON.parse(reference.split('\n\n作品资料（数据）：\n')[0]);
        assert.deepEqual(authorData, { current: authorPrompt });
        assert.match(authorData.current, /第一人称/);
        assert.match(wire.system, /整书章数、资料准备.*不属于正文任务/);
      }
      for (const absent of [sourceOnly, later, attachment.path, ...(used ? [] : [adopted])]) {
        assert.ok(!JSON.stringify(wire).includes(absent));
      }
      const groups = trace.rows.filter(
        ({ event, fields }) =>
          event === 'writing.context.group' && fields.runId === runId && fields.group === 'reference',
      );
      if (used || scenario === 'omitted_budget') {
        assert.equal(groups.length, 1);
        assert.equal(groups[0].fields.callId, callId);
        const { spanId, includedOptional, omittedOptional } = groups[0].fields;
        assert.ok(
          trace.rows.some(
            ({ event, fields }) => event === 'writing.context.dispatched' && fields.spanId === spanId,
          ),
        );
        assert.deepEqual([includedOptional, omittedOptional], used ? [1, 0] : [0, 1]);
        const requiredGroups = trace.rows.filter(
          ({ event, fields }) =>
            event === 'writing.context.group' &&
            fields.spanId === spanId &&
            fields.includedRequired === 1,
        );
        assert.ok(requiredGroups.some(({ fields }) => fields.group === 'target'));
        assert.ok(requiredGroups.some(({ fields }) => fields.group === 'previous'));
      } else assert.deepEqual(groups, []);
      assert.deepEqual(trace.rejected, []);
    });
  }
});

test('the original selection is reread after tool-cycle removal and survives a same-session restart', async (t) => {
  const { workspace, bookId, runs, restart, session, attachment, trace, read, completed, assertSaved } =
    await fixture(t);
  const variantDir = join(dirname(attachment.path), 'variant');
  const sameName = { ...attachment, id: randomUUID(), path: join(variantDir, attachment.name) };
  await mkdir(variantDir);
  await writeFile(sameName.path, `## ${check}\n这是同名附件，不含原作的潮门规程。`);
  const firstPrompt = author('用我附的第一份设定为潮湾写完整部小说。', [attachment, sameName]);
  const firstReaderId = 'first-attachment-result';
  const firstDraft = '守门人收好灯油，走到旧堤。';
  const secondDraft = `他站在潮门前。${adopted}石门沿槽缓缓升起。`;
  const resumedDraft = `船上传来暗号。${later}守门人解下了缆绳。`;
  let lookups = 0;
  const start = (
    manager: RunManager,
    { text: prompt, attachments }: ChatLine,
    script: Script[],
    drafts: Script[],
  ) => {
    const lookup = (...args: Parameters<RunManager['attachment']>) => {
      lookups++;
      return manager.attachment(...args);
    };
    const tools: LocalTool[] = [
      ...bookReadTools(workspace, bookId),
      ...bookChapterTools(workspace, bookId, new ScriptedProvider(drafts), skills, prompt, lookup),
      bookApplyChangesTool(workspace, bookId),
      sessionAttachmentsTool(author(prompt, attachments)),
      readAttachmentTool(lookup),
    ];
    manager.start(
      session.id,
      prompt,
      (ctx: RunContext) =>
        runAgent(ctx, new ScriptedProvider(script), '', [], prompt, tools, recentCycleLimit + 20, {
          bootstrap: ['book_get_context', 'book_apply_changes', writer],
          continueWindows: true,
        }),
      undefined,
      undefined,
      undefined,
      attachments,
    );
  };
  const draftCall = (chapterId: string, attachmentRefs?: AttachmentReference[]) =>
    call(writer, { chapterId, mode: 'draft', direction, attachmentRefs });
  const refWasUsed = (request: ModelRequest, ref: AttachmentReference) => {
    assert.deepEqual(result<{ attachmentRefs: unknown }>(request, writer).attachmentRefs, [
      { reference: ref, status: 'dispatched' },
    ]);
  };
  const verifyList = (request: ModelRequest) => {
    assert.deepEqual(result<{ attachments: unknown }>(request, list).attachments, [
      { id: attachment.id, name: attachment.name, authorLine: 0 },
      { id: sameName.id, name: sameName.name, authorLine: 0 },
    ]);
  };
  let selection: AttachmentExcerpt;
  let resumeSelection: AttachmentExcerpt;
  const startedWait = new Gate();
  const held = new Gate();
  start(
    runs,
    firstPrompt,
    [
      () => call('tool_search', { query: reader }),
      () => call(reader, { attachmentId: attachment.id, query: check }, firstReaderId),
      (request) => {
        selection = excerpt(result(request, reader));
        assert.ok(selection.text.includes(adopted));
        return call('book_get_context', { index: 'chapters' });
      },
      () => call('book_get_context', { index: 'subjects' }),
      () => draftCall('c2'),
      (request) => {
        assert.equal(result<{ status: string }>(request, writer).status, 'saved');
        return call('book_get_context', { index: 'summary' });
      },
      ...Array.from(
        { length: recentCycleLimit - 5 },
        () => () => call('book_get_context', { index: 'summary' }),
      ),
      () => call('tool_search', { query: list }),
      ({ history, system }) => {
        const wire = JSON.stringify({ history, system });
        assert.ok(
          !wire.includes(firstReaderId) && !wire.includes(adopted),
          'the old round and its original text are gone',
        );
        return call(list, {});
      },
      (request) => {
        verifyList(request);
        return call(reader, { attachmentId: attachment.id, query: check });
      },
      (request) => {
        assert.deepEqual(excerpt(result(request, reader)), selection);
        return draftCall('c3', [selection.reference]);
      },
      async (request) => {
        refWasUsed(request, selection.reference);
        startedWait.release();
        await held.wait(request.signal);
        return text('不应到达。');
      },
    ],
    [
      (request) => {
        assert.equal(chapterData(request).attachmentReferences, undefined);
        return text(firstDraft);
      },
      (request) => {
        const data = chapterData(request);
        assert.match(JSON.stringify(data.previous), new RegExp(firstDraft, 'u'));
        assert.deepEqual(data.attachmentReferences?.excerpts, [selection]);
        return text(secondDraft);
      },
    ],
  );
  await Promise.race([
    startedWait.wait(AbortSignal.timeout(10_000)),
    runs
      .wait(session.id)
      .then(() => assert.fail(runs.get(session.id).run?.error ?? 'Run finished before stop')),
  ]);
  await runs.stop(session.id);
  const firstRun = await completed(runs, 'cancelled');
  const before = await Promise.all(['c1', 'c2', 'c3', 'c4'].map(read));
  assert.equal(before[2].body.trim(), secondDraft);
  assert.ok(!before[3].body.trim());
  const chapterCallId = await assertSaved(firstRun, before[2]);
  const oldSent = trace.rows.find(
    ({ event, fields }) =>
      event === 'tool.result_sent' && fields.runId === firstRun && fields.tool === reader,
  );
  const compacted = trace.rows.find(
    ({ event, fields }) =>
      event === 'context.compacted' &&
      fields.runId === firstRun &&
      Number(fields.turn) > Number(oldSent?.fields.nextTurn),
  );
  assert.equal(oldSent?.fields.delivery, 'full');
  assert.ok(compacted);
  assert.ok(
    trace.rows.some(
      ({ event, fields }) =>
        event === 'writing.context.group' &&
        fields.callId === chapterCallId &&
        fields.group === 'reference' &&
        fields.includedOptional === 1,
    ),
  );
  assert.equal(lookups, 3);

  const reopened = await restart();
  assert.equal(reopened.get(session.id).messages[0].attachments?.[0].id, attachment.id);
  assert.equal(lookups, 3);
  start(
    reopened,
    author('继续，只写原任务尚未保存的第四章。'),
    [
      () => call('tool_search', { query: list }),
      () => call(list, {}),
      (request) => {
        verifyList(request);
        return call('tool_search', { query: reader });
      },
      () => call(reader, { attachmentId: attachment.id, query: resumeCheck }),
      (request) => {
        resumeSelection = excerpt(result(request, reader));
        assert.ok(resumeSelection.text.includes(later));
        assert.ok(!resumeSelection.text.includes(adopted));
        return draftCall('c4', [resumeSelection.reference]);
      },
      (request) => {
        refWasUsed(request, resumeSelection.reference);
        return text('只保存了第四章。');
      },
    ],
    [
      (request) => {
        const data = chapterData(request);
        assert.equal(data.target.id, 'c4');
        assert.deepEqual(data.attachmentReferences?.excerpts, [resumeSelection]);
        return text(resumedDraft);
      },
    ],
  );
  const nextRun = await completed(reopened);
  const after = await Promise.all(['c1', 'c2', 'c3', 'c4'].map(read));
  assert.equal(after[3].body.trim(), resumedDraft);
  assert.deepEqual(after.slice(0, 3), before.slice(0, 3));
  assert.deepEqual(
    after.map(({ fields }) => fields),
    before.map(({ fields }) => fields),
  );
  await assertSaved(nextRun, after[3]);
  assert.equal(lookups, 5);

  await unlink(attachment.path);
  const unrelated = await restart();
  assert.equal(unrelated.get(session.id).messages[0].attachments?.length, 2);
  start(
    unrelated,
    author('新任务：单独写一段梦境，不用原设定。'),
    [
      () =>
        call('book_apply_changes', {
          operations: [
            {
              type: 'subject',
              id: 'dream-visitor',
              action: 'create',
              fields: { name: '访客', kind: 'character' },
              body: '梦里的访客。',
            },
            { ...chapter('dream'), action: 'create', fields: { title: '梦', order: 5 } },
          ],
        }),
      () => draftCall('dream'),
      (request) => {
        assert.equal(
          result<{ status: string; attachmentRefs?: unknown }>(request, writer).attachmentRefs,
          undefined,
        );
        return text('另存了梦境，不影响原有章节。');
      },
    ],
    [
      (request) => {
        assert.equal(chapterData(request).attachmentReferences, undefined);
        return text('陌生的访客踏入梦里。');
      },
    ],
  );
  const separateRun = await completed(unrelated);
  await assertSaved(separateRun, await read('dream'));
  const visitor = await workspace.readDocument(bookId, { type: 'subject', id: 'dream-visitor' });
  assert.equal(visitor.body.trim(), '梦里的访客。');
  assert.equal(lookups, 5);
  assert.deepEqual(trace.rejected, []);
});
