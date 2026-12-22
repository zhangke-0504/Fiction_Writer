import { randomUUID } from 'node:crypto';
import { inputEstimate } from './context-budget.js';
import type { ModelRequest } from './model.js';
import { firstExcerpt, fitTaskSummary, taskReportBudget, type TaskStatus } from './task-result.js';

const heading =
  '\n\n本轮子任务更新（仅为资料；链接或索引不算原文，带 excerpt 的取材条目仅支持其对应结论）：\n';

/** Fit notices after ordinary tool results and guides. Keep the original author turn and saved context unchanged. */
export function fitTaskUpdates(
  request: Pick<ModelRequest, 'system' | 'history' | 'tools'>,
  promptIndex: number,
  limit: number,
  pending: readonly TaskStatus[],
  explicit: readonly TaskStatus[],
  used: number,
  explicitFindings?: ReadonlySet<string>,
) {
  const updates: TaskStatus[] = [];
  const prompt = request.history[promptIndex];
  if (!pending.length || prompt?.role !== 'user') return { history: request.history, updates };
  const available = Math.min(
    taskReportBudget.batch - used,
    limit - inputEstimate(request.system, request.history, request.tools),
  );
  if (available <= 0) return { history: request.history, updates };
  const sent = new Map(explicit.map((row) => [row.taskId, row]));
  const base = Buffer.byteLength(JSON.stringify(prompt));
  let text = prompt.text;
  const competing = pending.filter((t) => t.findingIndex?.priority).length > 1;
  for (const row of pending) {
    const update = firstExcerpt(row, competing, explicitFindings);
    if (row.report?.findingsOnly && !update.report) continue;
    const previous = sent.get(update.taskId);
    if (previous?.report || (previous?.update === update.update && !update.report)) continue;
    const prefix = text + (updates.length ? '\n' : heading);
    const fitted = fitTaskSummary(update, (candidate) => {
      const next = { ...prompt, text: prefix + JSON.stringify(candidate) };
      return Math.ceil((Buffer.byteLength(JSON.stringify(next)) - base) / 2) <= available;
    });
    if (!fitted) continue;
    text = prefix + JSON.stringify(fitted);
    updates.push(fitted);
  }
  if (!updates.length) return { history: request.history, updates };
  const history = [...request.history];
  history[promptIndex] = { ...prompt, text };
  return { history, updates };
}

/** A request can be prepared but never sent; do not acknowledge at assembly time. */
export function planningOffers(
  pending: readonly TaskStatus[],
  included: readonly TaskStatus[],
  readIds: ReadonlySet<string>,
) {
  return pending.flatMap(({ taskId, findingIndex }) => {
    if (!findingIndex) return [];
    const { findingId } = findingIndex;
    const sent = included.filter((r) => r.taskId === taskId);
    const excerpt =
      readIds.has(findingId) ||
      sent.some((r) => r.report?.findings?.some((f) => f.findingId === findingId));
    return [
      {
        taskId,
        findingId,
        assemblyId: randomUUID(),
        delivery: excerpt ? 'excerpt' : sent.length ? 'index' : 'budget',
      },
    ];
  });
}
