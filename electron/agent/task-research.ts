import { bookReadFragments, type ReadHandoff } from './active-book-evidence.js';
import {
  mergeTaskRange,
  type TaskReference,
  type TaskReport,
  type TaskWebSource,
} from './task-result.js';
import { webSourceFingerprint } from './web-research.js';

type Range = [number, number];
type BookSource = Extract<TaskReference, { revision: string }>;
type ReadWebSource = Extract<TaskWebSource, { kind: 'read' }>;
const bookKey = ({ type, id, revision }: BookSource) => JSON.stringify([type, id, revision]);
const covered = (ranges: Range[] | undefined, [from, to]: Range) =>
  ranges?.some(([start, end]) => start <= from && end >= to) ?? false;

/** Credits only report references supported by this task's actual model handoffs, not tool execution alone. */
export class TaskResearch {
  private readonly deliveredBook = new Map<string, Range[]>();
  private readonly deliveredWeb = new Map<string, ReadWebSource>();
  private readonly reportedBook = new Map<string, Range[]>();
  private readonly reportedWeb = new Set<string>();
  private progress = 0;

  count = () => this.progress;

  observeRead(handoff: ReadHandoff) {
    for (const entry of bookReadFragments(handoff)) {
      const key = bookKey(entry);
      const ranges = this.deliveredBook.get(key);
      if (!covered(ranges, entry.range))
        this.deliveredBook.set(key, mergeTaskRange(ranges ?? [], entry.range));
    }
    if (handoff.tool !== 'web_fetch' || !handoff.result.ok) return;
    const value = handoff.result.value as { url?: string; citation?: string; text?: string } | undefined;
    if (!value?.text?.trim() || !value.url || !value.citation) return;
    const key = webSourceFingerprint(value.url);
    if (key) this.deliveredWeb.set(key, { kind: 'read', url: value.url, citation: value.citation });
  }

  webReferences(value: unknown): TaskWebSource[] {
    if (!Array.isArray(value)) return [];
    const result = new Map<string, TaskWebSource>();
    for (const url of value.slice(0, 8)) {
      if (typeof url !== 'string') continue;
      const key = webSourceFingerprint(url);
      if (key && !result.has(key))
        result.set(key, this.deliveredWeb.get(key) ?? { kind: 'candidate', url });
    }
    return [...result.values()];
  }

  observeReport(report: TaskReport) {
    let advanced = false;
    for (const ref of report.references) {
      if (!('revision' in ref) || !ref.range || ref.range[1] <= ref.range[0]) continue;
      const key = bookKey(ref);
      if (!covered(this.deliveredBook.get(key), ref.range)) continue;
      const ranges = this.reportedBook.get(key);
      if (covered(ranges, ref.range)) continue;
      this.reportedBook.set(key, mergeTaskRange(ranges ?? [], ref.range));
      advanced = true;
    }
    for (const source of report.webSources ?? []) {
      if (source.kind !== 'read') continue;
      const key = webSourceFingerprint(source.url);
      if (!key || this.reportedWeb.has(key) || !this.deliveredWeb.has(key)) continue;
      this.reportedWeb.add(key);
      advanced = true;
    }
    if (advanced) this.progress++;
    return advanced;
  }
}
