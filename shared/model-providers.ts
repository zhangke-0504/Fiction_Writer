import type { Protocol } from './contracts.js';

export const defaultModelLimits = { contextWindow: 64_000, maxOutputTokens: 8_192 } as const;

export function requestModelId(model: string, protocol: Protocol): string {
  const id = model.trim();
  return protocol === 'genai' ? id.replace(/^models\//u, '').trim() : id;
}

export const zhipuChatBase = 'https://open.bigmodel.cn/api/paas/v4';
export const zhipuCodingChatBase = 'https://open.bigmodel.cn/api/coding/paas/v4';
export const zhipuStandardChatBases = [zhipuChatBase, 'https://api.z.ai/api/paas/v4'];
export const zhipuCodingChatBases = [zhipuCodingChatBase, 'https://api.z.ai/api/coding/paas/v4'];

export const providerPresets = [
  { id: 'deepseek', baseUrl: 'https://api.deepseek.com/anthropic', protocol: 'messages' },
  { id: 'openai', baseUrl: 'https://api.openai.com/v1', protocol: 'responses' },
  { id: 'claude', baseUrl: 'https://api.anthropic.com/v1', protocol: 'messages' },
  { id: 'zhipu', baseUrl: zhipuChatBase, protocol: 'chat' },
  { id: 'kimi', baseUrl: 'https://api.moonshot.cn/v1', protocol: 'chat' },
  { id: 'qwen', baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1', protocol: 'chat' },
  { id: 'volcengine', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', protocol: 'chat' },
  { id: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', protocol: 'chat' },
  { id: 'ollama', baseUrl: 'http://localhost:11434/v1', protocol: 'chat' },
] as const satisfies readonly { id: string; baseUrl: string; protocol: Protocol }[];

export type PresetProviderId = (typeof providerPresets)[number]['id'];
export type ProviderId = PresetProviderId | 'custom';

export const providerGroups = [
  ...providerPresets,
  { id: 'codex', protocol: 'responses' },
  { id: 'antigravity', protocol: 'genai' },
] as const satisfies readonly { id: string; baseUrl?: string; protocol: Protocol }[];

export type ProviderGroupId = (typeof providerGroups)[number]['id'];

export function isProviderGroupId(value: unknown): value is ProviderGroupId {
  return providerGroups.some((group) => group.id === value);
}

export function profileProviderGroup({
  providerId,
  providerGroupId,
}: {
  providerId?: ProviderId;
  providerGroupId?: ProviderGroupId;
}): ProviderGroupId | undefined {
  return providerId && providerId !== 'custom' ? providerId : providerGroupId;
}

export function isProviderId(value: unknown): value is ProviderId {
  return value === 'custom' || providerPresets.some((preset) => preset.id === value);
}

export function requiresProviderKey(id: ProviderId): boolean {
  return id !== 'ollama';
}

const officialMessagesProviders = new Map<string, PresetProviderId>([
  ['https://api.anthropic.com', 'claude'],
  ['https://api.deepseek.com/anthropic', 'deepseek'],
  ['https://open.bigmodel.cn/api/anthropic', 'zhipu'],
  ['https://api.z.ai/api/anthropic', 'zhipu'],
  ['https://api.moonshot.cn/anthropic', 'kimi'],
  ['https://api.moonshot.ai/anthropic', 'kimi'],
  ['https://api.kimi.com/coding', 'kimi'],
  ['https://maas.qianwenaiapi.com/apps/anthropic', 'qwen'],
  ['https://token-plan.maas.qianwenaiapi.com/apps/anthropic', 'qwen'],
  ['https://dashscope.aliyuncs.com/apps/anthropic', 'qwen'],
  ['https://coding.dashscope.aliyuncs.com/apps/anthropic', 'qwen'],
  ['https://ap-southeast-1.maas.qwencloudapi.com/apps/anthropic', 'qwen'],
  ['https://dashscope-intl.aliyuncs.com/apps/anthropic', 'qwen'],
  ['https://coding-intl.dashscope.aliyuncs.com/apps/anthropic', 'qwen'],
  ['https://ark.cn-beijing.volces.com/api/compatible', 'volcengine'],
  ['https://ark.cn-beijing.volces.com/api/plan', 'volcengine'],
  ['https://ark.cn-beijing.volces.com/api/coding', 'volcengine'],
]);

function messagesRoot(baseUrl: string) {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
}

export function officialMessagesRoute(
  baseUrl: string,
): { baseUrl: string; bearer: boolean } | undefined {
  const root = messagesRoot(baseUrl);
  const provider = officialMessagesProviders.get(root);
  if (provider)
    return { baseUrl: root + '/v1', bearer: provider !== 'claude' && provider !== 'deepseek' };
}

export function localOllamaMessagesBase(baseUrl: string): string | undefined {
  const root = messagesRoot(baseUrl);
  if (root === 'http://localhost:11434' || root === 'http://127.0.0.1:11434') return root + '/v1';
}

export function parseProfileBase(value: string): { baseUrl: string } | { issue: 'invalid' | 'base' } {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return { issue: 'invalid' };
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  )
    return { issue: 'base' };
  url.pathname = url.pathname.replace(/\/+$/, '');
  return { baseUrl: url.toString().replace(/\/$/, '') };
}

export function profileProtocol(baseUrl: string, protocol: Protocol): Protocol {
  return protocol !== 'genai' && officialMessagesRoute(baseUrl) ? 'messages' : protocol;
}

export function isOfficialDeepSeek({
  baseUrl,
  protocol,
}: {
  baseUrl: string;
  protocol: Protocol;
}): boolean {
  if (protocol === 'genai') return false;
  const base = baseUrl.replace(/\/+$/u, '');
  return (protocol === 'messages' ? ['/anthropic', '/anthropic/v1'] : ['', '/v1']).some(
    (path) => base === 'https://api.deepseek.com' + path,
  );
}

export const moonshotOrigins = ['https://api.moonshot.cn', 'https://api.moonshot.ai'];
export const qwenOrigins = [
  'https://maas.qianwenaiapi.com',
  'https://dashscope.aliyuncs.com',
  'https://dashscope-intl.aliyuncs.com',
  'https://ap-southeast-1.maas.qwencloudapi.com',
];

export function isArkApiBase(baseUrl: string): boolean {
  return /^https:\/\/ark\.[a-z0-9-]+\.volces\.com\/api\/v3$/u.test(baseUrl);
}

/** The base and protocol are the normalized values that the request adapter will use. */
export function newProfileProviderId(
  group: ProviderGroupId,
  baseUrl: string,
  protocol: Protocol,
): ProviderId {
  const preset = providerPresets.find((entry) => entry.id === group);
  if (!preset || protocol === 'genai') return 'custom';
  if (preset.baseUrl === baseUrl && preset.protocol === protocol) return preset.id;
  if (protocol === 'messages') {
    if (officialMessagesProviders.get(messagesRoot(baseUrl)) === group) return preset.id;
    if (group === 'ollama' && localOllamaMessagesBase(baseUrl)) return 'ollama';
    return 'custom';
  }
  switch (group) {
    case 'deepseek':
      return isOfficialDeepSeek({ baseUrl, protocol }) ? 'deepseek' : 'custom';
    case 'openai':
      return baseUrl === preset.baseUrl ? 'openai' : 'custom';
    case 'zhipu':
      return protocol === 'chat' &&
        (zhipuStandardChatBases.includes(baseUrl) || zhipuCodingChatBases.includes(baseUrl))
        ? 'zhipu'
        : 'custom';
    case 'kimi':
      return moonshotOrigins.some((origin) => baseUrl === `${origin}/v1`) ? 'kimi' : 'custom';
    case 'qwen':
      return protocol === 'chat' &&
        qwenOrigins.some((origin) => baseUrl === `${origin}/compatible-mode/v1`)
        ? 'qwen'
        : 'custom';
    case 'volcengine':
      return isArkApiBase(baseUrl) ? 'volcengine' : 'custom';
    case 'ollama':
      return localOllamaMessagesBase(baseUrl) === baseUrl ? 'ollama' : 'custom';
    default:
      return 'custom';
  }
}

export function providerForRoute(baseUrl: string, protocol: Protocol): ProviderId {
  return (
    providerPresets.find(({ id }) => newProfileProviderId(id, baseUrl, protocol) === id)?.id ?? 'custom'
  );
}
