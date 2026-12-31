import type { DocRef, Fields } from '../shared/contracts.js';

/** A completed filesystem operation, not a plan, readback, or review decision. */
export type DocumentCommit = Readonly<
  {
    changeId: string;
    sequence: number;
    bookId: string;
    document: Readonly<DocRef>;
    previousRevision: string | null;
  } & ({ operation: 'write'; revision: string } | { operation: 'delete'; revision?: never })
>;

export type UnlinkField = 'beatIds' | 'setupBeatId' | 'payoffBeatId';
export type PendingUnlink = { ref: DocRef; field: UnlinkField; beat: string };

/** One managed batch. Only WorkspaceService appends; never spread this into a public report. */
export class CommitBatch {
  readonly commits: DocumentCommit[] = [];
  stopped?: { failed?: DocRef; unattempted: DocRef[]; unlinks?: PendingUnlink[] };

  stop(
    failed: DocRef | undefined,
    pending: DocRef[],
    removedBeats?: ReadonlySet<string>,
    before?: (ref: DocRef) => Fields | undefined,
  ) {
    this.stopped = { failed, unattempted: pending.slice(failed ? 1 : 0) };
    // Retain just the references that had to disappear from each remaining file.
    if (!this.commits.length || !removedBeats?.size) return;
    for (const ref of pending) {
      const fields = before?.(ref);
      if (!fields) continue;
      for (const field of ['beatIds', 'setupBeatId', 'payoffBeatId'] as const) {
        const ids = fields[field];
        if (!ids) continue;
        for (const beat of typeof ids === 'string' ? [ids] : ids) {
          if (removedBeats.has(beat)) (this.stopped.unlinks ??= []).push({ ref, field, beat });
        }
      }
    }
  }

  revisionOf(ref: DocRef) {
    return this.commits.find(({ document }) => document.type === ref.type && document.id === ref.id)
      ?.revision;
  }
}
