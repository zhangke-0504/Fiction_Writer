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
  | 'readback'
  | 'inline-completion';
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
  /** Prefer supported low reasoning when selecting chapter evidence for a draft. */
  chapterReadback?: boolean;
  budgetBasis?: 'first-whole-skill' | 'active-whole-skill';
  /** A prose-only subrequest may use the endpoint's documented direct generation option. */
  directProse?: boolean;
  /** A bounded task projecting saved text into a single result tool. */
  directToolResult?: boolean;
  signal: AbortSignal;
  onText: (text: string) => void;
  diagnostic?: ReportDiagnostic;
  spanId?: string;
  /** Once the request body has been handed to fetch, not a remote acknowledgement. */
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
