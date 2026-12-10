import type {
  ModelConnection,
  ModelDirectoryEntry,
  ModelDirectoryResult,
  ModelLimitName,
} from '../../shared/contracts.js';
import {
  localOllamaMessagesBase,
  officialMessagesRoute,
  requestModelId,
} from '../../shared/model-providers.js';
import { boundedJson, isOfficialDeepSeek } from './provider-capabilities.js';

const maxModels = 2_000;
const maxBytes = 2 * 1024 * 1024;
const publicEndpoint = 'https://models.dev/api.json';
const limitNames = ['contextWindow', 'maxOutputTokens', 'maxInputTokens'] as const;
const nonChat = new Set(['image-generation', 'openai-video', 'embeddings', 'jina-rerank', 'rerank']);
const compatPath =
  /\/(?:api\/claudecode|api\/anthropic|apps\/anthropic|api\/coding|claudecode|anthropic|coding|claude)$/;
type Limits = ModelDirectoryEntry['limits'];
type Connection = Pick<ModelConnection, 'baseUrl' | 'protocol'>;

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function positive(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
}

function cleanLimits(context: unknown, output: unknown, input: unknown): Limits {
  const contextWindow = positive(context);
  const maxOutputTokens = positive(output);
  const maxInputTokens = positive(input);
  return {
    ...(contextWindow && { contextWindow }),
    ...(maxOutputTokens && (!contextWindow || maxOutputTokens <= contextWindow) && { maxOutputTokens }),
    ...(maxInputTokens && { maxInputTokens }),
  };
}

function cleanHints(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return;
  const levels = value.filter(
    (item): item is string =>
      typeof item === 'string' && /^(minimal|low|medium|high|xhigh|max|ultra)$/.test(item),
  );
  if (levels.length) return [...new Set(levels)];
}

function parseModels(payload: unknown, genai: boolean): ModelDirectoryEntry[] | undefined {
  const data = object(payload);
  const list = data?.data ?? data?.models;
  if (!Array.isArray(list)) return;
  const models = new Map<string, ModelDirectoryEntry>();
  for (let index = 0; index < list.length && models.size < maxModels; index++) {
    const row = object(list[index]);
    if (!row) continue;
    const supported = row.supported_endpoint_types;
    if (Array.isArray(supported) && nonChat.has(supported[0])) continue;
    if (
      genai &&
      Array.isArray(row.supportedGenerationMethods) &&
      !row.supportedGenerationMethods.includes('generateContent') &&
      !row.supportedGenerationMethods.includes('streamGenerateContent')
    )
      continue;
    const id = row.id ?? row.slug ?? (genai ? row.name : undefined);
    if (typeof id !== 'string' || !id.trim() || id.length > 200 || /[\u0000-\u001f]/.test(id)) continue;
    const model = requestModelId(id, genai ? 'genai' : 'chat');
    if (!model || models.has(model)) continue;
    const limits = cleanLimits(
      row.context_window ?? row.contextWindow ?? (genai ? row.inputTokenLimit : undefined),
      row.max_output_tokens ?? row.maxOutputTokens ?? (genai ? row.outputTokenLimit : undefined),
      row.max_input_tokens ?? (genai ? row.inputTokenLimit : undefined),
    );
    const thinkingHint = cleanHints(object(row.effort)?.supported_levels ?? row.reasoningLevels);
    models.set(model, {
      model,
      limits,
      limitSources: Object.fromEntries(Object.keys(limits).map((name) => [name, 'directory'])),
      ...(thinkingHint && { thinkingHint }),
    });
  }
  return [...models.values()].sort((a, b) => a.model.localeCompare(b.model));
}

function candidates(connection: Connection) {
  const { baseUrl, protocol } = connection;
  const messages = protocol === 'messages';
  const genai = protocol === 'genai';
  const official = messages ? officialMessagesRoute(baseUrl) : undefined;
  const local = messages ? localOllamaMessagesBase(baseUrl) : undefined;
  const base = official?.baseUrl ?? local ?? baseUrl;
  const versioned = /\/v\d+(?:[a-z]+\d*)?$/.test(base);
  const normal = messages && !official?.bearer && !local ? 'x-api-key' : 'authorization';
  const list = genai
    ? [
        { url: base + '/models?pageSize=1000', auth: 'x-goog-api-key' },
        ...(!versioned ? [{ url: base + '/v1beta/models?pageSize=1000', auth: 'x-goog-api-key' }] : []),
      ]
    : [
        { url: base + '/models', auth: normal },
        ...(!versioned ? [{ url: base + '/v1/models', auth: normal }] : []),
      ];
  if (messages && isOfficialDeepSeek(connection)) {
    list.push({ url: 'https://api.deepseek.com/models', auth: 'authorization' });
  } else if (!genai && !official && !local && compatPath.test(base.replace(/\/v1$/, ''))) {
    const root = base.replace(/\/v1$/, '').replace(compatPath, '');
    list.push({ url: root + '/v1/models', auth: normal });
  }
  const origin = new URL(baseUrl).origin;
  return list.filter(({ url }) => new URL(url).origin === origin);
}

let publicCache: { expires: number; data?: Record<string, unknown>; pending?: Promise<void> } = {
  expires: 0,
};

async function publicCatalog(fetcher: typeof fetch, signal: AbortSignal) {
  if (Date.now() < publicCache.expires) return publicCache.data;
  if (!publicCache.pending) {
    const attempt = AbortSignal.any([signal, AbortSignal.timeout(3_500)]);
    publicCache.pending = (async () => {
      try {
        const response = await fetcher(publicEndpoint, { redirect: 'error', signal: attempt });
        if (!response.ok || response.redirected) {
          void response.body?.cancel().catch(() => {});
          return;
        }
        publicCache.data = object(await boundedJson(response, attempt, 16 * 1024 * 1024));
      } catch {
        // Public enrichment is optional and never changes the directory outcome.
      } finally {
        publicCache.expires = Date.now() + (publicCache.data ? 60 * 60_000 : 60_000);
        publicCache.pending = undefined;
      }
    })();
  }
  await publicCache.pending;
  return publicCache.data;
}

function endpointKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return;
  }
}

function vendorFor(model: string) {
  if (/^(gpt-|o[134](?:-|$))/.test(model)) return 'openai';
  if (model.startsWith('gemini-')) return 'google';
  if (model.startsWith('claude-')) return 'anthropic';
  if (model.startsWith('deepseek-')) return 'deepseek';
}

function catalogProviderBase(id: string, protocol: Connection['protocol']) {
  if (id === 'openai' && (protocol === 'chat' || protocol === 'responses'))
    return 'https://api.openai.com/v1';
  if (id === 'anthropic' && protocol === 'messages') return 'https://api.anthropic.com/v1';
  if (id === 'google' && protocol === 'genai') return 'https://generativelanguage.googleapis.com/v1beta';
}

export function enrichModels(
  models: ModelDirectoryEntry[],
  connection: Connection,
  data: Record<string, unknown> | undefined,
) {
  if (!data) return models;
  const exactEndpoint = endpointKey(
    connection.protocol === 'messages'
      ? (officialMessagesRoute(connection.baseUrl)?.baseUrl ?? connection.baseUrl)
      : connection.baseUrl,
  );
  // A matching catalog endpoint and a compatible adapter are both required for effective limits.
  const providers = Object.entries(data)
    .map(([id, value]) => [id, object(value)] as const)
    .filter(([id, provider]) => {
      const npm = provider?.npm;
      const protocol = connection.protocol;
      const compatible =
        protocol === 'responses'
          ? npm === '@ai-sdk/openai'
          : protocol === 'chat'
            ? npm === '@ai-sdk/openai-compatible' || npm === '@ai-sdk/openai'
            : protocol === 'messages'
              ? npm === '@ai-sdk/anthropic'
              : npm === '@ai-sdk/google';
      return (
        compatible &&
        exactEndpoint !== undefined &&
        endpointKey(provider?.api ?? catalogProviderBase(id, protocol)) === exactEndpoint
      );
    });
  return models.map((entry) => {
    const match = providers
      .map(([, provider]) => object(object(provider?.models)?.[entry.model]))
      .find(Boolean);
    const vendor = vendorFor(entry.model);
    const reference = vendor && object(object(object(data[vendor])?.models)?.[entry.model]);
    const limits = { ...entry.limits };
    const limitSources = { ...entry.limitSources };
    const preferred = object(match?.limit);
    const defaults = cleanLimits(preferred?.context, preferred?.output, preferred?.input);
    const original = object(reference && reference.limit);
    const hint = match ?? (reference || undefined);
    const efforts = Array.isArray(hint?.reasoning_options)
      ? hint.reasoning_options.flatMap((choice) => {
          const option = object(choice);
          return option?.type === 'effort' && Array.isArray(option.values) ? option.values : [];
        })
      : [];
    for (const name of limitNames) {
      if (limits[name] === undefined && defaults[name] !== undefined) {
        limits[name] = defaults[name];
        limitSources[name] = 'public-catalog';
      }
    }
    return {
      ...entry,
      limits,
      limitSources,
      ...(original && { reference: cleanLimits(original.context, original.output, original.input) }),
      thinkingHint: entry.thinkingHint ?? cleanHints(efforts),
    };
  });
}

export async function fetchModelDirectory(
  connection: Connection,
  key: string | undefined,
  {
    fetcher = globalThis.fetch,
    timeout = 8_000,
    publicMetadata = false,
  }: { fetcher?: typeof fetch; timeout?: number; publicMetadata?: boolean } = {},
): Promise<ModelDirectoryResult> {
  const signal = AbortSignal.timeout(timeout);
  const { protocol } = connection;
  try {
    for (const { url, auth } of candidates(connection)) {
      const headers: Record<string, string> = { accept: 'application/json' };
      if (protocol === 'messages') headers['anthropic-version'] = '2023-06-01';
      if (key) headers[auth] = auth === 'authorization' ? `Bearer ${key}` : key;
      const response = await fetcher(url, { method: 'GET', headers, redirect: 'error', signal });
      if (!response.ok || response.redirected) {
        void response.body?.cancel().catch(() => {});
        if (!response.redirected && (response.status === 404 || response.status === 405)) continue;
        return {
          models: [],
          issue: response.status === 401 || response.status === 403 ? 'auth' : 'unavailable',
        };
      }
      const models = parseModels(await boundedJson(response, signal, maxBytes), protocol === 'genai');
      if (!models) return { models: [], issue: 'invalid' };
      const data = publicMetadata && models.length ? await publicCatalog(fetcher, signal) : undefined;
      return { models: enrichModels(models, connection, data) };
    }
    return { models: [], issue: 'not_supported' };
  } catch (error) {
    return {
      models: [],
      issue: signal.aborted ? 'timeout' : error instanceof SyntaxError ? 'invalid' : 'unavailable',
    };
  }
}
