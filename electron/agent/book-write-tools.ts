import type { Change, DocRef, DocumentBusy, Fields, InvalidReference } from '../../shared/contracts.js';
import { chapterPlacementFingerprint, digest, docKey, isId, renderDocument } from '../documents.js';
import { classified } from '../diagnostics/trace.js';
import type { WorkspaceService } from '../workspace.js';
import { DocumentBusyError } from '../document-occupancy.js';
import { bookDocumentIdSchema, bookRevisionSchema } from './book-read-tools.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import { reviewOrigin } from './review-origin.js';
import type { RunContext } from './runs.js';
import { taskFindingsSchema, type TaskFindings } from './task-findings.js';

const types = ['subject', 'clue', 'outline', 'chapter'] as const;
type EditableType = (typeof types)[number];
type Mutation = {
  type: EditableType;
  id: string;
  action: 'create' | 'fill' | 'update';
  revision?: string;
  fields?: Partial<Record<keyof Fields, unknown>>;
  body?: string;
  append?: string;
  taskFindings?: unknown;
};
type Result = DocRef &
  (
    | { status: 'committed' | 'unchanged'; revision: string }
    | {
        status: 'failed';
        reason: string;
        error: string;
        invalidReferences?: InvalidReference[];
        documentBusy?: DocumentBusy;
      }
  );

const fieldSchema = object(
  {
    name: str(undefined, 500),
    title: str(undefined, 500),
    kind: { type: 'string', enum: ['character', 'item', 'scene'] },
    order: { type: 'integer', minimum: 1 },
    subjectIds: { type: 'array', maxItems: 200, items: bookDocumentIdSchema },
    beatIds: { type: 'array', maxItems: 200, items: bookDocumentIdSchema },
    ...Object.fromEntries(
      ['setupChapterId', 'payoffChapterId', 'setupBeatId', 'payoffBeatId'].map((key) => [
        key,
        { anyOf: [bookDocumentIdSchema, { type: 'null' }] },
      ]),
    ),
  },
  [],
);

export function bookApplyChangesTool(
  workspace: WorkspaceService,
  bookId: string,
  findings?: TaskFindings,
): LocalTool {
  return {
    name: 'book_apply_changes',
    description:
      '直接保存你写好的主体、伏笔、大纲 Markdown 或章节目录，不生成章节正文。已成形的大纲小节或独立资料可直接保存，无需等全书计划和目录齐备。用到网页原文时，把已读原文的 citation 放在对应 body/append 的相关段落旁，同次保存。新建用 create；补空说明用 fill；已存文档的 update/fill 传当前 revision。大纲可用 append 追加，不与 body 混用。章节只传标题、顺序或情节点。可选埋设/回收章未确定就省略，不造关联。先提交依赖项。按分项结果核对实际保存与缺项。' +
      (findings
        ? '采用本轮已收取的子任务发现时，可在对应的 operations[].taskFindings 填 [{ findingId, quote }]（旧报告用 [{ taskId, url, quote }]），与该项 body/append 同级；不要把 taskFindings 放在调用顶层。quote 为该段的成稿短句，不是网页摘录；没有采用可省略。'
        : ''),
    discovery: {
      purpose: '保存主体、伏笔说明、大纲或章节目录',
      aliases: ['新建主体', '新增伏笔', '生成故事资料', '写入大纲', '新建章节目录', '调整章序'],
    },
    schema: object({
      operations: {
        type: 'array',
        minItems: 1,
        maxItems: 60,
        items: object(
          {
            type: { type: 'string', enum: types },
            id: bookDocumentIdSchema,
            action: { type: 'string', enum: ['create', 'fill', 'update'] },
            revision: bookRevisionSchema,
            fields: fieldSchema,
            body: {
              type: 'string',
              description:
                '大纲按章用真实 <!-- chapter:章节ID -->，先写大纲可用唯一 <!-- beat:情节点ID --> 并在后建章节的 beatIds 引用。伏笔用「## 可见线索」写初始表象，「## 回收真相」写揭晓方式，用「揭示事实：」标明需保密的完整命题。中途推进写在对应章计划。',
              maxLength: 110_000,
            },
            append: str('在已有大纲末尾追加 Markdown，可按卷分批保存。', 12_000),
            ...(findings && { taskFindings: taskFindingsSchema }),
          },
          ['type', 'id', 'action'],
        ),
      },
    }),
    execute: ({ operations }, ctx) => applyBookChanges(workspace, bookId, operations, ctx, findings),
  };
}

async function applyBookChanges(
  workspace: WorkspaceService,
  bookId: string,
  operations: Mutation[],
  ctx: RunContext,
  findings?: TaskFindings,
) {
  if (ctx.session.bookId !== bookId) throw new ToolFailure('invalid_options', '作品与会话不匹配。');
  const results: Result[] = [];
  for (const op of operations) {
    ctx.signal.throwIfAborted();
    const ref = { type: op.type, id: op.id };
    try {
      results.push(
        await workspace.withWriterDocument(bookId, ctx.session.id, ref, () =>
          applyOne(workspace, bookId, ref, op, ctx, findings),
        ),
      );
    } catch (error) {
      results.push({
        ...ref,
        status: 'failed',
        reason: classified(error, ctx.signal),
        error: error instanceof Error ? error.message.slice(0, 600) : '写入失败。',
        ...(error instanceof DocumentBusyError && { documentBusy: error.busy }),
      });
    }
  }
  const committed = results.flatMap((r) =>
    r.status === 'committed' ? [{ type: r.type, id: r.id, revision: r.revision }] : [],
  );
  const failed = results.filter((r) => r.status === 'failed');
  const value = { results, committed, pending: failed.map(({ type, id }) => ({ type, id })) };
  if (failed.length)
    throw new ToolFailure(
      committed.length ? 'partial_write' : failed[0].reason,
      failed.length === 1 && failed[0].documentBusy && !committed.length
        ? failed[0].error
        : '部分操作未保存，请查看分项结果。',
      value,
    );
  return value;
}

async function applyOne(
  workspace: WorkspaceService,
  bookId: string,
  ref: DocRef,
  op: Mutation,
  ctx: RunContext,
  findings?: TaskFindings,
): Promise<Result> {
  const { signal } = ctx;
  const key = docKey(ref);
  if (!types.includes(op.type) || !isId(op.id) || (op.type === 'outline' && op.id !== 'outline'))
    throw new ToolFailure('invalid_arguments', '无效的文档身份。');
  if (op.type === 'chapter' && (op.body || op.append !== undefined))
    throw new ToolFailure('chapter_body_not_supported', '目录只接受章节属性；正文请用写章或定点工具。');
  if (
    op.append !== undefined &&
    (op.type !== 'outline' || op.action !== 'update' || op.body !== undefined || !op.append.trim())
  )
    throw new ToolFailure('invalid_arguments', 'append 仅用于更新现有大纲，不能同时传 body。');
  if (
    op.action === 'fill' &&
    ((op.type !== 'subject' && op.type !== 'clue') || !op.body?.trim() || op.fields !== undefined)
  )
    throw new ToolFailure('invalid_arguments', 'fill 只补已有主体或伏笔的空白说明，不改属性。');
  const old = await workspace.readDocument(bookId, ref, signal).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return undefined;
    throw error;
  });
  if (op.action === 'create') {
    if (old) throw new ToolFailure('conflict', `${key} 已存在，未覆盖。`);
  } else {
    if (!old) throw new ToolFailure('missing', `${key} 不存在。`);
    if (!op.revision) throw new ToolFailure('invalid_arguments', `更新 ${key} 请提供当前 revision。`);
    if (old.revision !== op.revision)
      throw new ToolFailure('conflict', `${key} 版本已变化，请重新读取。`);
    if (op.action === 'fill' && old.body.trim())
      return { ...ref, status: 'unchanged', revision: old.revision };
  }
  const fields = { ...old?.fields, ...op.fields } as Fields;
  for (const field of Object.keys(op.fields ?? {}) as (keyof Fields)[]) {
    if (op.fields?.[field] === null) delete fields[field];
  }
  let placement: string | undefined;
  if (op.type === 'chapter' && !old && fields.order === undefined) {
    const { documents } = await workspace.readIndexed(bookId, signal);
    fields.order =
      documents.reduce(
        (max, doc) => (doc.type === 'chapter' ? Math.max(max, doc.fields.order ?? 0) : max),
        0,
      ) + 1;
    placement = chapterPlacementFingerprint(documents);
  }
  let body = op.type === 'chapter' ? (old?.body ?? '') : (op.body ?? old?.body ?? '');
  const addition = op.append?.trim();
  if (addition) {
    if (old && `\n\n${body.trimEnd()}\n\n`.includes(`\n\n${addition}\n\n`))
      return { ...ref, status: 'unchanged', revision: old.revision };
    const separator = !body || body.endsWith('\n\n') ? '' : body.endsWith('\n') ? '\n' : '\n\n';
    body += separator + addition;
  }
  const change: Change = { ...ref, expect: old?.revision ?? null, fields, body };
  if (old && old.body === body && JSON.stringify(old.fields) === JSON.stringify(fields))
    return { ...ref, status: 'unchanged', revision: old.revision };
  const revision = digest(renderDocument(ref, fields, body));
  if (old?.revision === revision) return { ...ref, status: 'unchanged', revision };
  let actualRevision: string | undefined;
  const report = await workspace.writeChanges(
    bookId,
    [change],
    signal,
    [],
    ctx.diagnostic,
    false,
    placement,
    {
      origin: reviewOrigin(ctx, bookId),
      writerSessionId: ctx.session.id,
      async onCommitted(doc, committedRevision) {
        if (docKey(doc) === key && committedRevision) actualRevision = committedRevision;
      },
    },
  );
  if (actualRevision && report.committed.some((item) => docKey(item) === key)) {
    // Optional attribution cannot alter the outcome of a formal write.
    if (findings && actualRevision === revision) {
      try {
        findings.observeCommit(
          ref,
          actualRevision,
          old?.body ?? '',
          body,
          op.taskFindings,
          ctx.diagnostic,
        );
      } catch {
        // The material is already saved; this telemetry is best-effort.
      }
    }
    return { ...ref, status: 'committed', revision: actualRevision };
  }
  return {
    ...ref,
    status: 'failed',
    reason: report.reason ?? 'io_failure',
    error: report.error?.slice(0, 600) ?? '写入未提交。',
    ...(report.documentBusy && { documentBusy: report.documentBusy }),
    ...(report.invalidReferences && { invalidReferences: report.invalidReferences.slice(0, 8) }),
  };
}
