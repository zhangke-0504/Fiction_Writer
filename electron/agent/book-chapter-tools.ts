import { CommitBatch } from '../manuscript-commits.js';
import type { DocRef, Manuscript } from '../../shared/contracts.js';
import { digest, docKey, isId } from '../documents.js';
import type { WorkspaceService } from '../workspace.js';
import { assetPatchFields, patchAssetDescription, type AssetPatch } from './asset-patch.js';
import { bookDocumentIdSchema as id, bookRevisionSchema as revision } from './book-read-tools.js';
import { isDraftMode } from './chapter-checkpoint.js';
import {
  expandParagraphGap,
  patchBody,
  patchBodyByBlocks,
  patchFragmentLimit,
} from './chapter-patch.js';
import { draftChapter, DraftCommitFailure } from './draft.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import type { ModelProvider } from './model.js';
import { describePatches, type PatchRequest } from './patch-effects.js';
import { reviewOrigin } from './review-origin.js';
import { writerDocument } from './writer-document.js';
import type { RunContext } from './runs.js';
import {
  attachmentReferenceSchema,
  restoreAttachmentExcerpt,
  type AttachmentExcerpt,
  type AttachmentLookup,
  type AttachmentReference,
} from './session-attachments.js';
import type { SkillCatalog } from './skills.js';
import type { TaskFindings } from './task-findings.js';
import { WritingContextFailure, writingIssueDetails, type ChapterAction } from './writing-request.js';

const blocks = {
  type: 'array',
  minItems: 1,
  description:
    '按阅读视图中标注的段落号闭区间 [from, to] 替换连续段落，互不重叠，不限条数与篇幅，[1, N] 可整章替换',
  items: object({
    from: { type: 'integer', minimum: 1, description: '起始段落号（含，对应 [Pfrom]）' },
    to: { type: 'integer', minimum: 1, description: '结束段落号（含，对应 [Pto]，须 >= from）' },
    replacement: {
      type: 'string',
      description: '替换后的纯正文（不要带 [Pn] 编号前缀）；传空字符串可删除该区间段落',
    },
  }),
};
const edits = {
  type: 'array',
  minItems: 1,
  description: '兼容旧版按精确旧文替换（推荐优先使用 blocks 按段落号替换）',
  items: object({
    quote: { type: 'string', minLength: 1, description: '当前版中唯一的旧原文' },
    replacement: { type: 'string', description: '替换后的正文' },
  }),
};
const gap = object({
  left: str('前一段的精确段尾', patchFragmentLimit),
  right: str('后一段的精确段首', patchFragmentLimit),
});
const relatedIds = { type: 'array', maxItems: 32, uniqueItems: true, items: id };
type AttachmentUse = {
  reference: AttachmentReference;
  status: 'not_dispatched' | 'omitted_budget' | 'dispatched' | 'unavailable' | 'changed';
};

export function bookChapterTools(
  workspace: WorkspaceService,
  bookId: string,
  model: ModelProvider,
  skills: SkillCatalog,
  author: string,
  attachment?: AttachmentLookup,
  findings?: TaskFindings,
): LocalTool[] {
  const read = async (ref: DocRef, expected: string, ctx: RunContext, patch?: PatchRequest) => {
    if (ctx.session.bookId !== bookId || !isId(ref.id))
      throw new ToolFailure('invalid_options', '目标无效或与本会话绑定的作品不符。');
    const doc = await workspace.readDocument(bookId, ref, ctx.signal);
    if (doc.revision !== expected) {
      // The existing read can locate an explicit target even when the write conflicts.
      if (ctx.execution && patch) ctx.execution.patches = describePatches(doc.body, patch);
      throw new ToolFailure('conflict', `${docKey(ref)} 已改版，请重新读取。`);
    }
    return doc;
  };
  const save = async (
    doc: Manuscript,
    ctx: RunContext,
    request: PatchRequest,
    compose: () => string,
  ) => {
    let body: string | undefined;
    try {
      body = compose();
    } finally {
      // A failed retry may no longer find its old quote. Preserve its intent
      // without claiming a result or replacing the tool's failure.
      if (ctx.execution) ctx.execution.patches = describePatches(doc.body, request, body);
    }
    const { type, id, revision, fields } = doc;
    if (body === doc.body) {
      if (ctx.execution && type !== 'chapter') ctx.execution.patchedBody = digest(body);
      return { type, id, revision, status: 'unchanged' };
    }
    const batch = ctx.execution?.beginWrite() ?? new CommitBatch();
    const report = await workspace.writeChanges(
      bookId,
      [{ type, id, expect: revision, fields, body }],
      ctx.signal,
      [],
      ctx.diagnostic,
      false,
      undefined,
      {
        origin: reviewOrigin(ctx, bookId),
        writerSessionId: ctx.session.id,
        batch,
      },
    );
    const committedRevision = batch.revisionOf(doc);
    if (report.error)
      throw new ToolFailure(report.reason ?? 'io_failure', report.error, report, report.errorFeedback);
    if (ctx.execution && type !== 'chapter' && committedRevision)
      ctx.execution.patchedBody = digest(body);
    if (
      type !== 'chapter' &&
      findings &&
      committedRevision &&
      report.committed.some((ref) => docKey(ref) === docKey(doc))
    ) {
      try {
        findings.observeCommit(doc, committedRevision, doc.body, body, undefined, ctx.diagnostic);
      } catch {
        // A committed patch is never contingent on optional finding attribution.
      }
    }
    return { type, id, revision: committedRevision, status: 'committed' };
  };
  const tools: LocalTool[] = [
    {
      name: 'book_patch_asset',
      description:
        '按作者要求精确替换主体或伏笔的一处原文。用当前 revision 和唯一原文；不改其它段落或关联。',
      discovery: {
        purpose: '替换现有主体或伏笔说明的一处短句',
        aliases: ['资料定点修订', '改人物卡一处'],
      },
      schema: object({ kind: { type: 'string', enum: ['subject', 'clue'] }, id, ...assetPatchFields }),
      async execute({ kind, id, revision, quote, replacement }, ctx) {
        const request = { edits: [{ quote, replacement }] };
        const doc = await read({ type: kind, id }, revision, ctx, request);
        const patch: AssetPatch = { revision, quote, replacement };
        return save(doc, ctx, request, () =>
          quote === replacement ? doc.body : patchAssetDescription(doc.body, patch).body,
        );
      },
    },
    {
      name: 'book_patch_chapter',
      description:
        '按作者要求直接修改已有章节正文，用当前 revision 一次原子提交。推荐传入 blocks: [{ from, to, replacement }]，按阅读时标注的段落号 [Pn] 指定闭区间替换（互不重叠，不限块数与篇幅；局部改写只传受影响的最小段区间，整章大改可传 [1, N]）。贴合原叙述视角、人物口吻和两侧文脉。兼容 edits（旧原文替换）与 paragraphGap（段间空白收整）；三者只能传其一。',
      discovery: {
        purpose: '按段落号块或原文修改已有章节正文（支持局部微调、多段改动与整章替换）',
        aliases: ['修订章节正文', '段落块替换', '改写章节剧情', '删除旧段', '缩短段间空白'],
      },
      schema: object({ chapterId: id, revision, blocks, edits, paragraphGap: gap }, [
        'chapterId',
        'revision',
      ]),
      async execute({ chapterId, revision, blocks: blockEdits, edits: proposed, paragraphGap }, ctx) {
        const modes = [Boolean(blockEdits), Boolean(proposed), Boolean(paragraphGap)].filter(
          Boolean,
        ).length;
        const request: PatchRequest = blockEdits
          ? { blocks: blockEdits }
          : proposed
            ? { edits: proposed }
            : { gap: paragraphGap };
        const doc = await read(
          { type: 'chapter', id: chapterId },
          revision,
          ctx,
          modes === 1 ? request : undefined,
        );
        if (modes !== 1)
          throw new ToolFailure(
            'invalid_arguments',
            'blocks、edits 与 paragraphGap 须且只能提供其中一个。',
          );
        return save(doc, ctx, request, () => {
          if ('blocks' in request) return patchBodyByBlocks(doc.body, request.blocks);
          const selected =
            'edits' in request
              ? request.edits
              : [
                  expandParagraphGap(doc.body, {
                    paragraphGap: {
                      leftQuote: request.gap.left,
                      rightQuote: request.gap.right,
                      blankLines: 1,
                    },
                  }).edit,
                ];
          const changed = selected.filter(({ quote, replacement }) => quote !== replacement);
          return changed.length ? patchBody(doc.body, changed) : doc.body;
        });
      },
    },
    {
      name: 'book_generate_chapter',
      description:
        '按作者要求流式写一个实际存在的章节，只交付指定范围内的叙事正文。只准备目录或资料时不用。按大纲推进剧情不等于改设。涉及既有事实先用已见正文，仅缺依据时定向查原文；与旧卡或计划冲突，除作者明确改设外，在 direction 只给出据正文推得的当时状态，落实到新稿。已核实的内容不必反复回读。draft 只写空章，append 保留旧稿，replace 仅用于明确重写；insert 用当前修订和唯一原文插入，不修改两侧。direction 只传当前章的任务和适用的作者约束；全书规划写入大纲，工作说明和提问留在会话。resume 只在明确继续此私有断点时传 true。可选 attachmentRefs 仅提供本章相关的附件选段。',
      discovery: {
        purpose: '流式起草、续写、重写指定章节或插入新增段落',
        aliases: ['生成章节正文', '续写下章', '插入过渡'],
      },
      schema: object(
        {
          chapterId: id,
          mode: { type: 'string', enum: ['draft', 'append', 'replace', 'insert'] },
          direction: str(
            '只给本章要写的情节变化、人物选择、视角、适用的作者约束、起点与停点及本章篇幅。后章真相即使作为禁止事项也不要转述。不要转发整书任务或粘贴整本大纲。',
            16_000,
          ),
          revision,
          insertion: object({
            revision,
            quote: str('目标章中唯一的短原文', 600),
            place: { type: 'string', enum: ['before', 'after'] },
          }),
          resume: { type: 'boolean' },
          subjectIds: relatedIds,
          clueIds: relatedIds,
          attachmentRefs: {
            type: 'array',
            maxItems: 8,
            description: '可选：传 session_read_attachment 返回的 reference，勿粘贴原文。',
            items: attachmentReferenceSchema,
          },
        },
        ['chapterId', 'mode'],
      ),
      async execute(
        { chapterId, mode, direction, revision, insertion, subjectIds, clueIds, resume, attachmentRefs },
        ctx,
      ) {
        if (ctx.session.bookId !== bookId || !isId(chapterId))
          throw new ToolFailure('invalid_arguments', '请使用本书的稳定章节 ID。');
        const action: ChapterAction = mode;
        if (action === 'replace' && !revision)
          throw new ToolFailure('invalid_arguments', '重写须提供目标章的当前 revision。');
        const current = revision
          ? await read({ type: 'chapter', id: chapterId }, revision, ctx)
          : undefined;
        const checkpoint =
          resume && isDraftMode(action) ? await ctx.chapterDrafts?.load(chapterId, action) : undefined;
        const excerpts = new Map<AttachmentExcerpt, AttachmentUse>();
        const referenceResults: AttachmentUse[] = [];
        for (const reference of (attachmentRefs ?? []) as AttachmentReference[]) {
          const selection =
            attachment &&
            (await restoreAttachmentExcerpt(attachment, ctx.session.id, reference, ctx.signal));
          if (selection?.status === 'ok') {
            const result: AttachmentUse = { reference, status: 'not_dispatched' };
            referenceResults.push(result);
            excerpts.set(selection.excerpt, result);
          } else {
            referenceResults.push({ reference, status: selection?.status ?? 'unavailable' });
          }
        }
        try {
          const saved = await draftChapter(
            workspace,
            ctx,
            model,
            chapterId,
            action,
            { currentAuthor: author, arrangement: direction },
            {
              agentDirected: true,
              skill: await skills.load('write-chapter', ctx.diagnostic),
              guides: skills.guides,
              expectedRevision: current?.revision,
              plan: { subjectIds, clueIds },
              insertion,
              retryIncomplete: true,
              resumeCheckpoint: checkpoint?.id,
              ...(excerpts.size && {
                attachmentExcerpts: [...excerpts.keys()],
                onAttachmentDispatch(included: readonly AttachmentExcerpt[]) {
                  for (const [excerpt, result] of excerpts) {
                    if (included.includes(excerpt)) result.status = 'dispatched';
                    else if (result.status === 'not_dispatched') result.status = 'omitted_budget';
                  }
                },
              }),
            },
          );
          return {
            type: saved.type,
            id: saved.id,
            revision: saved.revision,
            status: 'saved',
            ...(referenceResults.length && { attachmentRefs: referenceResults }),
          };
        } catch (error) {
          if (error instanceof WritingContextFailure)
            throw new ToolFailure(error.diagnosticReason, error.message, writingIssueDetails(error));
          if (error instanceof DraftCommitFailure)
            throw new ToolFailure(
              error.diagnosticReason,
              error.message,
              error.report,
              error.report.errorFeedback,
            );
          throw error;
        }
      },
    },
  ];
  return tools.map((tool) =>
    writerDocument(workspace, bookId, tool, ({ kind, id, chapterId }) =>
      tool.name !== 'book_patch_asset'
        ? { type: 'chapter', id: chapterId }
        : kind === 'subject' || kind === 'clue'
          ? { type: kind, id }
          : undefined,
    ),
  );
}
