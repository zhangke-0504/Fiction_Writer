import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { ChatAttachment } from '../shared/contracts.js';
import { Journal } from '../electron/journal.js';
import { runAgent } from '../electron/agent/loop.js';
import { RunManager } from '../electron/agent/runs.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import {
  readAttachmentTool,
  restoreAttachmentExcerpt,
  type AttachmentExcerpt,
} from '../electron/agent/session-attachments.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'fw-attachment-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const trace = collectDiagnostics();
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}, 3), trace.report);
  const cwd = join(root, 'cwd');
  await mkdir(cwd);
  await runs.init();
  const session = await runs.create({ cwd }, '附件');
  const attachment: ChatAttachment = {
    id: randomUUID(),
    path: join(root, '参考.txt'),
    name: '参考.txt',
  };
  const lookup = runs.attachment.bind(runs);
  return { root, cwd, runs, session, attachment, lookup, trace, tool: readAttachmentTool(lookup) };
}

function page(value: unknown) {
  const result = value as AttachmentExcerpt & { status: string; nextOffset: number | null };
  assert.equal(result.status, 'page');
  return result;
}

const call = (name: string, args: unknown) => ({
  text: '',
  role: 'assistant' as const,
  calls: [{ id: randomUUID(), name, args: JSON.stringify(args) }],
});

test('attachment paging returns exact UTF-8 bytes and preserves CRLF at the page edge', async (t) => {
  const { runs, session, tool, attachment } = await fixture(t);
  const original = 'a'.repeat(4095) + '角' + 'b'.repeat(4092) + '\r\n' + '尾🐾'.repeat(5_000);
  const bytes = Buffer.from(original);
  await writeFile(attachment.path, bytes);
  const { id: attachmentId } = attachment;
  runs.start(
    session.id,
    '读取参考',
    async (ctx) => {
      let offset: number | null = 0;
      const texts: string[] = [];
      while (offset !== null) {
        const row = page(await tool.execute({ attachmentId, offset }, ctx));
        assert.equal(row.reference.start, offset);
        assert.equal(row.text, bytes.subarray(row.reference.start, row.reference.end).toString('utf8'));
        assert.ok(Buffer.byteLength(row.text) <= 4096);
        assert.ok(!row.text.endsWith('\r'));
        texts.push(row.text);
        offset = row.nextOffset;
      }
      assert.equal(texts.join(''), original);
      const inCharacter = page(await tool.execute({ attachmentId, offset: 4096 }, ctx));
      assert.equal(inCharacter.reference.start, 4098);
      assert.match(inCharacter.text, /^b/u);
    },
    undefined,
    undefined,
    undefined,
    [attachment],
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
});

test('bounded literal search continues past a scan window and returns only the matched original page', async (t) => {
  const { runs, session, tool, attachment, trace } = await fixture(t);
  const fact = '星雾只能被锡灯驱散🐾';
  const needle = '星雾只能';
  const original =
    'NEVER_SEND_HEAD\r\n' + 'z'.repeat(4 * 1024 * 1024 + 64 * 1024 - 19) + fact + '\r\n收尾';
  await writeFile(attachment.path, original);
  const { id: attachmentId } = attachment;
  // Discover and use the real reader, including its normal result and diagnostic handoff.
  let offset: number;
  const provider = new ScriptedProvider([
    () => call('tool_search', { query: tool.name }),
    ({ history, tools }) => {
      assert.ok(tools.some(({ name }) => name === tool.name));
      const last = history.at(-1);
      assert.ok(last?.role === 'tool');
      assert.match(JSON.stringify(last.result), /"access":"read"/u);
      return call(tool.name, { attachmentId, query: needle });
    },
    ({ history }) => {
      const last = history.at(-1);
      assert.ok(last?.role === 'tool' && last.result.ok);
      const result = last.result.value as { status: string; nextOffset: number; text?: string };
      assert.equal(result.status, 'searching');
      assert.equal(result.text, undefined);
      offset = result.nextOffset;
      assert.ok(offset > 32_000 && offset < Buffer.byteLength(original));
      return call(tool.name, { attachmentId, query: needle, offset });
    },
    ({ history }) => {
      const last = history.at(-1);
      assert.ok(last?.role === 'tool' && last.result.ok);
      const result = page(last.result.value);
      assert.ok(result.reference.start > offset);
      assert.ok(result.text.includes(fact));
      assert.equal(
        result.text,
        Buffer.from(original).subarray(result.reference.start, result.reference.end).toString('utf8'),
      );
      assert.doesNotMatch(JSON.stringify(last.result), /NEVER_SEND_HEAD/u);
      return { text: '找到原文', role: 'assistant', calls: [] };
    },
  ]);
  runs.start(
    session.id,
    '读取参考',
    async (ctx) => {
      await runAgent(ctx, provider, '', [], '读取参考', [tool], 12, { bootstrap: [] });
      assert.deepEqual(await tool.execute({ attachmentId, query: '没有此词', offset }, ctx), {
        status: 'not_found',
        nextOffset: null,
      });
    },
    undefined,
    undefined,
    undefined,
    [attachment],
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
  assert.ok(
    trace.rows.some(({ event, fields }) => event === 'tool.result_sent' && fields.tool === tool.name),
  );
  assert.deepEqual(trace.rejected, []);
  const diagnostics = JSON.stringify(trace.rows);
  for (const absent of [needle, fact, 'NEVER_SEND_HEAD', attachment.path, attachment.name])
    assert.ok(!diagnostics.includes(absent));
});

test('original attachment IDs are session scoped; changed or missing excerpts and cancellation are explicit', async (t) => {
  const { root, cwd, runs, session, tool, attachment, lookup } = await fixture(t);
  const sameName = { ...attachment, id: randomUUID(), path: join(root, 'cwd', attachment.name) };
  const other = await runs.create({ cwd }, '另一个会话');
  const foreign = { ...attachment, id: randomUUID(), path: join(root, 'foreign.txt') };
  await writeFile(attachment.path, '原稿内容');
  await writeFile(sameName.path, '同名新文件');
  await writeFile(foreign.path, '另一个会话的内容');
  runs.start(other.id, '另一个会话', async () => {}, undefined, undefined, undefined, [foreign]);
  await runs.wait(other.id);
  runs.start(
    session.id,
    '读取参考',
    async (ctx) => {
      await assert.rejects(tool.execute({ attachmentId: foreign.id }, ctx), /找不到本会话/u);
      const one = page(await tool.execute({ attachmentId: attachment.id }, ctx));
      const two = page(await tool.execute({ attachmentId: sameName.id }, ctx));
      assert.equal(one.text, '原稿内容');
      assert.equal(two.text, '同名新文件');
      const restore = (reference: AttachmentExcerpt['reference']) =>
        restoreAttachmentExcerpt(lookup, ctx.session.id, reference, ctx.signal);
      assert.deepEqual(await restore(one.reference), {
        status: 'ok',
        excerpt: { name: one.name, text: one.text, reference: one.reference },
      });
      await writeFile(attachment.path, '改过内容');
      assert.deepEqual(await restore(one.reference), { status: 'changed' });
      await unlink(attachment.path);
      assert.deepEqual(await restore(one.reference), { status: 'unavailable' });
      await assert.rejects(tool.execute({ attachmentId: attachment.id }, ctx), /原附件已不可用/u);
      const cancelled = new Error('stopped');
      const ctrl = new AbortController();
      const pending = tool.execute({ attachmentId: sameName.id }, { ...ctx, signal: ctrl.signal });
      ctrl.abort(cancelled);
      await assert.rejects(pending, cancelled);
    },
    undefined,
    undefined,
    undefined,
    [attachment, sameName],
  );
  await runs.wait(session.id);
  assert.equal(runs.get(session.id).run?.status, 'completed', runs.get(session.id).run?.error);
});
