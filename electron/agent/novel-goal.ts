import type { ChatLine, DocRef, Manuscript } from '../../shared/contracts.js';
import type { DiagnosticFeedback, FeedbackDetail, GoalAssetKind } from '../../shared/feedback.js';
import { docKey, isId } from '../documents.js';
import { chapterAssetRequirements } from './chapter-context.js';
import { clueAnchors, hasStoryDescription } from './story-notes.js';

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
/** Model-facing reference only; the scope tool still verifies the current author's intent. */
export const savedResumeToolName = 'book_resume_saved_goal';
export interface SavedWholeBookResume {
  item: { operation: 'novel.resume'; id: string; purpose: string };
  total: number;
  registered: number;
  done: number;
  competingLocalWork: boolean;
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

export function inspectNovelGoal(
  {
    documents,
    diagnostics,
    diagnosticFeedback,
  }: {
    documents: Manuscript[];
    diagnostics: string[];
    diagnosticFeedback?: (DiagnosticFeedback | null)[];
  },
  chapterIds: readonly string[],
  rejectedReferences: readonly string[] = [],
  knownCatalog: readonly string[] = [],
  requiredAssets: readonly GoalAsset[] = [],
) {
  const chapters = documents.filter((doc) => doc.type === 'chapter');
  const byId = new Map(chapters.map((doc) => [doc.id, doc]));
  const targetIds = new Set(chapterIds);
  const targetedChapters = chapters.filter(({ id }) => targetIds.has(id));
  const existing = chapterIds.filter((id) => byId.has(id));
  const missingChapters = chapterIds.filter((id) => !byId.has(id));
  const unexpectedChapters = chapters.filter((doc) => !targetIds.has(doc.id)).map((doc) => doc.id);
  const removedFromCatalog = knownCatalog.filter((id) => !byId.has(id));
  const catalogConflict =
    unexpectedChapters.length > 0 ||
    removedFromCatalog.length > 0 ||
    !sameChapterIds(
      existing,
      targetedChapters.map((doc) => doc.id),
    ) ||
    new Set(chapters.map((doc) => doc.fields.order)).size !== chapters.length;
  const firstUnwritten = chapterIds.find((id) => !byId.get(id)?.body.trim());
  const unwritten = chapterIds.filter((id) => !byId.get(id)?.body.trim());
  const missingAssets: string[] = [],
    essentials: GoalAssetKind[] = [];
  const documentMap = new Map(documents.map((doc) => [docKey(doc), doc]));
  const targeted = new Map<string, DocRef>(requiredAssets.map((row) => [docKey(row), row]));
  const requirements = chapterAssetRequirements(documents);
  for (const chapter of targetedChapters)
    for (const row of requirements(chapter)) targeted.set(docKey(row), row);
  // Existing linked subjects stay part of any explicitly requested clue, even if the note is still empty.
  for (const ref of targeted.values()) {
    if (ref.type !== 'clue') continue;
    const clue = documentMap.get(docKey(ref));
    for (const id of clue?.fields.subjectIds ?? [])
      targeted.set(`subject/${id}`, { type: 'subject', id });
  }
  const validClue = (doc: Manuscript) => {
    const { setup, payoff } = clueAnchors(doc, chapters);
    return (
      hasStoryDescription(doc.body) &&
      !!setup &&
      !!payoff &&
      targetIds.has(setup.id) &&
      targetIds.has(payoff.id) &&
      (setup.fields.order ?? 0) <= (payoff.fields.order ?? 0) &&
      (doc.fields.subjectIds ?? []).every((id) =>
        hasStoryDescription(documentMap.get(`subject/${id}`)?.body ?? ''),
      )
    );
  };
  const missingAssetRefs = [...targeted.values()].filter((ref) => {
    const doc = documentMap.get(docKey(ref));
    return !doc || (ref.type === 'clue' ? !validClue(doc) : !hasStoryDescription(doc.body));
  });
  if (!documents.some((doc) => doc.type === 'outline' && doc.body.trim())) {
    missingAssets.push('全书大纲');
    essentials.push('outline');
  }
  if (!documents.some((doc) => doc.type === 'subject' && hasStoryDescription(doc.body))) {
    missingAssets.push('带说明的主体');
    essentials.push('subjectDescription');
  }
  if (!documents.some((doc) => doc.type === 'clue' && validClue(doc))) {
    missingAssets.push('有说明且关联埋设与回收章节的伏笔');
    essentials.push('cluePlacement');
  }
  if (missingAssetRefs.length)
    missingAssets.push(
      `需补说明或有效关联：${missingAssetRefs.slice(0, 12).map(docKey).join('、')}${missingAssetRefs.length > 12 ? ` 等 ${missingAssetRefs.length} 项` : ''}`,
    );
  const catalogReady = !catalogConflict && !missingChapters.length && !diagnostics.length;
  const ready = catalogReady && !missingAssets.length && !rejectedReferences.length;
  const result = {
    chapterIds,
    done: chapterIds.length - unwritten.length,
    total: chapterIds.length,
    firstUnwritten,
    unwritten,
    missingChapters,
    unexpectedChapters,
    removedFromCatalog,
    catalogConflict,
    missingAssets,
    missingAssetRefs: missingAssetRefs.slice(0, 24),
    catalogReady,
    diagnostics: diagnostics.slice(0, 8).map((entry) => entry.slice(0, 300)),
    rejectedReferences,
    ready,
    complete: ready && !unwritten.length,
  };
  const feedback = {
    firstDiagnostic: diagnosticFeedback?.[0],
    essentials,
    references: missingAssetRefs.slice(0, 12).map(docKey),
    count: missingAssetRefs.length,
  };
  // Keep the model-facing goal result unchanged. This metadata is only used for UI feedback.
  return Object.defineProperty(result, 'feedback', { value: feedback }) as typeof result & {
    feedback?: typeof feedback;
  };
}
export type NovelCheck = ReturnType<typeof inspectNovelGoal>;
export function goalProblem(check: NovelCheck) {
  return goalProblemDetail(check)?.text;
}

export function goalProblemDetail(check: NovelCheck): FeedbackDetail | undefined {
  if (check.removedFromCatalog.length) {
    const chapters = check.removedFromCatalog.slice(0, 4);
    return {
      text: `原目录中的章节已缺失或无法读取：${chapters.join('、')}，请先核对现稿。`,
      feedback: { id: 'goalCatalogChaptersMissing', params: { chapters } },
    };
  }
  if (check.catalogConflict)
    return {
      text: '现有章节顺序、数量或 ID 与目标不一致，请先核对目录。',
      feedback: { id: 'goalCatalogConflict' },
    };
  if (check.diagnostics.length)
    return {
      text: `请先修正作品：${check.diagnostics[0]}`,
      feedback: {
        id: 'goalRepairNovel',
        params: {
          diagnostic: {
            text: check.diagnostics[0],
            feedback: check.feedback?.firstDiagnostic?.feedback,
          },
          scope: check.feedback?.firstDiagnostic?.scope,
        },
      },
    };
  if (check.rejectedReferences.length) {
    const references = check.rejectedReferences.slice(0, 4);
    return {
      text: `这些资料的引用仍待修正：${references.join('、')}`,
      feedback: { id: 'goalRepairReferences', params: { references } },
    };
  }
  if (check.missingChapters.length) {
    const chapters = check.missingChapters.slice(0, 4);
    return {
      text: '目录中缺少：' + chapters.join('、'),
      feedback: { id: 'goalChaptersMissing', params: { chapters } },
    };
  }
  if (check.missingAssets.length) {
    const details = check.feedback;
    return {
      text: `缺少：${check.missingAssets.join('、')}`,
      feedback: details
        ? {
            id: 'goalAssetsMissing',
            params: {
              essentials: details.essentials,
              references: details.references,
              count: details.count,
            },
          }
        : undefined,
    };
  }
  if (check.firstUnwritten)
    return {
      text: `下一空白章：${check.firstUnwritten}`,
      feedback: { id: 'goalNextBlankChapter', params: { chapter: check.firstUnwritten } },
    };
}
