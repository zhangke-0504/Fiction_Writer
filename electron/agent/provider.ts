import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { getGlobalDispatcher } from 'undici';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { diagnosticToolNames } from '../diagnostics/contract.js';
import { classified, DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';
import type { CheckResult, Effort, ModelProfile, ThinkingOptionId } from '../../shared/contracts.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { resolveModelRoute } from '../../shared/model-routes.js';
import { FeedbackError } from '../feedback.js';
import type { AssistantTurn, ModelProvider, ModelRequest, ToolCall, ToolSpec } from './model.js';
import { contextOverflow, inputEstimate, planModelBudget } from './context-budget.js';
import { isOfficialDeepSeek, isOfficialZhipuChat, savedCapabilities } from './provider-capabilities.js';
import {
  legacyThinkingOptions,
  mapThinking,
  mapHarnessThinking,
  legacyEffortCompatible,
  usesLegacyThinking,
} from '../../shared/thinking-capabilities.js';
import { ModelStreamReadError, sse } from './sse.js';
import { wireToolResult } from './tool-context.js';
import {
  genaiBody,
  genaiCandidate,
  genaiObject,
  genaiOutputProgress,
  genaiParts,
  genaiUrl,
  type GenaiContinuation,
} from './genai.js';

const operation = { chat: '/chat/completions', responses: '/responses', messages: '/messages' } as const;
export class ProviderError extends FeedbackError {
  constructor(
    message: string,
    readonly kind: 'auth' | 'network' | 'protocol' | 'timeout' = 'protocol',
    readonly detail?:
      | 'http_error'
      | 'malformed_stream'
      | 'incomplete_stream'
      | 'output_limit'
      | 'provider_error'
      | 'quota_exhausted'
      | 'context_limit'
      | 'cancelled',
    feedback?: FeedbackMessage,
  ) {
    super(message, feedback);
  }
}

export class EmptyGenaiStreamError extends ProviderError {
  constructor(readonly absoluteDeadline: number) {
    super('模型响应未正常结束', 'protocol', 'incomplete_stream', { id: 'providerStreamInterrupted' });
  }
}

type ConnectionFailure =
  | 'dns_temporary'
  | 'dns_permanent'
  | 'connect_timeout'
  | 'socket'
  | 'certificate'
  | 'redirect'
  | 'dispatch_callback'
  | 'unknown';

const connectionFeedback = {
  dns_temporary: ['模型连接在收到 HTTP 响应头前中断', 'providerConnectionInterrupted'],
  connect_timeout: ['模型连接在收到 HTTP 响应头前中断', 'providerConnectionInterrupted'],
  socket: ['模型连接在收到 HTTP 响应头前中断', 'providerConnectionInterrupted'],
  dns_permanent: ['无法解析模型服务的域名，请核对服务地址', 'providerDnsFailed'],
  certificate: ['无法验证模型服务的证书，请核对连接配置', 'providerCertificateFailed'],
  redirect: ['模型服务返回重定向，请核对服务地址', 'providerRedirectRefused'],
  dispatch_callback: ['应用未能完成模型请求的派发处理', 'providerDispatchFailed'],
  unknown: ['模型连接在收到 HTTP 响应头前失败，原因未识别', 'providerConnectionFailed'],
} as const;

export class ProviderConnectionError extends ProviderError {
  constructor(
    readonly connectionFailure: ConnectionFailure,
    exhausted = false,
  ) {
    const [message, id] = connectionFeedback[connectionFailure];
    const detail =
      connectionFailure === 'redirect'
        ? 'http_error'
        : connectionFailure === 'dispatch_callback'
          ? 'provider_error'
          : undefined;
    super(
      exhausted ? '模型连接在收到 HTTP 响应头前中断，已用完重试额度' : message,
      detail ? 'protocol' : 'network',
      detail,
      { id: exhausted ? 'providerConnectionRetryExhausted' : id },
    );
  }
  get retryable() {
    return ['dns_temporary', 'connect_timeout', 'socket'].includes(this.connectionFailure);
  }
}

function connectionFailureFrom(error: unknown): ConnectionFailure {
  const seen = new Set<unknown>();
  const queue = [error];
  let transient: ConnectionFailure | undefined;
  while (queue.length && seen.size < 8) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === 'string' && code) {
      if (
        /^(?:ERR_TLS_CERT_|CERT_|SELF_SIGNED_CERT_|DEPTH_ZERO_SELF_SIGNED_CERT$|UNABLE_TO_(?:GET|VERIFY)_)/u.test(
          code,
        )
      )
        return 'certificate';
      if (code === 'ENOTFOUND' || code === 'EAI_NONAME') return 'dns_permanent';
      if (code === 'EAI_AGAIN') transient ??= 'dns_temporary';
      else if (code === 'UND_ERR_CONNECT_TIMEOUT') transient ??= 'connect_timeout';
      else if (code === 'UND_ERR_SOCKET' || code === 'ECONNRESET' || code === 'EPIPE')
        transient ??= 'socket';
      else return 'unknown';
    }
    if (cause) queue.push(cause);
    if (current instanceof AggregateError) queue.push(...current.errors.slice(0, 8));
  }
  return queue.length ? 'unknown' : (transient ?? 'unknown');
}

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const connectionBackoffs = [250, 500, 1_000, 2_000, 4_000];

const undiciDefaultResponseTimeoutMs = 300_000;

async function fetchModel(
  url: string,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
  totalMs: number,
  assertTime: () => void,
  dispatched: () => void,
  send: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Promise<Response> {
  const cleanup = new AbortController();
  const requestSignal = AbortSignal.any([signal, cleanup.signal]);
  let pending: Promise<Response>;
  try {
    // Keep the active connection pool and proxy; only extend this fetch's response timers.
    const dispatcher =
      totalMs > undiciDefaultResponseTimeoutMs
        ? getGlobalDispatcher().compose(
            (dispatch) => (options, handler) =>
              dispatch({ ...options, headersTimeout: totalMs, bodyTimeout: totalMs }, handler),
          )
        : undefined;
    assertTime();
    pending = send(url, {
      method: 'POST',
      headers,
      redirect: 'manual',
      body,
      signal: requestSignal,
      ...(dispatcher && { dispatcher }),
    });
  } catch {
    assertTime();
    throw new ProviderConnectionError('unknown');
  }
  try {
    dispatched();
  } catch {
    cleanup.abort();
    const delivered = await pending.catch(() => undefined);
    await delivered?.body?.cancel().catch(() => {});
    assertTime();
    throw new ProviderConnectionError('dispatch_callback');
  }
  try {
    return await pending;
  } catch (cause) {
    assertTime();
    throw new ProviderConnectionError(connectionFailureFrom(cause));
  }
}

/** The provider never exposes this batch to a tool executor. Only the outer loop can retry it. */
export class MalformedMessagesArguments extends ProviderError {
  constructor() {
    super('Messages 工具参数不是完整 JSON', 'protocol', 'malformed_stream', {
      id: 'messagesArgumentsMalformed',
    });
  }
}
type OutputStop =
  'chat_length' | 'messages_max_tokens' | 'responses_max_output_tokens' | 'genai_max_tokens';
class ProviderTerminalError extends ProviderError {
  constructor(
    message: string,
    detail: ProviderError['detail'],
    feedback: FeedbackMessage,
    readonly stopSource:
      | OutputStop
      | 'responses_incomplete'
      | 'responses_failed'
      | 'responses_cancelled'
      | 'provider_context_limit',
  ) {
    super(message, 'protocol', detail, feedback);
  }
}

/** An accepted provider terminal event explicitly identifies the output token limit. */
export class ProviderOutputLimit extends ProviderTerminalError {
  /** The existing minimum-unit retry opportunity, independent of any effort change. */
  retryMinimumProse = false;

  constructor(stop: OutputStop = 'messages_max_tokens') {
    super(
      stop === 'messages_max_tokens'
        ? 'Messages 输出达到模型长度上限，未取得完整结果'
        : '模型达到输出上限，未提交响应',
      'output_limit',
      { id: stop === 'messages_max_tokens' ? 'messagesOutputLimit' : 'chatOutputLimit' },
      stop,
    );
  }
}
export class MessagesOutputLimit extends ProviderOutputLimit {}

const defaultRequestTimeoutMs = 1_200_000;
export interface StreamDeadlines {
  headersMs: number;
  firstPayloadMs: number;
  idleMs: number;
  totalMs: number;
}
const defaultControlDeadlines: StreamDeadlines = {
  headersMs: 30_000,
  firstPayloadMs: 45_000,
  idleMs: 45_000,
  totalMs: 240_000,
};
const defaultChapterDraftDeadlines: StreamDeadlines = {
  headersMs: 60_000,
  firstPayloadMs: 60_000,
  idleMs: 60_000,
  totalMs: 300_000,
};
export type DeadlinePhase = 'headers' | 'first_payload' | 'idle' | 'total';
export class ProviderDeadlineError extends ProviderError {
  constructor(
    readonly timeoutPhase: DeadlinePhase,
    readonly reachedHeaders = timeoutPhase !== 'headers',
  ) {
    super(reachedHeaders ? '模型流超时' : '模型请求超时', 'timeout', undefined, {
      id: reachedHeaders ? 'providerStreamTimeout' : 'providerRequestTimeout',
    });
  }
}
export class ProviderWholeBookDeadline extends ProviderDeadlineError {
  constructor(
    reachedHeaders: boolean,
    readonly successfulSse: boolean,
  ) {
    super('total', reachedHeaders);
  }
}
export class ProviderConnectionRetryDeadline extends ProviderDeadlineError {
  constructor(reachedHeaders: boolean) {
    super('total', reachedHeaders);
  }
}

export async function waitForEmptyStreamReplay(absoluteDeadline: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const remaining = absoluteDeadline - performance.now();
  if (remaining <= 0) throw new ProviderDeadlineError('total', true);
  const deadline = AbortSignal.timeout(Math.ceil(remaining));
  const delay = connectionBackoffs[0] * (0.75 + Math.random() * 0.5);
  try {
    await wait(delay, undefined, { signal: AbortSignal.any([signal, deadline]) });
  } catch (error) {
    signal.throwIfAborted();
    if (!deadline.aborted) throw error;
    throw new ProviderDeadlineError('total', true);
  }
  signal.throwIfAborted();
  if (performance.now() >= absoluteDeadline) throw new ProviderDeadlineError('total', true);
}

type PayloadProgress = { text?: string; reasoning: boolean; args: number };
const maxPayloadCount = 65_535;
const minReasoningDeltasWithProse = 128;
const maxIncompleteProseChars = 32;

/** One host timer tracks the earlier of the current phase and the absolute deadline. */
class StreamProgress {
  private readonly controller = new AbortController();
  private phase: DeadlinePhase = 'headers';
  private deadline = Infinity;
  private timer?: ReturnType<typeof setTimeout>;
  private headersMs?: number;
  private firstEventMs?: number;
  private firstPayloadMs?: number;
  private lastPayloadMs?: number;
  private payloadEvents = 0;
  private textDeltas = 0;
  private textChars?: number;
  private reasoningDeltas = 0;
  private argumentDeltas = 0;

  constructor(
    private readonly policy: StreamDeadlines | undefined,
    private readonly started: number,
    private readonly totalDeadline: number,
    countText = false,
  ) {
    if (countText) this.textChars = 0;
    if (policy) this.schedule('headers', started + policy.headersMs);
  }
  get signal() {
    return this.controller.signal;
  }
  private schedule(phase: DeadlinePhase, phaseDeadline: number) {
    this.stop();
    this.phase = this.totalDeadline <= phaseDeadline ? 'total' : phase;
    this.deadline = Math.min(phaseDeadline, this.totalDeadline);
    this.arm();
  }
  private arm() {
    this.timer = setTimeout(
      () => {
        this.expire();
        if (!this.signal.aborted) this.arm();
      },
      Math.max(1, Math.ceil(this.deadline - performance.now())),
    );
  }
  private expire() {
    if (performance.now() >= this.deadline && !this.signal.aborted)
      this.controller.abort(new ProviderDeadlineError(this.phase, this.headersMs !== undefined));
  }
  check() {
    this.expire();
    this.signal.throwIfAborted();
  }
  headers() {
    this.check();
    const now = performance.now();
    this.headersMs = now - this.started;
    if (this.policy) this.schedule('first_payload', now + this.policy.firstPayloadMs);
  }
  firstEvent() {
    this.check();
    this.firstEventMs = elapsed(this.started);
  }
  observe(payload: PayloadProgress | undefined) {
    this.check();
    if (!payload || (!payload.text && !payload.reasoning && !payload.args)) return;
    const now = performance.now();
    this.firstPayloadMs ??= now - this.started;
    this.lastPayloadMs = now - this.started;
    this.payloadEvents = Math.min(maxPayloadCount, this.payloadEvents + 1);
    this.textDeltas = Math.min(maxPayloadCount, this.textDeltas + Number(!!payload.text));
    if (this.textChars !== undefined && this.textChars < maxPayloadCount && payload.text)
      this.textChars = Math.min(
        maxPayloadCount,
        this.textChars + payload.text.replace(/\s/gu, '').length,
      );
    this.reasoningDeltas = Math.min(maxPayloadCount, this.reasoningDeltas + Number(payload.reasoning));
    this.argumentDeltas = Math.min(maxPayloadCount, this.argumentDeltas + payload.args);
    if (this.policy) this.schedule('idle', now + this.policy.idleMs);
  }
  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  get metrics() {
    return {
      ...(this.headersMs !== undefined && { headersMs: this.headersMs }),
      ...(this.firstEventMs !== undefined && { firstEventMs: this.firstEventMs }),
      ...(this.firstPayloadMs !== undefined && { firstPayloadMs: this.firstPayloadMs }),
      ...(this.lastPayloadMs !== undefined && { lastPayloadMs: this.lastPayloadMs }),
      payloadEvents: this.payloadEvents,
      textDeltas: this.textDeltas,
      ...(this.textChars !== undefined && { textChars: this.textChars }),
      reasoningDeltas: this.reasoningDeltas,
      argumentDeltas: this.argumentDeltas,
    };
  }
}

const error = (message: string, feedback: FeedbackMessage, detail?: ProviderError['detail']) =>
  new ProviderError(message, 'protocol', detail, feedback);
function reply(text: string, calls: ToolCall[], native?: unknown): AssistantTurn {
  return { role: 'assistant', text, calls, native };
}
function failStatus(status: number) {
  if (status === 401 || status === 403)
    return new ProviderError(`HTTP ${status}：鉴权失败，请核对 API Key 与访问权限`, 'auth', undefined, {
      id: 'providerHttpAuth',
      params: { status },
    });
  return error(
    `HTTP ${status}：接口未接受请求，请核对地址、模型 ID 与协议`,
    { id: 'providerHttpFailed', params: { status } },
    'http_error',
  );
}
function providerContextLimit(value: unknown) {
  if (!value || typeof value !== 'object') return;
  const { code, type } = value as { code?: unknown; type?: unknown };
  if (
    code === 'context_length_exceeded' ||
    code === 'context_window_exceeded' ||
    type === 'context_length_exceeded' ||
    type === 'context_window_exceeded'
  )
    return new ProviderTerminalError(
      '模型报告请求超出输入上下文上限',
      'context_limit',
      { id: 'runContextOverflow' },
      'provider_context_limit',
    );
}
async function failedResponse(response: Response, officialZhipuChat: boolean) {
  const contextStatus = response.status === 400 || response.status === 413;
  const balanceStatus = officialZhipuChat && response.status === 429;
  if (
    !response.body ||
    (!contextStatus && !balanceStatus) ||
    !response.headers.get('content-type')?.toLowerCase().includes('application/json')
  ) {
    await response.body?.cancel().catch(() => {});
    return failStatus(response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        const payload = JSON.parse(body + decoder.decode());
        const upstream = payload?.error;
        // The official API documents 1113 as account arrears, distinct from throttling on 429.
        if (balanceStatus && (upstream?.code === '1113' || upstream?.code === 1113))
          return error(
            '智谱账户余额不足，请充值后重试',
            { id: 'providerQuotaExhausted' },
            'quota_exhausted',
          );
        return (
          (contextStatus ? providerContextLimit(upstream) : undefined) ?? failStatus(response.status)
        );
      }
      size += value.byteLength;
      if (size > 8192) break;
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    // A bad error envelope still has its original HTTP classification.
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return failStatus(response.status);
}
function rejectCalls(
  calls: readonly Pick<ToolCall, 'name'>[],
  request: ModelRequest,
  report: ReportDiagnostic,
  reason: string,
  individualReasons?: ReadonlyMap<number, string>,
) {
  // An oversized invalid batch must not flood the message pipe before the writer can bound its queue.
  if (calls.length > 32)
    report('tool.batch_rejected', { count: calls.length, omitted: calls.length - 32, reason });
  for (const [index, call] of calls.slice(0, 32).entries()) {
    const trace = diagnosticScope(report, {
      callId: randomUUID(),
      tool: request.tools.some((t) => t.name === call.name) ? call.name : 'unknown',
    });
    trace('tool.requested');
    trace('tool.rejected', { reason: individualReasons?.get(index) ?? reason });
  }
}
function rejectObservedCalls(
  cause: unknown,
  calls: readonly Pick<ToolCall, 'name'>[],
  request: ModelRequest,
  report: ReportDiagnostic,
): never {
  const reason = classified(cause, request.signal);
  rejectCalls(
    calls,
    request,
    report,
    reason !== 'unknown'
      ? reason
      : cause instanceof ModelStreamReadError
        ? 'incomplete_stream'
        : 'malformed_stream',
  );
  throw cause;
}
function assertCalls(calls: ToolCall[], request: ModelRequest, report: ReportDiagnostic) {
  if (
    calls.some(
      (call) =>
        !call.id ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(call.name) ||
        typeof call.args !== 'string' ||
        call.args.length > 300_000,
    )
  ) {
    rejectCalls(calls, request, report, 'invalid_call');
    throw error(
      '模型返回了无效或不完整的工具调用',
      { id: 'providerInvalidToolCall' },
      'malformed_stream',
    );
  }
}
function legacySettings(profile: ModelProfile, effort: Effort) {
  const name = profile.model.toLowerCase();
  if (profile.protocol === 'chat' && /^deepseek-v4-(flash|pro)$/.test(name) && effort === 'high')
    return { used: effort, fields: { thinking: { type: 'enabled' }, reasoning_effort: 'high' } };
  if (profile.protocol === 'messages' && /^claude-(opus-4-[678]|sonnet-4-6)(?:-|$)/.test(name))
    return { used: effort, fields: { thinking: { type: 'adaptive' }, output_config: { effort } } };
  if (
    (profile.protocol === 'chat' || profile.protocol === 'responses') &&
    /^(gpt-5(?:$|[.\-])|o[134](?:$|-))/.test(name) &&
    !/chat-latest|pro|nano/.test(name)
  )
    return {
      used: effort,
      fields:
        profile.protocol === 'responses'
          ? { reasoning: { effort }, include: ['reasoning.encrypted_content'] }
          : { reasoning_effort: effort },
    };
  return { used: 'default' as const, fields: {} };
}

function toolDefinitions(tools: ToolSpec[], protocol: keyof typeof operation) {
  return tools.map(({ name, description, schema }) =>
    protocol === 'messages'
      ? { name, description, input_schema: schema }
      : protocol === 'responses'
        ? { type: 'function', name, description, parameters: schema, strict: false }
        : { type: 'function', function: { name, description, parameters: schema } },
  );
}
type ChatContinuation = { reasoning?: string; toolSignatures: Record<string, string> };
type ChatToolCall = ToolCall & { signature?: string };
type ChatReasoningField = 'reasoning_content' | 'reasoning';

function chatBody(
  request: ModelRequest,
  profile: ModelProfile,
  maxTokens: number,
  reasoningField: ChatReasoningField,
) {
  const messages: unknown[] = [{ role: 'system', content: request.system }];
  for (const turn of request.history) {
    if (turn.role === 'user') messages.push({ role: 'user', content: turn.text });
    if (turn.role === 'assistant') {
      const native = turn.native as string | ChatContinuation | undefined;
      const reasoning = typeof native === 'string' ? native : native?.reasoning;
      const signatures = typeof native === 'string' ? undefined : native?.toolSignatures;
      messages.push({
        role: 'assistant',
        content: turn.text || (turn.calls.length ? null : ''),
        ...(turn.calls.length
          ? {
              tool_calls: turn.calls.map(({ id, name, args }) => {
                const signature = signatures?.[id];
                return {
                  id,
                  type: 'function',
                  function: { name, arguments: args },
                  ...(typeof signature === 'string' && {
                    extra_content: { google: { thought_signature: signature } },
                  }),
                };
              }),
            }
          : {}),
        ...(reasoning !== undefined && { [reasoningField]: reasoning }),
      });
    }
    if (turn.role === 'tool')
      messages.push({
        role: 'tool',
        tool_call_id: turn.id,
        content: JSON.stringify(wireToolResult(turn.result)),
      });
  }
  const tokenField =
    /^(o[134](?:-|$)|gpt-5)/.test(profile.model) ||
    (profile.providerId === 'openai' &&
      profile.baseUrl === 'https://api.openai.com/v1' &&
      /^gpt-6(?:[.-]|$)/u.test(profile.model))
      ? 'max_completion_tokens'
      : 'max_tokens';
  return { messages, [tokenField]: maxTokens };
}
function responsesBody(request: ModelRequest, maxTokens: number) {
  const input: unknown[] = [];
  for (const turn of request.history) {
    if (turn.role === 'user') input.push({ role: 'user', content: turn.text });
    if (turn.role === 'tool')
      input.push({
        type: 'function_call_output',
        call_id: turn.id,
        output: JSON.stringify(wireToolResult(turn.result)),
      });
    if (turn.role === 'assistant') {
      if (Array.isArray(turn.native)) input.push(...turn.native);
      else {
        if (turn.text) input.push({ role: 'assistant', content: turn.text });
        for (const call of turn.calls)
          input.push({ type: 'function_call', call_id: call.id, name: call.name, arguments: call.args });
      }
    }
  }
  return {
    input,
    instructions: request.system,
    store: false,
    max_output_tokens: maxTokens,
  };
}
function messagesBody(request: ModelRequest, maxTokens: number) {
  type Row = { role: 'user' | 'assistant'; content: Array<Record<string, unknown>> };
  const messages: Row[] = [];
  const add = (role: Row['role'], ...content: Row['content']) => {
    if (messages.at(-1)?.role === role) messages.at(-1)!.content.push(...content);
    else messages.push({ role, content });
  };
  for (const turn of request.history) {
    if (turn.role === 'user') add('user', { type: 'text', text: turn.text });
    if (turn.role === 'tool')
      add('user', {
        type: 'tool_result',
        tool_use_id: turn.id,
        content: JSON.stringify(wireToolResult(turn.result)),
        is_error: !turn.result.ok,
      });
    if (turn.role === 'assistant') {
      if (Array.isArray(turn.native)) add('assistant', ...turn.native);
      else if (turn.text) add('assistant', { type: 'text', text: turn.text });
    }
  }
  return { messages, system: request.system, max_tokens: maxTokens };
}
type Payload = { label: string; value: any };
type GenaiStreamObservation = {
  streamEnd?: 'eof' | 'done' | 'read_error';
  genaiTerminal: 'missing' | 'stop' | 'output_limit' | 'rejected';
  genaiOutput: ReturnType<typeof genaiOutputProgress>;
};
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
function payloadProgress(
  protocol: ModelProfile['protocol'],
  { label, value }: Payload,
): PayloadProgress | undefined {
  if (protocol === 'genai') {
    const parts = genaiParts(genaiCandidate(value)).map(genaiObject);
    return {
      text: parts
        .flatMap((part) => (part?.thought !== true && nonempty(part?.text) ? [part.text] : []))
        .join(''),
      reasoning: parts.some((part) => part?.thought === true && nonempty(part.text)),
      args: parts.filter((part) => genaiObject(part?.functionCall)).length,
    };
  }
  if (protocol === 'chat') {
    const choices = Array.isArray(value.choices) ? value.choices : [];
    const delta = choices.find((choice: any) => choice && (choice.index ?? 0) === 0)?.delta;
    if (!delta) return;
    return {
      text: nonempty(delta.content) ? delta.content : undefined,
      reasoning: nonempty(delta.reasoning) || nonempty(delta.reasoning_content),
      args: Array.isArray(delta.tool_calls)
        ? delta.tool_calls.filter((call: any) => nonempty(call?.function?.arguments)).length
        : 0,
    };
  }
  if (protocol === 'messages' && label === 'content_block_delta') {
    const delta = value.delta;
    return {
      text: delta?.type === 'text_delta' && nonempty(delta.text) ? delta.text : undefined,
      reasoning: delta?.type === 'thinking_delta' && nonempty(delta.thinking),
      args: Number(delta?.type === 'input_json_delta' && nonempty(delta.partial_json)),
    };
  }
  if (protocol === 'messages' && label === 'content_block_start') {
    const block = value.content_block;
    const input = block?.input;
    return {
      text: block?.type === 'text' && nonempty(block.text) ? block.text : undefined,
      reasoning: block?.type === 'thinking' && nonempty(block.thinking),
      args: Number(
        block?.type === 'tool_use' &&
          !!input &&
          typeof input === 'object' &&
          Object.keys(input).length > 0,
      ),
    };
  }
  if (protocol === 'responses' && nonempty(value.delta))
    return {
      text: label === 'response.output_text.delta' ? value.delta : undefined,
      reasoning:
        label === 'response.reasoning_text.delta' || label === 'response.reasoning_summary_text.delta',
      args: Number(label === 'response.function_call_arguments.delta'),
    };
}
async function* stream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  first: () => void,
  observe?: (payload: Payload) => void,
  genai?: GenaiStreamObservation,
): AsyncGenerator<Payload> {
  let observed = false;
  for await (const frame of sse(body, signal, (end) => {
    if (genai) genai.streamEnd = end;
  })) {
    if (!observed) {
      observed = true;
      first();
    }
    if (genai?.genaiOutput === 'none' && frame.type && frame.type !== 'message')
      genai.genaiOutput = 'unknown';
    if (frame.data.trim() === '[DONE]' && !(genai && frame.type === 'error')) {
      if (genai) genai.streamEnd = 'done';
      break;
    }
    let value: any;
    try {
      value = JSON.parse(frame.data);
    } catch {
      if (genai?.genaiOutput === 'none') genai.genaiOutput = 'unknown';
      throw error('模型返回无法解析的流式数据', { id: 'providerStreamUnparseable' }, 'malformed_stream');
    }
    if (value?.error || value?.type === 'error' || frame.type === 'error') {
      if (genai) genai.genaiTerminal = 'rejected';
      throw (
        providerContextLimit(value?.error ?? value) ??
        error('模型在流式响应中报告错误', { id: 'providerStreamError' }, 'provider_error')
      );
    }
    if (!value || typeof value !== 'object') {
      if (genai?.genaiOutput === 'none') genai.genaiOutput = 'unknown';
      throw error('模型返回无效流式事件', { id: 'providerStreamEventInvalid' }, 'malformed_stream');
    }
    const payload = { label: value.type ?? frame.type, value };
    observe?.(payload);
    yield payload;
  }
}
async function parseGenai(
  events: AsyncIterable<Payload>,
  onText: (text: string) => void,
  request: ModelRequest,
  report: ReportDiagnostic,
  observation: GenaiStreamObservation,
  absoluteDeadline: number,
): Promise<AssistantTurn> {
  const native: GenaiContinuation = { kind: 'genai', parts: [] };
  const calls: ToolCall[] = [];
  let text = '';
  const rejected = () => {
    observation.genaiTerminal = 'rejected';
    return error('模型在流式响应中报告错误', { id: 'providerStreamError' }, 'provider_error');
  };
  for await (const { value } of events) {
    const candidate = genaiCandidate(value);
    const output = genaiOutputProgress(value, candidate);
    if (output === 'started' || (output === 'unknown' && observation.genaiOutput === 'none'))
      observation.genaiOutput = output;
    const blocked = genaiObject(value.promptFeedback)?.blockReason;
    if (nonempty(blocked) && blocked !== 'BLOCK_REASON_UNSPECIFIED') throw rejected();
    const finish = candidate?.finishReason;
    if (finish === 'MAX_TOKENS') {
      observation.genaiTerminal = 'output_limit';
      throw new ProviderOutputLimit('genai_max_tokens');
    }
    if (finish === 'STOP') observation.genaiTerminal = 'stop';
    else if (nonempty(finish) && finish !== 'FINISH_REASON_UNSPECIFIED') throw rejected();
    for (const item of genaiParts(candidate)) {
      const part = genaiObject(item);
      if (!part)
        throw error('模型返回无效流式事件', { id: 'providerStreamEventInvalid' }, 'malformed_stream');
      // Keep the actual part boundary, including signature-only or thought parts.
      native.parts.push(part);
      if (part.thought !== true && nonempty(part.text)) {
        text += part.text;
        onText(part.text);
      }
      if (part.functionCall === undefined) continue;
      const call = genaiObject(part.functionCall);
      // Argument streaming is opt-in. Requests use whole JSON objects in functionCall parts.
      const args = call?.args === undefined ? {} : genaiObject(call.args);
      if (
        !call ||
        typeof call.name !== 'string' ||
        !args ||
        (call.id !== undefined && typeof call.id !== 'string') ||
        call.willContinue === true ||
        call.partialArgs !== undefined
      )
        throw error(
          '模型返回了无效或不完整的工具调用',
          { id: 'providerInvalidToolCall' },
          'malformed_stream',
        );
      calls.push({ id: randomUUID(), name: call.name, args: JSON.stringify(args) });
    }
  }
  if (observation.genaiTerminal !== 'stop') {
    if (
      observation.genaiTerminal === 'missing' &&
      observation.genaiOutput === 'none' &&
      (observation.streamEnd === 'eof' || observation.streamEnd === 'done')
    )
      throw new EmptyGenaiStreamError(absoluteDeadline);
    throw error('模型响应未正常结束', { id: 'providerStreamInterrupted' }, 'incomplete_stream');
  }
  assertCalls(calls, request, report);
  return reply(text, calls, native);
}
async function parseChat(
  events: AsyncIterable<Payload>,
  textOut: (delta: string) => void,
  request: ModelRequest,
  report: ReportDiagnostic,
  reasoningField: ChatReasoningField,
) {
  let text = '',
    reasoning = '',
    stop = '';
  const calls = new Map<number, ChatToolCall>();
  try {
    for await (const { value } of events) {
      const choice = value.choices?.find((c: any) => (c.index ?? 0) === 0);
      if (!choice) continue;
      const delta = choice.delta ?? {};
      if (typeof delta.content === 'string' && delta.content) {
        text += delta.content;
        textOut(delta.content);
      }
      const deltaReasoning = delta[reasoningField] ?? delta.reasoning_content;
      if (typeof deltaReasoning === 'string') reasoning += deltaReasoning;
      for (const call of delta.tool_calls ?? []) {
        if (!Number.isInteger(call.index) || call.index < 0 || call.index >= 32)
          throw error('工具调用索引无效', { id: 'providerToolIndexInvalid' });
        const current: ChatToolCall = calls.get(call.index) ?? { id: '', name: '', args: '' };
        if (call.id) current.id = call.id;
        if (call.function?.name) current.name += call.function.name;
        if (call.function?.arguments) current.args += call.function.arguments;
        const signature = call.extra_content?.google?.thought_signature;
        if (typeof signature === 'string' && signature) current.signature = signature;
        calls.set(call.index, current);
      }
      if (typeof choice.finish_reason === 'string') stop = choice.finish_reason;
      if (stop === 'length') throw new ProviderOutputLimit('chat_length');
    }
  } catch (cause) {
    rejectObservedCalls(cause, [...calls.values()], request, report);
  }
  const ordered = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
  if (!['stop', 'tool_calls'].includes(stop)) {
    rejectCalls(ordered, request, report, 'incomplete_stream');
    throw error('流式回复中断或未正常结束', { id: 'providerStreamInterrupted' }, 'incomplete_stream');
  }
  if (stop === 'tool_calls' && !ordered.length)
    throw error('模型未传回工具调用', { id: 'providerToolCallsMissing' }, 'incomplete_stream');
  assertCalls(ordered, request, report);
  const signatures = ordered.flatMap(({ id, signature }) =>
    signature ? [[id, signature] as const] : [],
  );
  const native: ChatContinuation | string | undefined = signatures.length
    ? { reasoning: reasoning || undefined, toolSignatures: Object.fromEntries(signatures) }
    : reasoning || undefined;
  return reply(
    text,
    ordered.map(({ id, name, args }) => ({ id, name, args })),
    native,
  );
}
async function parseResponses(
  events: AsyncIterable<Payload>,
  textOut: (delta: string) => void,
  request: ModelRequest,
  report: ReportDiagnostic,
) {
  let text = '',
    ended = false;
  let output: any[] = [];
  const interim = new Map<number, any>();
  try {
    for await (const { label, value } of events) {
      if (label === 'response.output_text.delta' && typeof value.delta === 'string') {
        text += value.delta;
        textOut(value.delta);
      }
      if (label === 'response.output_item.done' && value.item)
        interim.set(value.output_index, value.item);
      if (label === 'response.incomplete') {
        if (value.response?.incomplete_details?.reason === 'max_output_tokens')
          throw new ProviderOutputLimit('responses_max_output_tokens');
        throw new ProviderTerminalError(
          'Responses 报告输出未完成',
          'provider_error',
          { id: 'responsesOutputIncomplete' },
          'responses_incomplete',
        );
      }
      if (label === 'response.failed')
        throw (
          providerContextLimit(value.response?.error) ??
          new ProviderTerminalError(
            'Responses 报告请求失败',
            'provider_error',
            { id: 'responsesOutputIncomplete' },
            'responses_failed',
          )
        );
      if (label === 'response.cancelled')
        throw new ProviderTerminalError(
          'Responses 报告请求已取消',
          'cancelled',
          { id: 'responsesOutputIncomplete' },
          'responses_cancelled',
        );
      if (label === 'response.completed') {
        ended = true;
        output = Array.isArray(value.response?.output)
          ? value.response.output
          : [...interim].sort(([a], [b]) => a - b).map(([, item]) => item);
        break;
      }
    }
    if (!ended)
      throw error('Responses 流缺少完成事件', { id: 'responsesCompletionMissing' }, 'incomplete_stream');
  } catch (cause) {
    const completedCalls = [...interim.values()].filter((item) => item?.type === 'function_call');
    rejectObservedCalls(cause, completedCalls, request, report);
  }
  const calls = output
    .filter((item) => item?.type === 'function_call')
    .map((item) => ({ id: item.call_id, name: item.name, args: item.arguments }));
  assertCalls(calls, request, report);
  if (!text) {
    text = output
      .flatMap((item) =>
        item?.type === 'message' && Array.isArray(item.content)
          ? item.content.filter((c: any) => c.type === 'output_text').map((c: any) => c.text)
          : [],
      )
      .join('');
    if (text) textOut(text);
  }
  return reply(
    text,
    calls,
    output.filter((item) => ['function_call', 'message', 'reasoning'].includes(item?.type)),
  );
}
async function parseMessages(
  events: AsyncIterable<Payload>,
  textOut: (delta: string) => void,
  request: ModelRequest,
  report: ReportDiagnostic,
) {
  const blocks = new Map<number, any>();
  const json = new Map<number, { text: string; fragments: number }>();
  let finish = '',
    closed = false;
  const completedToolBlocks = new Set<number>();
  try {
    for await (const { label, value } of events) {
      if (label === 'content_block_start') {
        blocks.set(value.index, value.content_block);
        if (value.content_block?.type === 'text' && value.content_block.text)
          textOut(value.content_block.text);
      }
      if (label === 'content_block_delta') {
        const block = blocks.get(value.index);
        if (!block) throw error('Messages 内容块顺序无效', { id: 'messagesBlockOrderInvalid' });
        const datum = value.delta ?? {};
        if (datum.type === 'text_delta' && typeof datum.text === 'string') {
          block.text = (block.text ?? '') + datum.text;
          textOut(datum.text);
        }
        if (datum.type === 'input_json_delta' && typeof datum.partial_json === 'string') {
          const input = json.get(value.index) ?? { text: '', fragments: 0 };
          input.text += datum.partial_json;
          input.fragments++;
          json.set(value.index, input);
        }
        if (datum.type === 'thinking_delta')
          block.thinking = (block.thinking ?? '') + (datum.thinking ?? '');
        if (datum.type === 'signature_delta')
          block.signature = (block.signature ?? '') + (datum.signature ?? '');
      }
      if (label === 'content_block_stop' && blocks.get(value.index)?.type === 'tool_use')
        completedToolBlocks.add(value.index);
      if (label === 'message_delta' && value.delta?.stop_reason) finish = value.delta.stop_reason;
      if (label === 'message_stop') {
        closed = true;
        break;
      }
    }
    if (closed && finish === 'max_tokens') throw new MessagesOutputLimit();
    if (!closed || !['end_turn', 'tool_use', 'stop_sequence'].includes(finish))
      throw error(
        'Messages 输出中断或缺少有效的结束状态',
        { id: 'messagesOutputIncomplete' },
        'incomplete_stream',
      );
  } catch (cause) {
    const completedCalls = [...completedToolBlocks]
      .map((index) => blocks.get(index))
      .filter((block) => block?.type === 'tool_use');
    rejectObservedCalls(cause, completedCalls, request, report);
  }
  const ordered = [...blocks].sort(([a], [b]) => a - b);
  const calls: ToolCall[] = [];
  const invalid = new Map<number, string>();
  const invalidBlocks: { index: number; fragmentCount: number; bytes: number }[] = [];
  for (const [index, block] of ordered)
    if (block.type === 'tool_use') {
      const fragments = json.get(index);
      const args = fragments?.text ?? JSON.stringify(block.input ?? {});
      try {
        block.input = JSON.parse(args);
      } catch {
        invalid.set(calls.length, 'invalid_json');
        if (invalidBlocks.length < 16)
          invalidBlocks.push({
            index,
            fragmentCount: fragments?.fragments ?? 0,
            bytes: Buffer.byteLength(args),
          });
      }
      calls.push({ id: block.id, name: block.name, args });
    }
  if (invalid.size) {
    // A malformed block rejects the entire turn, including its otherwise parseable candidates.
    rejectCalls(calls, request, report, 'batch_invalid', invalid);
    report('model.messages_arguments_invalid', {
      messageClosed: closed,
      stopType: finish,
      reason: 'invalid_json',
      count: calls.length,
      invalidCount: invalid.size,
      omitted: invalid.size - invalidBlocks.length,
    });
    for (const { index, fragmentCount, bytes } of invalidBlocks)
      report('model.messages_argument_block', {
        blockIndex: index,
        fragmentCount,
        bytes,
        reason: 'invalid_json',
      });
    throw new MalformedMessagesArguments();
  }
  assertCalls(calls, request, report);
  const native = ordered
    .map(([, block]) => block)
    .filter((block) => ['text', 'tool_use', 'thinking', 'redacted_thinking'].includes(block.type));
  return reply(
    native
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join(''),
    calls,
    native,
  );
}
export function createProvider(
  profile: ModelProfile,
  key: string | undefined,
  selection?: ThinkingOptionId,
  timeoutMs?: number,
  streamDeadlines?: StreamDeadlines,
): ModelProvider {
  if (usesLegacyThinking(profile) && selection !== 'default') {
    const effort = legacyThinkingOptions.find((option) => option === selection) ?? 'high';
    return createUtilityProvider(profile, key, effort, timeoutMs, streamDeadlines);
  }
  const thinking =
    mapThinking(profile, selection) ??
    (selection === 'default'
      ? { option: selection, fields: {}, source: 'generic-fallback' as const }
      : undefined);
  if (!thinking)
    throw new DiagnosticFailure('invalid_options', '所选模型不支持此思考选项', {
      feedback: { id: 'runOptionsInvalid' },
    });
  // Keep the existing writing budget class separate from the native effort on the wire.
  const budgetEffort = legacyThinkingOptions.find((option) => option === thinking.option) ?? 'high';
  const effort = legacySettings(profile, budgetEffort).used;
  return makeProvider(
    profile,
    key,
    { used: effort, fields: thinking.fields },
    timeoutMs,
    streamDeadlines,
    thinking,
  );
}

/** Internal to an isolated pilot; never sourced from model or session settings. */
export interface ChapterDeadlineTrial {
  policy: 'baseline' | 'headers' | 'first_payload';
  send?(
    url: string,
    init: RequestInit,
    spanId: string,
    policy?: Readonly<StreamDeadlines>,
  ): Promise<Response>;
  onUsage?(spanId: string, totalTokens: number): void;
}

/** The novelist's Session freezes an enabled-only mapping; utilities keep their own policy. */
export function createHarnessProvider(
  profile: ModelProfile,
  key: string | undefined,
  selection: ThinkingOptionId,
  trial?: ChapterDeadlineTrial,
): ModelProvider {
  const legacy =
    usesLegacyThinking(profile) &&
    legacyEffortCompatible(profile) &&
    (selection === 'default' ? 'high' : legacyThinkingOptions.find((option) => option === selection));
  const thinking = legacy
    ? {
        option: legacy,
        fields: legacySettings(profile, legacy).fields,
        source: 'provider-fallback' as const,
      }
    : mapHarnessThinking(profile, selection);
  if (!thinking)
    throw new DiagnosticFailure('invalid_options', '所选模型不支持此思考选项', {
      feedback: { id: 'runOptionsInvalid' },
    });
  const budgetEffort = legacyThinkingOptions.find((option) => option === thinking.option) ?? 'high';
  const effort = legacySettings(profile, budgetEffort).used;
  return makeProvider(
    profile,
    key,
    { used: effort, fields: thinking.fields },
    undefined,
    undefined,
    thinking,
    trial,
  );
}

/** Preserve the separate reasoning policy for probes, editor completion and book dreams. */
export function createUtilityProvider(
  profile: ModelProfile,
  key: string | undefined,
  effort: Effort,
  timeoutMs?: number,
  streamDeadlines?: StreamDeadlines,
): ModelProvider {
  return makeProvider(profile, key, legacySettings(profile, effort), timeoutMs, streamDeadlines);
}

function makeProvider(
  profile: ModelProfile,
  key: string | undefined,
  configuration: { used: Effort | 'default'; fields: Record<string, unknown> },
  timeoutMs: number | undefined,
  streamDeadlines: StreamDeadlines | undefined,
  thinking?: NonNullable<ReturnType<typeof mapThinking>>,
  trial?: ChapterDeadlineTrial,
): ModelProvider {
  // Both pilots use the original 30s header baseline, not the current production policy.
  const chapterDeadlines = trial
    ? {
        headersMs: trial.policy === 'headers' ? 60_000 : 30_000,
        firstPayloadMs: trial.policy === 'first_payload' ? 120_000 : 60_000,
        idleMs: 60_000,
        totalMs: 300_000,
      }
    : defaultChapterDraftDeadlines;
  const capabilities = savedCapabilities(profile);
  const officialZhipuChat = isOfficialZhipuChat(profile);
  const chapterRetrySupported = officialZhipuChat && /^glm-5\.3(?:-flash)?$/iu.test(profile.model);
  const legacyLow = thinking ? undefined : legacySettings(profile, 'low');
  const explicitDeadlines =
    streamDeadlines ??
    (timeoutMs !== undefined
      ? { headersMs: timeoutMs, firstPayloadMs: timeoutMs, idleMs: timeoutMs, totalMs: timeoutMs }
      : undefined);
  const messages = profile.protocol === 'messages';
  const { baseUrl: endpoint, auth } = resolveModelRoute(profile);
  const officialOpenAIResponses =
    profile.protocol === 'responses' && profile.baseUrl === 'https://api.openai.com/v1';
  const chatReasoningField = profile.providerId === 'ollama' ? 'reasoning' : 'reasoning_content';
  // This is protocol compatibility, not derived from the advertised token limits.
  const deepSeekMessages =
    profile.protocol === 'messages' &&
    isOfficialDeepSeek(profile) &&
    /^deepseek-(?:flash|v4-(?:flash|pro))$/i.test(profile.model);
  // Keep the previous number of eligible minimum-unit retries, without mutating effort.
  let chapterRetryReported = false;
  let legacyDirectToolHistory = false;
  const provider: ModelProvider = {
    effort: configuration.used,
    ...(thinking && { thinkingOption: thinking.option }),
    capabilities,
    textHistoryInPrompt: profile.protocol === 'chat' && /^deepseek-v4-/i.test(profile.model),
    async turn(request) {
      const originalSpanId = request.spanId ?? randomUUID();
      const budget = request.dispatchBudget;
      const profileReport = diagnosticScope(safeReporter(request.diagnostic ?? noDiagnostic), {
        profileRef: profile.id,
      });
      let spanId = originalSpanId;
      let connectionAttempt = 1;
      let report = diagnosticScope(profileReport, { spanId });
      const connectionFields = () =>
        budget ? { connectionOriginSpanId: originalSpanId, connectionAttempt } : {};
      let started = performance.now();
      const timedChapterProse = request.chapterDraftStream && !request.tools.length;
      const legacyCompact =
        !thinking &&
        (request.budgetPurpose === 'scope-verification' ||
          (request.chapterReadback && request.budgetPurpose === 'readback') ||
          (request.controlRecovery &&
            (request.budgetPurpose === 'control-recovery' ||
              request.budgetPurpose === 'scoped-recovery')));
      const requestSettings = legacyCompact && legacyLow?.used === 'low' ? legacyLow : configuration;
      const legacyDirect =
        !thinking &&
        deepSeekMessages &&
        ((request.directProse && !request.tools.length) ||
          (request.directToolResult && request.tools.length === 1) ||
          (request.mainAgentTurn && (request.compactRecovery || legacyDirectToolHistory)));
      const startedFields = {
        protocol: profile.protocol,
        effort: thinking?.option ?? requestSettings.used,
        thinkingOption: thinking?.option,
        messageCount: request.history.length,
        toolCount: request.tools.length,
      };
      report('model.started', { ...startedFields, ...connectionFields() });
      let httpStatus: number | undefined;
      let successfulSse = false;
      let genaiStream: GenaiStreamObservation | undefined;
      let progress: StreamProgress | undefined;
      let failureStage: 'before_dispatch' | 'before_headers' | 'http' | 'before_payload' | 'stream' =
        'before_dispatch';
      let failureReported = false;
      const finishFailure = (cause: unknown) => {
        const reason = classified(cause, request.signal);
        const metrics = progress?.metrics;
        if (
          !chapterRetryReported &&
          chapterRetrySupported &&
          timedChapterProse &&
          request.budgetPurpose === 'long-writing' &&
          cause instanceof ProviderOutputLimit &&
          reason === 'output_limit' &&
          metrics &&
          metrics.reasoningDeltas > 0 &&
          (metrics.textDeltas === 0 ||
            (metrics.reasoningDeltas >= minReasoningDeltasWithProse &&
              metrics.textChars !== undefined &&
              metrics.textChars <= maxIncompleteProseChars))
        ) {
          chapterRetryReported = true;
          cause.retryMinimumProse = true;
        }
        report('model.finished', {
          ...connectionFields(),
          outcome: reason === 'cancelled' || reason === 'timeout' ? reason : 'failed',
          reason,
          protocol: profile.protocol,
          ...(cause instanceof ProviderOutputLimit &&
            reason === 'output_limit' && {
              providerStop: 'output_limit',
            }),
          ...(cause instanceof ProviderTerminalError && { stopSource: cause.stopSource }),
          ...(cause instanceof ProviderDeadlineError &&
            reason === 'timeout' && { timeoutPhase: cause.timeoutPhase }),
          ...(cause instanceof ProviderConnectionError && {
            connectionFailure: cause.connectionFailure,
          }),
          failureStage:
            cause instanceof ProviderConnectionError && cause.connectionFailure === 'dispatch_callback'
              ? 'dispatch_callback'
              : failureStage,
          elapsedMs: elapsed(started),
          httpStatus,
          ...(request.mainAgentTurn && { successfulSse }),
          ...metrics,
          ...genaiStream,
        });
        failureReported = true;
      };
      try {
        const { purpose, capabilities, maxTokens, inputTokens } = planModelBudget(
          provider,
          request.budgetPurpose,
          request.outputTarget,
        );
        const estimatedInput = inputEstimate(request.system, request.history, request.tools);
        request.signal.throwIfAborted();
        if (maxTokens < 1 || estimatedInput > inputTokens) throw contextOverflow();
        const turnTimeout =
          timeoutMs ??
          (deepSeekMessages && purpose === 'long-writing' && maxTokens > 8_192
            ? 180_000
            : defaultRequestTimeoutMs);
        const defaults = request.chapterDraftStream
          ? chapterDeadlines
          : request.controlRecovery
            ? defaultControlDeadlines
            : undefined;
        const deadlines = defaults && (explicitDeadlines ?? defaults);
        const url =
          profile.protocol === 'genai'
            ? genaiUrl(endpoint, profile.model)
            : endpoint + operation[profile.protocol];
        const hdr: Record<string, string> = {
          'content-type': 'application/json',
          accept: 'text/event-stream',
        };
        if (messages) hdr['anthropic-version'] = '2023-06-01';
        if (key) hdr[auth] = auth === 'authorization' ? `Bearer ${key}` : key;
        const body = JSON.stringify(
          profile.protocol === 'genai'
            ? genaiBody(request, maxTokens, requestSettings.fields)
            : {
                ...(profile.protocol === 'chat'
                  ? chatBody(request, profile, maxTokens, chatReasoningField)
                  : profile.protocol === 'responses'
                    ? responsesBody(request, maxTokens)
                    : messagesBody(request, maxTokens)),
                model: profile.model,
                stream: true,
                ...requestSettings.fields,
                ...(officialOpenAIResponses && { include: ['reasoning.encrypted_content'] }),
                ...(legacyDirect && { thinking: { type: 'disabled' } }),
                ...(request.tools.length
                  ? { tools: toolDefinitions(request.tools, profile.protocol) }
                  : {}),
              },
        );
        if (budget && !budget.available)
          throw new DiagnosticFailure('iteration_limit', '模型请求已达到当前轮的派发上限', {
            feedback: { id: 'providerConnectionRetryExhausted' },
          });
        const budgetFields = {
          purpose,
          requestForm:
            request.directProse && !request.tools.length
              ? 'direct-prose'
              : request.directToolResult && request.tools.length === 1
                ? 'direct-tool-result'
                : undefined,
          capabilitySource: capabilities.source,
          contextWindow: capabilities.contextWindow,
          maxOutputTokens: capabilities.maxOutputTokens,
          estimatedInput,
          maxTokens,
          ...(request.mainAgentTurn && {
            toolCount: request.tools.length,
            toolNames: diagnosticToolNames(request.tools),
          }),
          ...(thinking
            ? {
                effort: thinking.option,
                thinkingOption: thinking.option,
                dispatchedThinkingOption: thinking.option,
                thinkingMapping: thinking.option === 'default' ? 'default' : 'mapped',
                thinkingMappingSource: thinking.source,
              }
            : (legacyCompact || deadlines) && { effort: requestSettings.used }),
          ...((legacyDirect || thinking?.option === 'off') && { thinkingDisabled: true }),
        };
        const transportStarted = performance.now();
        const totalMs = deadlines?.totalMs ?? turnTimeout;
        const absoluteDeadline = request.replayDeadline ?? transportStarted + totalMs;
        const totalSignal = AbortSignal.timeout(
          request.replayDeadline === undefined
            ? totalMs
            : Math.max(0, Math.ceil(absoluteDeadline - transportStarted)),
        );
        const chainSignal = AbortSignal.any([request.signal, totalSignal]);
        let lastConnectionFailure: ConnectionFailure | undefined;
        const reportRetry = (recovery: string, reason: string, attempt = connectionAttempt) =>
          report('model.connection_retry', {
            ...connectionFields(),
            connectionAttempt: attempt,
            dispatchCount: budget?.count,
            recovery,
            reason,
            connectionFailure: lastConnectionFailure,
            elapsedMs: elapsed(transportStarted),
          });
        const assertTotal = (retrying = connectionAttempt > 1) => {
          request.signal.throwIfAborted();
          if (!totalSignal.aborted && performance.now() < absoluteDeadline) return;
          const reachedHeaders = httpStatus !== undefined;
          if (retrying) throw new ProviderConnectionRetryDeadline(reachedHeaders);
          if (deadlines) throw new ProviderDeadlineError('total', reachedHeaders);
          if (request.mainAgentTurn) throw new ProviderWholeBookDeadline(reachedHeaders, successfulSse);
          throw new ProviderError(reachedHeaders ? '模型流超时' : '模型请求超时', 'timeout', undefined, {
            id: reachedHeaders ? 'providerStreamTimeout' : 'providerRequestTimeout',
          });
        };
        const assertTime = () => {
          assertTotal();
          progress?.check();
        };
        let response: Response;
        let signal: AbortSignal;
        for (;;) {
          // Normal main-agent turns observe payload activity without adding a phase deadline.
          progress =
            deadlines || request.mainAgentTurn
              ? new StreamProgress(deadlines, performance.now(), absoluteDeadline, timedChapterProse)
              : undefined;
          signal = deadlines && progress ? AbortSignal.any([chainSignal, progress.signal]) : chainSignal;
          try {
            assertTime();
            const attemptTimeoutMs =
              request.replayDeadline === undefined
                ? totalMs
                : Math.max(0, Math.ceil(absoluteDeadline - performance.now()));
            const send = trial?.send;
            response = await fetchModel(
              url,
              hdr,
              body,
              signal,
              attemptTimeoutMs,
              assertTime,
              () => {
                failureStage = 'before_headers';
                budget?.recordDispatch();
                report('model.budget_dispatched', {
                  ...budgetFields,
                  ...connectionFields(),
                  dispatchCount: budget?.count,
                  totalTimeoutMs: attemptTimeoutMs,
                });
                if (connectionAttempt > 1) reportRetry('dispatched', 'network');
                request.onDispatch?.(spanId);
              },
              send && ((url, init) => send(url, init, spanId, deadlines && { ...deadlines })),
            );
            break;
          } catch (cause) {
            if (!(cause instanceof ProviderConnectionError) || !cause.retryable || !budget) throw cause;
            lastConnectionFailure = cause.connectionFailure;
            if (!budget.available) {
              reportRetry('exhausted', 'network');
              throw new ProviderConnectionError(cause.connectionFailure, true);
            }
            finishFailure(cause);
            progress?.stop();
            progress = undefined;
            const next = connectionAttempt + 1;
            reportRetry('scheduled', 'network', next);
            try {
              const delay = connectionBackoffs[connectionAttempt - 1] * (0.75 + Math.random() * 0.5);
              assertTotal(true);
              await wait(delay, undefined, { signal: chainSignal });
              assertTotal(true);
              await request.beforeConnectionRetry?.();
              assertTotal(true);
            } catch (blocked) {
              let failure = blocked;
              try {
                assertTotal(true);
              } catch (stop) {
                failure = stop;
              }
              const reason = classified(failure, request.signal);
              reportRetry(
                reason === 'timeout' ? 'deadline' : reason === 'cancelled' ? 'cancelled' : 'blocked',
                reason,
                next,
              );
              throw failure;
            }
            connectionAttempt = next;
            spanId = randomUUID();
            report = diagnosticScope(profileReport, { spanId });
            started = performance.now();
            failureStage = 'before_dispatch';
            failureReported = false;
            report('model.started', { ...startedFields, ...connectionFields() });
          }
        }
        if (response.status === 0) {
          await response.body?.cancel().catch(() => {});
          assertTime();
          throw new ProviderConnectionError('unknown');
        }
        httpStatus = response.status;
        failureStage = 'http';
        report('model.http', { httpStatus, elapsedMs: elapsed(started) });
        if (redirectStatuses.has(httpStatus)) {
          await response.body?.cancel().catch(() => {});
          assertTime();
          throw new ProviderConnectionError('redirect');
        }
        assertTime();
        progress?.headers();
        if (!response.ok) {
          const failure = await failedResponse(response, officialZhipuChat);
          assertTime();
          throw failure;
        }
        if (
          !response.body ||
          !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')
        ) {
          await response.body?.cancel().catch(() => {});
          throw error('接口没有返回 SSE 流，请核对协议', { id: 'providerStreamMissing' });
        }
        successfulSse = true;
        failureStage = 'before_payload';
        if (profile.protocol === 'genai')
          genaiStream = { genaiTerminal: 'missing', genaiOutput: 'none' };
        let pending = '';
        const display = (delta: string, final = false) => {
          if (!key) {
            if (delta) request.onText(delta);
            return;
          }
          pending = (pending + delta).replaceAll(key, '[已隐藏]');
          let tail = 0;
          if (!final)
            for (let i = Math.min(pending.length, key.length - 1); i > 0; i--) {
              if (key.startsWith(pending.slice(-i))) {
                tail = i;
                break;
              }
            }
          const visible = pending.slice(0, pending.length - tail);
          pending = pending.slice(pending.length - tail);
          if (visible) request.onText(visible);
        };
        try {
          const events = stream(
            response.body,
            signal,
            () => {
              progress?.firstEvent();
              report('model.first_event', { elapsedMs: elapsed(started) });
            },
            (payload) => {
              const advancement = payloadProgress(profile.protocol, payload);
              if (advancement && (advancement.text || advancement.reasoning || advancement.args))
                failureStage = 'stream';
              progress?.observe(advancement);
              if (trial?.onUsage && genaiStream) {
                const total = genaiObject(payload.value.usageMetadata)?.totalTokenCount;
                if (typeof total === 'number' && Number.isSafeInteger(total) && total >= 0)
                  trial.onUsage(spanId, total);
              }
            },
            genaiStream,
          );
          const result = await (genaiStream
            ? parseGenai(events, display, request, report, genaiStream, absoluteDeadline)
            : profile.protocol === 'chat'
              ? parseChat(events, display, request, report, chatReasoningField)
              : profile.protocol === 'responses'
                ? parseResponses(events, display, request, report)
                : parseMessages(events, display, request, report));
          assertTime();
          display('', true);
          if (key && JSON.stringify(result).includes(key))
            throw error('模型返回了受保护的凭据信息，已拒绝写入', { id: 'providerCredentialExposed' });
          // Only the old custom/auxiliary path can carry an opted-out compact tool turn.
          if (legacyDirect && request.mainAgentTurn && request.compactRecovery && result.calls.length)
            legacyDirectToolHistory = true;
          report('model.finished', {
            ...connectionFields(),
            outcome: 'ok',
            protocol: profile.protocol,
            httpStatus,
            elapsedMs: elapsed(started),
            textLength: result.text.length,
            toolCount: result.calls.length,
            ...(request.mainAgentTurn && { successfulSse }),
            ...progress?.metrics,
            ...genaiStream,
          });
          return result;
        } catch (cause) {
          request.signal.throwIfAborted();
          if (deadlines && cause instanceof ProviderTerminalError) throw cause;
          assertTime();
          if (cause instanceof ProviderError || cause instanceof DiagnosticFailure) throw cause;
          if (cause instanceof ModelStreamReadError)
            throw error(
              '模型流读取失败或不符合所选协议',
              { id: 'providerStreamReadFailed' },
              'incomplete_stream',
            );
          throw error(
            '模型流读取失败或不符合所选协议',
            { id: 'providerStreamReadFailed' },
            'malformed_stream',
          );
        }
      } catch (cause) {
        if (!failureReported) finishFailure(cause);
        throw cause;
      } finally {
        progress?.stop();
      }
    },
  };
  return provider;
}
export async function checkProvider(
  profile: ModelProfile,
  key: string | undefined,
  signal: AbortSignal,
  diagnostic = noDiagnostic,
): Promise<CheckResult> {
  const report = diagnosticScope(safeReporter(diagnostic), { lane: 'probe', profileRef: profile.id });
  // A custom probe verifies connectivity and tool support, not the configured token limits.
  const probeProfile = { ...profile, manualLimits: undefined };
  const provider = createUtilityProvider(probeProfile, key, 'high', 18_000);
  const system = 'You are a connectivity fixture. Follow the request using only fixture values.';
  const request: ModelRequest = {
    system,
    history: [{ role: 'user', text: 'Reply with exactly FW_OK.' }],
    tools: [],
    signal,
    diagnostic: report,
    budgetPurpose: 'probe',
    onText: () => {},
  };
  try {
    const initial = await provider.turn(request);
    if (!initial.text.trim()) throw error('模型未返回文本', { id: 'providerNoText' });
    report('probe.finished', { step: 'connection', outcome: 'ok' });
  } catch (cause) {
    const e =
      cause instanceof ProviderError
        ? cause
        : error('连接测试未完成', { id: 'providerProbeIncomplete' });
    report('probe.finished', { step: 'connection', outcome: 'failed', reason: classified(e, signal) });
    return {
      connection: false,
      tools: false,
      issue: e.message,
      kind: e.kind,
      ...(e.feedback && { issueFeedback: e.feedback }),
    };
  }
  try {
    const tool: ToolSpec = {
      name: 'fixture_value',
      description: 'Return a synthetic fixture value.',
      schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    };
    const user = {
      role: 'user' as const,
      text: 'Call the fixture_value tool exactly once. After receiving its result, reply with that value.',
    };
    const first = await provider.turn({ ...request, history: [user], tools: [tool] });
    const call = first.calls[0];
    if (
      first.calls.length !== 1 ||
      call?.name !== tool.name ||
      Object.keys(JSON.parse(call.args)).length !== 0
    )
      throw error('模型未正确调用测试工具', { id: 'providerProbeToolInvalid' });
    // GenAI can spend longer before sending headers while resuming a signed tool turn.
    // The caller's shared probe deadline still bounds all three requests together.
    const continuation =
      profile.protocol === 'genai' ? createUtilityProvider(probeProfile, key, 'high', 36_000) : provider;
    const result = await continuation.turn({
      ...request,
      tools: [tool],
      history: [user, first, { role: 'tool', id: call.id, result: { ok: true, value: 'FW_TOOL_OK' } }],
    });
    if (!result.text.includes('FW_TOOL_OK') || result.calls.length)
      throw error('模型未返回测试工具结果', { id: 'providerProbeToolResultMissing' });
    report('probe.finished', { step: 'tools', outcome: 'ok' });
    return { connection: true, tools: true };
  } catch (cause) {
    report('probe.finished', { step: 'tools', outcome: 'failed', reason: classified(cause, signal) });
    const feedback =
      cause instanceof ProviderError ? cause.feedback : ({ id: 'providerProbeToolFailed' } as const);
    return {
      connection: true,
      tools: false,
      issue: cause instanceof ProviderError ? cause.message : '工具往返未通过',
      ...(feedback && { issueFeedback: feedback }),
    };
  }
}
