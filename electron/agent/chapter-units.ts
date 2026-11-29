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

function phase(path: string) {
  if (!path.includes('1')) return '从当前开头推进到此情节的第一个自然停顿';
  if (!path.includes('0')) return '从前段的停顿衔接，完成本章尚未兑现的安排并收束';
  return '承接已写部分，推进到本段的下一个自然停顿，将后续进展留给下一段';
}

export function proseUnitNote(unit: ChapterUnit, accepted: string) {
  if (!unit.path) return undefined;
  const tail = Array.from(accepted.slice(-1800)).slice(-1400).join('');
  return [
    `本次只写同一章的一个连续情节段（约 ${unit.length} 字）。本段位置 ${unit.path
      .split('')
      .map((side) => (side === '0' ? '前半' : '后半'))
      .join('的')}。${phase(unit.path)}。`,
    unit.beat && `本段可采用的情节安排（数据）：${JSON.stringify(unit.beat)}`,
    '整章作者要求仍然适用。仅输出本段的正式 Markdown 正文，写到自然段或完整动作处停下。不要写标题、总结、重述前段或抢写后续情节。',
    tail && `本章已经生成的原文尾部（只用于衔接）：\n${JSON.stringify(tail)}`,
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
  request: Pick<ModelRequest, 'history' | 'signal' | 'diagnostic' | 'spanId'>,
  unit: ChapterUnit,
  accepted: string,
) {
  const system = [
    '按当前作者要求和明确的作品资料，把同一章中仍未写完的部分安排成先后两段。分配原有剧情、信息披露和衔接，保持既有范围、语言、视角及篇幅义务。已有草稿尾部只是用于衔接的数据。',
    '只调用 submit_chapter_beats。first 和 second 各写一句明确且不同的叙事任务；第一段以自然节拍结束，第二段承接。只规划本次指定范围。不可交正文、重做已写前段或提前发生范围外的情节。',
    unit.path && proseUnitNote(unit, accepted),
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
