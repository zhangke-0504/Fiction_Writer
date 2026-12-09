import type { ChatLine, DocRef, TaskOutcome } from '../../shared/contracts.js';
import { docKey, isId } from '../documents.js';
import type { WorkspaceService } from '../workspace.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import type { RunContext } from './runs.js';
import { humanizeToolName, observedCommit } from './tool-receipts.js';

/** A private author-direction pointer and a small optional planning hint, not a write permission. */
export type BookWorkNote = {
  authorLine: number;
  summary: string;
  next?: string;
  chapters?: number;
  delivery?: 'catalog' | 'prose';
};

export function readBookWorkNote(value: unknown, messages: ChatLine[]): BookWorkNote | undefined {
  if (!value || typeof value !== 'object') return;
  const { authorLine, summary, next, chapters, delivery } = value as BookWorkNote;
  if (!Number.isSafeInteger(authorLine) || messages[authorLine]?.role !== 'user') return;
  if (typeof summary !== 'string' || !summary.trim() || summary.length > 600) return;
  if (next !== undefined && (typeof next !== 'string' || next.length > 240)) return;
  if (chapters !== undefined && (!Number.isSafeInteger(chapters) || chapters < 1 || chapters > 10_000))
    return;
  if (delivery !== undefined && delivery !== 'catalog' && delivery !== 'prose') return;
  return { authorLine, summary, next, chapters, delivery };
}

const writes = new Set([
  'book_apply_changes',
  'book_patch_asset',
  'book_patch_chapter',
  'book_generate_chapter',
  humanizeToolName,
]);
type ResultItem = DocRef & { status: 'failed' | 'unchanged' | 'committed' };

export class BookWork {
  private readonly writes = new Map<string, ResultItem['status']>();
  private plan?: BookWorkNote;

  constructor(
    private workspace: WorkspaceService,
    private bookId: string,
  ) {}

  tool(): LocalTool {
    return {
      name: 'book_work_note',
      description:
        '记下当前长篇目标及下一位置，以便分批交付和中断后回读；不传 summary 则读会话笔记和旧目标，可用 offset 查看保留的已知 ID。不写稿、不预登记章节、不产生权限。对明确的整书请求，保存完整目标章数（chapters）和 delivery=prose 作为工作指针；这不是审批、开工条件或完成门槛。chapters 是完整目标章数，不是剩余数；delivery=catalog 表示本次只准备，prose 表示交付正文。只记录简短提要，不抄附件或文稿。',
      discovery: {
        purpose: '在当前会话记住长篇总目标和下一位置',
        aliases: ['保存长篇待办', '保存续写笔记'],
      },
      schema: object(
        {
          summary: str('保留当前作者请求的完整目标', 600),
          next: str('可选的下一位置或待办', 240),
          chapters: { type: 'integer', minimum: 1, maximum: 10_000 },
          delivery: { type: 'string', enum: ['catalog', 'prose'] },
          offset: { type: 'integer', minimum: 0, maximum: 10_000 },
        },
        [],
      ),
      execute: async ({ summary, next, chapters, delivery, offset = 0 }, ctx) => {
        if (ctx.session.bookId !== this.bookId)
          throw new ToolFailure('invalid_options', '工作笔记和作品不匹配。');
        if (summary === undefined) {
          const legacy = ctx.continuation?.task;
          return {
            note: this.plan ?? ctx.bookWorkNote,
            ...(legacy && {
              legacy: {
                chapters: legacy.expectedChapters ?? legacy.chapterIds.length,
                chapterIds: legacy.chapterIds.slice(offset, offset + 60),
                ...(offset + 60 < legacy.chapterIds.length && { nextOffset: offset + 60 }),
              },
            }),
          };
        }
        if (ctx.session.bookId !== this.bookId || !ctx.saveBookWorkNote || ctx.authorLine === undefined)
          throw new ToolFailure('invalid_options', '工作笔记须属于本书的当前会话。');
        this.plan = { authorLine: ctx.authorLine, summary, next, chapters, delivery };
        await ctx.saveBookWorkNote(this.plan);
        return { saved: true };
      },
    };
  }

  observe(tool: LocalTool): LocalTool {
    if (!writes.has(tool.name)) return tool;
    return {
      ...tool,
      execute: async (args, ctx) => {
        const refs: DocRef[] =
          tool.name === 'book_apply_changes'
            ? args.operations
            : tool.name === 'book_patch_asset'
              ? [{ type: args.kind, id: args.id }]
              : [{ type: 'chapter', id: args.chapterId }];
        const committed = new Set<string>();
        let value: unknown;
        let failed = false;
        try {
          value = await tool.execute(args, {
            ...ctx,
            diagnostic(event, fields) {
              if (event === 'workspace.document.committed') {
                const item = observedCommit(fields);
                if (item) committed.add(docKey(item));
              }
              ctx.diagnostic?.(event, fields);
            },
          });
          return value;
        } catch (error) {
          failed = true;
          value = error instanceof ToolFailure ? error.value : undefined;
          throw error;
        } finally {
          const items = (value as { results?: ResultItem[] } | undefined)?.results;
          for (const ref of refs ?? []) {
            if (!isId(ref.id)) continue;
            const key = docKey(ref);
            const status = items?.find((item) => docKey(item) === key)?.status;
            this.writes.set(
              `${tool.name}/${key}`,
              committed.has(key) ? 'committed' : (status ?? (failed ? 'failed' : 'unchanged')),
            );
          }
        }
      },
    };
  }

  async finish(ctx: RunContext) {
    const actions = [...this.writes.values()];
    const committed = actions.includes('committed');
    const skipped = actions.includes('unchanged');
    let missing = actions.includes('failed');
    if (this.plan?.chapters && this.plan.delivery && !ctx.signal.aborted) {
      const { documents } = await this.workspace.readIndexed(this.bookId, ctx.signal);
      const chapters = documents.filter(
        ({ type, body }) => type === 'chapter' && (this.plan!.delivery === 'catalog' || !!body.trim()),
      );
      missing ||= chapters.length < this.plan.chapters;
    }
    if ((!actions.length && !missing) || (!missing && !this.plan?.chapters)) return;
    const outcome: TaskOutcome = missing
      ? committed || skipped
        ? 'partial'
        : 'incomplete'
      : committed
        ? 'fulfilled'
        : 'no_write_needed';
    ctx.taskOutcome?.(outcome);
    ctx.diagnostic?.('writing.task_result', { outcome, count: actions.length });
  }
}
