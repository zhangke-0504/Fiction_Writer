import type {
  CapabilityIssue,
  ManualModelLimits,
  ModelCapabilities,
  ModelProfile,
  ProviderId,
  ThinkingCapabilities,
} from '../../shared/contracts.js';
import { defaultModelLimits } from '../../shared/model-providers.js';
import {
  canonicalDeepSeekModel,
  deepSeekThinkingDeclaration,
  isOfficialDeepSeek,
  savedThinkingDeclaration,
} from '../../shared/thinking-capabilities.js';

export { isOfficialDeepSeek };

const deepseekOrigin = 'https://api.deepseek.com';
const zhipuChatBase = 'https://open.bigmodel.cn/api/paas/v4';
const zhipuCodingChatBase = 'https://open.bigmodel.cn/api/coding/paas/v4';
const documentedZhipuChatModels = new Set([
  'glm-5.2',
  'glm-5.3',
  'glm-5.3-flash',
  'glm-5.3-flashx',
  'glm-5.3-flashx-legal',
]);
const documentedZhipuCodingChatModels = new Set(['glm-5.4', 'glm-5.3-flash']);
const capabilityIssues = ['not_supported', 'unavailable', 'auth', 'timeout', 'invalid', 'model_missing'];
const validTokenLimit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export function isOfficialZhipuChat(profile: ModelProfile): boolean {
  return (
    profile.providerId === 'zhipu' && profile.protocol === 'chat' && profile.baseUrl === zhipuChatBase
  );
}

function documentedZhipuCapabilities(
  profile: ModelProfile,
  issue: CapabilityIssue = 'not_supported',
): ModelCapabilities | undefined {
  if (profile.providerId !== 'zhipu' || profile.protocol !== 'chat') return;
  if (
    (profile.baseUrl === zhipuChatBase && documentedZhipuChatModels.has(profile.model)) ||
    (profile.baseUrl === zhipuCodingChatBase && documentedZhipuCodingChatModels.has(profile.model))
  ) {
    // The published context is 1M. Use the conservative decimal value for planning.
    return { contextWindow: 1_000_000, maxOutputTokens: 131_072, source: 'provider-fallback', issue };
  }
}

type TokenLimits = Pick<ModelCapabilities, 'contextWindow' | 'maxOutputTokens' | 'maxInputTokens'>;
type Discovered = { limits?: TokenLimits; thinking?: ThinkingCapabilities };
type Adapter = {
  matches: (profile: ModelProfile) => boolean;
  fallback: (profile: ModelProfile) => TokenLimits | undefined;
  endpoint: string;
  headers: (key: string) => HeadersInit;
  parse: (profile: ModelProfile, payload: unknown) => Discovered | 'invalid' | 'model_missing';
};

const capabilityAdapters: Partial<Record<ProviderId, Adapter>> = {
  deepseek: {
    matches: isOfficialDeepSeek,
    fallback: (profile) =>
      ['deepseek-flash', 'deepseek-v4-pro'].includes(canonicalDeepSeekModel(profile))
        ? { contextWindow: 1_048_576, maxOutputTokens: 393_216 }
        : undefined,
    endpoint: `${deepseekOrigin}/models`,
    headers: (key) => ({ authorization: `Bearer ${key}`, accept: 'application/json' }),
    parse: parseDeepSeekLimits,
  },
};

function adapterFor(profile: ModelProfile) {
  const adapter = profile.providerId && capabilityAdapters[profile.providerId];
  return adapter?.matches(profile) ? adapter : undefined;
}

export const canDiscover = (profile: ModelProfile) => adapterFor(profile) !== undefined;

export const genericCapabilities = {
  ...defaultModelLimits,
  source: 'generic-fallback',
} as const satisfies ModelCapabilities;

export function fallbackCapabilities(
  profile: ModelProfile,
  issue: CapabilityIssue = 'not_supported',
): ModelCapabilities {
  const documented = documentedZhipuCapabilities(profile, issue);
  if (documented) return documented;
  const known = adapterFor(profile)?.fallback(profile);
  return known ? { ...known, source: 'provider-fallback', issue } : { ...genericCapabilities, issue };
}

function validLimits(contextWindow: unknown, maxOutputTokens: unknown, maxInputTokens?: unknown) {
  return (
    validTokenLimit(contextWindow) &&
    validTokenLimit(maxOutputTokens) &&
    maxOutputTokens <= contextWindow &&
    (maxInputTokens === undefined ||
      (validTokenLimit(maxInputTokens) && maxInputTokens <= contextWindow))
  );
}

export function parseManualLimits(
  value: unknown,
): ManualModelLimits | undefined | 'format' | 'contextWindow' | 'maxOutputTokens' | 'order' {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'format';
  const { contextWindow, maxOutputTokens } = value as Record<string, unknown>;
  if (contextWindow !== undefined && !validTokenLimit(contextWindow)) return 'contextWindow';
  if (maxOutputTokens !== undefined && !validTokenLimit(maxOutputTokens)) return 'maxOutputTokens';
  if (contextWindow === undefined && maxOutputTokens === undefined) return;
  if (
    (maxOutputTokens ?? defaultModelLimits.maxOutputTokens) >
    (contextWindow ?? defaultModelLimits.contextWindow)
  )
    return 'order';
  return {
    ...(contextWindow !== undefined && { contextWindow }),
    ...(maxOutputTokens !== undefined && { maxOutputTokens }),
  };
}

export function savedCapabilities(profile: ModelProfile): ModelCapabilities {
  if (profile.providerId === 'custom') {
    const manual = parseManualLimits(profile.manualLimits);
    return manual && typeof manual !== 'string'
      ? { ...genericCapabilities, ...manual, source: 'manual' }
      : fallbackCapabilities(profile);
  }
  const thinking = savedThinkingDeclaration(profile);
  const documented = documentedZhipuCapabilities(profile);
  if (documented) return documented;
  const c = profile.capabilities;
  if (
    c &&
    validLimits(c.contextWindow, c.maxOutputTokens, c.maxInputTokens) &&
    (c.source === 'generic-fallback' ||
      (canDiscover(profile) && (c.source === 'provider' || c.source === 'provider-fallback')))
  ) {
    return {
      contextWindow: c.contextWindow,
      maxOutputTokens: c.maxOutputTokens,
      source: c.source,
      ...(c.maxInputTokens === undefined ? {} : { maxInputTokens: c.maxInputTokens }),
      ...(c.issue && capabilityIssues.includes(c.issue) ? { issue: c.issue } : {}),
      ...(thinking && { thinking }),
    };
  }
  return { ...fallbackCapabilities(profile), ...(thinking && { thinking }) };
}

function parseDeepSeekLimits(
  profile: ModelProfile,
  payload: unknown,
): Discovered | 'invalid' | 'model_missing' {
  const entries = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(entries)) return 'invalid';
  const lookup = (id: string) => entries.filter((entry: { id?: unknown } | null) => entry?.id === id);
  // Prefer an exact result; consult a documented alias only when it is absent.
  const exact = lookup(profile.model);
  const matches = exact.length ? exact : lookup(canonicalDeepSeekModel(profile));
  if (!matches.length) return 'model_missing';
  if (matches.length !== 1) return 'invalid';
  const {
    context_window: contextWindow,
    max_output_tokens: maxOutputTokens,
    effort,
  } = matches[0] as {
    context_window?: unknown;
    max_output_tokens?: unknown;
    effort?: { supported_levels?: unknown; default_level?: unknown };
  };
  const limits =
    validTokenLimit(contextWindow) &&
    validTokenLimit(maxOutputTokens) &&
    maxOutputTokens <= contextWindow
      ? { contextWindow, maxOutputTokens }
      : undefined;
  return {
    limits,
    thinking: deepSeekThinkingDeclaration(profile, effort?.supported_levels, effort?.default_level),
  };
}

const maxResponseBytes = 256 * 1024;
async function boundedJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.body) throw new Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0,
    text = '';
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) throw new Error();
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function discoverCapabilities(
  profile: ModelProfile,
  key: string,
  fetcher = globalThis.fetch,
  timeoutMs = 3_000,
): Promise<ModelCapabilities> {
  const fallback = (issue: CapabilityIssue) => fallbackCapabilities(profile, issue);
  const adapter = adapterFor(profile);
  if (!adapter) return fallback('not_supported');
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetcher(adapter.endpoint, {
      method: 'GET',
      headers: adapter.headers(key),
      redirect: 'error',
      signal,
    });
  } catch {
    return fallback(signal.aborted ? 'timeout' : 'unavailable');
  }
  if (!response.ok || response.redirected) {
    void response.body?.cancel().catch(() => {});
    return fallback(response.status === 401 || response.status === 403 ? 'auth' : 'unavailable');
  }
  try {
    const result = adapter.parse(profile, await boundedJson(response, signal));
    if (typeof result === 'string') return fallback(result);
    return {
      ...(result.limits ? { ...result.limits, source: 'provider' as const } : fallback('invalid')),
      ...(result.thinking && { thinking: result.thinking }),
    };
  } catch {
    return fallback(signal.aborted ? 'timeout' : 'invalid');
  }
}
