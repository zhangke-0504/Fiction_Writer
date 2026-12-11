import type { Protocol } from './contracts.js';

interface VendorPreset {
  id: string;
  label: string;
  labelEn?: string;
  logo?: string;
  baseUrl?: string;
  protocol: Protocol;
}

// Settings templates, not evidence of model availability or request capabilities.
export const modelVendors = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    logo: 'deepseek',
    baseUrl: 'https://api.deepseek.com/anthropic',
    protocol: 'messages',
  },
  {
    id: 'zhipu',
    label: 'Zhipu GLM',
    logo: 'zhipu',
    baseUrl: 'https://open.bigmodel.cn/api/anthropic',
    protocol: 'messages',
  },
  {
    id: 'kimi',
    label: 'Kimi',
    logo: 'kimi',
    baseUrl: 'https://api.moonshot.cn/anthropic',
    protocol: 'messages',
  },
  {
    id: 'qianwen',
    label: '千问 AI 平台',
    labelEn: 'Qianwen AI Platform',
    logo: 'qianwenai',
    baseUrl: 'https://maas.qianwenaiapi.com/apps/anthropic',
    protocol: 'messages',
  },
  {
    id: 'volcengine',
    label: '火山引擎',
    labelEn: 'Volcengine',
    logo: 'huoshan',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/plan',
    protocol: 'messages',
  },
  {
    id: 'openai',
    label: 'OpenAI API',
    logo: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    protocol: 'responses',
  },
  {
    id: 'claudeapi',
    label: 'ClaudeAPI',
    logo: 'claudeapi',
    baseUrl: 'https://gw.apito.ai',
    protocol: 'messages',
  },
  { id: 'gemini', label: 'Gemini', logo: 'gemini', protocol: 'chat' },
  {
    id: 'astron',
    label: 'Astron',
    logo: 'astron',
    baseUrl: 'https://maas-api.cn-huabei-1.xf-yun.com/anthropic',
    protocol: 'messages',
  },
  {
    id: 'baidu-qianfan',
    label: 'Baidu Qianfan',
    logo: 'baidu',
    baseUrl: 'https://qianfan.baidubce.com/anthropic/coding',
    protocol: 'messages',
  },
  {
    id: 'bailing',
    label: 'BaiLing',
    logo: 'bailing',
    baseUrl: 'https://api.ant-ling.com/anthropic',
    protocol: 'messages',
  },
  {
    id: 'byteplus',
    label: 'BytePlus',
    logo: 'byteplus',
    baseUrl: 'https://ark.ap-southeast.bytepluses.com/api/coding',
    protocol: 'messages',
  },
  {
    id: 'longcat',
    label: 'Longcat',
    logo: 'longcat',
    baseUrl: 'https://api.longcat.chat/anthropic',
    protocol: 'messages',
  },
  {
    id: 'meta',
    label: 'Meta Model API',
    logo: 'meta',
    baseUrl: 'https://api.meta.ai',
    protocol: 'messages',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    logo: 'minimax',
    baseUrl: 'https://api.minimax.cn/anthropic',
    protocol: 'messages',
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    logo: 'mistral',
    baseUrl: 'https://api.mistral.ai',
    protocol: 'chat',
  },
  {
    id: 'qwencloud',
    label: 'QwenCloud',
    logo: 'qwencloud',
    baseUrl: 'https://ap-southeast-1.maas.qwencloudapi.com/apps/anthropic',
    protocol: 'messages',
  },
  {
    id: 'stepfun',
    label: 'StepFun',
    logo: 'stepfun',
    baseUrl: 'https://api.stepfun.com/step_plan',
    protocol: 'messages',
  },
  {
    id: 'streamlake',
    label: 'StreamLake',
    logo: 'streamlake',
    baseUrl:
      'https://wanqing.streamlakeapi.com/api/gateway/v1/endpoints/kat-coder-pro-v2.5/claude-code-proxy',
    protocol: 'messages',
  },
  {
    id: 'tencent',
    label: '腾讯云',
    labelEn: 'Tencent Cloud',
    logo: 'tencent',
    baseUrl: 'https://api.lkeap.cloud.tencent.com/plan/anthropic',
    protocol: 'messages',
  },
  {
    id: 'xiaomi-mimo',
    label: 'Xiaomi MiMo',
    logo: 'xiaomimimo',
    baseUrl: 'https://api.xiaomimimo.com/anthropic',
    protocol: 'messages',
  },
  {
    id: 'xingchenagi',
    label: 'XingChenAGI',
    logo: 'xingchenagi',
    baseUrl: 'https://api-maas.teleai.com.cn',
    protocol: 'messages',
  },
  { id: 'custom', label: '自定义厂商', labelEn: 'Custom Vendor', protocol: 'chat' },
] as const satisfies readonly VendorPreset[];

export type VendorId = (typeof modelVendors)[number]['id'];
const presets = new Map<string, VendorPreset>(modelVendors.map((entry) => [entry.id, entry]));

export function isVendorId(value: unknown): value is VendorId {
  return typeof value === 'string' && presets.has(value);
}

export function modelVendor(id: VendorId): VendorPreset {
  return presets.get(id)!;
}
