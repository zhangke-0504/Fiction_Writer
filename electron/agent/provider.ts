import { randomUUID } from 'node:crypto';
import { diagnosticScope, noDiagnostic, type ReportDiagnostic } from '../../shared/diagnostics.js';
import { classified, elapsed, safeReporter } from '../diagnostics/trace.js';
import type { CheckResult, Effort, ModelProfile } from '../../shared/contracts.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { localOllamaMessagesBase, officialMessagesRoute } from '../../shared/model-providers.js';
import { FeedbackError } from '../feedback.js';
import type { AssistantTurn, ModelProvider, ModelRequest, ToolCall, ToolSpec } from './model.js';
import { contextOverflow, inputEstimate, planModelBudget } from './context-budget.js';
import { isOfficialDeepSeek, savedCapabilities } from './provider-capabilities.js';
import { ModelStreamReadError, sse } from './sse.js';

const operation = { chat: '/chat/completions', responses: '/responses', messages: '/messages' } as const;
export class ProviderError extends FeedbackError {
  constructor(
    message: string,
    readonly kind: 'auth' | 'network' | 'protocol' | 'timeout' = 'protocol',
    readonly detail?:
      'http_error' | 'malformed_stream' | 'incomplete_stream' | 'output_limit' | 'provider_error',
    feedback?: FeedbackMessage,
  ) {
    super(message, feedback);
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
/** A closed Messages response whose provider explicitly ran out of output tokens. */
export class MessagesOutputLimit extends ProviderError {
  constructor() {
    super('Messages 输出达到模型长度上限，未取得完整结果', 'protocol', 'output_limit', {
      id: 'messagesOutputLimit',
    });
  }
}
// A diagnostic distinction only: Chat deliberately keeps its existing failure/recovery behavior.
export class ChatOutputLimit extends ProviderError {
  constructor() {
    super('模型达到输出上限，未提交响应', 'protocol', 'incomplete_stream', { id: 'chatOutputLimit' });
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
function settings(profile: ModelProfile, effort: Effort) {
  const name = profile.model.toLowerCase();
  if (profile.protocol === 'chat' && /^deepseek-v4-(flash|pro)$/.test(name) && effort === 'high')
    return { used: effort, fields: { thinking: { type: 'enabled' }, reasoning_effort: 'high' } };
  if (profile.protocol === 'messages' && /^claude-(opus-4-[678]|sonnet-4-6)(?:-|$)/.test(name))
    return { used: effort, fields: { thinking: { type: 'adaptive' }, output_config: { effort } } };
  if (
    profile.protocol !== 'messages' &&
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
function toolDefinitions(tools: ToolSpec[], protocol: ModelProfile['protocol']) {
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
      messages.push({ role: 'tool', tool_call_id: turn.id, content: JSON.stringify(turn.result) });
  }
  const tokenField = /^(o[134](?:-|$)|gpt-5)/.test(profile.model)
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
        output: JSON.stringify(turn.result),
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
        content: JSON.stringify(turn.result),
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
async function* stream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  first: () => void,
): AsyncGenerator<Payload> {
  let observed = false;
  for await (const frame of sse(body, signal)) {
    if (!observed) {
      observed = true;
      first();
    }
    if (frame.data.trim() === '[DONE]') break;
    let value: any;
    try {
      value = JSON.parse(frame.data);
    } catch {
      throw error('模型返回无法解析的流式数据', { id: 'providerStreamUnparseable' }, 'malformed_stream');
    }
    if (value?.error || value?.type === 'error' || frame.type === 'error')
      throw error('模型在流式响应中报告错误', { id: 'providerStreamError' }, 'provider_error');
    if (!value || typeof value !== 'object')
      throw error('模型返回无效流式事件', { id: 'providerStreamEventInvalid' }, 'malformed_stream');
    yield { label: value.type ?? frame.type, value };
  }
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
    }
  } catch (cause) {
    rejectObservedCalls(cause, [...calls.values()], request, report);
  }
  const ordered = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
  if (!['stop', 'tool_calls'].includes(stop)) {
    rejectCalls(ordered, request, report, 'incomplete_stream');
    if (stop === 'length') throw new ChatOutputLimit();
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
      if (
        label === 'response.failed' ||
        label === 'response.incomplete' ||
        label === 'response.cancelled'
      )
        throw error(
          'Responses 输出中断或未完成',
          { id: 'responsesOutputIncomplete' },
          'incomplete_stream',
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
  effort: Effort = 'high',
  timeoutMs = 120_000,
): ModelProvider {
  const configuration = settings(profile, effort);
  const messages = profile.protocol === 'messages';
  const officialMessages = messages ? officialMessagesRoute(profile.baseUrl) : undefined;
  const ollamaMessagesBase = messages ? localOllamaMessagesBase(profile.baseUrl) : undefined;
  const endpoint = officialMessages?.baseUrl ?? ollamaMessagesBase ?? profile.baseUrl;
  const messagesBearer = officialMessages?.bearer || !!ollamaMessagesBase;
  const officialOpenAIResponses =
    profile.protocol === 'responses' && profile.baseUrl === 'https://api.openai.com/v1';
  const chatReasoningField = profile.providerId === 'ollama' ? 'reasoning' : 'reasoning_content';
  // This is protocol compatibility, not derived from the advertised token limits.
  const deepSeekMessages =
    profile.protocol === 'messages' &&
    isOfficialDeepSeek(profile) &&
    /^deepseek-(?:flash|v4-(?:flash|pro))$/i.test(profile.model);
  const provider: ModelProvider = {
    effort: configuration.used,
    capabilities: savedCapabilities(profile),
    textHistoryInPrompt: profile.protocol === 'chat' && /^deepseek-v4-/i.test(profile.model),
    async turn(request) {
      const spanId = request.spanId ?? randomUUID();
      const report = diagnosticScope(safeReporter(request.diagnostic ?? noDiagnostic), {
        spanId,
        profileRef: profile.id,
      });
      const started = performance.now();
      report('model.started', {
        protocol: profile.protocol,
        effort: configuration.used,
        messageCount: request.history.length,
        toolCount: request.tools.length,
      });
      let httpStatus: number | undefined;
      try {
        const { purpose, capabilities, maxTokens, inputTokens } = planModelBudget(
          provider,
          request.budgetPurpose,
        );
        const estimatedInput = inputEstimate(request.system, request.history, request.tools);
        request.signal.throwIfAborted();
        if (maxTokens < 1 || estimatedInput > inputTokens) throw contextOverflow();
        const turnTimeout =
          deepSeekMessages && purpose === 'long-writing' && maxTokens > 8_192 && timeoutMs === 120_000
            ? 180_000
            : timeoutMs;
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(turnTimeout)]);
        const url = endpoint + operation[profile.protocol];
        const hdr: Record<string, string> = {
          'content-type': 'application/json',
          accept: 'text/event-stream',
        };
        if (messages) hdr['anthropic-version'] = '2023-06-01';
        if (key) {
          if (messages && !messagesBearer) hdr['x-api-key'] = key;
          else hdr.authorization = `Bearer ${key}`;
        }
        const params =
          profile.protocol === 'chat'
            ? chatBody(request, profile, maxTokens, chatReasoningField)
            : profile.protocol === 'responses'
              ? responsesBody(request, maxTokens)
              : messagesBody(request, maxTokens);
        const body = JSON.stringify({
          ...params,
          model: profile.model,
          stream: true,
          ...configuration.fields,
          ...(officialOpenAIResponses && { include: ['reasoning.encrypted_content'] }),
          ...(deepSeekMessages &&
            ((request.directProse && !request.tools.length) ||
              (request.directToolResult && request.tools.length === 1)) && {
              thinking: { type: 'disabled' },
            }),
          ...(request.tools.length ? { tools: toolDefinitions(request.tools, profile.protocol) } : {}),
        });
        let response: Response;
        try {
          signal.throwIfAborted();
          const pending = fetch(url, { method: 'POST', headers: hdr, redirect: 'error', body, signal });
          report('model.budget_dispatched', {
            purpose,
            budgetBasis: request.budgetBasis,
            capabilitySource: capabilities.source,
            contextWindow: capabilities.contextWindow,
            maxOutputTokens: capabilities.maxOutputTokens,
            estimatedInput,
            maxTokens,
          });
          request.onDispatch?.(spanId);
          response = await pending;
        } catch {
          request.signal.throwIfAborted();
          throw new ProviderError(
            signal.aborted ? '模型请求超时' : '连接模型失败（网络、证书或重定向）',
            signal.aborted ? 'timeout' : 'network',
            undefined,
            { id: signal.aborted ? 'providerRequestTimeout' : 'providerConnectionFailed' },
          );
        }
        httpStatus = response.status;
        report('model.http', { httpStatus, elapsedMs: elapsed(started) });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw failStatus(response.status);
        }
        if (
          !response.body ||
          !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')
        ) {
          await response.body?.cancel().catch(() => {});
          throw error('接口没有返回 SSE 流，请核对协议', { id: 'providerStreamMissing' });
        }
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
          const events = stream(response.body, signal, () =>
            report('model.first_event', { elapsedMs: elapsed(started) }),
          );
          const result = await (profile.protocol === 'chat'
            ? parseChat(events, display, request, report, chatReasoningField)
            : profile.protocol === 'responses'
              ? parseResponses(events, display, request, report)
              : parseMessages(events, display, request, report));
          request.signal.throwIfAborted();
          display('', true);
          if (key && JSON.stringify(result).includes(key))
            throw error('模型返回了受保护的凭据信息，已拒绝写入', { id: 'providerCredentialExposed' });
          report('model.finished', {
            outcome: 'ok',
            httpStatus,
            elapsedMs: elapsed(started),
            textLength: result.text.length,
            toolCount: result.calls.length,
          });
          return result;
        } catch (cause) {
          request.signal.throwIfAborted();
          if (signal.aborted)
            throw new ProviderError('模型流超时', 'timeout', undefined, { id: 'providerStreamTimeout' });
          if (cause instanceof ProviderError) throw cause;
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
        const reason = classified(cause, request.signal);
        report('model.finished', {
          outcome: reason === 'cancelled' || reason === 'timeout' ? reason : 'failed',
          reason,
          ...(cause instanceof ChatOutputLimit && { providerStop: 'output_limit' }),
          elapsedMs: elapsed(started),
          httpStatus,
        });
        throw cause;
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
  const provider = createProvider(profile, key, 'high', 18_000);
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
    const result = await provider.turn({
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
