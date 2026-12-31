import { createHash } from 'node:crypto';
import type { Manuscript } from '../../shared/contracts.js';
import type { WorkspaceService } from '../workspace.js';
import { AigcDetectionError } from './aigc-scoring.js';
import { object, ToolFailure, type LocalTool, type ReadToolContext } from './local-tool.js';

export const aigcToolName = 'aigc_text_detector';

type ScoreRow = [chapter: number, percent: number];
export interface AigcResult {
  mode: 'api' | 'local';
  scores: ScoreRow[];
  emptyChapters: number;
  emptyChapterNumbers?: number[];
  missingChapterIds?: string[];
  failedChapter?: number;
  remaining: number;
}

interface AigcBackend {
  mode: AigcResult['mode'];
  score: (body: string, signal: AbortSignal) => Promise<number>;
}

export function aigcScoreFingerprint(scores: readonly ScoreRow[]) {
  return createHash('sha256').update(JSON.stringify(scores)).digest('hex');
}

export function aigcTool(
  workspace: Pick<WorkspaceService, 'readIndexed' | 'readSelectedChapters'>,
  bookId: string,
  backend: () => Promise<AigcBackend>,
): LocalTool<ReadToolContext> {
  return {
    name: aigcToolName,
    description:
      '只读检测当前小说已保存章节正文的 AI 率（检测估计，百分比）。可一次处理单章、指定多章、连续章号或整书。scores 每行是 [章号, 百分比]。最终按目录逐行展示每个分数，说明空章、失败和未处理结果。',
    discovery: {
      purpose: '检测小说章节 AI 率',
      aliases: ['AI率', 'AIGC检测', '整书AI检测', 'AI score'],
    },
    schema: object(
      {
        scope: {
          type: 'string',
          enum: ['chapters', 'range', 'wholeBook'],
          description:
            'chapters 使用章节 ID；range 使用包含两端的目录章号（单章可填相同起止）；wholeBook 查整书',
        },
        chapterIds: { type: 'array', items: { type: 'string' }, description: '指定章节的稳定 ID' },
        first: { type: 'integer', description: '连续范围的起始章号' },
        last: { type: 'integer', description: '连续范围的结束章号' },
      },
      ['scope'],
    ),
    async execute({ scope, chapterIds, first, last }, { signal }) {
      const active = await backend();
      const result: AigcResult = { mode: active.mode, scores: [], emptyChapters: 0, remaining: 0 };
      let targets: Manuscript[];
      if (scope === 'chapters' && Array.isArray(chapterIds) && chapterIds.length) {
        const ids = new Set<string>(chapterIds);
        targets = await workspace.readSelectedChapters(bookId, signal, ({ id }) => ids.has(id), ids);
        for (const doc of targets) ids.delete(doc.id);
        if (ids.size) result.missingChapterIds = [...ids];
      } else if (
        scope === 'range' &&
        Number.isSafeInteger(first) &&
        Number.isSafeInteger(last) &&
        first <= last
      ) {
        targets = await workspace.readSelectedChapters(
          bookId,
          signal,
          ({ fields: { order } }) => order! >= first && order! <= last,
        );
        if (!targets.length) throw new ToolFailure('missing', '指定范围内没有章节。');
      } else if (scope === 'wholeBook') {
        const { documents } = await workspace.readIndexed(bookId, signal);
        targets = documents.filter(({ type }) => type === 'chapter');
      } else {
        throw new ToolFailure('input_validation', '请指定章节 ID、有效起止章号或整书范围。');
      }
      const empty = targets.filter(({ body }) => !body.trim()).map(({ fields }) => fields.order!);
      result.emptyChapters = empty.length;
      if (scope !== 'wholeBook' && empty.length) result.emptyChapterNumbers = empty;
      const withBody = targets.filter(({ body }) => body.trim());
      for (const { fields, body } of withBody) {
        signal.throwIfAborted();
        try {
          const score = await active.score(body, signal);
          result.scores.push([fields.order!, score]);
        } catch (error) {
          signal.throwIfAborted();
          result.failedChapter = fields.order!;
          result.remaining = withBody.length - result.scores.length - 1;
          if (error instanceof AigcDetectionError) {
            throw new ToolFailure(
              error.reason === 'network' ? 'network' : 'tool_failed',
              error.message,
              result,
            );
          }
          throw new ToolFailure(
            'tool_failed',
            'AI 文本检测未完成。可在「常规」查看检测方式和本地模型状态。',
            result,
          );
        }
      }
      return result;
    },
    onResultDispatched({ value }, report) {
      const result = value as AigcResult | undefined;
      if (result)
        report('aigc.result_dispatched', {
          mode: result.mode,
          scoreCount: result.scores.length,
          emptyChapters: result.emptyChapters,
          fingerprint: aigcScoreFingerprint(result.scores),
        });
    },
  };
}
