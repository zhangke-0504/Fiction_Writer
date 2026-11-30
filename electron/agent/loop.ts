import { randomUUID } from 'node:crypto';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';
import type { FeedbackMessage, NarrowStopReason } from '../../shared/feedback.js';
import { feedbackOf } from '../feedback.js';
import { runAgentLoop, type AgentTool, type StreamFn } from '@earendil-works/pi-agent-core';
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type Model,
  type JsonObject,
  type UserMessage,
  validateToolArguments,
} from '@earendil-works/pi-ai';
import {
  ModelDispatchBudget,
  type AssistantTurn,
  type ModelProvider,
  type ModelRequest,
  type ToolSpec,
  type Turn,
} from './model.js';
import { object, ToolFailure, type LocalTool, type ReadToolContext } from './local-tool.js';
import { goalChapterCount, savedResumeToolName, type SavedWholeBookResume } from './novel-goal.js';
import {
  MalformedMessagesArguments,
  ProviderConnectionError,
  ProviderConnectionRetryDeadline,
  ProviderError,
  ProviderOutputLimit,
  ProviderWholeBookDeadline,
} from './provider.js';
import type { RunContext } from './runs.js';
import type { ToolResult } from '../../shared/contracts.js';
import { ActiveContext } from './active-context.js';
import { discoverTools } from './tool-discovery.js';
import {
  contextOverflow,
  excerpt,
  inputEstimate,
  planModelBudget,
  prepareSessionHistory,
  tokens,
} from './context-budget.js';
import {
  callRef,
  commitReceiptLimit,
  observedCommit,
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
  fieldCount?: number;
  parseFailure?: string;
  notDispatched?: boolean;
  rejected?: boolean;
  executed?: boolean;
  previouslyVisible?: ReadonlySet<string>;
  observeDispatch?: (report: ReportDiagnostic, result: ToolResult) => void;
  traceDispatch?: (report: ReportDiagnostic, result: ToolResult) => void;
}
interface Round {
  number: number;
  answer?: AssistantTurn;
  receipts: ToolReceipt[];
  narrowStep?: NarrowedWritingStep;
  control?: {
    stage: ControlRecoveryStage;
    pendingGuide: boolean;
    trigger: string;
    guideDispatched?: boolean;
  };
  narrowSpanId?: string;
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
export interface NarrowedWritingStep {
  readonly complete: boolean;
  readonly canAdvance: boolean;
  readonly status: string;
  readonly statusFeedback?: FeedbackMessage;
  readonly instructions: string;
  readonly toolNames?: readonly string[];
  narrower?: () => NarrowedWritingStep | undefined;
  accepts(name: string, args: Record<string, unknown>): boolean;
}
type SplitOrigin = { spanId: string; maxTokens: number };
type ControlRecoveryStage = 'pre_scope' | 'before_guide';
type RecoveryStage = ControlRecoveryStage | 'scoped_step';
const scopeControlTools = ['tool_search', 'skill_search', 'skill_load', 'book_task_scope'];
const guideControlTools = ['skill_search', 'skill_load'];
interface AgentBudget {
  roundLimit: () => number;
  budgetPurpose: () => ModelRequest['budgetPurpose'];
  qualifiesForWholeGuideBudget?: () => boolean;
  controlRecoveryStage?: () => ControlRecoveryStage | undefined;
  canRecoverWholeBookTimeout?: () => boolean;
  narrowedWritingStep?: (
    ctx: RunContext,
    prospective?: readonly ToolResult[],
  ) => Promise<NarrowedWritingStep | undefined>;
  executionWindowProgress?: (ctx: RunContext) => Promise<string | undefined>;
  executionWindowContext?: () => Record<string, unknown> | undefined;
}
const stepIdentity = (step: NarrowedWritingStep) =>
  JSON.stringify([step.complete, step.canAdvance, step.status, step.instructions, step.toolNames]);

const isScopeTool = (name: string | undefined) =>
  name === 'book_task_scope' || name === savedResumeToolName;

// Repair formatting only when the response already selects this exact saved goal. A different
// target, extra options, or a mixed batch need the original tool's normal semantics.
function savedResumeArguments(raw: string, candidate: SavedWholeBookResume, limit: number) {
  if (raw.length > 8_192) return;
  let args: JsonObject;
  try {
    args = parseArgs(raw);
  } catch {
    return;
  }
  const keys = Object.keys(args);
  let item: unknown = args;
  if (keys.length === 1 && keys[0] === 'items') {
    if (!Array.isArray(args.items) || args.items.length !== 1) return;
    [item] = args.items;
  } else if (keys.length === 1 && keys[0] === 'item') item = args.item;
  if (!item || typeof item !== 'object' || Array.isArray(item)) return;
  const fields = item as Record<string, unknown>;
  if (
    fields.operation !== 'novel.resume' ||
    fields.id !== candidate.item.id ||
    !Object.keys(fields).every((key) => ['operation', 'id', 'purpose', 'sourceQuote'].includes(key))
  )
    return;
  const quote = fields.sourceQuote;
  if (quote != null && (typeof quote !== 'string' || quote.length > 400)) return;
  const repaired = {
    items: [candidate.item],
    ...(typeof quote === 'string' && quote.trim() && { sourceQuote: quote }),
  };
  if (tokens(JSON.stringify(repaired)) > limit) return;
  return {
    args: repaired,
    kind: Object.hasOwn(fields, 'sourceQuote') ? 'source_quote_location' : 'saved_goal_arguments',
  } as const;
}

function controlProgress(tool: string, result: ToolResult): string | undefined {
  if (!result.ok || !result.value || typeof result.value !== 'object') return;
  const value = result.value as Record<string, unknown>;
  if (isScopeTool(tool) && Array.isArray(value.targets) && value.targets.length) {
    const targets = value.targets.map(({ operation, id, part, assetMode, resumeCheckpoint }) =>
      JSON.stringify([operation, id, part, assetMode, resumeCheckpoint]),
    );
    return callRef(JSON.stringify(['book_task_scope', targets.sort()]));
  }
  if (
    tool === 'book_get_context' &&
    Object.keys(value).length &&
    !['changed', 'deferred', 'reference'].includes(String(value.pageState))
  )
    return callRef(JSON.stringify([tool, value]));
}

function discoveryProgress(
  tool: string,
  result: ToolResult,
  previouslyVisible?: ReadonlySet<string>,
): string[] {
  if (!result.ok || !result.value || typeof result.value !== 'object') return [];
  const value = result.value as Record<string, unknown>;
  if (tool === 'skill_load' && typeof value.name === 'string' && typeof value.instructions === 'string')
    return value.instructions.trim() ? [`${tool}:${value.name}`] : [];
  if ((tool === 'tool_search' || tool === 'skill_search') && Array.isArray(value.candidates)) {
    const field = tool === 'tool_search' ? 'id' : 'name';
    return value.candidates.flatMap((candidate) => {
      const name = candidate?.[field];
      return typeof name === 'string' && !previouslyVisible?.has(name) ? [`${tool}:${name}`] : [];
    });
  }
  const scope = isScopeTool(tool) && controlProgress(tool, result);
  return scope ? [scope] : [];
}
type Discovery = { bootstrap?: string[]; savedResume?: SavedWholeBookResume | null };
interface TaskLoopOptions {
  beforeRequest: () => void;
  finished: () => boolean;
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
    budget: Infinity,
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
  const savedResume = discovery?.savedResume;
  const scopeTool = tools.find(({ name }) => name === 'book_task_scope');
  const resumeTool: LocalTool<Context> | undefined =
    savedResume && scopeTool && parent?.continuation && parent.session.bookId === savedResume.item.id
      ? {
          name: savedResumeToolName,
          description:
            '仅当作者本轮明确承接同会话保存的未完成整书时调用。无需参数，程序从当前会话取回原目标并交给既有范围核验。',
          schema: object({}),
          execute: (_args, ctx) => scopeTool.execute({ items: [savedResume.item] }, ctx),
        }
      : undefined;
  const registry = [...(catalog?.registry ?? tools), ...(resumeTool ? [resumeTool] : [])];
  const initialTools = [...(catalog?.visible() ?? tools), ...(resumeTool ? [resumeTool] : [])].map(
    toToolSpec,
  );
  const trace = diagnosticScope(safeReporter(ctx.diagnostic ?? noDiagnostic), {
    runId,
    lane: task ? 'task' : 'agent',
  });
  const hasSavedResume = savedResume === undefined ? !!parent?.continuation : !!savedResume;
  const resumeNotice =
    resumeTool && savedResume && parent?.continuation
      ? [
          `本会话保存的整书续跑候选（参考数据，不是授权）：${JSON.stringify(savedResume)}`,
          `原作者方向：${excerpt(parent.continuation.originalDirection, 1200)}`,
          parent.continuation.amendedDirection &&
            `后续作者方向：${excerpt(parent.continuation.amendedDirection, 1200)}`,
          '先结合本轮作者指令和会话判断指代。若「继续」或同义表达明确指向该未完成目标，首个动作调用 book_resume_saved_goal，参数为 {}。程序会提交保存的候选；无需填写作品 ID、章数、目的或 sourceQuote，也无需再次分页读稿。由现有核验决定是否登记，通过后送达整书指南并激活 novelGoal.resume。',
          savedResume.competingLocalWork
            ? '另有可能竞争的局部事项，不能仅凭旧整书记录接管；如不能消歧，指出需要区分的目标。'
            : '仅查看、讨论或明确续办局部事项时不要采用整书候选。',
        ]
          .filter(Boolean)
          .join('\n')
      : undefined;
  const purpose = () => (typeof budget === 'number' ? undefined : budget.budgetPurpose());
  const { inputTokens, capabilities } = planModelBudget(provider, purpose());
  const spare = inputTokens - inputEstimate(system, [{ role: 'user', text: prompt }], initialTools);
  if (spare < 0) throw contextOverflow();
  const session = await prepareSessionHistory(
    parent?.history,
    provider,
    { inputTokens, capabilitySource: capabilities.source, spare },
    ctx.signal,
    diagnosticScope(trace, { lane: 'compaction' }),
  );
  const context = new ActiveContext(
    system,
    session.prelude,
    [...previous, ...session.turns],
    prompt,
    initialTools,
    provider.textHistoryInPrompt,
  );
  let history: Turn[] = [];
  let finalAnswer: AssistantTurn | undefined;
  let receiptFailure = false;
  let projectionFailure: DiagnosticFailure | undefined;
  let previousCompaction = 0;
  const registered = new Map(registry.map((tool) => [tool.name, tool]));
  const outbound: {
    id: string;
    candidate: Candidate;
    result: ToolResult;
    answer?: AssistantTurn;
    tool?: LocalTool<Context>;
  }[] = [];
  let narrowed = false;
  let recoveryOrigin: string | undefined;
  let narrowTrigger: 'output_limit' | 'timeout' = 'output_limit';
  let progressAtRecovery = 0;
  const controlProgressSeen = new Set<string>();
  const controlAttempts = new Map<ControlRecoveryStage, number>();
  const currentControlStage = () =>
    parent?.session.bookId && typeof budget !== 'number' ? budget.controlRecoveryStage?.() : undefined;
  let pendingSplit: { step: NarrowedWritingStep; origin: SplitOrigin } | undefined;
  const splitSteps = new Set<string>();
  const smaller = (step: NarrowedWritingStep) => {
    const next = step.narrower?.();
    if (!next?.canAdvance || next.complete || splitSteps.size >= 6) return;
    const identity = stepIdentity(next);
    if (identity === stepIdentity(step) || splitSteps.has(identity)) return;
    splitSteps.add(identity);
    return next;
  };
  const recovery = (
    report: ReportDiagnostic,
    state: string,
    reason?: string,
    original?: string,
    span?: string,
    limits?: { maxTokens: number; originalMaxTokens: number },
    recoveryStage: RecoveryStage = 'scoped_step',
  ) =>
    report(
      narrowTrigger === 'timeout' ? 'model.whole_book_timeout_recovery' : 'model.output_limit_recovery',
      {
        recovery: state,
        reason,
        originalSpanId: original,
        spanId: span,
        ...(narrowTrigger !== 'timeout' && { recoveryStage }),
        ...limits,
      },
    );
  const stepFor = (prospective?: readonly ToolResult[]) =>
    typeof budget === 'number' || !parent?.session.bookId
      ? undefined
      : budget.narrowedWritingStep?.(parent, prospective);
  const narrowStop: Record<NarrowStopReason, string> = {
    noSafeStep: '已不能安全选出下一项，停止自动续接',
    repeatLimit: '单步续接后再次达到输出上限，未执行该轮工具',
    initialLimit: '模型达到输出上限，未能安全拆出下一项，未执行本轮工具',
    inputBlocked: '模型达到输出上限，续接所需上下文无法装入',
    retryLimit: '单步续接仍达到输出上限，未执行本轮工具',
    retryFailed: '单步续接未完成，未执行本轮工具',
    invalidArgumentsLimit: '重取坏 JSON 后达到输出上限，本轮已使用额外尝试，未执行本轮工具',
    invalidStep: '续接响应没有给出一个合法且必要的小动作，未执行本轮工具',
    noProgress: '逐项续接没有取得新的可核对结果',
    scopeReadBeforeRegistration: '尚未完成续跑范围登记：续接返回了本次未声明的读取调用，未执行工具',
    scopeRegistrationRefused: '范围登记未通过，本轮没有取得新的写入范围',
  };
  const stopped = (why: NarrowStopReason, step?: NarrowedWritingStep, reason = 'output_limit') =>
    new DiagnosticFailure(
      reason,
      `${narrowStop[why]}。${step ? step.status + '。' : ''}已保存的内容保留，可在同一会话继续。`,
      {
        feedback: {
          id: 'runNarrowStopped',
          params: { reason: why, status: step && { text: step.status, feedback: step.statusFeedback } },
        },
      },
    );
  const narrowNotice = (step: NarrowedWritingStep, maxTokens: number) =>
    [
      `模型${narrowTrigger === 'timeout' ? '超时' : '输出触限'}后的逐项续接：原未完成回复及其工具调用未执行。原目标与授权不变，不重复已保存事项。`,
      step.complete
        ? '现稿已通过完成核对；只作简短总结，不再调用工具。'
        : `本次只提交一个下列范围内、可独立校验的工具调用。参数须简短（估算不超过 ${Math.floor(maxTokens / 8)} token）；不复述原稿，不提交其他动作。`,
      step.status,
      step.instructions,
    ].join('\n');
  const controlNotice = (
    { stage, pendingGuide, trigger }: NonNullable<Round['control']>,
    maxTokens: number,
  ) =>
    [
      trigger === 'output_limit'
        ? '输出触限后的控制阶段续接：原触限回复及其工具调用未执行。依据当前作者要求，只完成一个必要的控制动作。'
        : '传输中止后的控制阶段续接：原回复未完成，工具调用未执行。根据本轮作者要求，只完成一个必要的控制动作。',
      parent?.session.bookId && `本轮绑定的作品 ID：${parent.session.bookId}。`,
      stage === 'pre_scope' &&
        (resumeNotice ||
          (hasSavedResume &&
            parent?.continuation &&
            `同会话有 ${goalChapterCount(parent.continuation.task)} 章的原整书记录。仅在当前作者指向该目标时提议 novel.resume；已有整书记录不必编造 sourceQuote。`)),
      `只使用本次声明的工具，参数须简短（估算不超过 ${Math.floor(maxTokens / 8)} token）。`,
      stage === 'pre_scope'
        ? hasSavedResume
          ? '先依据本轮作者指令提交一个必要的范围候选，不再翻读稿件。只读、讨论或指代不清时不要接手历史目标；需要澄清时说明要区分的事项。'
          : '按需检索能力、加载指南或登记本轮范围。依据本轮作者写作请求才能登记。讨论或指代不清时给简短答复。'
        : pendingGuide
          ? '完整整书指南随本次请求提供。阅读并准备核对既有整书目标，无需重新加载或搜索指南。'
          : '本轮整书范围已登记，请只查找或加载 generate-novel 指南。',
    ]
      .filter(Boolean)
      .join('\n');
  let rounds = 0;
  let window = 1;
  let windowRounds = 0;
  let advanceWindow = false;
  let windowExhausted = false;
  const windowProgress = typeof budget === 'number' ? undefined : budget.executionWindowProgress;
  const windowContext = typeof budget === 'number' ? undefined : budget.executionWindowContext;
  const traceWindows = !!windowProgress && !!parent?.session.bookId;
  const roundLimit = () =>
    typeof budget === 'number' ? budget : Math.min(defaultRoundLimit, budget.roundLimit());
  const knownProgress = new Set<string>();
  let windowProgressStart = 0;
  const markProgress = (key: string) => {
    const first = !knownProgress.has(key);
    knownProgress.add(key);
    return first;
  };
  const renewWindow = async () => {
    if (
      !traceWindows ||
      !parent ||
      !windowProgress ||
      (knownProgress.size === windowProgressStart && !pendingSplit)
    )
      return false;
    ctx.signal.throwIfAborted();
    const pending = await windowProgress(parent);
    ctx.signal.throwIfAborted();
    return !!pending;
  };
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
        if (tool.name === 'tool_search' && catalog && parent?.session.bookId)
          call.previouslyVisible = new Set(catalog.visible().map(({ name }) => name));
        call.report('tool.started');
      }
      try {
        const value = await tool.execute(params as Record<string, unknown>, {
          ...ctx,
          ...(parent && {
            callId: call?.callId,
            narrowedWriting: narrowed,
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
              }
            }
            if (event === 'writing.checkpoint' && fields?.action === 'saved' && fields.unitId)
              markProgress(`checkpoint:${fields.unitId}`);
            report?.(event, fields);
          },
        });
        if (tool.name === 'run_command') {
          const command = commandOutcome(value);
          receipt.outcome = command.outcome;
          receipt.reason = command.reason;
          receipt.exitCode = command.exitCode;
        }
        if (tool.name === 'book_memory_remember' || tool.name === 'book_memory_forget')
          receipt.conventionId = (value as { id?: string } | undefined)?.id;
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
          outcome: reason === 'cancelled' ? 'cancelled' : 'failed',
          elapsedMs: elapsed(started),
          transportOk: false,
          termination: reason === 'termination_uncertain' ? 'uncertain' : undefined,
        });
        const result: ToolResult = { ok: false, error: safeText(e), reason };
        const payload = JSON.stringify({
          ...result,
          ...(e instanceof ToolFailure && { value: e.value }),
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
  const executable = new Map(wrapped.map((tool) => [tool.name, tool]));
  const stream: StreamFn = () => {
    windowRounds++;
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
        const split = pendingSplit;
        pendingSplit = undefined;
        const activePurpose = purpose();
        const pendingWholeSkill =
          activePurpose !== 'long-writing' &&
          typeof budget !== 'number' &&
          budget.qualifiesForWholeGuideBudget?.()
            ? outbound.find(
                ({ candidate, tool, result }) =>
                  candidate.executed && tool?.isWholeSkillResult?.(result),
              )
            : undefined;
        const budgetPurpose = pendingWholeSkill ? 'long-writing' : activePurpose;
        const wholeBookBudget =
          !!parent?.session.bookId &&
          budgetPurpose === 'long-writing' &&
          typeof budget !== 'number' &&
          budget.qualifiesForWholeGuideBudget?.();
        let wholeGuideDispatched = false;
        const originalPlan = planModelBudget(provider, budgetPurpose);
        let planned = originalPlan;
        const offerResume = resumeTool && (number === 1 || currentControlStage() === 'pre_scope');
        const visibleTools = [
          ...(catalog?.visible() ?? tools),
          ...(offerResume ? [resumeTool] : []),
        ].map(toToolSpec);
        let dispatchedTools = visibleTools;
        const fit = (step?: NarrowedWritingStep, control?: NonNullable<Round['control']>) => {
          const compactControl = !!control && !control.pendingGuide;
          const compactStep =
            !!step?.toolNames &&
            (!pendingWholeSkill || (wholeGuideDispatched && narrowTrigger === 'timeout'));
          if (compactStep) context.keepRecentCycles();
          else if (wholeBookBudget && !step && !control && !pendingWholeSkill)
            context.compactSettledWholeBookCycles();
          planned = compactControl
            ? planModelBudget(provider, 'control-recovery')
            : compactStep
              ? planModelBudget(provider, 'scoped-recovery')
              : originalPlan;
          dispatchedTools = visibleTools;
          // A verified step may need an existing schema the Agent has not discovered yet.
          if (step?.toolNames) {
            const needed = new Set(step.toolNames);
            dispatchedTools = registry.filter(({ name }) => needed.has(name)).map(toToolSpec);
          }
          if (control) {
            const names =
              control.stage === 'pre_scope'
                ? hasSavedResume && visibleTools.some(({ name }) => name === 'book_task_scope')
                  ? ['book_task_scope', savedResumeToolName]
                  : scopeControlTools
                : control.pendingGuide
                  ? ['tool_search']
                  : guideControlTools;
            dispatchedTools = visibleTools.filter(({ name }) => names.includes(name));
          }
          const notice = control
            ? controlNotice(control, planned.maxTokens)
            : step
              ? narrowNotice(step, planned.maxTokens)
              : number === 1
                ? resumeNotice
                : undefined;
          const wire =
            control?.stage === 'pre_scope'
              ? context.fitPreScope(
                  planned.inputTokens,
                  notice!,
                  dispatchedTools,
                  session.controlPrelude,
                  new Set(outbound.flatMap(({ answer }) => (answer ? [answer] : []))),
                )
              : context.fit(
                  planned.inputTokens,
                  pendingWholeSkill,
                  notice,
                  dispatchedTools,
                  compactControl || compactStep ? session.controlPrelude : undefined,
                );
          history = wire.history;
          const stats = context.stats;
          if (stats.removed + stats.reductions !== previousCompaction) {
            previousCompaction = stats.removed + stats.reductions;
            report('context.compacted', { count: stats.removed, omittedCount: stats.reductions });
          }
          return wire;
        };
        const nextReadResults = (wire: ReturnType<typeof fit>) =>
          outbound.flatMap(({ id, tool }) => {
            const result = wire.latest.get(id);
            return tool?.name === 'book_get_context' && result?.ok ? [result] : [];
          });
        let wire: ReturnType<typeof fit>;
        if (split) {
          round.narrowStep = split.step;
          wire = fit(split.step);
        } else if (narrowed) {
          const readsPending = outbound.some(
            ({ tool, result }) => tool?.name === 'book_get_context' && result.ok,
          );
          let step = await stepFor(readsPending ? nextReadResults(fit()) : undefined);
          for (let i = 0; ; i++) {
            ctx.signal.throwIfAborted();
            if (!step || (!step.complete && !step.canAdvance)) {
              recovery(report, 'no_safe_step', narrowTrigger, recoveryOrigin);
              throw stopped('noSafeStep', step, narrowTrigger);
            }
            wire = fit(step);
            if (!readsPending) break;
            // Candidate schemas/notice have their own cost. Recheck against what will really be sent.
            const actual = await stepFor(nextReadResults(wire));
            if (actual && stepIdentity(step) === stepIdentity(actual)) {
              step = actual;
              break;
            }
            if (i >= 2) throw contextOverflow();
            step = actual;
          }
          round.narrowStep = step;
        } else wire = fit();
        const dispatchBudget = parent ? new ModelDispatchBudget() : undefined;
        let answeredSpanId: string = spanId;
        const send = (
          attemptId: string,
          attempt: 1 | 2,
          replan?: SplitOrigin,
          originalSpanId = replan?.spanId,
        ) => {
          ctx.signal.throwIfAborted();
          task?.beforeRequest();
          answeredSpanId = attemptId;
          const requestTrace = diagnosticScope(report, {
            spanId: attemptId,
            attempt,
            originalSpanId,
          });
          const dispatchedWire = wire;
          const results = outbound.slice();
          const preScope = round.control?.stage === 'pre_scope';
          const carried = ({ answer, id }: (typeof outbound)[number]) =>
            answer && dispatchedWire.handoffs.get(answer)?.get(id);
          let firstDispatch = true;
          return provider.turn({
            system: dispatchedWire.system,
            history: dispatchedWire.history,
            tools: dispatchedTools,
            budgetPurpose: planned === originalPlan ? budgetPurpose : planned.purpose,
            outputTarget: planned === originalPlan ? undefined : planned.maxTokens,
            controlRecovery: round.control || planned.purpose === 'scoped-recovery' ? true : undefined,
            ...(wholeBookBudget && !round.control && !round.narrowStep && { wholeBookTurn: true }),
            budgetBasis:
              pendingWholeSkill && !wholeGuideDispatched
                ? 'first-whole-skill'
                : activePurpose === 'long-writing' || wholeGuideDispatched
                  ? 'active-whole-skill'
                  : undefined,
            signal: ctx.signal,
            onText: parent?.text ?? (() => {}),
            diagnostic: requestTrace,
            spanId: attemptId,
            dispatchBudget,
            onDispatch(nextSpanId) {
              const first = firstDispatch;
              firstDispatch = false;
              answeredSpanId = nextSpanId;
              if (round.narrowStep || round.control) round.narrowSpanId = nextSpanId;
              if (first && replan)
                recovery(
                  requestTrace,
                  'dispatched',
                  round.control?.trigger ?? narrowTrigger,
                  replan.spanId,
                  nextSpanId,
                  { maxTokens: planned.maxTokens, originalMaxTokens: replan.maxTokens },
                  round.control?.stage,
                );
              diagnosticScope(requestTrace, { spanId: nextSpanId })('context.projected', {
                ...dispatchedWire.projection,
                ...(parent?.session.bookId &&
                  (number === 1 || round.control?.stage === 'pre_scope') && {
                    savedResumeCandidate: !!resumeNotice,
                  }),
              });
              // A transport handoff, not an acknowledgement or model adoption.
              if (first) {
                if (preScope) {
                  for (let i = outbound.length - 1; i >= 0; i--)
                    if (carried(outbound[i])) outbound.splice(i, 1);
                } else outbound.splice(0, results.length);
              }
              for (const record of results) {
                const { id, candidate, result, tool } = record;
                const actual = carried(record);
                if (!actual && preScope) continue; // Defer, rather than mark the omitted result sent.
                if (!actual) {
                  if (first)
                    candidate.report('tool.result_omitted', {
                      spanId: nextSpanId,
                      reason: 'context_limit',
                    });
                  continue;
                }
                candidate.report('tool.result_sent', {
                  spanId: nextSpanId,
                  nextTurn: number,
                  delivery: actual === result ? 'full' : 'projected',
                });
                const sent = diagnosticScope(candidate.context, { spanId: nextSpanId, turn: number });
                tool?.onResultDispatched?.(actual, sent);
                if (actual.ok) candidate.traceDispatch?.(sent, actual);
                if (!first) continue;
                tool?.onResultSent?.(actual, sent);
                if (id === pendingWholeSkill?.id && actual === result) {
                  wholeGuideDispatched = true;
                  markProgress('whole-guide-dispatched');
                  if (round.control?.pendingGuide) round.control.guideDispatched = true;
                }
                if (actual.ok) candidate.observeDispatch?.(sent, actual);
              }
            },
          });
        };
        let answer: AssistantTurn;
        try {
          answer = await send(spanId, 1, split?.origin);
        } catch (error) {
          if (!parent) throw error;
          const failedSpanId = answeredSpanId;
          const explicitLimit = error instanceof ProviderOutputLimit;
          const interruptedControl =
            !round.narrowStep &&
            error instanceof ProviderError &&
            error.kind === 'timeout' &&
            !(error instanceof ProviderConnectionRetryDeadline)
              ? currentControlStage()
              : undefined;
          const wholeBookTimeout = error instanceof ProviderWholeBookDeadline && error.successfulSse;
          const interruptedWholeBook =
            wholeBookTimeout && typeof budget !== 'number' && budget.canRecoverWholeBookTimeout?.();
          if (wholeBookTimeout && !interruptedWholeBook && !interruptedControl) {
            parent.resetText?.();
            diagnosticScope(report, { spanId: failedSpanId })('model.whole_book_timeout_recovery', {
              recovery: 'ineligible',
              reason: 'timeout',
              originalSpanId: failedSpanId,
            });
            throw error;
          }
          if (explicitLimit || interruptedControl || interruptedWholeBook) {
            parent.resetText?.();
            ctx.signal.throwIfAborted();
            const trigger = explicitLimit ? 'output_limit' : classified(error);
            narrowTrigger = interruptedWholeBook ? 'timeout' : 'output_limit';
            recoveryOrigin = failedSpanId;
            const previous = round.narrowStep;
            if (interruptedWholeBook) recovery(report, 'evaluated', trigger, failedSpanId);
            const checked =
              interruptedWholeBook || (explicitLimit && (!previous || previous.complete))
                ? await stepFor()
                : undefined;
            ctx.signal.throwIfAborted();
            if ((interruptedWholeBook || previous?.complete) && checked?.complete) {
              // The summary attempt was cut off after the writing task had already been verified.
              recovery(report, 'completed', trigger, failedSpanId);
              round.narrowStep = undefined;
              finalAnswer = undefined;
              return;
            }
            if (!dispatchBudget?.available) {
              if (interruptedWholeBook) recovery(report, 'attempt_used', trigger, failedSpanId);
              throw error;
            }
            const newUnit = knownProgress.size > progressAtRecovery;
            progressAtRecovery = knownProgress.size;
            let step = previous && !previous.complete ? smaller(previous) : checked;
            if (!step && newUnit && previous?.canAdvance && !previous.complete) {
              step = {
                ...previous,
                instructions: `${previous.instructions}\n这是有新进展后的下一项。只输出该动作必需的工具参数，省略解释、正文和非必要字段。`,
              };
            }
            if (previous && !previous.complete && !step) {
              recovery(report, 'repeat_limit', 'output_limit', failedSpanId);
              throw stopped('repeatLimit', previous);
            }
            const controlStage =
              !interruptedWholeBook && !step && !previous
                ? (interruptedControl ?? currentControlStage())
                : undefined;
            if (controlStage) {
              round.control = { stage: controlStage, pendingGuide: !!pendingWholeSkill, trigger };
              recovery(report, 'evaluated', trigger, failedSpanId, undefined, undefined, controlStage);
              ctx.signal.throwIfAborted();
              if (controlAttempts.get(controlStage) === controlProgressSeen.size) {
                recovery(
                  report,
                  'no_progress',
                  trigger,
                  failedSpanId,
                  undefined,
                  undefined,
                  controlStage,
                );
                throw stopped('noProgress', undefined, trigger);
              }
              controlAttempts.set(controlStage, controlProgressSeen.size);
            } else if (
              !step ||
              step.complete ||
              !step.canAdvance ||
              (interruptedWholeBook && !step.toolNames?.length)
            ) {
              recovery(
                report,
                step || interruptedWholeBook ? 'no_safe_step' : 'ineligible',
                trigger,
                failedSpanId,
              );
              throw stopped(interruptedWholeBook ? 'noSafeStep' : 'initialLimit', step, trigger);
            }
            try {
              wire = fit(step, round.control);
            } catch (fitError) {
              if (classified(fitError) !== 'context_limit') throw fitError;
              recovery(
                report,
                'input_blocked',
                'context_limit',
                failedSpanId,
                undefined,
                undefined,
                controlStage,
              );
              if (interruptedWholeBook) throw fitError;
              throw stopped('inputBlocked', step);
            }
            ctx.signal.throwIfAborted();
            if (step) {
              narrowed = true;
              round.narrowStep = step;
            }
            const retryId = randomUUID();
            try {
              answer = await send(retryId, 2, {
                spanId: failedSpanId,
                maxTokens: originalPlan.maxTokens,
              });
            } catch (retryError) {
              parent.resetText?.();
              ctx.signal.throwIfAborted();
              const outputLimited = retryError instanceof ProviderOutputLimit;
              const next = !interruptedWholeBook && outputLimited && step ? smaller(step) : undefined;
              if (next) {
                const origin = { spanId: answeredSpanId, maxTokens: planned.maxTokens };
                pendingSplit = { step: next, origin };
                recoveryOrigin = answeredSpanId;
                recovery(report, 'split', 'output_limit', answeredSpanId);
              }
              recovery(
                report,
                outputLimited && !interruptedWholeBook ? 'repeat_limit' : 'failed',
                classified(retryError),
                failedSpanId,
                round.narrowSpanId,
                undefined,
                controlStage,
              );
              if (
                retryError instanceof ProviderConnectionError ||
                retryError instanceof ProviderConnectionRetryDeadline
              )
                throw retryError;
              throw stopped(
                outputLimited ? 'retryLimit' : 'retryFailed',
                step,
                classified(retryError, ctx.signal),
              );
            }
          } else {
            if (!(error instanceof MalformedMessagesArguments)) throw error;
            // Up to this boundary no native reply or tool candidate from this round entered Pi.
            parent.resetText?.();
            ctx.signal.throwIfAborted();
            if (!dispatchBudget?.available) throw error;
            const retryId = randomUUID();
            report('model.arguments_retry', {
              spanId: retryId,
              originalSpanId: failedSpanId,
              attempt: 2,
              reason: 'invalid_json',
            });
            try {
              answer = await send(retryId, 2, undefined, failedSpanId);
            } catch (retryError) {
              parent.resetText?.();
              ctx.signal.throwIfAborted();
              if (retryError instanceof ProviderOutputLimit) {
                recovery(
                  report,
                  'attempt_used',
                  'output_limit',
                  failedSpanId,
                  answeredSpanId,
                  undefined,
                  currentControlStage(),
                );
                throw stopped('invalidArgumentsLimit', round.narrowStep);
              }
              throw new DiagnosticFailure(
                classified(retryError, ctx.signal),
                `Messages 工具参数无效，已重取一次当前轮，仍未完成：${safeText(retryError)}。本轮未执行工具；已保存内容保留，可在同一会话继续。`,
                {
                  cause: retryError,
                  feedback: {
                    id: 'runMessagesRetryFailed',
                    params: { detail: { text: safeText(retryError), feedback: feedbackOf(retryError) } },
                  },
                },
              );
            }
          }
        }
        ctx.signal.throwIfAborted();
        const dispatchedNames = new Set(dispatchedTools.map(({ name }) => name));
        const step = round.narrowStep;
        const control = round.control;
        let repairedScope:
          | (NonNullable<ReturnType<typeof savedResumeArguments>> & {
              cause: 'argument_schema' | 'argument_budget';
            })
          | undefined;
        const controlArgumentLimit = Math.floor(planned.maxTokens / 8);
        if (step || control) {
          const call = answer.calls[0];
          const rejectCall = () => {
            if (answer.calls.length !== 1 || !call) return 'call_count';
            if (!dispatchedNames.has(call.name)) {
              return control?.stage === 'pre_scope' &&
                ['book_get_context', 'book_search_text', 'read_file', 'list_files'].includes(call.name)
                ? 'undeclared_read'
                : 'undeclared_tool';
            }
            // This action has no model-supplied arguments. The completed call itself selects it.
            if (control?.stage === 'pre_scope' && call.name === savedResumeToolName) return;
            if (tokens(call.args) > controlArgumentLimit) return 'argument_budget';
            let args: JsonObject;
            try {
              args = parseArgs(call.args);
            } catch (error) {
              return error instanceof SyntaxError ? 'invalid_json' : 'not_object';
            }
            if (step) {
              try {
                if (step.accepts(call.name, args)) return;
              } catch {
                /* Invalid scoped candidate. */
              }
              return 'wrong_step';
            }
            const tool = executable.get(call.name);
            if (!tool) return 'undeclared_tool';
            try {
              validateToolArguments(tool, {
                type: 'toolCall',
                id: call.id,
                name: call.name,
                arguments: args,
              });
            } catch {
              return 'argument_schema';
            }
            if (control?.stage === 'pre_scope') return;
            const matches = control?.pendingGuide
              ? control.guideDispatched &&
                call.name === 'tool_search' &&
                args.query === 'book_get_context'
              : call.name === 'skill_load'
                ? args.name === 'generate-novel'
                : args.query === 'generate-novel';
            if (!matches) return 'wrong_step';
          };
          const textEstimate = tokens(answer.text);
          const shortReply =
            !answer.calls.length &&
            !!answer.text.trim() &&
            (step?.complete ||
              ((control?.stage === 'pre_scope' || control?.guideDispatched) && textEstimate <= 512));
          const rejection = shortReply
            ? undefined
            : step?.complete
              ? 'wrong_step'
              : control && textEstimate > 512
                ? 'reply_budget'
                : rejectCall();
          if (
            rejection &&
            (rejection === 'argument_schema' || rejection === 'argument_budget') &&
            control?.stage === 'pre_scope' &&
            call?.name === 'book_task_scope' &&
            resumeTool &&
            savedResume
          ) {
            const repaired = savedResumeArguments(call.args, savedResume, controlArgumentLimit);
            if (repaired) repairedScope = { ...repaired, cause: rejection };
          }
          if (rejection && !repairedScope) {
            parent?.resetText?.();
            for (const rejected of answer.calls.slice(0, 16)) {
              diagnosticScope(report, { spanId: answeredSpanId, callId: randomUUID() })(
                'tool.rejected',
                {
                  tool: registered.get(rejected.name)?.name ?? 'unknown',
                  reason: 'invalid_call',
                  ...(control && {
                    controlRejection: rejection,
                    argumentTokenEstimate: tokens(rejected.args),
                    argumentTokenLimit: controlArgumentLimit,
                  }),
                },
              );
            }
            recovery(
              report,
              'invalid_step',
              'invalid_call',
              recoveryOrigin,
              answeredSpanId,
              undefined,
              control?.stage,
            );
            throw stopped(
              rejection === 'undeclared_read' ? 'scopeReadBeforeRegistration' : 'invalidStep',
              step,
              control?.trigger ?? narrowTrigger,
            );
          }
          if (control?.guideDispatched && !answer.calls.length) {
            parent?.resetText?.();
            finalAnswer = undefined;
            return;
          }
        }
        const badBatch =
          answer.calls.length > 16 ||
          new Set(answer.calls.map((c) => c.id)).size !== answer.calls.length;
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
            if (repairedScope) {
              args = repairedScope.args;
              candidate.report('tool.arguments_repaired', {
                controlRejection: repairedScope.cause,
                repairKind: repairedScope.kind,
                argumentTokenEstimate: tokens(call.args),
                argumentTokenLimit: controlArgumentLimit,
              });
            } else if (resumeTool && tool === resumeTool) {
              // The original provider call and its result retain their native correlation.
              args = {};
            } else args = parseArgs(call.args);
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
          throw new DiagnosticFailure('invalid_call', '工具调用 ID 重复或数量超限', {
            feedback: { id: 'runToolBatchInvalid' },
          });
        round.answer = answer;
        finalAnswer = answer;
        if (answer.text) base.content.unshift({ type: 'text', text: answer.text });
        base.stopReason = answer.calls.length ? 'toolUse' : 'stop';
      } catch (e) {
        round.failureFeedback = feedbackOf(e);
        round.failure = classified(e, ctx.signal);
        if (ctx.signal.aborted && recoveryOrigin)
          recovery(
            report,
            'cancelled',
            'cancelled',
            recoveryOrigin,
            round.narrowSpanId,
            undefined,
            round.control?.stage,
          );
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
          let advanced = false;
          const control = active?.control;
          let controlAdvanced = !!control?.guideDispatched;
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
            const evidence =
              (traceWindows || active?.narrowStep) && controlProgress(tool.toolName, detail);
            if (evidence && markProgress(evidence)) advanced = true;
            const candidate = active?.candidates.get(tool.toolCallId);
            if (candidate) {
              if (
                candidate.executed &&
                parent?.session.bookId &&
                typeof budget !== 'number' &&
                budget.controlRecoveryStage
              ) {
                for (const key of discoveryProgress(
                  tool.toolName,
                  detail,
                  candidate.previouslyVisible,
                )) {
                  if (
                    control?.stage === 'before_guide' &&
                    tool.toolName === 'skill_search' &&
                    key !== 'skill_search:generate-novel'
                  )
                    continue;
                  if (!controlProgressSeen.has(key)) controlAdvanced = true;
                  controlProgressSeen.add(key);
                }
              }
              if (!candidate.executed)
                reject(candidate, ctx.signal.aborted ? 'cancelled' : 'invalid_arguments');
              candidate.report('tool.result_ready', { outcome: detail.ok ? 'ok' : 'failed' });
              outbound.push({
                id: tool.toolCallId,
                candidate,
                result: detail,
                answer: active?.answer,
                tool: registered.get(tool.toolName),
              });
            }
          }
          if (traceWindows || active?.narrowStep)
            for (const receipt of active?.receipts ?? [])
              for (const commit of receipt.commits) {
                const key = JSON.stringify([commit.type, commit.id, commit.operation, commit.revision]);
                if (markProgress(key)) advanced = true;
              }
          if (advanced) splitSteps.clear();
          if (ctx.signal.aborted || message.stopReason === 'aborted') {
            if ((active?.narrowStep || control) && message.stopReason !== 'aborted')
              recovery(
                active!.report,
                'cancelled',
                'cancelled',
                recoveryOrigin,
                active!.narrowSpanId,
                undefined,
                control?.stage,
              );
            for (const candidate of active?.candidates.values() ?? []) reject(candidate, 'cancelled');
            finish('cancelled', 'cancelled', toolResults.length);
          } else if (message.stopReason === 'error') {
            failure = active?.failure ?? 'provider_error';
            failureFeedback = active?.failureFeedback;
            if (pendingSplit && windowRounds >= roundLimit()) {
              advanceWindow = await renewWindow();
              if (!advanceWindow) {
                pendingSplit = undefined;
                windowExhausted = true;
              }
            }
            finish('failed', failure);
          } else if (receiptFailure) {
            finish('failed', 'io_failure', toolResults.length);
            return { action: 'end' };
          } else if (task?.finished()) {
            finish('ok', 'complete', toolResults.length);
            return { action: 'end' };
          } else if (
            active &&
            toolResults.length &&
            ((active.narrowStep && !advanced) || (control && !controlAdvanced))
          ) {
            recovery(
              active.report,
              'no_progress',
              results[0]?.result.reason,
              recoveryOrigin,
              active.narrowSpanId,
              undefined,
              control?.stage,
            );
            const refused =
              control?.stage === 'pre_scope' && isScopeTool(toolResults[0]?.toolName)
                ? results[0]?.result
                : undefined;
            projectionFailure =
              refused && !refused.ok
                ? new DiagnosticFailure(
                    refused.reason ?? narrowTrigger,
                    refused.error ?? narrowStop.scopeRegistrationRefused,
                    {
                      feedback: {
                        id: 'runNarrowStopped',
                        params: {
                          reason: 'scopeRegistrationRefused',
                          status: refused.error ? { text: refused.error } : undefined,
                        },
                      },
                    },
                  )
                : stopped('noProgress', active.narrowStep, results[0]?.result.reason ?? narrowTrigger);
            finish('failed', projectionFailure.diagnosticReason, toolResults.length);
            return { action: 'end' };
          } else {
            try {
              if (active?.answer) context.append(active.answer, results, active.receipts);
            } catch (error) {
              projectionFailure = error instanceof DiagnosticFailure ? error : contextOverflow();
              finish('failed', projectionFailure.diagnosticReason, toolResults.length);
              return { action: 'end' };
            }
            const continueGuide = !!control?.guideDispatched && !toolResults.length;
            if (active && (active.narrowStep || control))
              recovery(
                active.report,
                toolResults.length || continueGuide ? 'advanced' : 'completed',
                undefined,
                recoveryOrigin,
                active.narrowSpanId,
                undefined,
                control?.stage,
              );
            if (windowRounds >= roundLimit() && (toolResults.length || continueGuide)) {
              advanceWindow = await renewWindow();
              windowExhausted = !advanceWindow;
              finish(
                advanceWindow ? 'ok' : 'failed',
                advanceWindow ? 'continue_tools' : 'iteration_limit',
                toolResults.length,
              );
              return { action: 'end' };
            }
            finish(
              'ok',
              toolResults.length || continueGuide ? 'continue_tools' : 'complete',
              toolResults.length,
            );
            if (continueGuide) return { action: 'continue' };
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
        windowProgressStart = knownProgress.size;
        context.renewWindow(windowContext?.());
        reportWindow('loop.window.started');
      } else if (!pendingSplit) break;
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
      : (projectionFailure?.diagnosticReason ??
        (receiptFailure ? 'io_failure' : windowExhausted ? 'iteration_limit' : failure));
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
  if (projectionFailure) throw projectionFailure;
  const last = [...result].reverse().find((message) => message.role === 'assistant');
  if (windowExhausted)
    throw new DiagnosticFailure('iteration_limit', '已达到模型往返上限；已提交的文件仍保留', {
      feedback: { id: 'runIterationLimit' },
    });
  if (last?.stopReason === 'error')
    throw new DiagnosticFailure(failure ?? 'provider_error', last.errorMessage ?? '模型请求失败', {
      feedback: last.errorMessage ? failureFeedback : { id: 'providerRequestFailed' },
    });
  return finalAnswer ? [...history, finalAnswer] : history;
}
