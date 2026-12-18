import { isDeepStrictEqual } from 'node:util';
import type { Change, DocRef, InvalidReference, Manuscript } from '../shared/contracts.js';
import type { ReviewMapping } from '../shared/edit-review.js';
import {
  docKey,
  documentReferences,
  parseDocument,
  referenceIssues,
  referenceKey,
  renderDocument,
  storyBeats,
  unlinkRemoved,
  WorkspaceError,
} from './documents.js';
import type { EditReviewOrigin, ReviewReferenceField } from './workspace.js';

export interface PlanningOptions {
  desktopDocument?: boolean;
  autosaveId?: string;
  origin?: EditReviewOrigin;
  writerSessionId?: string;
  coupled?: boolean;
  reviewUndo?: boolean;
  reviewMapping?: ReviewMapping;
}
export interface PlanningRequest {
  changes: Change[];
  options?: PlanningOptions;
  guards: readonly DocRef[];
  bindNewClues: boolean;
  expectedChapterPlacement?: string;
}
type PlanItem = { ref: DocRef; expect: string | null; text?: string };
type MatchesRevision = (ref: DocRef, expect: string | null, observed?: string) => Promise<boolean>;
const refOf = ({ type, id }: DocRef): DocRef => ({ type, id });
const repairLimit = 64;

/** Build the ordered replacement set before claiming any derived documents. */
export async function planChanges(
  { changes, options }: PlanningRequest,
  documents: Manuscript[],
  hasDiagnostics: boolean,
  matchesRevision: MatchesRevision,
  startReferences?: () => void,
) {
  const original = new Map(documents.map((doc) => [docKey(doc), doc])),
    projected = new Map(original);
  const planned = new Map<string, PlanItem>();
  const removed = new Set<string>();
  for (const change of changes) {
    const ref = refOf(change),
      key = docKey(ref);
    if (!(await matchesRevision(ref, change.expect)))
      throw new WorkspaceError(`${key} 的文件已变化，请重新读取`, 'conflict', {
        id: 'documentFileChanged',
        params: { document: key },
      });
    if (options?.autosaveId) {
      const before = original.get(key);
      if (
        changes.length !== 1 ||
        'delete' in change ||
        !before ||
        !change.expect ||
        before.revision !== change.expect
      )
        throw new WorkspaceError('自动保存目标已变化', 'conflict');
      if (!change.body.trim() && (before.body.trim() || ref.type === 'book'))
        throw new WorkspaceError('请手动保存', 'manual_required');
    }
    if ('delete' in change) {
      if (ref.type === 'book' || ref.type === 'outline')
        throw new WorkspaceError('不能通过资产删除操作删除基本信息或大纲', undefined, {
          id: 'writeProtectedDocument',
        });
      projected.delete(key);
      removed.add(key);
      planned.set(key, { ref, expect: change.expect });
    } else {
      if (ref.type === 'book' && change.expect === null)
        throw new WorkspaceError('请通过书库新建小说', undefined, { id: 'writeCreateFromLibrary' });
      const text = renderDocument(
        ref,
        options?.autosaveId ? original.get(key)!.fields : change.fields,
        change.body,
      );
      projected.set(key, parseDocument(ref, Buffer.from(text)));
      planned.set(key, { ref, expect: change.expect, text });
    }
  }
  startReferences?.();
  const priorBeats = storyBeats(original.get('outline/outline')?.body ?? '');
  const nextBeats = storyBeats(projected.get('outline/outline')?.body ?? '');
  if (planned.has('outline/outline') && new Set(nextBeats).size !== nextBeats.length)
    throw new WorkspaceError('大纲里存在重复的情节点 ID', undefined, { id: 'writeDuplicateBeats' });
  const removedBeats = new Set(priorBeats.filter((id) => !nextBeats.includes(id)));
  if (options?.autosaveId && removedBeats.size && hasDiagnostics)
    throw new WorkspaceError('无法核对关联，请手动保存', 'manual_required');
  const addedBeats = new Set(nextBeats.filter((id) => !priorBeats.includes(id)));
  const referenceFields = new Map<string, ReviewReferenceField[]>();
  if (removed.size || removedBeats.size)
    for (const [key, doc] of projected) {
      const cleanup = unlinkRemoved(doc, removed, removedBeats);
      if (cleanup.changed) {
        // This contract also allows unrelated foreground reads to proceed during the write.
        if (options?.autosaveId) throw new WorkspaceError('涉及关联，请手动保存', 'manual_required');
        if (options?.reviewUndo)
          throw new WorkspaceError('撤回会修改审阅范围外的关联。', 'invalid_references', {
            id: 'documentInvalidReferences',
            params: { document: key, references: [...removedBeats] },
          });
        if (options?.origin && removedBeats.size) {
          const fields = (['beatIds', 'setupBeatId', 'payoffBeatId'] as const).filter(
            (field) =>
              JSON.stringify(doc.fields[field]) !== JSON.stringify(cleanup.fields[field]) &&
              JSON.stringify(original.get(key)?.fields[field]) === JSON.stringify(doc.fields[field]),
          );
          if (fields.length) referenceFields.set(key, fields);
        }
        const ref = refOf(doc),
          text = renderDocument(ref, cleanup.fields, cleanup.body);
        projected.set(key, parseDocument(ref, Buffer.from(text)));
        planned.set(key, {
          ref,
          expect: planned.get(key)?.expect ?? original.get(key)?.revision ?? null,
          text,
        });
      }
    }
  if (options?.origin && addedBeats.size)
    for (const [key, doc] of projected) {
      const before = original.get(key);
      if (!before || !planned.has(key)) continue;
      const fields = (['beatIds', 'setupBeatId', 'payoffBeatId'] as const).filter((field) => {
        const value = doc.fields[field];
        return (
          JSON.stringify(value) !== JSON.stringify(before.fields[field]) &&
          (typeof value === 'string' ? addedBeats.has(value) : value?.some((id) => addedBeats.has(id)))
        );
      });
      if (fields.length)
        referenceFields.set(key, [...new Set([...(referenceFields.get(key) ?? []), ...fields])]);
    }
  const ordered = [...planned.values()].sort(
    (a, b) => Number(a.text === undefined) - Number(b.text === undefined),
  );

  return {
    original,
    projected,
    planned,
    ordered,
    removed,
    removedBeats,
    referenceFields,
    priorBeats,
    nextBeats,
  };
}
type Plan = Awaited<ReturnType<typeof planChanges>>;

/** The full path validates references after the session has claimed all planned targets. */
export function invalidPlanReferences(plan: Plan, bindNewClues: boolean) {
  const { original, projected, planned, ordered, priorBeats, nextBeats } = plan;
  const keys = new Set(projected.keys()),
    previous = new Set(original.keys()),
    beforeBeats = new Set(priorBeats),
    afterBeats = new Set(nextBeats);
  for (const [key, item] of planned)
    if (item.text !== undefined) {
      const old = original.get(key);
      const broken = old && referenceIssues(old, previous, beforeBeats);
      const invalid = [...referenceIssues(projected.get(key)!, keys, afterBeats)]
        .filter(([identity]) => !broken?.has(identity))
        .map(([, issue]) => ({ document: item.ref, ...issue }));
      if (invalid.length) return invalid.slice(0, repairLimit);
    }
  if (bindNewClues)
    for (const item of ordered) {
      if (item.ref.type !== 'clue' || item.expect !== null || item.text === undefined) continue;
      const { setupChapterId, payoffChapterId } = projected.get(docKey(item.ref))!.fields;
      const missing = [setupChapterId, payoffChapterId].some(
        (id) => !id || !previous.has(`chapter/${id}`),
      );
      if (missing)
        throw new WorkspaceError(
          `${docKey(item.ref)}：新增伏笔须用现有章节设置埋设和回收点（setupChapterId、payoffChapterId）`,
          'unbound_foreshadowing',
          { id: 'documentClueNeedsChapters', params: { document: docKey(item.ref) } },
        );
    }
}

export function invalidReferenceError(invalid: InvalidReference[]) {
  const key = docKey(invalid[0].document);
  const targets = [...new Set(invalid.map((issue) => referenceKey(issue.target)))].slice(0, 6);
  return new WorkspaceError(`${key}：无效引用 ${targets.join('、')}`, 'invalid_references', {
    id: 'documentInvalidReferences',
    params: { document: key, references: targets },
  });
}

/** Null means absent or invalid, undefined means the available evidence is insufficient. */
type ReadCurrent = (ref: DocRef) => Promise<Manuscript | null | undefined>;

/** Return a fallback reason only while the request is still entirely read-only. */
export async function planBody(
  request: PlanningRequest,
  readCurrent: ReadCurrent,
  matchesRevision: MatchesRevision,
  startReferences?: () => (() => void) | undefined,
): Promise<string | { plan: Plan; invalid?: InvalidReference[] }> {
  const { changes, options, guards, bindNewClues, expectedChapterPlacement } = request;
  if (changes.length !== 1) return 'batch';
  if (
    !options?.desktopDocument ||
    options.origin ||
    options.writerSessionId ||
    options.coupled ||
    options.reviewUndo
  )
    return 'managed';
  if (guards.length || bindNewClues || expectedChapterPlacement !== undefined) return 'guard';
  const change = changes[0];
  if ('delete' in change || !change.expect || change.type === 'outline') return 'structure';
  const mapping = options.reviewMapping;
  if (
    mapping &&
    (mapping.base !== change.expect ||
      !Number.isSafeInteger(mapping.generation) ||
      !Array.isArray(mapping.ranges))
  )
    return 'mapping';
  const before = await readCurrent(refOf(change));
  if (!before) return 'target';
  if (
    !options.autosaveId &&
    before.revision === change.expect &&
    (change.body === before.body || !isDeepStrictEqual(change.fields, before.fields))
  )
    return 'fields';

  // A single existing non-outline body has no derived writes. Reuse every rendering and
  // validation rule, supplying the revision from the full bytes we just read.
  const plan = await planChanges(request, [before], false, (ref, expected) =>
    matchesRevision(ref, expected, before.revision),
  );
  const ref = plan.ordered[0].ref;
  const after = plan.projected.get(docKey(ref))!;
  if (!isDeepStrictEqual(before.fields, after.fields)) return 'fields';
  if (mapping && after.body !== change.body) return 'mapping';

  const stop = startReferences?.();
  try {
    // The two target sets are identical. A reference present on both sides either
    // succeeds twice or is an existing error, including references in metadata.
    const previous = documentReferences(before);
    const invalid: InvalidReference[] = [];
    for (const [identity, issue] of documentReferences(after)) {
      if (previous.has(identity)) continue;
      const { type, id } = issue.target;
      if (type === 'beat' || issue.field !== 'body') return 'fields';
      if (type === ref.type && id === ref.id) continue;
      const target = await readCurrent({ type, id });
      if (target === undefined) return 'dependency';
      if (!target) invalid.push({ document: ref, ...issue });
      if (invalid.length === repairLimit) break;
    }
    return invalid.length ? { plan, invalid } : { plan };
  } finally {
    stop?.();
  }
}
