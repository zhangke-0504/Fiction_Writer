import { randomUUID } from 'node:crypto';
import { diagnosticScope, noDiagnostic } from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';
import { applySkill } from './skills.js';
import { proseGuideIds } from '../../shared/writing-guides.js';
import type { GuideReader, GuideSnapshot } from '../writing-guide-store.js';
import type { InsertedScene } from './edit-proposal.js';
import type { Change, Manuscript, WriteReport } from '../../shared/contracts.js';
import { chapterPlacementFingerprint, digest, docKey, renderDocument } from '../documents.js';
import {
  ModelDispatchBudget,
  type AssistantTurn,
  type ModelProvider,
  type ModelRequest,
} from './model.js';
import type { RunContext } from './runs.js';
import type { AttachmentExcerpt } from './session-attachments.js';
import { CommitBatch } from '../manuscript-commits.js';
import { reviewOrigin } from './review-origin.js';
import type { WorkspaceService, Guard } from '../workspace.js';
import { chapterContext, projectChapter } from './chapter-context.js';
import type { ChapterPlan } from './chapter-boundary.js';
import {
  insertionPoint,
  insertPassage,
  outlineInsertion,
  type ChapterInsertion,
} from './chapter-insertion.js';
import {
  preparePlanDispatch,
  prepareWritingDispatch,
  reportWritingBlock,
  reportWritingOutputLimit,
} from './writing-diagnostics.js';
import { collectChapterReadbacks } from './chapter-readback.js';
import { chapterMemoryQuery, recallBookMemory, type ReportMemoryDispatch } from './book-memory.js';
import { isDraftMode, type ChapterCheckpoint, type ChapterUnit } from './chapter-checkpoint.js';
import {
  canSplitChapterUnit,
  chapterBeats,
  chapterLength,
  chapterOutputTarget,
  firstChapterUnit,
  joinProse,
  maxDraftCharacters,
  proseUnitTask,
} from './chapter-units.js';
import { planModelBudget } from './context-budget.js';
import {
  ProviderConnectionRetryDeadline,
  ProviderDeadlineError,
  ProviderOutputLimit,
  type DeadlinePhase,
} from './provider.js';
import {
  buildWritingRequest,
  withChapterGuides,
  type WritingRequest,
  WritingContextFailure,
  type ChapterAction,
  type WritingBlock,
  type WritingIntent,
  writingDirection,
  writingSources,
} from './writing-request.js';

export class DraftCommitFailure extends DiagnosticFailure {
  constructor(
    readonly report: WriteReport,
    readonly scene?: InsertedScene,
  ) {
    super(report.reason ?? 'unknown', report.error ?? '写入未完整提交', {
      feedback: report.error ? report.errorFeedback : { id: 'draftCommitIncomplete' },
    });
  }
}

type DraftRecovery = { spanId: string; maxTokens: number } & (
  | { reason: 'output_limit'; timeoutPhase?: undefined }
  | { reason: 'timeout'; timeoutPhase: Exclude<DeadlinePhase, 'headers'> }
);

type DraftChapterOptions = {
  skill?: string;
  guides?: GuideReader;
  agentDirected?: boolean;
  expectedRevision?: string;
  guard?: Guard[];
  retryIncomplete?: boolean;
  whole?: boolean;
  plan?: ChapterPlan;
  insertion?: ChapterInsertion;
  expectedPlacement?: string;
  initialView?: Awaited<ReturnType<WorkspaceService['readIndexed']>>;
  budgetPurpose?: ModelRequest['budgetPurpose'];
  directProse?: boolean;
  resumeCheckpoint?: string | true;
  originalAuthorLine?: number;
  onSatisfied?: (revision: string) => void;
  captureInsertion?: (scene: InsertedScene) => void;
  attachmentExcerpts?: readonly AttachmentExcerpt[];
  onAttachmentDispatch?: (included: readonly AttachmentExcerpt[]) => void;
};

export async function draftChapter(
  workspace: WorkspaceService,
  ctx: RunContext,
  model: ModelProvider,
  chapterId: string,
  mode: ChapterAction,
  prompt: string | WritingIntent,
  options: DraftChapterOptions = {},
) {
  const bookId = ctx.session.bookId;
  const write = () => generateChapter(workspace, ctx, model, chapterId, mode, prompt, options);
  ctx.signal.throwIfAborted();
  return bookId
    ? workspace.withWriterDocument(bookId, ctx.session.id, { type: 'chapter', id: chapterId }, write)
    : write();
}

async function generateChapter(
  workspace: WorkspaceService,
  ctx: RunContext,
  model: ModelProvider,
  chapterId: string,
  mode: ChapterAction,
  prompt: string | WritingIntent,
  options: DraftChapterOptions,
) {
  const bookId = ctx.session.bookId,
    spanId = randomUUID();
  const trace = diagnosticScope(safeReporter(ctx.diagnostic ?? noDiagnostic), {
    workspaceRef: bookId,
    documentRef: docKey({ type: 'chapter', id: chapterId }),
    lane: 'draft',
    spanId,
  });
  const started = performance.now();
  const scope = {
    kind: 'chapter' as const,
    action: mode,
    whole: options.whole,
    chapterSkill: options.skill,
  };
  let attempted = false,
    previewed = false,
    streamed = '',
    acceptedText = '',
    publishedRevision: string | undefined;
  let failure: string | undefined;
  let partial = false;
  const clearPreview = () => {
    if (attempted) ctx.preview(undefined);
    if (previewed) trace('chapter.preview', { outcome: 'cleared', textLength: streamed.length });
    attempted = previewed = false;
    streamed = '';
  };
  trace('chapter.generation.started', { action: mode });
  try {
    if (!bookId)
      throw new DiagnosticFailure('invalid_options', '此操作需要小说会话', {
        feedback: { id: 'draftRequiresNovel' },
      });
    const read = () =>
      options.whole || options.agentDirected
        ? workspace.readIndexed(bookId, ctx.signal)
        : workspace.readAll(bookId, ctx.signal);
    const view = options.initialView ?? (await read()),
      doc = view.documents.find((d) => d.type === 'chapter' && d.id === chapterId);
    if (!doc)
      throw new DiagnosticFailure('missing', '目标章节不存在或无法读取', {
        feedback: { id: 'draftChapterUnavailable' },
      });
    if (options.expectedRevision && doc.revision !== options.expectedRevision)
      throw new DiagnosticFailure('conflict', '章节已改版，请回读当前稿件。');
    const placement = chapterPlacementFingerprint(view.documents);
    const authorLine = options.originalAuthorLine ?? ctx.authorLine;
    // A new agent call is not a retry just because it shares the current Run.
    const loaded =
      isDraftMode(mode) && (options.resumeCheckpoint || options.whole)
        ? await ctx.chapterDrafts?.load(chapterId, mode)
        : undefined;
    let checkpoint =
      loaded &&
      ((options.whole && loaded.runId === ctx.id) ||
        options.resumeCheckpoint === loaded.id ||
        (options.resumeCheckpoint === true &&
          authorLine !== undefined &&
          loaded.authorLine === authorLine))
        ? loaded
        : undefined;
    if (typeof options.resumeCheckpoint === 'string' && !checkpoint)
      throw new DiagnosticFailure('missing', '此章的写作断点已不可用，请按当前稿件重新安排。');
    const checkpointReport = (
      state: ChapterCheckpoint,
      action: string,
      revision?: string,
      unitId?: string,
    ) =>
      trace('writing.checkpoint', {
        action,
        taskId: state.id,
        itemCount: state.fragments.length,
        expectedRevision: state.base,
        revision,
        unitId,
      });
    if (checkpoint?.publish?.revision === doc.revision) {
      checkpointReport(checkpoint, 'satisfied', doc.revision);
      if (checkpoint.runId !== ctx.id)
        trace('writing.task_resume', {
          outcome: 'reused',
          taskId: checkpoint.id,
          priorRunId: checkpoint.runId,
        });
      ctx.chapterDraftPublished?.(
        chapterId,
        checkpoint.mode,
        checkpoint.id,
        doc.revision,
        options.whole,
      );
      if (ctx.execution) ctx.execution.satisfied = true;
      options.onSatisfied?.(doc.revision);
      publishedRevision = doc.revision;
      return doc;
    }
    if (checkpoint && checkpoint.base !== doc.revision) {
      checkpointReport(checkpoint, 'invalidated');
      if (checkpoint.runId !== ctx.id)
        trace('writing.task_resume', {
          outcome: 'invalidated',
          taskId: checkpoint.id,
          priorRunId: checkpoint.runId,
          reason: 'conflict',
        });
      throw new DiagnosticFailure('conflict', '章节已改版，请核对现稿后重新安排写作。', {
        feedback: { id: 'draftSourceChanged', params: { document: docKey(doc) } },
      });
    }
    if (mode === 'draft' && doc.body.trim())
      throw new DiagnosticFailure('conflict', '这章已有正文。可选择续写，或明确请求重写。', {
        feedback: { id: 'draftAlreadyWritten' },
      });
    const prefix =
      mode === 'append'
        ? doc.body +
          (doc.body && !doc.body.endsWith('\n\n') ? (doc.body.endsWith('\n') ? '\n' : '\n\n') : '')
        : '';
    const offset = mode === 'insert' ? insertionPoint(doc, options.insertion) : undefined;
    const compose = (text: string) =>
      offset === undefined ? prefix + text : insertPassage(doc.body, offset, text);
    const outline =
      mode === 'insert' &&
      options.insertion?.outline &&
      view.documents.find(({ type }) => type === 'outline');
    if (mode === 'insert' && options.insertion?.outline && !outline)
      throw new WritingContextFailure(
        'context_required',
        '需要增补的大纲不存在或无法读取。',
        [{ type: 'outline', id: 'outline' }],
        [{ kind: 'invalid_anchor' }],
      );
    const nextOutline = outline && outlineInsertion(outline, doc, options.insertion!.outline!);
    let intent: WritingIntent = typeof prompt === 'string' ? { author: prompt } : prompt;
    if (checkpoint && checkpoint.runId !== ctx.id) {
      const prior =
        checkpoint.authorLine === undefined ? undefined : ctx.history?.lines[checkpoint.authorLine];
      if (prior?.role === 'user')
        intent = {
          ...intent,
          continued: [...new Set([prior.text, ...(intent.continued ?? [])])],
          arrangement: checkpoint.arrangement ?? intent.arrangement,
        };
    }
    const length = chapterLength(intent);
    const budgetPurpose = options.budgetPurpose ?? (isDraftMode(mode) ? 'chapter-writing' : undefined);
    const chapterDraftStream =
      isDraftMode(mode) &&
      (options.agentDirected || (options.whole && budgetPurpose === 'long-writing'));
    const outputTarget = (unitLength?: number) =>
      budgetPurpose === 'chapter-writing' || (chapterDraftStream && unitLength !== undefined)
        ? chapterOutputTarget(model, unitLength ?? length)
        : undefined;
    if (options.expectedPlacement !== undefined && placement !== options.expectedPlacement)
      throw new WritingContextFailure('conflict', '已核对的章节顺序或状态变化，请重新读取。', [
        { type: 'chapter', id: chapterId },
      ]);
    const author = intent.currentAuthor ?? intent.author;
    const context = chapterContext(view.documents, doc, undefined, {
      plan: options.plan,
      agentDirected: options.agentDirected,
      mode,
      author,
      direction: [author, intent.confirmed, intent.arrangement].filter(Boolean).join('\n'),
      insertion:
        offset === undefined
          ? undefined
          : { offset, outlineAddition: options.insertion?.outline?.addition },
    });
    const scopedIntent = {
      ...intent,
      confirmed: intent.confirmed && context.visible(intent.confirmed),
      arrangement: intent.arrangement && context.visible(intent.arrangement),
    };
    let reportAttachedMemory: ReportMemoryDispatch | undefined;
    const memory = await recallBookMemory(workspace, bookId, {
      query: chapterMemoryQuery(
        view.documents,
        doc,
        writingDirection(scopedIntent),
        context.memorySelection,
      ),
      storyOnly: true,
      selection: context.memorySelection,
      chapterId,
      documents: view.documents,
      signal: ctx.signal,
      diagnostic: {
        trigger: 'draft',
        report: trace,
        captureDispatch(report) {
          reportAttachedMemory = report;
        },
      },
    });
    const structural = context.blocks.filter(({ group }) => group === 'book' || group === 'outline');
    const evidence = context.blocks.filter(({ group }) => group !== 'book' && group !== 'outline');
    const references = (options.attachmentExcerpts ?? []).map((value): WritingBlock => ({
      group: 'reference',
      value,
    }));
    const blocks = [...structural, ...context.memory(memory), ...evidence];
    const compile = (supplement: WritingBlock[], chapterFragmentTask?: string, unitLength?: number) =>
      buildWritingRequest(model, scope, scopedIntent, [...references, ...supplement, ...blocks], {
        budgetPurpose,
        outputTarget: outputTarget(unitLength),
        project: projectChapter,
        chapterFragmentTask,
      });
    const initial = compile([]);
    const { readbacks, guards } = options.agentDirected
      ? { readbacks: [], guards: [] }
      : await collectChapterReadbacks(
          view.documents,
          context.readbackContext(initial.included),
          model,
          writingDirection(scopedIntent),
          ctx.signal,
          trace,
          ctx,
          context.chapterRange,
          options.whole,
        );
    const supplement: WritingBlock[] = readbacks.map((row) => {
      const guard = guards.find(({ id }) => id === row.chapterId);
      return {
        group: 'readback',
        value: row,
        sources:
          guard && row.text !== undefined && row.offset !== undefined
            ? [{ ...guard, range: [row.offset, row.offset + row.text.length] }]
            : undefined,
      };
    });
    const compiled = supplement.length ? compile(supplement) : initial;
    const reportRecovery = (
      origin: DraftRecovery,
      recovery: 'split' | 'dispatched' | 'blocked',
      spanId: string,
      maxTokens: number,
    ) =>
      trace(
        origin.reason === 'output_limit' ? 'model.output_limit_recovery' : 'chapter.timeout_recovery',
        {
          recovery,
          reason: origin.reason,
          ...(origin.reason === 'timeout' && { timeoutPhase: origin.timeoutPhase }),
          originalSpanId: origin.spanId,
          originalMaxTokens: origin.maxTokens,
          spanId,
          maxTokens,
        },
      );
    const sources = new Map<string, Guard>();
    const includeSources = (next: readonly Guard[]) => {
      for (const { type, id, revision } of next)
        sources.set(docKey({ type, id }), { type, id, revision });
    };
    includeSources(options.guard ?? []);
    if (outline) includeSources([outline]);
    const checkRetry = async (used: readonly Guard[]) => {
      ctx.signal.throwIfAborted();
      const current = await read();
      const byKey = new Map(current.documents.map((entry) => [docKey(entry), entry]));
      for (const source of options.agentDirected
        ? [doc, ...(outline ? [outline] : [])]
        : [doc, ...sources.values(), ...used]) {
        ctx.signal.throwIfAborted();
        if (byKey.get(docKey(source))?.revision !== source.revision)
          throw new DiagnosticFailure('conflict', `${docKey(source)} 已变化，请重新读取后再写作`, {
            feedback: { id: 'draftSourceChanged', params: { document: docKey(source) } },
          });
      }
      if (!options.agentDirected && chapterPlacementFingerprint(current.documents) !== placement)
        throw new DiagnosticFailure('conflict', '章节顺序或前后已写状态已变化，请重新核对衔接。', {
          feedback: { id: 'writeChapterOrderChanged' },
        });
      if (offset !== undefined) insertionPoint(byKey.get(docKey(doc))!, options.insertion);
      ctx.signal.throwIfAborted();
    };
    let attemptSpan: string = spanId;
    let dispatchedSpan: string | undefined;
    const generate = (
      request: WritingRequest,
      dispatchBudget: ModelDispatchBudget,
      used: readonly Guard[],
      origin?: DraftRecovery,
    ) => {
      const requestSpan = attemptSpan;
      attempted = true;
      let sizeFailure: DiagnosticFailure | undefined;
      const attached = projectChapter(request.included);
      const reportDispatch = prepareWritingDispatch(trace, scope, request, requestSpan, context.skipped);
      return model
        .turn({
          ...request.request,
          diagnostic: trace,
          spanId: requestSpan,
          dispatchBudget,
          beforeConnectionRetry: () => checkRetry(used),
          ...(chapterDraftStream && { chapterDraftStream: true }),
          onDispatch(dispatchedSpanId) {
            dispatchedSpan = attemptSpan = dispatchedSpanId;
            if (origin && requestSpan === dispatchedSpanId)
              reportRecovery(
                origin,
                'dispatched',
                dispatchedSpanId,
                planModelBudget(model, budgetPurpose, request.request.outputTarget).maxTokens,
              );
            reportDispatch(dispatchedSpanId);
            options.onAttachmentDispatch?.(attached.attachmentReferences?.excerpts ?? []);
            const dispatchedTrace = diagnosticScope(trace, { spanId: dispatchedSpanId });
            reportAttachedMemory?.(dispatchedTrace, attached.memory);
            request.reportGuides?.(dispatchedTrace);
            if (request.chapterSkill)
              applySkill(dispatchedTrace, 'write-chapter', request.chapterSkill, mode);
          },
          directProse: options.directProse ?? isDraftMode(mode),
          signal: ctx.signal,
          onText(delta) {
            ctx.signal.throwIfAborted();
            streamed += delta;
            if (acceptedText.length + streamed.length > maxDraftCharacters) {
              sizeFailure = new DiagnosticFailure('writing_size_limit', '生成正文超过上限', {
                feedback: { id: 'draftTooLarge' },
              });
              throw sizeFailure;
            }
            ctx.preview({
              bookId,
              chapterId,
              content: compose(joinProse(acceptedText, streamed)),
              base: doc.revision,
            });
            if (!previewed) {
              previewed = true;
              trace('chapter.preview', { outcome: 'started' });
            }
          },
        })
        .catch((error: unknown) => {
          throw sizeFailure ?? error;
        });
    };
    const inspect = (candidate: AssistantTurn) => {
      ctx.signal.throwIfAborted();
      if (candidate.calls.length || !candidate.text.trim())
        throw new DiagnosticFailure('provider_error', '模型没有返回可提交的正文', {
          feedback: { id: 'draftNoText' },
        });
      if (offset !== undefined && candidate.text.trim().length > 2200)
        throw new DiagnosticFailure('insertion_size_limit', '返回内容超过局部增补范围，未写入。', {
          feedback: { id: 'draftInsertionTooLarge' },
        });
      return candidate.text;
    };
    const refreshAcceptedPreview = () => {
      clearPreview();
      if (acceptedText) {
        attempted = true;
        ctx.preview({ bookId, chapterId, content: compose(acceptedText), base: doc.revision });
      }
    };
    // A minimum-unit retry can re-enter getProse. Keep its snapshot until the next unit.
    let guideAttempt: { budget: ModelDispatchBudget; snapshot: GuideSnapshot } | undefined;
    const getProse = async (
      request: WritingRequest,
      dispatchBudget: ModelDispatchBudget,
      used: readonly Guard[],
      origin?: DraftRecovery,
      retried = false,
    ) => {
      if (options.guides) {
        if (guideAttempt?.budget !== dispatchBudget) {
          guideAttempt = {
            budget: dispatchBudget,
            snapshot: await options.guides.readGuides(proseGuideIds),
          };
        }
        ctx.signal.throwIfAborted();
        request = withChapterGuides(request, guideAttempt.snapshot);
      }
      try {
        return await generate(request, dispatchBudget, used, origin);
      } catch (error) {
        ctx.signal.throwIfAborted();
        if (
          retried ||
          !dispatchBudget.available ||
          !options.retryIncomplete ||
          classified(error) !== 'incomplete_stream'
        )
          throw error;
        refreshAcceptedPreview();
        await checkRetry(used);
        trace('chapter.retry', { reason: 'incomplete_stream' });
        attemptSpan = randomUUID();
        return generate(request, dispatchBudget, used);
      }
    };
    const persist = async (
      state: ChapterCheckpoint,
      action: string,
      revision?: string,
      unitId?: string,
    ) => {
      if (!ctx.chapterDrafts) return;
      try {
        await ctx.chapterDrafts.save(state);
      } catch (error) {
        ctx.signal.throwIfAborted();
        throw new DiagnosticFailure('io_failure', '无法保存章节续写进度。', { cause: error });
      }
      if (action === 'saved' && unitId) ctx.execution?.savedUnits.add(unitId);
      checkpointReport(state, action, revision, unitId);
    };
    let fragment: string;
    if (isDraftMode(mode)) {
      const currentRevision = new Map(view.documents.map((entry) => [docKey(entry), entry.revision]));
      const isStale = (refs: readonly Guard[]) =>
        refs.some((source) => currentRevision.get(docKey(source)) !== source.revision);
      if (checkpoint) {
        const priorRunId = checkpoint.runId;
        const invalidPlacement = checkpoint.placement !== placement;
        const firstStale = invalidPlacement
          ? 0
          : checkpoint.fragments.findIndex(({ sources }) => isStale(sources));
        const stalePlan = checkpoint.pending.some(({ sources }) => sources && isStale(sources));
        if (firstStale !== -1 || stalePlan) {
          checkpointReport(checkpoint, 'invalidated');
          const valid = checkpoint.fragments.slice(0, firstStale === -1 ? undefined : firstStale);
          const pending = [
            ...checkpoint.fragments.slice(valid.length).map(({ unit }) => unit),
            ...checkpoint.pending,
          ].map((unit) =>
            invalidPlacement || (unit.sources && isStale(unit.sources))
              ? { ...unit, beat: undefined, sources: undefined }
              : unit,
          );
          checkpoint = { ...checkpoint, placement, fragments: valid, pending, publish: undefined };
          if (priorRunId !== ctx.id)
            trace('writing.task_resume', {
              outcome: 'invalidated',
              taskId: checkpoint.id,
              priorRunId,
              reason: 'conflict',
            });
        } else {
          checkpointReport(checkpoint, 'reused');
          if (priorRunId !== ctx.id)
            trace('writing.task_resume', { outcome: 'reused', taskId: checkpoint.id, priorRunId });
        }
        checkpoint = { ...checkpoint, runId: ctx.id };
        for (const part of checkpoint.fragments) {
          includeSources(part.sources);
          acceptedText = joinProse(acceptedText, part.text);
        }
        if (acceptedText) refreshAcceptedPreview();
      } else {
        checkpoint = {
          version: 1,
          id: randomUUID(),
          bookId,
          chapterId,
          mode,
          authorLine,
          runId: ctx.id,
          base: doc.revision,
          placement,
          arrangement: scopedIntent.arrangement,
          fragments: [],
          pending: [firstChapterUnit(length)],
        };
      }
      const state = checkpoint;
      let recoveryOrigin: DraftRecovery | undefined;
      let retriedUnitId: string | undefined;
      let dispatch: { unitId: string; budget: ModelDispatchBudget } | undefined;
      const split = async (unit: ChapterUnit, origin?: DraftRecovery) => {
        const plan = compile(supplement);
        const planSpanId = randomUUID();
        const planTrace = diagnosticScope(trace, { lane: 'readback' });
        const beats = await chapterBeats(
          model,
          {
            history: plan.request.history,
            signal: ctx.signal,
            diagnostic: planTrace,
            spanId: planSpanId,
            onDispatch: preparePlanDispatch(planTrace, plan, planSpanId, context.skipped),
          },
          unit,
          context.visible(acceptedText),
        );
        const planSources = beats
          ? [
              ...new Map(
                [...(unit.sources ?? []), ...writingSources(plan.included)].map((source) => [
                  docKey(source),
                  source,
                ]),
              ).values(),
            ]
          : unit.sources;
        const firstLength = Math.floor(unit.length / 2);
        const children: ChapterUnit[] = [
          {
            id: randomUUID(),
            length: firstLength,
            path: unit.path + '0',
            beat: beats && context.visible(beats[0]),
            sources: planSources,
          },
          {
            id: randomUUID(),
            length: unit.length - firstLength,
            path: unit.path + '1',
            beat: beats && context.visible(beats[1]),
            sources: planSources,
          },
        ];
        state.pending.splice(0, 1, ...children);
        await persist(state, 'saved');
        if (origin) {
          recoveryOrigin = origin;
          reportRecovery(origin, 'split', origin.spanId, origin.maxTokens);
        }
      };
      while (state.pending.length) {
        ctx.signal.throwIfAborted();
        const pending = state.pending[0];
        const unit = pending.beat ? { ...pending, beat: context.visible(pending.beat) } : pending;
        const request = unit.path
          ? compile(supplement, proseUnitTask(unit, context.visible(acceptedText)), unit.length)
          : compiled;
        const allowance = planModelBudget(model, budgetPurpose, request.request.outputTarget).maxTokens;
        if (
          unit.length > 2400 &&
          chapterOutputTarget(model, unit.length) > allowance &&
          canSplitChapterUnit(unit)
        ) {
          await split(unit);
          continue;
        }
        const retried = retriedUnitId === unit.id;
        if (dispatch?.unitId !== unit.id)
          dispatch = { unitId: unit.id, budget: new ModelDispatchBudget() };
        const { budget } = dispatch;
        const used = [...(unit.sources ?? []), ...writingSources(request.included)];
        attemptSpan = unit.path || retried ? randomUUID() : spanId;
        let turn: AssistantTurn;
        try {
          turn = await getProse(request, budget, used, recoveryOrigin, retried);
        } catch (error) {
          ctx.signal.throwIfAborted();
          let origin: DraftRecovery;
          if (error instanceof ProviderOutputLimit)
            origin = { spanId: attemptSpan, maxTokens: allowance, reason: 'output_limit' };
          else if (
            chapterDraftStream &&
            dispatchedSpan === attemptSpan &&
            error instanceof ProviderDeadlineError &&
            error.reachedHeaders &&
            error.timeoutPhase !== 'headers'
          )
            origin = {
              spanId: attemptSpan,
              maxTokens: allowance,
              reason: 'timeout',
              timeoutPhase: error.timeoutPhase,
            };
          else {
            if (
              !budget.available ||
              classified(error) === 'network' ||
              error instanceof ProviderConnectionRetryDeadline
            )
              await persist(state, 'saved');
            throw error;
          }
          refreshAcceptedPreview();
          if (!canSplitChapterUnit(unit)) {
            if (
              chapterDraftStream &&
              dispatchedSpan === attemptSpan &&
              budget.available &&
              !retried &&
              error instanceof ProviderOutputLimit &&
              error.retryMinimumProse
            ) {
              await checkRetry(used);
              retriedUnitId = unit.id;
              recoveryOrigin = origin;
              continue;
            }
            await persist(state, 'saved');
            reportRecovery(origin, 'blocked', attemptSpan, allowance);
            const cause =
              origin.reason === 'timeout' ? '仍未在模型请求时限内完成' : '仍触及模型输出上限';
            throw new DiagnosticFailure(
              origin.reason,
              `章节 ${chapterId} 的最小可写段${cause}，已保留完整片段（${state.fragments.length} 段）。`,
              { cause: error },
            );
          }
          await checkRetry(used);
          await split(unit, origin);
          continue;
        }
        recoveryOrigin = undefined;
        const text = inspect(turn);
        const nextText = joinProse(acceptedText, text);
        if (nextText.length > maxDraftCharacters)
          throw new DiagnosticFailure('writing_size_limit', '生成正文超过上限', {
            feedback: { id: 'draftTooLarge' },
          });
        const fragmentSources = [...used, ...(options.guard ?? [])];
        includeSources(fragmentSources);
        state.fragments.push({
          unit,
          text,
          sources: fragmentSources.map(({ type, id, revision }) => ({ type, id, revision })),
        });
        state.pending.shift();
        acceptedText = nextText;
        streamed = '';
        if (state.pending.length) {
          await persist(state, 'saved', undefined, unit.id);
          ctx.preview({ bookId, chapterId, content: compose(acceptedText), base: doc.revision });
        }
      }
      fragment = acceptedText;
    } else {
      const budget = new ModelDispatchBudget();
      const used = writingSources(compiled.included);
      includeSources(used);
      fragment = inspect(await getProse(compiled, budget, used));
    }
    const body = compose(fragment);
    if (checkpoint) {
      const revision = digest(renderDocument(doc, doc.fields, body));
      checkpoint.publish = { revision };
      await persist(checkpoint, 'prepared', revision);
    }
    const scene =
      offset === undefined || !options.captureInsertion
        ? undefined
        : {
            offset,
            size: body.length - doc.body.length,
            fragmentOffset: body.slice(offset, offset + body.length - doc.body.length).indexOf(fragment),
            length: fragment.length,
            digest: digest(fragment),
          };
    const changes: Change[] = [
      { type: 'chapter', id: chapterId, expect: doc.revision, fields: doc.fields, body },
    ];
    if (outline && typeof nextOutline === 'string')
      changes.push({
        type: 'outline',
        id: outline.id,
        expect: outline.revision,
        fields: outline.fields,
        body: nextOutline,
      });
    const batch = ctx.execution?.beginWrite() ?? new CommitBatch();
    const result = await workspace.writeChanges(
      bookId,
      changes,
      ctx.signal,
      options.agentDirected ? (outline ? [outline] : []) : [...sources.values()],
      trace,
      false,
      options.agentDirected ? undefined : placement,
      {
        batch,
        origin: reviewOrigin(ctx, bookId),
        writerSessionId: ctx.session.id,
        coupled: changes.length > 1,
      },
    );
    publishedRevision = batch.revisionOf(doc);
    partial = result.committed.length > 0;
    const incomplete = (reason: string, error: string) =>
      new DraftCommitFailure(
        {
          ...result,
          reason,
          error,
          committed: result.committed.map((ref) => ({ ...ref, revision: batch.revisionOf(ref) })),
        },
        scene,
      );
    if (result.error) throw new DraftCommitFailure(result, scene);
    // The readback can already belong to an external editor. Never hand that revision to
    // another tool as the base of our own write.
    let committed: Manuscript;
    try {
      committed = await workspace.readDocument(bookId, { type: 'chapter', id: chapterId });
    } catch (error) {
      throw incomplete(classified(error, ctx.signal), '章节写入后无法核对现稿。');
    }
    if (committed.revision !== publishedRevision)
      throw incomplete('conflict', '章节已写入，但读回时已改版。');
    if (checkpoint && checkpoint.publish?.revision === committed.revision) {
      checkpointReport(checkpoint, 'published', committed.revision);
      ctx.chapterDraftPublished?.(
        chapterId,
        checkpoint.mode,
        checkpoint.id,
        committed.revision,
        options.whole,
      );
    }
    if (scene) options.captureInsertion?.(scene);
    return committed;
  } catch (error) {
    if (error instanceof WritingContextFailure) reportWritingBlock(trace, scope, error);
    failure = classified(error, ctx.signal);
    if (failure === 'output_limit') reportWritingOutputLimit(trace, scope);
    throw error;
  } finally {
    clearPreview();
    trace('chapter.generation.finished', {
      action: mode,
      outcome: !failure
        ? 'ok'
        : partial
          ? 'partial'
          : failure === 'cancelled' || failure === 'conflict'
            ? failure
            : 'failed',
      reason: failure,
      elapsedMs: elapsed(started),
      revision: publishedRevision,
    });
  }
}
