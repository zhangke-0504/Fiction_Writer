import type { DocRef, Manuscript } from '../../shared/contracts.js';
import { docKey, isId } from '../documents.js';
import type { WorkspaceService } from '../workspace.js';
import { assetPatchFields, patchAssetDescription, type AssetPatch } from './asset-patch.js';
import { bookDocumentIdSchema as id, bookRevisionSchema as revision } from './book-read-tools.js';
import { isDraftMode } from './chapter-checkpoint.js';
import {
  expandParagraphGap,
  patchBody,
  patchEntryLimit,
  patchFragmentLimit,
  type ProseEdit,
} from './chapter-patch.js';
import { draftChapter, DraftCommitFailure } from './draft.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import type { ModelProvider } from './model.js';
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
import { WritingContextFailure, writingIssueDetails, type ChapterAction } from './writing-request.js';

const edits = {
  type: 'array',
  minItems: 1,
  maxItems: patchEntryLimit,
  items: object({
    quote: str('当前版中唯一的短原文', patchFragmentLimit),
    replacement: { type: 'string', maxLength: patchFragmentLimit },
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
): LocalTool[] {
  const read = async (ref: DocRef, expected: string, ctx: RunContext) => {
    if (ctx.session.bookId !== bookId || !isId(ref.id))
      throw new ToolFailure('invalid_options', '目标无效或与本会话绑定的作品不符。');
    const doc = await workspace.readDocument(bookId, ref, ctx.signal);
    if (doc.revision !== expected)
      throw new ToolFailure('conflict', `${docKey(ref)} 已改版，请重新读取。`);
    return doc;
  };
  const save = async (doc: Manuscript, body: string, ctx: RunContext) => {
    const { type, id, revision, fields } = doc;
    if (body === doc.body) return { type, id, revision, status: 'unchanged' };
    let committedRevision: string | undefined;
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
        async onCommitted(_doc, next) {
          committedRevision = next;
        },
      },
    );
    if (report.error)
      throw new ToolFailure(report.reason ?? 'io_failure', report.error, report, report.errorFeedback);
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
        const doc = await read({ type: kind, id }, revision, ctx);
        const patch: AssetPatch = { revision, quote, replacement };
        return save(
          doc,
          quote === replacement ? doc.body : patchAssetDescription(doc.body, patch).body,
          ctx,
        );
      },
    },
    {
      name: 'book_patch_chapter',
      description:
        '按作者要求，用当前 revision 和唯一原文直接提交精确修改。拟替换文字时贴合原叙述视角、人物口吻和两侧文脉；只改词句、事实或格式时不顺带改稿。同章多处互不重叠可一起提交。paragraphGap 只收整相邻两段之间过长的纯 LF 分隔，不能和 edits 混用。',
      discovery: {
        purpose: '精确修改已有章节中的短文、移动片段或整理一处段间空白',
        aliases: ['修订指定原句', '删除旧段', '缩短段间空白'],
      },
      schema: object({ chapterId: id, revision, edits, paragraphGap: gap }, ['chapterId', 'revision']),
      async execute({ chapterId, revision, edits: proposed, paragraphGap }, ctx) {
        const doc = await read({ type: 'chapter', id: chapterId }, revision, ctx);
        if (Boolean(proposed) === Boolean(paragraphGap))
          throw new ToolFailure('invalid_arguments', '提供 edits 或 paragraphGap，不能同时传。');
        const selected: ProseEdit[] = paragraphGap
          ? [expandParagraphGap(doc.body, paragraphGap).edit]
          : proposed;
        const changed = selected.filter(({ quote, replacement }) => quote !== replacement);
        return save(doc, changed.length ? patchBody(doc.body, changed) : doc.body, ctx);
      },
    },
    {
      name: 'book_generate_chapter',
      description:
        '按作者要求流式写一个实际存在的章节，只交付指定范围内的叙事正文。只准备目录或资料时不用。draft 只写空章，append 保留旧稿，replace 仅用于明确重写；insert 用当前修订和唯一原文插入，不修改两侧。direction 只传当前章的任务和适用的作者约束；全书规划写入大纲，工作说明和提问留在会话。resume 只在明确继续此私有断点时传 true。可选 attachmentRefs 仅提供本章相关的附件选段。',
      discovery: {
        purpose: '流式起草、续写、重写指定章节或插入新增段落',
        aliases: ['生成章节正文', '续写下章', '插入过渡'],
      },
      schema: object(
        {
          chapterId: id,
          mode: { type: 'string', enum: ['draft', 'append', 'replace', 'insert'] },
          direction: str(
            '只给本章要写的情节变化、人物选择、视角、适用的作者约束、起点与停点及本章篇幅；不要转发整书任务或粘贴整本大纲。',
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
              proseReference: await skills.loadChapterProseReference(ctx.diagnostic),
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
