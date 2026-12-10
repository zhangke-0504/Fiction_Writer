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

import {
  deepSeekFallback,
  documentedZhipuCapabilities,
  fallbackCapabilities,
} from '../../shared/model-limits.js';

export { isOfficialDeepSeek };
export {
  genericCapabilities,
  fallbackCapabilities,
  isOfficialZhipuChat,
} from '../../shared/model-limits.js';

const deepseekOrigin = 'https://api.deepseek.com';
const capabilityIssues = ['not_supported', 'unavailable', 'auth', 'timeout', 'invalid', 'model_missing'];
const validTokenLimit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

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
    fallback: deepSeekFallback,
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
  base: Pick<ModelCapabilities, 'contextWindow' | 'maxOutputTokens'> = defaultModelLimits,
): ManualModelLimits | undefined | 'format' | 'contextWindow' | 'maxOutputTokens' | 'order' {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'format';
  const { contextWindow, maxOutputTokens } = value as Record<string, unknown>;
  if (contextWindow !== undefined && !validTokenLimit(contextWindow)) return 'contextWindow';
  if (maxOutputTokens !== undefined && !validTokenLimit(maxOutputTokens)) return 'maxOutputTokens';
  if (contextWindow === undefined && maxOutputTokens === undefined) return;
  if ((maxOutputTokens ?? base.maxOutputTokens) > (contextWindow ?? base.contextWindow)) return 'order';
  return {
    ...(contextWindow !== undefined && { contextWindow }),
    ...(maxOutputTokens !== undefined && { maxOutputTokens }),
  };
}

export function baseCapabilities(profile: ModelProfile): ModelCapabilities {
  const thinking = savedThinkingDeclaration(profile);
  const documented = documentedZhipuCapabilities(profile);
  const c = profile.capabilities;
  if (
    c &&
    (c.source === 'directory' ||
      c.source === 'public-catalog' ||
      Object.values(c.limitSources ?? {}).some(
        (source) => source === 'directory' || source === 'public-catalog',
      )) &&
    validLimits(c.contextWindow, c.maxOutputTokens, c.maxInputTokens)
  )
    return { ...c, thinking };
  if (profile.providerId === 'custom') return fallbackCapabilities(profile);
  if (documented) return documented;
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

export function savedCapabilities(profile: ModelProfile): ModelCapabilities {
  const base = baseCapabilities(profile);
  const manual = parseManualLimits(profile.manualLimits, base);
  if (!manual || typeof manual === 'string') return base;
  const { issue: _, ...result } = base;
  return {
    ...result,
    ...manual,
    source: 'manual',
    ...(base.maxInputTokens !== undefined && {
      maxInputTokens: Math.min(base.maxInputTokens, manual.contextWindow ?? base.contextWindow),
    }),
  };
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
export async function boundedJson(
  response: Response,
  signal: AbortSignal,
  cap = maxResponseBytes,
): Promise<unknown> {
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
      if (size > cap) throw new Error();
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    void reader.cancel().catch(() => {});
  }
}

async function loadCatalog(adapter: Adapter, key: string, fetcher: typeof fetch, timeoutMs: number) {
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
    return { issue: signal.aborted ? 'timeout' : 'unavailable' } as const;
  }
  if (!response.ok || response.redirected) {
    void response.body?.cancel().catch(() => {});
    return {
      issue: response.status === 401 || response.status === 403 ? 'auth' : 'unavailable',
    } as const;
  }
  try {
    return { payload: await boundedJson(response, signal) };
  } catch {
    return { issue: signal.aborted ? 'timeout' : 'invalid' } as const;
  }
}

export async function discoverCatalogCapabilities(
  profiles: ModelProfile[],
  key: string,
  fetcher = globalThis.fetch,
  timeoutMs = 3_000,
): Promise<ModelCapabilities[]> {
  // One bounded directory read per adapter, matching each requested model independently.
  const catalogs = new Map<Adapter, ReturnType<typeof loadCatalog>>();
  return Promise.all(
    profiles.map(async (profile) => {
      const fallback = (issue: CapabilityIssue) => fallbackCapabilities(profile, issue);
      const adapter = adapterFor(profile);
      if (!adapter) return fallback('not_supported');
      let pending = catalogs.get(adapter);
      if (!pending) {
        pending = loadCatalog(adapter, key, fetcher, timeoutMs);
        catalogs.set(adapter, pending);
      }
      const { issue, payload } = await pending;
      if (issue) return fallback(issue);
      const result = adapter.parse(profile, payload);
      if (typeof result === 'string') return fallback(result);
      return {
        ...(result.limits ? { ...result.limits, source: 'provider' as const } : fallback('invalid')),
        ...(result.thinking && { thinking: result.thinking }),
      };
    }),
  );
}

export async function discoverCapabilities(
  profile: ModelProfile,
  key: string,
  fetcher = globalThis.fetch,
  timeoutMs = 3_000,
): Promise<ModelCapabilities> {
  return (await discoverCatalogCapabilities([profile], key, fetcher, timeoutMs))[0];
}
