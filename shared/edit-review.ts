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

export interface EditReviewHunk {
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
  reviewVersion: string;
  unavailable?: boolean;
}

export interface EditReviewDraft {
  doc: DocRef;
  base: string;
  baseText: string;
  text: string;
  generation: number;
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
  stale?: boolean;
}
