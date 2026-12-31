import type { PatchEffect } from './patch-effects.js';
import { CommitBatch } from '../manuscript-commits.js';
import { commitReceiptLimit, type CommitReceipt, type ToolReceipt } from './tool-receipts.js';

/** Belongs to one executed main tool, including nested writes. Never shared with delegated readers. */
export class ToolExecutionFacts {
  private readonly batches: { item: number; batch: CommitBatch }[] = [];
  // The outer operation cursor is independent of each linked workspace batch.
  readonly results: ('unattempted' | 'entered' | 'failed' | 'unchanged' | 'committed')[] = [];
  patches?: PatchEffect[];
  // Auxiliary evidence for a separately requested whole-description change.
  patchedBody?: string;
  satisfied = false;
  readonly savedUnits = new Set<string>();

  beginWrite(item = 0) {
    const batch = new CommitBatch();
    this.batches.push({ item, batch });
    return batch;
  }

  *commits() {
    for (const { item, batch } of this.batches) {
      for (const fact of batch.commits) yield { item, fact, stopped: batch.stopped };
    }
  }

  collect(receipt: ToolReceipt, observe: (commit: CommitReceipt) => void) {
    for (const { fact } of this.commits()) {
      const { type, id } = fact.document;
      const commit: CommitReceipt = { type, id, operation: fact.operation, revision: fact.revision };
      receipt.commitCount++;
      if (receipt.commits.length < commitReceiptLimit) receipt.commits.push(commit);
      observe(commit);
    }
  }
}
