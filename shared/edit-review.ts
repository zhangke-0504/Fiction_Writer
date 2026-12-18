import type { DocRef } from './contracts.js';

export interface EditReviewScope {
  bookId: string;
  sessionId: string;
}

export interface EditReviewRun extends EditReviewScope {
  runId: string;
}

export interface EditReviewRunSummary extends EditReviewRun {
  pending: number;
  pendingDocuments?: DocRef[];
  startedAt?: string;
  running?: boolean;
}

export interface EditReviewSnapshot {
  runs: EditReviewRunSummary[];
  unavailable?: boolean;
}

export type EditReviewConflict =
  | 'missing'
  | 'changed'
  | 'ambiguous'
  | 'draft'
  | 'references'
  | 'unavailable'
  | 'cancelled'
  | 'write_failed';

/** Editor coordinates are UTF-16 with LF separators; to includes a claimed final separator. */
export interface ReviewRange {
  /** Immutable fingerprint of the published member, not its current offset. */
  source: string;
  from: number;
  to: number;
  tail: boolean;
  deletion: boolean;
  empty?: boolean;
  blocked?: boolean;
}

export interface ReviewMapping {
  base: string;
  generation: number;
  ranges: ReviewRange[];
}

export interface ReviewReplacement {
  from: number;
  to: number;
  insert: string;
}

/** Only returned for actual commits against a supplied draft. */
export interface ReviewDraftReceipt {
  doc: DocRef;
  generation: number;
  before: string;
  after: string;
  body: string;
  text: string;
  ranges?: ReviewRange[];
}

export interface EditReviewHunk {
  tracking?: ReviewRange;
  id: string;
  unitId: string;
  before: string;
  after: string;
  linkedDocuments?: DocRef[];
  from?: number;
  to?: number;
  conflict?: EditReviewConflict;
  lineDiff?: { before: string; from?: number; to?: number; added: number; removed: number };
}

export interface EditReviewDocument {
  doc: DocRef;
  title?: string;
  revision?: string;
  hunks: EditReviewHunk[];
  lineCounts?: { added: number; removed: number };
}

export interface EditReviewDetail extends EditReviewRunSummary {
  documents: EditReviewDocument[];
  /** Current saved revisions by type/id, including reference-only members of a linked unit. */
  memberRevisions?: Record<string, string | null>;
  reviewVersion: string;
  unavailable?: boolean;
}

export interface EditReviewDraft {
  doc: DocRef;
  base: string;
  baseText: string;
  text: string;
  generation: number;
  ranges?: ReviewRange[];
}

export interface EditReviewDecision extends EditReviewRun {
  action: 'keep' | 'undo';
  reviewVersion: string;
  unitId?: string;
  drafts?: EditReviewDraft[];
  decisionId?: string;
}

export interface EditReviewOutcome {
  unitId: string;
  status: 'kept' | 'undone' | 'conflict' | 'failed' | 'partial';
  reason?: EditReviewConflict;
  committed?: DocRef[];
  pending?: DocRef[];
}

export interface EditReviewDecisionResult {
  outcomes: EditReviewOutcome[];
  receipts?: ReviewDraftReceipt[];
  stale?: boolean;
}
