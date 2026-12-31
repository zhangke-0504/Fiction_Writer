import { CommitBatch } from '../manuscript-commits.js';
import type { Change, DocRef, DocumentBusy, Fields, InvalidReference } from '../../shared/contracts.js';
import {
  chapterPlacementFingerprint,
  digest,
  docKey,
  isId,
  kinds,
  renderDocument,
} from '../documents.js';
import { classified } from '../diagnostics/trace.js';
import { feedbackOf } from '../feedback.js';
import type { WorkspaceService } from '../workspace.js';
import { DocumentBusyError } from '../document-occupancy.js';
import { bookDocumentIdSchema, bookRevisionSchema } from './book-read-tools.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import { containsOutlineAddition, placementFields } from './material-effects.js';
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
    name: str('主体名称，创建时非空', 500),
    title: str('伏笔或章节标题，创建时非空', 500),
    kind: { type: 'string', enum: kinds, description: '新建主体的类型' },
    order: { type: 'integer', minimum: 1 },
    subjectIds: {
      type: 'array',
      description: '伏笔可关联已提交的主体 ID',
      maxItems: 200,
      items: bookDocumentIdSchema,
    },
    beatIds: { type: 'array', maxItems: 200, items: bookDocumentIdSchema },
    ...Object.fromEntries(
      placementFields.map((key) => [key, { anyOf: [bookDocumentIdSchema, { type: 'null' }] }]),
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
      '保存主体、伏笔、大纲 Markdown 或章节目录，不写章节正文。按作者要求，依据和前提齐备的独立材料优先保存，不等可选扩展；都齐可合批。' +
      '对照作者目标和分项 results，保留已满足项的 ID 和修订。pending 只列本批失败项，别漏尚未尝试的材料。依据和关联齐备就直接保存剩余项。' +
      'unchanged 不是新提交。回执不明只核对相关现稿；执行前被拒按反馈修正，不重做已完成项。' +
      '官方事实与 citation 在 body/append 同段、同列表项或同表格行。多源分别引，跨卡复用、原创段新增或复述也就地引。纯原创不编出处，无据的可选背景可省。' +
      '新建用 create，id 是稳定 ID，body 与 fields 同级。主体必填 fields.name 和 fields.kind；伏笔必填 fields.title，不用 name 代替。未排期伏笔示例：\n' +
      '{"operations":[{"type":"clue","id":"clue01","action":"create","fields":{"title":"旧信邮戳"},"body":"邮戳晚了一天。"}]}\n' +
      'fields.subjectIds 关联已提交主体，同批先存依赖项，不删指定关联。埋设与回收各自按章节或情节点二选一，未定可省略，不造关联。章节只传标题、顺序或情节点。update/fill 传当前 revision，fill 只补空说明；大纲追加用 append，不与 body 混用。' +
      (findings
        ? '当前子任务 excerpt 的出处、版本和限定充分就直接用其 citation，不必先读报告或重抓。摘要和索引不是原文，缺文才用 read_task_report。旧索引、额外抓页失败或搜索无果不推翻当前充分依据。' +
          '可在 operations[].taskFindings 填 [{findingId,quote}]（旧报告用 [{taskId,url,quote}]），与 body/append 同级；不要把 taskFindings 放在调用顶层。quote 用成稿短句，不用网页摘录。不为补归因重写。'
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
  const pending: DocRef[] = [];
  const attempts = ctx.execution?.results;
  if (attempts) {
    attempts.length = operations.length;
    attempts.fill('unattempted');
  }
  for (const [index, op] of operations.entries()) {
    ctx.signal.throwIfAborted();
    if (attempts) attempts[index] = 'entered';
    const ref = { type: op.type, id: op.id };
    try {
      results.push(
        await workspace.withWriterDocument(bookId, ctx.session.id, ref, () =>
          applyOne(workspace, bookId, ref, op, ctx, index, pending, findings),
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
    if (results[index].status === 'failed') pending.push(ref);
    if (attempts) attempts[index] = results[index].status;
  }
  const committed = results.flatMap((r) =>
    r.status === 'committed' ? [{ type: r.type, id: r.id, revision: r.revision }] : [],
  );
  const failed = results.filter((r) => r.status === 'failed');
  const value = { results, committed, pending };
  if (pending.length)
    throw new ToolFailure(
      committed.length ? 'partial_write' : failed[0].reason,
      failed.length === 1 && failed[0].documentBusy && !committed.length
        ? failed[0].error
        : '部分操作未保存，请查看分项结果。',
      value,
    );
  return value;
}

function creationFieldHint(type: EditableType, error: unknown) {
  const feedback = feedbackOf(error);
  if (type === 'subject') {
    if (feedback?.id === 'documentFieldRequired' && feedback.params.field === 'subjectName')
      return '新建主体请将 fields.name 填为非空名称。';
    if (feedback?.id === 'documentSubjectKindInvalid')
      return '新建主体的 fields.kind 请选择 ' + kinds.join('、') + ' 之一。';
  }
  if (type !== 'clue') return;
  if (feedback?.id === 'documentFieldRequired' && feedback.params.field === 'clueTitle')
    return '新建伏笔请将 fields.title 填为非空标题，不能用 fields.name 代替。';
  if (feedback?.id === 'documentFieldIdList' && feedback.params.field === 'relatedSubjects')
    return 'fields.subjectIds 请填写已提交的主体 ID 数组。';
  if (feedback?.id === 'documentInvalidLink' && placementFields.includes(feedback.params.name)) {
    const field = feedback.params.name;
    const target = field.endsWith('ChapterId') ? '章节' : '情节点';
    return `fields.${field} 请填写有效的${target} ID，未定可省略。`;
  }
  if (feedback?.id === 'documentCluePlacementConflict')
    return '埋设用 fields.setupChapterId 或 fields.setupBeatId，回收用 fields.payoffChapterId 或 fields.payoffBeatId，同一端二选一。';
}

async function applyOne(
  workspace: WorkspaceService,
  bookId: string,
  ref: DocRef,
  op: Mutation,
  ctx: RunContext,
  index: number,
  pending: DocRef[],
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
    const { documents } = await workspace.readFacts(bookId, signal);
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
    if (old && containsOutlineAddition(body, addition))
      return { ...ref, status: 'unchanged', revision: old.revision };
    const separator = !body || body.endsWith('\n\n') ? '' : body.endsWith('\n') ? '\n' : '\n\n';
    body += separator + addition;
  }
  const change: Change = { ...ref, expect: old?.revision ?? null, fields, body };
  if (old && old.body === body && JSON.stringify(old.fields) === JSON.stringify(fields))
    return { ...ref, status: 'unchanged', revision: old.revision };
  // An existing file can fail the same validation on read. Only explain the submitted create here.
  let revision: string;
  try {
    revision = digest(renderDocument(ref, fields, body));
  } catch (error) {
    const reason = classified(error, signal);
    if (op.action === 'create' && reason === 'input_validation') {
      const hint = creationFieldHint(op.type, error);
      if (hint) throw new ToolFailure(reason, hint);
    }
    throw error;
  }
  if (old?.revision === revision) return { ...ref, status: 'unchanged', revision };
  const batch = ctx.execution?.beginWrite(index) ?? new CommitBatch();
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
      batch,
    },
  );
  const actualRevision = batch.revisionOf(ref);
  if (actualRevision && report.committed.some((item) => docKey(item) === key)) {
    // A committed target can have a failed linked suffix. Keep its real revision
    // and report the pending files without inventing extra outer operations.
    if (report.error) pending.push(...report.pending);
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
