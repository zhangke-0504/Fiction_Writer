import type { DiagnosticFeedback, FeedbackMessage } from './feedback.js';
import type { ProviderGroupId, ProviderId } from './model-providers.js';

export type { ProviderGroupId, ProviderId } from './model-providers.js';

export type DocType = 'book' | 'outline' | 'subject' | 'clue' | 'chapter';
export type SubjectKind = 'character' | 'item' | 'scene';
export interface Fields {
  id?: string;
  title?: string;
  name?: string;
  kind?: SubjectKind;
  genre?: string;
  style?: string;
  author?: string;
  order?: number;
  subjectIds?: string[];
  beatIds?: string[];
  setupChapterId?: string;
  payoffChapterId?: string;
  setupBeatId?: string;
  payoffBeatId?: string;
}
export interface DocRef {
  type: DocType;
  id: string;
}
export interface DocMetadata extends DocRef {
  fields: Fields;
}
export interface Manuscript extends DocSummary {
  body: string;
}
export interface DocSummary extends DocMetadata {
  revision: string;
}
export interface BookSummary {
  id: string;
  title: string;
  genre?: string;
  author?: string;
  summary: string;
}
export interface BookTimes {
  createdAt: string;
  lastEditedAt: string | null;
}
export interface PersonalBook extends BookSummary, BookTimes {}
export interface PendingCopy extends PersonalBook {
  copying: true;
}
export interface CopyFailure {
  id: string;
  title: string;
  reason: 'sourceChanged' | 'copyFailed';
}

/** The same UTC ISO timestamps order published books and in-progress copies. */
export function compareBooks(a: PersonalBook, b: PersonalBook) {
  return (
    (b.lastEditedAt ?? b.createdAt).localeCompare(a.lastEditedAt ?? a.createdAt) ||
    b.createdAt.localeCompare(a.createdAt) ||
    a.id.localeCompare(b.id)
  );
}

export interface TrashedBook extends BookSummary {
  trashedAt?: string;
  pendingPurge: boolean;
}
export interface FileDiagnostics {
  diagnostics: string[];
  diagnosticFeedback?: (DiagnosticFeedback | null)[];
}
export interface BookView extends FileDiagnostics {
  documents: DocSummary[];
}
export interface BookNavigationView extends FileDiagnostics {
  documents: DocMetadata[];
  unreadable: DocRef[];
  /** A directory may be completely enumerated while some entries are unreadable. */
  directories: Record<'chapter' | 'subject' | 'clue', 'complete' | 'unreadable'>;
}
export interface LibraryView {
  books: PersonalBook[];
  pendingCopies?: PendingCopy[];
  copyFailure?: CopyFailure;
  trash: TrashedBook[];
  diagnostics: string[];
  diagnosticFeedback?: (DiagnosticFeedback | null)[];
  completedBookDeletions?: string[];
}
export type Change =
  | (DocRef & { expect: string | null; fields: Fields; body: string })
  | (DocRef & { expect: string; delete: true });
export type ReferenceField =
  | 'body'
  | 'subjectIds'
  | 'beatIds'
  | 'setupChapterId'
  | 'payoffChapterId'
  | 'setupBeatId'
  | 'payoffBeatId';
export interface InvalidReference {
  document: DocRef;
  field: ReferenceField;
  target: { type: DocType | 'beat'; id: string };
}
export interface DocumentBusy {
  document: DocRef;
  title?: string;
  owners: { sessionId: string; label?: string }[];
  stage: 'writing' | 'pending' | 'decision';
}
export interface WriteReport {
  committed: DocRef[];
  pending: DocRef[];
  invalidReferences?: InvalidReference[];
  documentBusy?: DocumentBusy;
  reason?: string;
  error?: string;
  errorFeedback?: FeedbackMessage;
}
export interface DesktopDocumentWrite {
  /** Identifies a single-body automatic save and its change notification. */
  autosaveId?: string;
  bookId: string;
  doc: Manuscript;
  review?: import('./edit-review.js').ReviewMapping;
}
/** Revision of the requested document, if this desktop write committed it. */
export interface DesktopDocumentWriteReport extends WriteReport {
  committedRevision?: string;
}
/** Each entry identifies a committed replacement. Deletions have no revision. */
export interface DesktopChangesWriteReport extends WriteReport {
  committedRevisions: { doc: DocRef; revision: string }[];
}
export const modelProtocols = ['chat', 'responses', 'messages', 'genai'] as const;
export type Protocol = (typeof modelProtocols)[number];
export type Effort = 'low' | 'medium' | 'high';
export const thinkingOptionIds = [
  'default',
  'off',
  'on',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;
export type ThinkingOptionId = (typeof thinkingOptionIds)[number];
export type ThinkingCapabilityMode = 'effort' | 'toggle' | 'mandatory' | 'default';
export interface ThinkingCapabilities {
  options: ThinkingOptionId[];
  defaultOption: ThinkingOptionId;
  mode: ThinkingCapabilityMode;
  source: 'provider' | 'provider-fallback' | 'generic-fallback' | 'manual';
}
export type CapabilitySource =
  'provider' | 'provider-fallback' | 'generic-fallback' | 'directory' | 'public-catalog' | 'manual';
export type ModelLimitName = 'contextWindow' | 'maxOutputTokens' | 'maxInputTokens';
export type CapabilityIssue =
  'not_supported' | 'unavailable' | 'auth' | 'timeout' | 'invalid' | 'model_missing';
export interface ModelCapabilities {
  contextWindow: number;
  maxOutputTokens: number;
  maxInputTokens?: number;
  source: CapabilitySource;
  limitSources?: Partial<Record<ModelLimitName, CapabilitySource>>;
  issue?: CapabilityIssue;
  thinking?: ThinkingCapabilities;
}
export type ManualModelLimits = Partial<Pick<ModelCapabilities, 'contextWindow' | 'maxOutputTokens'>>;
export interface ModelConnection {
  id: string;
  name: string;
  baseUrl: string;
  protocol: Protocol;

  vendorId?: import('./model-vendors.js').VendorId;
  /** Opts an exact route into extra preset-specific path and authentication rules. */
  presetRouting?: true;
  providerId?: ProviderId;
  /** Legacy compatibility identity for custom connections, not a navigation category. */
  providerGroupId?: ProviderGroupId;
}
export interface ModelReference {
  profileId: string;
  modelEntryId: string;
}
export interface ModelEntrySettings {
  id?: string;
  model: string;
  manualLimits?: ManualModelLimits;
  thinkingOptions?: ThinkingOptionId[];
  defaultThinkingOption?: ThinkingOptionId;
  manualThinking?: boolean;
  /** Explicitly re-declared on a changed route; never stored as part of a model row. */
  confirmManualThinking?: boolean;
}
export interface ModelEntry extends ModelEntrySettings {
  id: string;
  capabilities: ModelCapabilities;
  baseLimits: ModelCapabilities;
  thinking: ThinkingCapabilities;
  availableThinking: ThinkingCapabilities;
}
export interface ModelConnectionSettings extends Omit<ModelConnection, 'id' | 'presetRouting'> {
  id?: string;
  models: ModelEntrySettings[];
  directoryToken?: string;
  draftId?: string;
}
export interface ModelDirectoryRequest {
  id?: string;
  baseUrl: string;
  protocol: Protocol;
  vendorId?: ModelConnection['vendorId'];
  apiKey?: string;
  draftId?: string;
}
export interface ModelDirectoryEntry {
  model: string;
  limits: Partial<Record<ModelLimitName, number>>;
  limitSources: Partial<Record<ModelLimitName, 'directory' | 'public-catalog'>>;
  reference?: Partial<Record<ModelLimitName, number>>;
  thinkingHint?: string[];
}
export interface ModelDirectoryResult {
  token?: string;
  models: ModelDirectoryEntry[];
  issue?: 'auth' | 'timeout' | 'unavailable' | 'invalid' | 'not_supported';
}
export interface ModelCatalogConnection extends ModelConnection {
  models: ModelEntry[];
}
export interface ModelCatalog {
  activeProfileId: string | null;
  profiles: ModelCatalogConnection[];
}
/** A single resolved model for the existing request adapters. */
export interface ModelProfile extends ModelConnection {
  model: string;
  manualLimits?: ManualModelLimits;
  capabilities?: ModelCapabilities;
  manualThinking?: boolean;
}
export interface CheckResult {
  connection: boolean;
  tools: boolean;
  issue?: string;
  issueFeedback?: FeedbackMessage;
  kind?: 'auth' | 'network' | 'protocol' | 'timeout';
}
export interface SavedProfileCheckResult extends CheckResult {
  model: string;
}
export interface Target {
  cwd: string;
  bookId?: string;
}
export interface Session extends Target {
  id: string;
  label: string;
  updated: string;
  missing?: boolean;
}
export type RunStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
export interface ChatAttachment {
  id: string;
  name: string;
  path: string;
}
export interface ChatLine {
  role: 'user' | 'assistant' | 'tool' | 'status';
  text: string;
  attachments?: ChatAttachment[];
}
export interface ChapterPreview {
  bookId: string;
  chapterId: string;
  content: string;
  base: string;
}
export interface LocalWritingProgress {
  done: number;
  total: number;
  remaining: { operation: string; id: string; part?: string; assetMode?: 'patch' | 'pending' }[];
  omitted: number;
}
export interface WorkProgress {
  whole?: {
    chapters?: { done: number; total: number };
    complete: boolean;
    message?: string;
    messageFeedback?: FeedbackMessage;
  };
  local?: LocalWritingProgress;
  step: string;
  done: number;
  total: number;
  complete?: boolean;
  message?: string;
}
export type TaskOutcome =
  'fulfilled' | 'no_write_needed' | 'partial' | 'incomplete' | 'cancelled' | 'interrupted';
export interface RunInfo {
  id: string;
  status: RunStatus;
  error?: string;
  errorFeedback?: FeedbackMessage;
  effort?: Effort | 'default';
  thinkingOption?: ThinkingOptionId;
  taskOutcome?: TaskOutcome;
  preview?: ChapterPreview;
  progress?: WorkProgress;
}
export interface SessionView {
  session: Session;
  messages: ChatLine[];
  streaming: string;
  run?: RunInfo;
  /** Present in projections even when the author messages themselves are out of scope. */
  hasAuthorMessage?: boolean;
}
export interface RuntimeView {
  workerId?: string;
  cursor: number;
  sessions: SessionView[];
}
export interface RuntimeScope {
  bookId: string | null;
  scope: 'book' | 'panel';
  chapterId?: string;
  sessionId?: string;
}
export interface RuntimeQuery extends RuntimeScope {
  protocol: number;
  workerId?: string;
  /** Last applied publication in this exact scope, independent of the Journal cursor. */
  base?: number;
}
export interface RuntimeRow extends SessionView {
  /** Worker-local load order. Message indices are stable within one generation. */
  generation: number;
}
export interface PublishedLine {
  index: number;
  line: ChatLine;
}
export type RuntimeOperation =
  | { kind: 'create'; session: Session }
  | { kind: 'remove' }
  | { kind: 'title'; title: string }
  | { kind: 'run'; session: Session; run: RunInfo; hasAuthorMessage: boolean; final?: PublishedLine }
  | { kind: 'line'; title?: string; message: PublishedLine }
  | { kind: 'activity'; run: RunInfo }
  | { kind: 'stream'; offset: number; text: string | null }
  | { kind: 'preview'; value: ChapterPreview | null }
  | {
      kind: 'splice';
      chapterId: string;
      base: string;
      length: number;
      from: number;
      to: number;
      text: string;
    };
export interface RuntimeChange {
  version: number;
  sessionId: string;
  generation: number;
  runId?: string;
  operation: RuntimeOperation;
}
export interface RuntimeProjection extends RuntimeQuery {
  cursor: number;
  version: number;
  sessions?: RuntimeRow[];
  /** Scoped changes in publication order. Versions can skip other subscriptions. */
  changes?: RuntimeChange[];
  count?: number;
}
export interface StartRun {
  id: string;
  model: ModelReference;
  /** Deprecated input retained for old callers; new Runs send thinkingOption. */
  effort?: Effort;
  thinkingOption?: ThinkingOptionId;
  prompt: string;
  attachments?: string[];
  chapterId?: string;
}
export interface ToolResult {
  ok: boolean;
  value?: unknown;
  error?: string;
  reason?: string;
}

export type ImportTarget = 'personal';
export function importTarget(tab: unknown): ImportTarget | undefined {
  return tab === 'personal' ? 'personal' : undefined;
}
export const bookFormats = ['txt', 'zip'] as const;
export type BookFormat = (typeof bookFormats)[number];
export type TransferRequest = { requestKey: string; format: BookFormat } & (
  { direction: 'import'; target: ImportTarget } | { direction: 'export'; bookId: string }
);
export type TransferProblem =
  | 'invalid'
  | 'archive'
  | 'layout'
  | 'limit'
  | 'markdown'
  | 'encoding'
  | 'empty'
  | 'changed'
  | 'target'
  | 'io'
  | 'interrupted'
  | 'busy';
export type TransferPhase =
  | 'queued'
  | 'preparing'
  | 'processing'
  | 'compressing'
  | 'extracting'
  | 'checking'
  | 'publishing'
  | 'completed'
  | 'cancelled'
  | 'failed';
export interface TransferTask {
  format: BookFormat;
  counts?: { chapters: number; subjects: number; clues: number };
  taskId: string;
  bookId: string;
  direction: TransferRequest['direction'];
  createdAt: string;
  title: string;
  author?: string;
  phase: TransferPhase;
  done?: number;
  total?: number;
  automatic?: boolean;
  problem?: TransferProblem;
}
export function transferActive(task: TransferTask) {
  return !['completed', 'cancelled', 'failed'].includes(task.phase);
}
export function canCancelTransfer(task: TransferTask) {
  return transferActive(task) && task.phase !== 'publishing';
}
export interface TransferSnapshot {
  epoch: string;
  version: number;
  tasks: TransferTask[];
}
export type TransferReply = { taskId: string } | { problem: TransferProblem } | null;
