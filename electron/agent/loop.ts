import { randomUUID } from 'node:crypto';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { outlineTemplateId } from '../../shared/writing-guides.js';
import type { GuideSnapshot } from '../writing-guide-store.js';
import { fitOutlineTemplate } from './guide-context.js';
import { feedbackOf } from '../feedback.js';
import { DocumentBusyError } from '../document-occupancy.js';
import { runAgentLoop, type AgentTool, type StreamFn } from '@earendil-works/pi-agent-core';
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type Model,
  type JsonObject,
  type UserMessage,
} from '@earendil-works/pi-ai';
import {
  ModelDispatchBudget,
  type AssistantTurn,
  type ModelProvider,
  type ModelRequest,
  type ToolSpec,
  type Turn,
} from './model.js';
import { ToolFailure, type LocalTool, type ReadToolContext } from './local-tool.js';
import {
  EmptyGenaiStreamError,
  MalformedMessagesArguments,
  ProviderOutputLimit,
  ProviderWholeBookDeadline,
  waitForEmptyStreamReplay,
} from './provider.js';
import type { RunContext } from './runs.js';
import type { ToolResult } from '../../shared/contracts.js';
import { ActiveContext } from './active-context.js';
import type { ReadHandoff } from './active-book-evidence.js';
import { fitTaskUpdates, planningOffers } from './task-context.js';
import { isPlanningFindingsPage } from './task-planning.js';
import type { TaskHandoff } from './task-result.js';
import { discoverTools } from './tool-discovery.js';
import {
  contextOverflow,
  inputEstimate,
  planModelBudget,
  prepareSessionHistory,
} from './context-budget.js';
import {
  callRef,
  commitReceiptLimit,
  completedHumanization,
  humanizeToolName,
  observedCommit,
  readUnchangedHumanization,
  receiptReason,
  type ToolReceipt,
} from './tool-receipts.js';

export { object, str, ToolFailure, type LocalTool } from './local-tool.js';
const toToolSpec = ({ name, description, schema }: ToolSpec): ToolSpec => ({
  name,
  description,
  schema,
});
const model: Model<'openai-completions'> = {
  id: 'fw',
  name: 'Fiction Writer',
  api: 'openai-completions',
  provider: 'openai',
  baseUrl: '',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 96_000,
  maxTokens: 8192,
};
const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
function safeText(thing: unknown) {
  return (thing instanceof Error ? thing.message : String(thing)).slice(0, 2000);
}
function parseArgs(raw: string): JsonObject {
  const value: unknown = JSON.parse(raw);
  if (value === null || Array.isArray(value) || typeof value !== 'object')
    throw new DiagnosticFailure('invalid_arguments', '工具参数不是对象');
  return value as JsonObject;
}
interface Candidate {
  callId: string;
  report: ReportDiagnostic;
  context: ReportDiagnostic;
  selectsOutlineTemplate?: (value: unknown) => boolean;
  fieldCount?: number;
  parseFailure?: string;
  notDispatched?: boolean;
  rejected?: boolean;
  executed?: boolean;
  observeDispatch?: (report: ReportDiagnostic, result: ToolResult) => void;
  traceDispatch?: (report: ReportDiagnostic, result: ToolResult) => void;
}
interface Round {
  number: number;
  answer?: AssistantTurn;
  receipts: ToolReceipt[];
  started: number;
  report: ReportDiagnostic;
  candidates: Map<string, Candidate>;
  failure?: string;
  failureFeedback?: FeedbackMessage;
}
function reject(candidate: Candidate, reason: string) {
  if (candidate.rejected || candidate.executed) return;
  candidate.rejected = true;
  candidate.report('tool.rejected', { reason });
}
function commandOutcome(value: unknown) {
  const result = value as { code: number | null; timeout: boolean; truncated: boolean };
  return {
    outcome: result.timeout
      ? ('timeout' as const)
      : result.code === 0
        ? ('ok' as const)
        : ('failed' as const),
    reason: result.timeout ? 'command_timeout' : result.code === 0 ? undefined : 'command_failed',
    exitCode: result.code ?? undefined,
    timedOut: result.timeout,
    truncated: result.truncated,
    termination: result.timeout ? 'confirmed' : 'none',
  };
}

export const defaultRoundLimit = 200;
interface AgentBudget {
  roundLimit(): number;
}
type Discovery = {
  bootstrap?: string[];
  continueWindows?: boolean;
  savedResume?: unknown;
  taskHandoff?: TaskHandoff;
};
interface TaskLoopOptions {
  beforeRequest: (round: number) => void;
  finished: () => boolean;
  continueWindows?: boolean;
  planningRoundLimit?: number;
  researchProgress?: () => number;
  researchFeedback?: (batch: readonly ReadHandoff[], round: number) => { data: unknown; commit(): void };
}

export async function runAgent(
  ctx: RunContext,
  provider: ModelProvider,
  system: string,
  previous: Turn[],
  prompt: string,
  tools: LocalTool[],
  budget: number | AgentBudget = defaultRoundLimit,
  discovery?: Discovery,
) {
  return runLoop(ctx, provider, system, previous, prompt, tools, {
    runId: ctx.id,
    parent: ctx,
    budget,
    discovery,
  });
}

export async function runTaskAgent(
  ctx: ReadToolContext,
  runId: string,
  provider: ModelProvider,
  system: string,
  prompt: string,
  tools: LocalTool<ReadToolContext>[],
  task: TaskLoopOptions,
  bootstrap: string[] = [],
) {
  const {
    signal,
    diagnostic,
    session: { cwd, bookId },
  } = ctx;
  await runLoop({ session: { cwd, bookId }, signal, diagnostic }, provider, system, [], prompt, tools, {
    runId,
    budget: defaultRoundLimit,
    task,
    discovery: { bootstrap },
  });
}

async function runLoop<Context extends ReadToolContext>(
  ctx: Context,
  provider: ModelProvider,
  system: string,
  previous: Turn[],
  prompt: string,
  tools: LocalTool<Context>[],
  {
    runId,
    parent,
    budget,
    discovery,
    task,
  }: {
    runId: string;
    parent?: RunContext;
    budget: number | AgentBudget;
    discovery?: Discovery;
    task?: TaskLoopOptions;
  },
) {
  const catalog = discovery && discoverTools(tools, discovery.bootstrap);
  const registry = catalog?.registry ?? tools;
  const initialTools = (catalog?.visible() ?? tools).map(toToolSpec);
  const trace = diagnosticScope(safeReporter(ctx.diagnostic ?? noDiagnostic), {
    runId,
    lane: task ? 'task' : 'agent',
  });
  const { inputTokens, capabilities } = planModelBudget(provider);
  const spare = inputTokens - inputEstimate(system, [{ role: 'user', text: prompt }], initialTools);
  if (spare < 0) throw contextOverflow();
  const session = await prepareSessionHistory(
    parent?.history,
    provider,
    { inputTokens, capabilitySource: capabilities.source, spare },
    ctx.signal,
    diagnosticScope(trace, { lane: 'compaction' }),
  );
  const boundNovelTurn = !!ctx.session.bookId;
  const taskHandoff = boundNovelTurn && parent ? discovery?.taskHandoff : undefined;
  const traceWindows =
    (!!parent?.session.bookId && discovery?.continueWindows === true) ||
    (boundNovelTurn && task?.continueWindows === true);
  const context = new ActiveContext(
    system,
    session.prelude,
    [...previous, ...session.turns],
    prompt,
    initialTools,
    provider.textHistoryInPrompt,
    traceWindows,
  );
  let history: Turn[] = [];
  let finalAnswer: AssistantTurn | undefined;
  let receiptFailure = false;
  let previousRemoved = 0;
  const registered = new Map(registry.map((tool) => [tool.name, tool]));
  const readGuides = parent?.session.bookId
    ? (registered.get('book_get_context')?.readGuides ?? registered.get('skill_load')?.readGuides)
    : undefined;
  const outbound: {
    id: string;
    candidate: Candidate;
    result: ToolResult;
    answer?: AssistantTurn;
    tool?: LocalTool<Context>;
  }[] = [];
  let rounds = 0,
    window = 1,
    windowRounds = 0,
    windowProgressStart = 0;
  let advanceWindow = false,
    windowExhausted = false;
  const planningLimit = boundNovelTurn ? task?.planningRoundLimit : undefined;
  const roundLimit =
    planningLimit ??
    (typeof budget === 'number' ? budget : Math.min(defaultRoundLimit, budget.roundLimit()));
  const limitReason = planningLimit === undefined ? 'iteration_limit' : 'task_budget';
  const knownProgress = new Set<string>();
  const markProgress = (key: string) => knownProgress.add(key);
  const progressCount = () => (task ? (task.researchProgress?.() ?? 0) : knownProgress.size);
  let active: Round | undefined;
  let failure: string | undefined;
  let failureFeedback: FeedbackMessage | undefined;
  const finish = (outcome: string, reason: string, toolCount = 0) => {
    active?.report('loop.round.finished', {
      outcome,
      reason,
      toolCount,
      elapsedMs: elapsed(active.started),
    });
    active = undefined;
  };
  const wrapped: AgentTool[] = registry.map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.schema,
    replay: 'never',
    async execute(id, params) {
      ctx.signal.throwIfAborted();
      const round = active;
      const call = round?.candidates.get(id);
      const started = performance.now();
      const receipt: ToolReceipt = {
        runId,
        round: round?.number ?? rounds,
        callRef: callRef(id),
        tool: tool.name,
        outcome: 'ok',
        commits: [],
        commitCount: 0,
      };
      const report = call?.context ?? ctx.diagnostic;
      if (call) {
        call.executed = true;
        call.report('tool.started');
      }
      try {
        const args = params as Record<string, unknown>;
        const value = await tool.execute(args, {
          ...ctx,
          ...(parent && {
            callId: call?.callId,
            onToolResultDispatch(
              ...[observe, options]: Parameters<NonNullable<RunContext['onToolResultDispatch']>>
            ) {
              if (!call) return;
              if (options?.diagnosticOnly) call.traceDispatch = observe;
              else call.observeDispatch = observe;
            },
            progress(value: Parameters<RunContext['progress']>[0]) {
              context.setProgress(value);
              parent.progress(value);
            },
          }),
          diagnostic(event, fields) {
            if (event === 'workspace.document.committed') {
              const commit = observedCommit(fields);
              if (commit) {
                receipt.commitCount++;
                if (receipt.commits.length < commitReceiptLimit) receipt.commits.push(commit);
                context.observeBookCommit(commit);
              }
            }
            if (event === 'writing.checkpoint' && fields?.action === 'saved' && fields.unitId)
              markProgress(`checkpoint:${fields.unitId}`);
            report?.(event, fields);
          },
        });
        if (call && readGuides && tool.selectsOutlineTemplate)
          call.selectsOutlineTemplate = tool.selectsOutlineTemplate.bind(tool, args);
        context.observeBookRead(tool.name, value, id);
        if (tool.name === 'run_command') {
          const command = commandOutcome(value);
          receipt.outcome = command.outcome;
          receipt.reason = command.reason;
          receipt.exitCode = command.exitCode;
        }
        if (tool.name === 'book_memory_remember' || tool.name === 'book_memory_forget')
          receipt.conventionId = (value as { id?: string } | undefined)?.id;
        if (
          tool.name === humanizeToolName &&
          (value as { status?: unknown } | undefined)?.status === 'unchanged'
        )
          receipt.unchangedHumanization = readUnchangedHumanization(value);
        const payload = JSON.stringify({ ok: true, value } satisfies ToolResult);
        const oversized = payload.length > 120_000;
        if (oversized) receipt.resultOmitted = true;
        call?.report('tool.finished', {
          transportOk: !oversized,
          elapsedMs: elapsed(started),
          ...(oversized
            ? { outcome: 'failed', reason: 'result_limit', truncated: true }
            : tool.name === 'run_command'
              ? commandOutcome(value)
              : { outcome: 'ok' }),
        });
        return {
          content: [
            {
              type: 'text',
              text:
                payload.length > 120_000
                  ? JSON.stringify({ ok: false, error: '工具结果超出上下文范围，请缩小查询' })
                  : payload,
            },
          ],
          details: undefined,
          isError: payload.length > 120_000,
        };
      } catch (e) {
        const reason = classified(e, ctx.signal);
        receipt.outcome = receipt.commitCount
          ? 'partial'
          : reason === 'cancelled'
            ? 'cancelled'
            : reason === 'timeout'
              ? 'timeout'
              : 'failed';
        receipt.reason = receiptReason(reason);
        call?.report('tool.finished', {
          reason: reason === 'unknown' ? 'tool_failed' : reason,
          outcome: receipt.commitCount ? 'partial' : reason === 'cancelled' ? 'cancelled' : 'failed',
          elapsedMs: elapsed(started),
          transportOk: false,
          termination: reason === 'termination_uncertain' ? 'uncertain' : undefined,
        });
        const result: ToolResult = { ok: false, error: safeText(e), reason };
        const payload = JSON.stringify({
          ...result,
          ...(e instanceof ToolFailure && { value: e.value }),
          ...(e instanceof DocumentBusyError && { value: { documentBusy: e.busy } }),
        });
        return {
          content: [
            { type: 'text', text: payload.length <= 120_000 ? payload : JSON.stringify(result) },
          ],
          details: undefined,
          isError: true,
        };
      } finally {
        round?.receipts.push(receipt);
        try {
          await parent?.recordTool?.(receipt);
        } catch {
          // The original action may have committed; do not let the loop retry it.
          receiptFailure = true;
        }
      }
    },
  }));
  const stream: StreamFn = () => {
    if (!ctx.signal.aborted) windowRounds++;
    const number = ++rounds,
      spanId = randomUUID();
    const report = diagnosticScope(trace, { turn: number, spanId, ...(traceWindows && { window }) });
    const round: Round = {
      number,
      started: performance.now(),
      report,
      candidates: new Map(),
      receipts: [],
    };
    active = round;
    report('loop.round.started');
    const feed = createAssistantMessageEventStream();
    const base: AssistantMessage = {
      api: model.api,
      provider: model.provider,
      model: model.id,
      role: 'assistant',
      timestamp: Date.now(),
      content: [],
      usage,
      stopReason: 'stop',
    };
    void (async () => {
      try {
        ctx.signal.throwIfAborted();
        let dispatchedTools: ToolSpec[] = [];
        let dispatchedNames = new Set<string>();
        const budget = planModelBudget(provider);
        if (traceWindows) context.keepRecentCycles();
        const results = [...outbound];
        const dispatchBudget = parent || boundNovelTurn ? new ModelDispatchBudget() : undefined;
        let answeredSpanId: string = spanId;
        let transferred = false;
        let recovery:
          { originalSpanId: string; reason: 'output_limit' | 'timeout' | 'invalid_json' } | undefined;
        const activeBudget = () =>
          recovery?.reason === 'output_limit'
            ? planModelBudget(provider, 'output-limit-recovery')
            : budget;
        const prepareWire = (compactRecovery: boolean, turnBudget = activeBudget()) => {
          const notice = compactRecovery
            ? '上次请求未完成，本轮调用没有执行。仍按作者原要求处理，只推进一个能独立完成的小步。若内容可以保存，优先提交一份短小完整的资料、一个大纲小节或几条目录，不复述整批取材、不在这一次写完整大纲或整批目录。若还缺必要资料，只核对当前小步所缺的一点。不要重做已提交项。'
            : undefined;
          const wire = context.fit(
            turnBudget.inputTokens,
            undefined,
            notice,
            dispatchedTools,
            compactRecovery,
            taskHandoff?.canSend,
          );
          const stats = context.stats;
          if (stats.removed !== previousRemoved) {
            previousRemoved = stats.removed;
            report('context.compacted', { count: stats.removed, omittedCount: stats.reductions });
          }
          return wire;
        };
        let firstWire: ReturnType<ActiveContext['fit']> | undefined;
        let guideSnapshot: GuideSnapshot | undefined;
        const send = async (
          attemptId: string,
          replayDeadline?: number,
          onReplayDispatch?: () => void,
        ) => {
          task?.beforeRequest(number);
          dispatchedTools = (catalog?.visible() ?? tools).map(toToolSpec);
          dispatchedNames = new Set(dispatchedTools.map(({ name }) => name));
          const compactRecovery = !!recovery && recovery.reason !== 'invalid_json';
          const turnBudget = activeBudget();
          const wire = recovery
            ? prepareWire(compactRecovery, turnBudget)
            : (firstWire ??= prepareWire(false, turnBudget));
          history = wire.history;
          // Check the actual page after projection. Only this batch can supply a planning signal.
          const source =
            readGuides &&
            results.find(({ id, candidate, answer }) => {
              if (!answer || !candidate.selectsOutlineTemplate) return false;
              const actual = wire.handoffs.get(answer)?.get(id);
              return actual?.ok && candidate.selectsOutlineTemplate(actual.value);
            });
          let template: ReturnType<typeof fitOutlineTemplate> | undefined;
          if (source && readGuides) {
            guideSnapshot ??= await readGuides([outlineTemplateId]);
            ctx.signal.throwIfAborted();
            template = fitOutlineTemplate(
              guideSnapshot,
              { system: wire.system, history, tools: dispatchedTools },
              turnBudget.inputTokens,
            );
          }
          const system = template?.system ?? wire.system;
          const feedback = task?.researchFeedback?.(
            transferred
              ? []
              : results.flatMap(({ id, tool }) => {
                  const actual = wire.latest.get(id);
                  return tool && actual ? [{ tool: tool.name, result: actual }] : [];
                }),
            number,
          );
          const last = history.at(-1);
          if (feedback && last?.role === 'tool') {
            // Disposable tool data only. Never displace required reads or save the hint in history.
            const result = { ...last.result, investigation: feedback.data };
            const annotated = [...history.slice(0, -1), { ...last, result }];
            if (inputEstimate(system, annotated, dispatchedTools) <= turnBudget.inputTokens)
              history = annotated;
          }
          const pending = taskHandoff?.pending() ?? [];
          const explicitFindings = new Set(
            pending.length
              ? results.flatMap(({ id, tool }) => {
                  const value = wire.latest.get(id)?.value;
                  return tool?.name === 'read_task_report' && isPlanningFindingsPage(value)
                    ? value.entries.map((f) => f.findingId)
                    : [];
                })
              : [],
          );
          const handoff =
            taskHandoff &&
            fitTaskUpdates(
              { system, history, tools: dispatchedTools },
              wire.promptIndex,
              turnBudget.inputTokens,
              pending,
              wire.waitTasks,
              wire.projection.newTaskEstimate ?? 0,
              explicitFindings,
              taskHandoff.overview(),
            );
          const offers = planningOffers(
            pending,
            [...wire.waitTasks, ...(handoff?.updates ?? [])],
            explicitFindings,
          );
          for (const offer of offers)
            report('task.finding_offer', { ...offer, stage: 'assembled', spanId: attemptId });
          answeredSpanId = attemptId;
          let firstDispatch = true;
          return provider.turn({
            system,
            history: handoff?.history ?? history,
            tools: dispatchedTools,
            ...(recovery?.reason === 'output_limit' && { budgetPurpose: 'output-limit-recovery' }),
            signal: ctx.signal,
            onText: parent?.text ?? (() => {}),
            diagnostic: diagnosticScope(report, {
              spanId: attemptId,
              attempt: recovery || replayDeadline !== undefined ? 2 : 1,
            }),
            spanId: attemptId,
            dispatchBudget,
            replayDeadline,
            mainAgentTurn: boundNovelTurn,
            ...(compactRecovery && { compactRecovery: true }),
            onDispatch(actualSpanId) {
              answeredSpanId = actualSpanId;
              const eventTrace = diagnosticScope(report, { spanId: actualSpanId });
              if (recovery && firstDispatch) {
                if (recovery.reason === 'invalid_json')
                  eventTrace('model.arguments_retry', { ...recovery, attempt: 2 });
                else
                  eventTrace(
                    recovery.reason === 'timeout'
                      ? 'model.main_timeout_recovery'
                      : 'model.output_limit_recovery',
                    {
                      ...recovery,
                      recovery: 'dispatched',
                      maxTokens: turnBudget.maxTokens,
                    },
                  );
              }
              if (firstDispatch)
                for (const offer of offers)
                  eventTrace('task.finding_offer', { ...offer, stage: 'dispatched' });
              if (firstDispatch) onReplayDispatch?.();
              firstDispatch = false;
              eventTrace('context.projected', wire.projection);
              template?.report(eventTrace, source?.candidate.callId);
              const first = !transferred;
              transferred = true;
              if (first) {
                feedback?.commit();
                outbound.splice(0, results.length);
              }
              const dispatchedReads: ReadHandoff[] = [];
              for (const { id, candidate, result, tool, answer } of results) {
                const actual = answer ? wire.handoffs.get(answer)?.get(id) : wire.latest.get(id);
                if (!actual) {
                  if (first)
                    candidate.report('tool.result_omitted', {
                      spanId: actualSpanId,
                      reason: 'context_limit',
                    });
                  continue;
                }
                candidate.report('tool.result_sent', {
                  spanId: actualSpanId,
                  nextTurn: number,
                  delivery: actual === result ? 'full' : 'projected',
                });
                const sent = diagnosticScope(candidate.context, { spanId: actualSpanId, turn: number });
                tool?.onResultDispatched?.(actual, sent);
                if (actual.ok) candidate.traceDispatch?.(sent, actual);
                if (first) {
                  if (
                    traceWindows &&
                    (tool?.name === 'book_get_context' || tool?.name === 'book_search_text')
                  )
                    dispatchedReads.push({ id, tool: tool.name, result: actual });
                  tool?.onResultSent?.(actual, sent);
                  if (actual.ok) candidate.observeDispatch?.(sent, actual);
                }
              }
              if (first && traceWindows) context.recordBookDispatch(dispatchedReads);
              if (handoff?.updates.length) taskHandoff?.observe(handoff.updates, eventTrace);
            },
          });
        };
        const requestTurn = async (attemptId: string): Promise<AssistantTurn> => {
          let answer: AssistantTurn;
          try {
            answer = await send(attemptId);
          } catch (error) {
            parent?.resetText?.();
            if (boundNovelTurn && error instanceof EmptyGenaiStreamError && dispatchBudget) {
              const originalSpanId = answeredSpanId;
              const initialCount = dispatchBudget.count;
              const traceReplay = (
                phase: 'evaluated' | 'dispatched' | 'blocked' | 'failed' | 'completed',
                reason: string,
              ) =>
                report('model.empty_stream_recovery', {
                  spanId: dispatchBudget.count > initialCount ? answeredSpanId : originalSpanId,
                  originalSpanId,
                  recovery: phase,
                  reason,
                  dispatchCount: dispatchBudget.count,
                });
              traceReplay('evaluated', 'incomplete_stream');
              try {
                ctx.signal.throwIfAborted();
                if (!dispatchBudget.available) throw error;
                await waitForEmptyStreamReplay(error.absoluteDeadline, ctx.signal);
                answer = await send(randomUUID(), error.absoluteDeadline, () => {
                  traceReplay('dispatched', 'incomplete_stream');
                });
                ctx.signal.throwIfAborted();
                traceReplay('completed', 'complete');
              } catch (retryError) {
                const dispatched = dispatchBudget.count > initialCount;
                if (dispatched) parent?.resetText?.();
                const reason =
                  !dispatched && retryError === error && !ctx.signal.aborted
                    ? 'iteration_limit'
                    : classified(retryError, ctx.signal);
                traceReplay(dispatched ? 'failed' : 'blocked', reason);
                throw retryError;
              }
            } else {
              const reason =
                error instanceof MalformedMessagesArguments
                  ? 'invalid_json'
                  : boundNovelTurn && error instanceof ProviderOutputLimit
                    ? 'output_limit'
                    : boundNovelTurn && error instanceof ProviderWholeBookDeadline && error.successfulSse
                      ? 'timeout'
                      : undefined;
              ctx.signal.throwIfAborted();
              if (!reason || !dispatchBudget?.available) throw error;
              recovery = { originalSpanId: answeredSpanId, reason };
              const event =
                reason === 'timeout' ? 'model.main_timeout_recovery' : 'model.output_limit_recovery';
              if (reason !== 'invalid_json') {
                context.keepRecentCycles();
                report(event, { ...recovery, recovery: 'evaluated' });
              }
              try {
                answer = await send(randomUUID());
              } catch (retryError) {
                parent?.resetText?.();
                if (reason !== 'invalid_json')
                  diagnosticScope(report, { spanId: answeredSpanId })(event, {
                    originalSpanId: recovery.originalSpanId,
                    recovery: 'failed',
                    reason: classified(retryError, ctx.signal),
                  });
                throw retryError;
              }
            }
          }
          ctx.signal.throwIfAborted();
          return answer;
        };
        const answer = await requestTurn(spanId);
        ctx.signal.throwIfAborted();
        const badBatch = new Set(answer.calls.map((c) => c.id)).size !== answer.calls.length;
        if (badBatch && answer.calls.length > 32)
          report('tool.batch_rejected', {
            count: answer.calls.length,
            omitted: answer.calls.length - 32,
            reason: 'invalid_call',
          });
        for (const call of badBatch ? answer.calls.slice(0, 32) : answer.calls) {
          const tool = registered.get(call.name);
          const callId = randomUUID();
          const context = diagnosticScope(report, { callId, spanId: answeredSpanId });
          const candidate: Candidate = {
            callId,
            context,
            report: (event, fields) => context(event, { tool: tool?.name ?? 'unknown', ...fields }),
          };
          let args: JsonObject = {};
          try {
            args = parseArgs(call.args);
            candidate.fieldCount = Object.keys(args).length;
          } catch (error) {
            candidate.parseFailure =
              error instanceof DiagnosticFailure ? error.diagnosticReason : 'invalid_json';
          }
          const properties = tool?.schema.properties;
          candidate.report('tool.requested', {
            fieldCount: candidate.fieldCount,
            unknownFieldCount:
              candidate.fieldCount !== undefined && properties && typeof properties === 'object'
                ? Object.keys(args).filter((field) => !Object.hasOwn(properties, field)).length
                : undefined,
          });
          if (badBatch) reject(candidate, 'invalid_call');
          else if (!tool || !dispatchedNames.has(call.name)) {
            candidate.notDispatched = true;
            reject(candidate, 'unknown_tool');
          } else if (candidate.parseFailure) reject(candidate, candidate.parseFailure);
          round.candidates.set(call.id, candidate);
          if (!badBatch)
            base.content.push({ type: 'toolCall', id: call.id, name: call.name, arguments: args });
        }
        if (badBatch)
          throw new DiagnosticFailure('invalid_call', '工具调用 ID 重复', {
            feedback: { id: 'runToolBatchDuplicateId' },
          });
        round.answer = answer;
        finalAnswer = answer;
        if (answer.text) base.content.unshift({ type: 'text', text: answer.text });
        base.stopReason = answer.calls.length ? 'toolUse' : 'stop';
      } catch (e) {
        round.failureFeedback = feedbackOf(e);
        round.failure = classified(e, ctx.signal);
        base.stopReason = ctx.signal.aborted ? 'aborted' : 'error';
        base.errorMessage = safeText(e);
      } finally {
        feed.end(base);
      }
    })();
    return feed;
  };
  const message: UserMessage = { role: 'user', content: prompt, timestamp: Date.now() };
  let result: Awaited<ReturnType<typeof runAgentLoop>>;
  const reportWindow = (event: string, fields?: Parameters<ReportDiagnostic>[1]) => {
    if (traceWindows) trace(event, { window, ...fields });
  };
  const runWindow = () =>
    runAgentLoop(
      [message],
      { messages: [], tools: wrapped },
      {
        model,
        toolExecution: 'sequential',
        convertToLlm: (messages) => messages,
        async beforeToolCall({ toolCall }) {
          if (task?.finished()) return { block: true, reason: '子任务已结束' };
          if (receiptFailure) return { block: true, reason: '回执未保存；本轮不再执行工具' };
          const candidate = active?.candidates.get(toolCall.id);
          if (candidate?.notDispatched)
            return { block: true, reason: '此能力未在本轮模型请求中出现，请先检索可用工具' };
          if (candidate?.parseFailure) return { block: true, reason: '工具参数不是完整的 JSON 对象' };
          if (!ctx.signal.aborted)
            candidate?.report('tool.validated', { fieldCount: candidate.fieldCount });
        },
        async finishTurn({ message, toolResults }) {
          const results: Extract<Turn, { role: 'tool' }>[] = [];
          for (const tool of toolResults) {
            const text = tool.content.find((block) => block.type === 'text')?.text ?? '';
            let detail: ToolResult;
            try {
              detail = JSON.parse(text) as ToolResult;
              if (typeof detail.ok !== 'boolean') throw new Error();
            } catch {
              detail = { ok: !tool.isError, ...(tool.isError ? { error: text } : { value: text }) };
            }
            results.push({ role: 'tool', id: tool.toolCallId, result: detail });
            const candidate = active?.candidates.get(tool.toolCallId);
            if (!candidate) continue;
            if (!candidate.executed)
              reject(candidate, ctx.signal.aborted ? 'cancelled' : 'invalid_arguments');
            if (
              traceWindows &&
              !task &&
              detail.ok &&
              ['book_get_context', 'book_search_text', 'book_memory_recall', 'web_fetch'].includes(
                tool.toolName,
              )
            )
              markProgress(callRef(tool.toolName + JSON.stringify(detail.value)));
            candidate.report('tool.result_ready', { outcome: detail.ok ? 'ok' : 'failed' });
            outbound.push({
              id: tool.toolCallId,
              candidate,
              result: detail,
              answer: active?.answer,
              tool: registered.get(tool.toolName),
            });
          }
          for (const receipt of active?.receipts ?? []) {
            for (const commit of receipt.commits)
              markProgress(JSON.stringify([commit.type, commit.id, commit.operation, commit.revision]));
            const humanized = completedHumanization(receipt);
            if (humanized?.status === 'unchanged')
              markProgress(`humanized:${humanized.id}:${humanized.revision}`);
          }
          if (ctx.signal.aborted || message.stopReason === 'aborted') {
            for (const candidate of active?.candidates.values() ?? []) reject(candidate, 'cancelled');
            finish('cancelled', 'cancelled', toolResults.length);
          } else if (message.stopReason === 'error') {
            failure = active?.failure ?? 'provider_error';
            failureFeedback = active?.failureFeedback;
            finish('failed', failure);
          } else if (receiptFailure) {
            finish('failed', 'io_failure', toolResults.length);
            return { action: 'end' };
          } else if (task?.finished()) {
            finish('ok', 'complete', toolResults.length);
            return { action: 'end' };
          } else {
            if (active?.answer && results.length)
              context.append(active.answer, results, active.receipts);
            if (windowRounds >= roundLimit && toolResults.length) {
              advanceWindow =
                planningLimit === undefined &&
                traceWindows &&
                !ctx.signal.aborted &&
                progressCount() > windowProgressStart;
              windowExhausted = !advanceWindow;
              finish(
                advanceWindow ? 'ok' : 'failed',
                advanceWindow ? 'continue_tools' : limitReason,
                toolResults.length,
              );
              return { action: 'end' };
            }
            finish('ok', toolResults.length ? 'continue_tools' : 'complete', toolResults.length);
          }
        },
      },
      async (event) => {
        if (!parent) return;
        if (
          event.type === 'message_end' &&
          event.message.role === 'assistant' &&
          event.message.stopReason !== 'error' &&
          event.message.stopReason !== 'aborted'
        ) {
          const text = event.message.content
            .flatMap((c) => (c.type === 'text' ? [c.text] : []))
            .join('');
          if (text) await parent.line({ role: 'assistant', text });
        }
        if (event.type === 'tool_execution_start')
          await parent.line({ role: 'tool', text: `运行 ${event.toolName}` });
        if (event.type === 'tool_execution_end')
          await parent.line({
            role: 'tool',
            text: `${event.toolName} · ${event.isError ? '未完成' : '已完成'}`,
          });
      },
      ctx.signal,
      stream,
    );
  try {
    reportWindow('loop.window.started');
    for (;;) {
      failure = undefined;
      failureFeedback = undefined;
      result = await runWindow();
      ctx.signal.throwIfAborted();
      if (advanceWindow) {
        reportWindow('loop.window.finished', {
          outcome: 'ok',
          reason: 'continue_tools',
          count: windowRounds,
        });
        advanceWindow = false;
        window++;
        windowRounds = 0;
        windowProgressStart = progressCount();
        context.keepRecentCycles();
        reportWindow('loop.window.started');
      } else break;
    }
  } catch (error) {
    const reason = classified(error, ctx.signal);
    failure = reason;
    for (const candidate of active?.candidates.values() ?? []) reject(candidate, reason);
    finish(reason === 'cancelled' ? 'cancelled' : 'failed', reason);
    throw error;
  } finally {
    for (const { candidate } of outbound.splice(0)) candidate.report('tool.result_omitted');
    const reason = ctx.signal.aborted
      ? classified(ctx.signal.reason, ctx.signal)
      : receiptFailure
        ? 'io_failure'
        : windowExhausted
          ? limitReason
          : failure;
    reportWindow('loop.window.finished', {
      outcome: !reason ? 'ok' : reason === 'cancelled' ? 'cancelled' : 'failed',
      reason: reason ?? 'complete',
      count: windowRounds,
    });
  }
  ctx.signal.throwIfAborted();
  if (receiptFailure)
    throw new DiagnosticFailure('io_failure', '工具可能已执行，但回执无法保存；请先核对已落盘的文件', {
      feedback: { id: 'runToolReceiptUncertain' },
    });
  const last = [...result].reverse().find((message) => message.role === 'assistant');
  if (windowExhausted)
    throw new DiagnosticFailure(limitReason, '已达到模型往返上限；已提交的文件仍保留', {
      feedback: { id: 'runIterationLimit' },
    });
  if (last?.stopReason === 'error')
    throw new DiagnosticFailure(failure ?? 'provider_error', last.errorMessage ?? '模型请求失败', {
      feedback: last.errorMessage ? failureFeedback : { id: 'providerRequestFailed' },
    });
  return finalAnswer ? [...history, finalAnswer] : history;
}
