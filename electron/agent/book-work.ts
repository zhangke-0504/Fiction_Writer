import type { ChatLine, DocRef } from '../../shared/contracts.js';
import type { Delivery } from './delivery-summary.js';
import type { CommitBatch } from '../manuscript-commits.js';
import { WritingTargets } from './writing-targets.js';
import { docKey, isId } from '../documents.js';
import type { WorkspaceService } from '../workspace.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import type { RunContext } from './runs.js';
import { ToolExecutionFacts } from './tool-execution.js';
import { humanizeToolName } from './tool-receipts.js';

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
type ResultItem = DocRef & { status: 'failed' | 'unchanged' | 'committed'; revision?: string };

export class BookWork {
  private readonly targets = new WritingTargets();
  private count = 0;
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
        const note = { authorLine: ctx.authorLine, summary, next, chapters, delivery };
        await ctx.saveBookWorkNote(note);
        this.plan = note;
        return { saved: true };
      },
    };
  }

  observe(tool: LocalTool): LocalTool {
    if (tool.name === 'book_get_context')
      return {
        ...tool,
        onResultSent: (result, report) => {
          tool.onResultSent?.(result, report);
          this.targets.observeRead(result);
        },
      };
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
        const execution = ctx.execution ?? new ToolExecutionFacts();
        let value: unknown;
        let failed = false;
        try {
          value = await tool.execute(args, { ...ctx, execution });
          return value;
        } catch (error) {
          failed = true;
          value = error instanceof ToolFailure ? error.value : undefined;
          throw error;
        } finally {
          const items = (value as { results?: ResultItem[] } | undefined)?.results;
          const submitted = new Map<number, string | undefined>();
          let stoppedByItem: Map<number, NonNullable<CommitBatch['stopped']>> | undefined;
          for (const { item, fact, stopped } of execution.commits()) {
            // A successful target result cannot prove the rest of its linked batch.
            if (stopped && fact.sequence === 0) (stoppedByItem ??= new Map()).set(item, stopped);
            const target = refs?.[item];
            if (target && fact.bookId === this.bookId && docKey(target) === docKey(fact.document))
              submitted.set(item, fact.revision);
          }
          for (const [index, ref] of (refs ?? []).entries()) {
            // A repair earlier in this same call cannot settle a later interruption.
            const stopped = stoppedByItem?.get(index);
            if (stopped) this.targets.linked(stopped);
            if (!isId(ref.id)) continue;
            const result =
              tool.name === 'book_apply_changes'
                ? (items?.[index]?.status ?? execution.results[index])
                : (value as { status?: string } | undefined)?.status;
            const committed = submitted.has(index);
            const satisfied = execution.satisfied || result === 'unchanged' || result === 'skipped';
            if (!committed && !satisfied && !failed && !result) continue;
            if (tool.name === 'book_apply_changes' && !committed && !result) {
              this.targets.unresolved();
              continue;
            }
            if (result !== 'unattempted') this.count++;
            const blocked =
              result === 'failed' ||
              (!committed && !satisfied) ||
              (failed && tool.name !== 'book_apply_changes');
            const operation = tool.name === 'book_apply_changes' ? args.operations[index] : args;
            const revision =
              submitted.get(index) ??
              (tool.name === 'book_apply_changes'
                ? items?.[index]?.revision
                : (value as { revision?: string } | undefined)?.revision);
            this.targets.record(
              ref,
              tool.name,
              operation,
              blocked ? (committed ? 'partial' : 'missing') : committed ? 'committed' : 'satisfied',
              revision,
              execution.patchedBody,
              execution.patches,
            );
          }
        }
      },
    };
  }

  async finish(ctx: RunContext) {
    let missing = false;
    const goal =
      this.plan?.chapters && this.plan.delivery
        ? { count: this.plan.chapters, delivery: this.plan.delivery }
        : undefined;
    let facts: (DocRef & { revision: string })[] | undefined;
    let revisions: Map<string, string> | undefined;
    if (goal && !ctx.signal.aborted) {
      const { documents } = await this.workspace.readFacts(this.bookId, ctx.signal);
      facts = documents;
      const chapters = documents.filter(
        ({ type, hasBody }) => type === 'chapter' && (goal.delivery === 'catalog' || hasBody),
      );
      missing = chapters.length < goal.count;
    }
    const results = await this.targets.settle(
      ctx.signal.aborted
        ? undefined
        : async (ref, observed) => {
            if (facts) {
              revisions ??= new Map(facts.map((doc) => [docKey(doc), doc.revision]));
              return revisions.get(docKey(ref));
            }
            // Neither a duplicate attempt nor missing coverage alone triggers a new read.
            if (!observed) return undefined;
            return (
              await this.workspace.readDocument(this.bookId, ref, ctx.signal).catch(() => undefined)
            )?.revision;
          },
    );
    missing ||= results.missing;
    if (!missing && !this.count) return;
    const outcome: Delivery = missing
      ? results.delivered
        ? 'partial'
        : 'incomplete'
      : results.committed
        ? 'fulfilled'
        : 'no_write_needed';
    const supplemental = !missing && !goal;
    const combined = ctx.taskOutcome?.(outcome, supplemental ? 'independent' : 'book');
    if (!supplemental) {
      // Keep the existing diagnostic vocabulary separate from the task contract.
      const result = combined ?? outcome;
      const category = {
        fulfilled: 'ok',
        no_write_needed: 'skipped',
        incomplete: 'missing',
        partial: 'partial',
      } as const;
      ctx.diagnostic?.('writing.task_result', { outcome: category[result], count: this.count });
    }
  }
}
