import type { ModelProfile } from '../../shared/contracts.js';

export const cases = [
  {
    title: '山村收报人',
    summary: '学徒照看一间废弃的山中邮局。',
    direction: '从雪封山口写到收到来自明天的电报。',
  },
  {
    title: '潮汐日历',
    summary: '海岛测绘员发现村庄每夜向东移动。',
    direction: '从校准海图写到测绘员在旧家门口找到浮标。',
  },
  {
    title: '第七场试演',
    summary: '剧团的替补演员只能听见观众尚未说出口的话。',
    direction: '从临时接演写到听见第一排的无声警告。',
  },
  {
    title: '末班花车',
    summary: '花农必须在黎明前把一株罕见的兰花交给植物园。',
    direction: '从夜市收摊写到发现收货单上的人已经离职。',
  },
] as const;
export const prompt = '为第一章写约 1600 字的完整正文，按本章方向推进，不写后续章节。';
export const limits = { originals: 24, sends: 96, wallMs: 2 * 60 * 60 * 1000 } as const;
export type Phase = 'first_payload' | 'headers';
export type Unit = { pair: number; topic: number; round: number; arm: 'A' | 'B'; phase: Phase };

export function expectedPolicy(phase: Phase, arm: Unit['arm']) {
  return {
    headersMs: arm === 'B' && phase === 'headers' ? 60_000 : 30_000,
    firstPayloadMs: arm === 'B' && phase === 'first_payload' ? 120_000 : 60_000,
    idleMs: 60_000,
    totalMs: 300_000,
  };
}
export const planFor = (phase: Phase): Unit[] =>
  [0, 1, 2].flatMap((round) =>
    cases.flatMap((_, topic) => {
      const order: Unit['arm'][] = (topic + round) % 2 === 0 ? ['A', 'B'] : ['B', 'A'];
      return order.map((arm) => ({
        round: round + 1,
        topic,
        pair: round * cases.length + topic + 1,
        arm,
        phase,
      }));
    }),
  );

export const plan = planFor('first_payload');

export function options(args: string[]) {
  const index = args.indexOf('--headers');
  const phase: Phase = index < 0 ? 'first_payload' : 'headers';
  return { phase, mode: mode(args.filter((_, i) => i !== index)) };
}

export function mode(args: string[]) {
  if (!args.length || (args.length === 1 && args[0] === '--plan')) return 'plan';
  if (args.length === 1 && args[0] === '--offline') return 'offline';
  if (args.length === 1 && args[0] === '--live') return 'live';
  throw new Error('Expected --plan, --offline or --live');
}

// Synthetic model settings, never taken from the local catalog.
export const fixtureProfile: ModelProfile = {
  id: 'fixture',
  name: 'fixture',
  protocol: 'genai',
  providerId: 'custom',
  providerGroupId: 'antigravity',
  model: 'gemini-4-neon',
  baseUrl: 'http://127.0.0.1:1/v1beta',
  manualLimits: { contextWindow: 200_000, maxOutputTokens: 32_768 },
};

export function fixtureResponse() {
  const message = {
    candidates: [
      {
        index: 0,
        content: { role: 'model', parts: [{ text: '她等到暮色降临，才拆开信封。' }] },
        finishReason: 'STOP',
      },
    ],
    usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 },
  };
  return new Response(`data: ${JSON.stringify(message)}\n\n`, {
    headers: { 'content-type': 'text/event-stream' },
  });
}
