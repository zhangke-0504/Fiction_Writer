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
  books: BookSummary[];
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
/** Single-document desktop writes can identify the exact revision committed for a book. */
export interface DesktopDocumentWriteReport extends WriteReport {
  committedRevision?: string;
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
  source: 'provider' | 'provider-fallback' | 'generic-fallback';
}
export type CapabilitySource = 'provider' | 'provider-fallback' | 'generic-fallback' | 'manual';
export type CapabilityIssue =
  'not_supported' | 'unavailable' | 'auth' | 'timeout' | 'invalid' | 'model_missing';
export interface ModelCapabilities {
  contextWindow: number;
  maxOutputTokens: number;
  maxInputTokens?: number;
  source: CapabilitySource;
  issue?: CapabilityIssue;
  thinking?: ThinkingCapabilities;
}
export type ManualModelLimits = Partial<Pick<ModelCapabilities, 'contextWindow' | 'maxOutputTokens'>>;
export interface ModelProfile {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  protocol: Protocol;
  providerId?: ProviderId;
  /** Display and thinking family for a custom connection; not a preset or routing switch. */
  providerGroupId?: ProviderGroupId;
  manualLimits?: ManualModelLimits;
  capabilities?: ModelCapabilities;
}
export interface CheckResult {
  connection: boolean;
  tools: boolean;
  issue?: string;
  issueFeedback?: FeedbackMessage;
  kind?: 'auth' | 'network' | 'protocol' | 'timeout';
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
}
export interface RuntimeView {
  workerId?: string;
  cursor: number;
  sessions: SessionView[];
}
export interface StartRun {
  id: string;
  profileId?: string;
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
