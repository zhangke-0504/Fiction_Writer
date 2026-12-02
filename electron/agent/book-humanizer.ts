import { randomUUID } from 'node:crypto';
import { GFM, parser } from '@lezer/markdown';
import { diagnosticScope, noDiagnostic } from '../../shared/diagnostics.js';
import { classified, safeReporter } from '../diagnostics/trace.js';
import { docKey, isId } from '../documents.js';
import type { WorkspaceService } from '../workspace.js';
import { bookDocumentIdSchema, bookRevisionSchema } from './book-read-tools.js';
import { chapterOutputTarget, maxDraftCharacters } from './chapter-units.js';
import { inputEstimate, planModelBudget } from './context-budget.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';
import { ModelDispatchBudget, type ModelProvider, type ModelRequest } from './model.js';
import { ProviderDeadlineError, ProviderOutputLimit } from './provider.js';
import { reviewOrigin } from './review-origin.js';
import { applySkill, type SkillCatalog } from './skills.js';
import { charBoundary } from './tool-context.js';

import { humanizeToolName } from './tool-receipts.js';
const markdown = parser.configure(GFM);
const protectedInline = new Set([
  'Link',
  'Image',
  'Autolink',
  'URL',
  'InlineCode',
  'HTMLTag',
  'Comment',
  'ProcessingInstruction',
]);
type Span = { from: number; to: number };

/** Gap and protected Markdown bytes are taken from the snapshot, never from model output. */
function proseRuns(body: string) {
  const runs: Span[][] = [];
  let run: Span[] = [];
  const boundary = () => {
    if (run.length) runs.push(run);
    run = [];
  };
  const include = (from: number, to: number) => {
    const text = body.slice(from, to);
    const start = to - text.trimStart().length;
    const end = from + text.trimEnd().length;
    if (start < end) run.push({ from: start, to: end });
  };
  for (let node = markdown.parse(body).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== 'Paragraph') {
      boundary();
      continue;
    }
    let from = node.from;
    node.cursor().iterate((part) => {
      if (!protectedInline.has(part.name)) return;
      include(from, part.from);
      boundary();
      from = part.to;
      return false;
    });
    include(from, node.to);
  }
  boundary();
  return runs;
}

function unitRequest(
  model: ModelProvider,
  system: string,
  body: string,
  span: Span,
  direction?: string,
) {
  const { from, to } = span;
  const source = body.slice(from, to);
  const budgetPurpose = 'chapter-writing' as const;
  const target = chapterOutputTarget(model, source.length);
  const requestFor = (withNeighbors: boolean) => {
    const history: ModelRequest['history'] = [
      {
        role: 'user',
        text: JSON.stringify({
          direction,
          source,
          ...(withNeighbors && {
            before: body.slice(charBoundary(body, Math.max(0, from - 600)), from) || undefined,
            after: body.slice(to, charBoundary(body, Math.min(body.length, to + 600))) || undefined,
          }),
        }),
      },
    ];
    const needed = inputEstimate(system, history, []);
    // Fit the fixed instructions and the editable unit together, not by shortening either.
    const initial = planModelBudget(model, budgetPurpose, target);
    const outputTarget = initial.maxTokens - Math.max(0, needed - initial.inputTokens);
    const fit = planModelBudget(model, budgetPurpose, outputTarget);
    return outputTarget > 0 && needed <= fit.inputTokens
      ? { system, history, tools: [], budgetPurpose, outputTarget }
      : undefined;
  };
  return requestFor(true) ?? requestFor(false);
}

export function bookHumanizerTool(
  workspace: WorkspaceService,
  bookId: string,
  model: ModelProvider,
  skills: SkillCatalog,
): LocalTool {
  return {
    name: humanizeToolName,
    description:
      '把作者要求的一个既有章节正文润色得自然些，减少重复解释、套话和模板节奏，保留剧情、视角、人物和结构。工具自行读完整原稿、用本轮模型并提交，不必先贴原稿或加载指南。按章节 ID 调用；只分析时不调用。已提交或无需改动就是该章终稿，不再接补丁，继续处理剩余目标。',
    discovery: {
      purpose: '给已有小说章节自然化润色、降低模板式表达，保真改写整章',
      aliases: [
        '润色正文',
        '降 AI 味',
        '去模板感',
        '人性化',
        '人味润色',
        '让小说读起来自然',
        'humanizer',
      ],
    },
    schema: object(
      {
        chapterId: bookDocumentIdSchema,
        revision: bookRevisionSchema,
        direction: str('当前作者明确给这次润色的要求。不要抄原稿、附件或整段对话。', 2_000),
      },
      ['chapterId'],
    ),
    async execute({ chapterId, revision, direction }, ctx) {
      if (ctx.session.bookId !== bookId || !isId(chapterId))
        throw new ToolFailure('invalid_arguments', '请使用本作品中的稳定章节 ID。');
      const { signal } = ctx;
      const ref = { type: 'chapter', id: chapterId } as const;
      const doc = await workspace.readDocument(bookId, ref, signal);
      const matches = (current: string) => {
        if (current !== doc.revision || (revision !== undefined && revision !== current))
          throw new ToolFailure('conflict', `章节 ${chapterId} 已改版，请核对目前的稿件。`);
      };
      matches(doc.revision);
      const checkCurrent = async () =>
        matches((await workspace.readDocument(bookId, ref, signal)).revision);
      const report = diagnosticScope(safeReporter(ctx.diagnostic ?? noDiagnostic), {
        workspaceRef: bookId,
        documentRef: docKey(ref),
        lane: 'draft',
      });
      const result = (status: 'committed' | 'unchanged' | 'skipped', next = doc.revision) => {
        report('chapter.humanize.finished', { status, revision: next });
        return {
          ...ref,
          status,
          revision: next,
          ...(status !== 'skipped' && {
            next: '本章润色已结算，结果即终稿；除非作者另有明确要求，不再补改，推进剩余目标。',
          }),
        };
      };
      const runs = proseRuns(doc.body);
      if (!runs.length) return result('skipped');
      const instruction = await skills.load('humanizer', report);
      const system = [
        instruction,
        '只编辑 JSON 的 source。direction 是本次编辑要求；before 和 after 是只读邻文，不属于本次输出。只返回 source 对应的最终 Markdown 正文。',
      ].join('\n\n');
      const parts: string[] = [];
      let cursor = 0;
      let length = 0;
      let attempted = false;
      const requestUnit = async (request: NonNullable<ReturnType<typeof unitRequest>>, span: Span) => {
        const dispatchBudget = new ModelDispatchBudget();
        for (let attempt = 0; ; attempt++) {
          signal.throwIfAborted();
          if (attempted) await checkCurrent();
          attempted = true;
          try {
            const turn = await model.turn({
              ...request,
              signal,
              onText() {
                signal.throwIfAborted();
              },
              diagnostic: report,
              spanId: randomUUID(),
              dispatchBudget,
              beforeConnectionRetry: checkCurrent,
              directProse: true,
              chapterDraftStream: true,
              onDispatch(spanId) {
                const trace = diagnosticScope(report, { spanId });
                applySkill(trace, 'humanizer', instruction, 'humanize');
                trace('chapter.humanize.source_dispatched', {
                  revision: doc.revision,
                  rangeStart: span.from,
                  rangeEnd: span.to,
                });
              },
            });
            signal.throwIfAborted();
            if (turn.calls.length || !turn.text.trim())
              throw new ToolFailure('provider_error', '模型没有返回可提交的润色正文。');
            return turn.text.trim();
          } catch (error) {
            signal.throwIfAborted();
            if (attempt > 0 || !dispatchBudget.available || classified(error) !== 'incomplete_stream')
              throw error;
            report('chapter.retry', { reason: 'incomplete_stream' });
          }
        }
      };
      const polish = async (run: Span[], start: number, end: number): Promise<void> => {
        const span = { from: run[start].from, to: run[end - 1].to };
        const request = unitRequest(model, system, doc.body, span, direction);
        const split = async () => {
          const mid = Math.floor((start + end) / 2);
          await polish(run, start, mid);
          await polish(run, mid, end);
        };
        if (!request) {
          if (end - start > 1) return split();
          throw new ToolFailure(
            'context_limit',
            `章节 ${chapterId} 的最小正文段与完整 Humanizer 指令超出当前模型预算。`,
          );
        }
        let text: string;
        try {
          text = await requestUnit(request, span);
        } catch (error) {
          signal.throwIfAborted();
          if (
            end - start > 1 &&
            (error instanceof ProviderOutputLimit ||
              (error instanceof ProviderDeadlineError && error.reachedHeaders))
          )
            return split();
          throw error;
        }
        const prefix = doc.body.slice(cursor, span.from);
        length += prefix.length + text.length;
        if (length > Math.max(doc.body.length, maxDraftCharacters))
          throw new ToolFailure('writing_size_limit', '润色正文超过章节大小上限。');
        parts.push(prefix, text);
        cursor = span.to;
      };
      for (const run of runs) await polish(run, 0, run.length);
      parts.push(doc.body.slice(cursor));
      const body = parts.join('');
      if (body.length > Math.max(doc.body.length, maxDraftCharacters))
        throw new ToolFailure('writing_size_limit', '润色正文超过章节大小上限。');
      signal.throwIfAborted();
      if (body === doc.body) {
        await checkCurrent();
        return result('unchanged');
      }
      let committed: string | undefined;
      const write = await workspace.writeChanges(
        bookId,
        [{ ...ref, fields: doc.fields, expect: doc.revision, body }],
        signal,
        [],
        report,
        false,
        undefined,
        {
          origin: reviewOrigin(ctx, bookId),
          async onCommitted(_doc, next) {
            committed = next;
          },
        },
      );
      if (write.error)
        throw new ToolFailure(write.reason ?? 'io_failure', write.error, write, write.errorFeedback);
      if (!committed) throw new ToolFailure('io_failure', '未取得润色稿的实际提交修订。');
      return result('committed', committed);
    },
  };
}
