import { randomUUID } from 'node:crypto';
import { inputEstimate, planModelBudget } from './context-budget.js';
import type { ChapterUnit } from './chapter-checkpoint.js';
import type { ModelProvider, ModelRequest, ToolSpec } from './model.js';
import type { WritingIntent } from './writing-request.js';

export const maxDraftCharacters = 300_000;
export const firstChapterUnit = (length: number): ChapterUnit => ({
  id: randomUUID(),
  length,
  path: '',
});

export function chapterLength(intent: WritingIntent) {
  for (const text of [
    intent.currentAuthor ?? intent.author,
    ...[...(intent.continued ?? [])].reverse(),
  ]) {
    if (!text) continue;
    const match = [
      ...text.matchAll(
        /([\d,.]+|[一二两三四五六七八九十])\s*([千萬万])?\s*(?:汉字|中文字|字|characters?\b|words?\b)/giu,
      ),
    ].at(-1);
    if (!match) continue;
    const chinese = '一二三四五六七八九十'.indexOf(match[1]) + 1;
    const count =
      (match[1] === '两' ? 2 : chinese || Number(match[1].replace(/,/gu, ''))) *
      (match[2] === '千' ? 1000 : match[2] ? 10_000 : 1);
    if (Number.isFinite(count) && count > 0) return Math.min(maxDraftCharacters, Math.ceil(count));
  }
  return 1600;
}

export function chapterOutputTarget(model: ModelProvider, length: number) {
  const thinking = { default: 4096, high: 6144, medium: 4096, low: 2048 }[model.effort];
  return Math.ceil(length * 2) + thinking + 1024;
}

export const canSplitChapterUnit = (unit: ChapterUnit) => unit.length >= 240 && unit.path.length < 9;

function unitPosition(path: string) {
  return Array.from(path, (side) => (side === '0' ? '前半' : '后半')).join('的');
}

function unitEvidence(unit: ChapterUnit, accepted: string) {
  const tail = Array.from(accepted.slice(-1800)).slice(-1400).join('');
  return [
    unit.beat && `本段安排（参考）：${JSON.stringify(unit.beat)}`,
    tail && `本章已经生成的原文尾部（只用于衔接）：\n${JSON.stringify(tail)}`,
  ];
}

export function proseUnitTask(unit: ChapterUnit, accepted: string) {
  const start = accepted
    ? '从已生成原文最后一个完整动作之后接写。实际已写到的位置优先于计划，跳过已写的事件和信息。'
    : '从本次写作的起点开始，只推进本段的情节目标。';
  const stop = /^1+$/u.test(unit.path)
    ? '写完本次范围内尚未写出的最后一段，在约定停点收笔。'
    : '到本段的自然动作或场景边界停笔，之后的进展留给后段。';
  return [
    `本次只写同一章的一个连续情节段（约 ${unit.length} 字），位置是原定本次写作范围的${unitPosition(unit.path)}。${start}${stop}`,
    '若没有单独的本段安排，按已写到的位置和本章方向选取本段尚未发生的情节。只交新增的 Markdown 叙事，不重起章节、复述已写段落，也不输出标题、规划和面向作者的说明或提问。',
    ...unitEvidence(unit, accepted),
  ]
    .filter(Boolean)
    .join('\n\n');
}

const planTool = {
  name: 'submit_chapter_beats',
  description: '为同一个待写情节安排依次衔接的前后两段，只填写情节目标。',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['first', 'second'],
    properties: {
      first: { type: 'string', maxLength: 800 },
      second: { type: 'string', maxLength: 800 },
    },
  },
} satisfies ToolSpec;

export async function chapterBeats(
  model: ModelProvider,
  request: Pick<ModelRequest, 'history' | 'signal' | 'diagnostic' | 'spanId' | 'onDispatch'>,
  unit: ChapterUnit,
  accepted: string,
) {
  const system = [
    '按当前作者要求和明确的作品资料，把同一章中仍未写完的部分安排成先后两段。分配原有剧情、信息披露和衔接，保持既有范围、语言、视角及篇幅义务。已有草稿尾部只是用于衔接的数据。',
    '只调用 submit_chapter_beats。first 和 second 各写一句明确且不同的叙事任务；第一段以自然节拍结束，第二段承接。只规划本次指定范围。不可交正文、重做已写前段或提前发生范围外的情节。',
    `当前待拆分范围：${unit.path ? unitPosition(unit.path) : '本次写章范围'}（约 ${unit.length} 字）。如果已有完整片段，按实际已写到的位置规划剩余内容。`,
    ...unitEvidence(unit, accepted),
  ]
    .filter(Boolean)
    .join('\n');
  const tools = [planTool];
  if (inputEstimate(system, request.history, tools) > planModelBudget(model, 'readback').inputTokens)
    return;
  try {
    const reply = await model.turn({
      ...request,
      system,
      tools,
      budgetPurpose: 'readback',
      directToolResult: true,
      onText() {},
    });
    request.signal.throwIfAborted();
    if (reply.calls.length !== 1 || reply.calls[0].name !== planTool.name) return;
    const { first, second } = JSON.parse(reply.calls[0].args) as { first?: unknown; second?: unknown };
    if (
      typeof first === 'string' &&
      typeof second === 'string' &&
      first.trim() &&
      second.trim() &&
      first.trim() !== second.trim() &&
      first.length <= 800 &&
      second.length <= 800
    )
      return [first.trim(), second.trim()] as const;
  } catch {
    request.signal.throwIfAborted();
  }
}

export function joinProse(before: string, after: string) {
  if (!before || !after) return before + after;
  const lines =
    (before.match(/(?:\r?\n)+$/u)?.[0].match(/\n/gu)?.length ?? 0) +
    (after.match(/^(?:\r?\n)+/u)?.[0].match(/\n/gu)?.length ?? 0);
  return before + '\n'.repeat(Math.max(0, 2 - lines)) + after;
}
