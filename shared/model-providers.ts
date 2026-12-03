import type { Protocol } from './contracts.js';

export const defaultModelLimits = { contextWindow: 64_000, maxOutputTokens: 8_192 } as const;

export const providerPresets = [
  { id: 'deepseek', baseUrl: 'https://api.deepseek.com/anthropic', protocol: 'messages' },
  { id: 'openai', baseUrl: 'https://api.openai.com/v1', protocol: 'responses' },
  { id: 'claude', baseUrl: 'https://api.anthropic.com/v1', protocol: 'messages' },
  { id: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', protocol: 'chat' },
  { id: 'kimi', baseUrl: 'https://api.moonshot.cn/v1', protocol: 'chat' },
  { id: 'qwen', baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1', protocol: 'chat' },
  { id: 'volcengine', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', protocol: 'chat' },
  { id: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', protocol: 'chat' },
  { id: 'ollama', baseUrl: 'http://localhost:11434/v1', protocol: 'chat' },
] as const satisfies readonly { id: string; baseUrl: string; protocol: Protocol }[];

export type PresetProviderId = (typeof providerPresets)[number]['id'];
export type ProviderId = PresetProviderId | 'custom';

export function isProviderId(value: unknown): value is ProviderId {
  return value === 'custom' || providerPresets.some((preset) => preset.id === value);
}

export function requiresProviderKey(id: ProviderId): boolean {
  return id !== 'ollama';
}

const officialMessagesAuth = new Map<string, 'x-api-key' | 'bearer'>([
  ['https://api.anthropic.com', 'x-api-key'],
  ['https://api.deepseek.com/anthropic', 'x-api-key'],
  ['https://open.bigmodel.cn/api/anthropic', 'bearer'],
  ['https://api.z.ai/api/anthropic', 'bearer'],
  ['https://api.moonshot.cn/anthropic', 'bearer'],
  ['https://api.moonshot.ai/anthropic', 'bearer'],
  ['https://api.kimi.com/coding', 'bearer'],
  ['https://maas.qianwenaiapi.com/apps/anthropic', 'bearer'],
  ['https://token-plan.maas.qianwenaiapi.com/apps/anthropic', 'bearer'],
  ['https://dashscope.aliyuncs.com/apps/anthropic', 'bearer'],
  ['https://coding.dashscope.aliyuncs.com/apps/anthropic', 'bearer'],
  ['https://ap-southeast-1.maas.qwencloudapi.com/apps/anthropic', 'bearer'],
  ['https://dashscope-intl.aliyuncs.com/apps/anthropic', 'bearer'],
  ['https://coding-intl.dashscope.aliyuncs.com/apps/anthropic', 'bearer'],
  ['https://ark.cn-beijing.volces.com/api/compatible', 'bearer'],
  ['https://ark.cn-beijing.volces.com/api/plan', 'bearer'],
  ['https://ark.cn-beijing.volces.com/api/coding', 'bearer'],
]);

function messagesRoot(baseUrl: string) {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
}

export function officialMessagesRoute(
  baseUrl: string,
): { baseUrl: string; bearer: boolean } | undefined {
  const root = messagesRoot(baseUrl);
  const auth = officialMessagesAuth.get(root);
  if (auth) return { baseUrl: root + '/v1', bearer: auth === 'bearer' };
}

export function localOllamaMessagesBase(baseUrl: string): string | undefined {
  const root = messagesRoot(baseUrl);
  if (root === 'http://localhost:11434' || root === 'http://127.0.0.1:11434') return root + '/v1';
}
