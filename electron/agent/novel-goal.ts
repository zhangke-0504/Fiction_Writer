import type { ChatLine, DocRef, Manuscript } from '../../shared/contracts.js';
import { docKey, isId } from '../documents.js';
import { chapterAssetRequirements } from './chapter-context.js';

export const maxGoalChapters = 10_000;
export const goalChapterPageSize = 64;
export const legacyGoalChapterLimit = 80;
export const maxGoalAssets = 2048;
export type GoalAsset = DocRef & { type: 'subject' | 'clue' };
export function validGoalAssets(input: unknown): input is GoalAsset[] {
  return (
    Array.isArray(input) &&
    input.length <= maxGoalAssets &&
    input.every(
      (row) =>
        !!row && typeof row === 'object' && ['subject', 'clue'].includes(row.type) && isId(row.id),
    )
  );
}
export function validChapterIds(input: unknown): input is string[] {
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.length <= maxGoalChapters &&
    input.every(isId) &&
    new Set(input.map((id) => id.toLowerCase())).size === input.length
  );
}
export const sameChapterIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/** Session history stores references to user messages, never another copy of creative instructions. */
export interface NovelTaskState {
  chapterIds: string[];
  expectedChapters?: number;
  originalLine: number;
  amendmentLine?: number;
  knownCatalog: string[];
  pendingReferences: string[];
  requiredAssets?: GoalAsset[];
  failedChapterId?: string;
}
export const goalChapterCount = (task: NovelTaskState) =>
  task.expectedChapters ?? task.chapterIds.length;
export const pendingChapterRegistration = (task: NovelTaskState) =>
  task.chapterIds.length < goalChapterCount(task);
export interface NovelContinuation {
  task: NovelTaskState;
  originalDirection: string;
  amendedDirection?: string;
}
export function readNovelTask(input: unknown, messages: ChatLine[]): NovelTaskState | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const task = input as NovelTaskState;
  const userLine = (i: number) => Number.isSafeInteger(i) && i >= 0 && messages[i]?.role === 'user';
  const registered = Array.isArray(task.chapterIds) ? new Set(task.chapterIds) : undefined;
  if (
    !validChapterIds(task.chapterIds) ||
    (task.expectedChapters !== undefined &&
      (!Number.isSafeInteger(task.expectedChapters) ||
        task.expectedChapters < task.chapterIds.length ||
        task.expectedChapters > maxGoalChapters)) ||
    !userLine(task.originalLine) ||
    (task.amendmentLine !== undefined && !userLine(task.amendmentLine)) ||
    !Array.isArray(task.knownCatalog) ||
    !task.knownCatalog.every((id) =>
      pendingChapterRegistration(task) ? isId(id) : registered?.has(id),
    ) ||
    !Array.isArray(task.pendingReferences) ||
    !task.pendingReferences.every((key) => {
      if (typeof key !== 'string') return false;
      const [type, id, extra] = key.split('/');
      return !extra && ['outline', 'subject', 'clue', 'chapter'].includes(type) && isId(id);
    }) ||
    (task.requiredAssets !== undefined && !validGoalAssets(task.requiredAssets)) ||
    (task.failedChapterId !== undefined && !task.chapterIds.includes(task.failedChapterId))
  )
    return undefined;
  return {
    chapterIds: [...task.chapterIds],
    ...(task.expectedChapters !== undefined && { expectedChapters: task.expectedChapters }),
    originalLine: task.originalLine,
    amendmentLine: task.amendmentLine,
    knownCatalog: [...new Set(task.knownCatalog)],
    pendingReferences: [...new Set(task.pendingReferences)],
    requiredAssets: task.requiredAssets?.map(({ type, id }) => ({ type, id })),
    failedChapterId: task.failedChapterId,
  };
}
