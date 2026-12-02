import type { Effort, ModelCapabilities, ToolResult } from '../../shared/contracts.js';
import type { ReportDiagnostic } from '../../shared/diagnostics.js';
export interface ToolSpec {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}
export interface ToolCall {
  id: string;
  name: string;
  args: string;
}
export interface AssistantTurn {
  role: 'assistant';
  text: string;
  calls: ToolCall[];
  native?: unknown;
}
export type Turn =
  { role: 'user'; text: string } | AssistantTurn | { role: 'tool'; id: string; result: ToolResult };
export type BudgetPurpose =
  | 'standard'
  | 'control-recovery'
  | 'scoped-recovery'
  | 'scope-verification'
  | 'chapter-writing'
  | 'long-writing'
  | 'probe'
  | 'compaction'
  | 'dreams'
  | 'readback'
  | 'inline-completion';

/** Shared by the requests for one main-agent round or one pending prose unit. */
export class ModelDispatchBudget {
  private dispatched = 0;
  get count() {
    return this.dispatched;
  }
  get available() {
    return this.dispatched < 6;
  }
  recordDispatch() {
    this.dispatched++;
  }
}

export interface ModelRequest {
  system: string;
  history: Turn[];
  tools: ToolSpec[];
  budgetPurpose?: BudgetPurpose;
  /** Host-calculated allowance, capped again against the saved provider capabilities. */
  outputTarget?: number;
  /** Use bounded response and stream deadlines for a compact main-Agent recovery request. */
  controlRecovery?: boolean;
  /** Use the extended, phased stream deadlines for a long-form chapter draft. */
  chapterDraftStream?: boolean;
  /** Observe local main-agent timeouts without changing the request deadline. */
  mainAgentTurn?: boolean;
  /** A fresh, bounded continuation; supported transports can use a shorter reasoning mode. */
  compactRecovery?: boolean;
  /** Prefer supported low reasoning when selecting chapter evidence for a draft. */
  chapterReadback?: boolean;
  /** A prose-only subrequest may use the endpoint's documented direct generation option. */
  directProse?: boolean;
  /** A bounded task projecting saved text into a single result tool. */
  directToolResult?: boolean;
  signal: AbortSignal;
  onText: (text: string) => void;
  diagnostic?: ReportDiagnostic;
  spanId?: string;
  /** Enables connection retries within the caller's shared dispatch allowance. */
  dispatchBudget?: ModelDispatchBudget;
  /** Runs after backoff and before each connection replay. */
  beforeConnectionRetry?: () => void | Promise<void>;
  /** Runs at each fetch handoff with its actual span, without a remote acknowledgement. */
  onDispatch?: (spanId: string) => void;
}
export interface ModelProvider {
  effort: Effort | 'default';
  capabilities?: ModelCapabilities;
  /** Optional additional limit of the active protocol / mode. */
  outputTokenLimit?: number;
  /** Optional additional limit on input for a provider or fixture. */
  inputTokenBudget?: number;
  /** Some thinking endpoints reject prior text-only assistant messages as native continuation. */
  textHistoryInPrompt?: boolean;
  turn(input: ModelRequest): Promise<AssistantTurn>;
}
