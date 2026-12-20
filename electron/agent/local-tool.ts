import type { Session, ToolResult } from '../../shared/contracts.js';
import type { ReportDiagnostic } from '../../shared/diagnostics.js';
import type { FeedbackMessage } from '../../shared/feedback.js';
import { DiagnosticFailure } from '../diagnostics/trace.js';
import type { GuideReader } from '../writing-guide-store.js';
import type { ToolSpec } from './model.js';
import type { RunContext } from './runs.js';

export interface ReadToolContext {
  session: Pick<Session, 'cwd' | 'bookId'>;
  signal: AbortSignal;
  diagnostic?: ReportDiagnostic;
}

export interface LocalTool<Context extends ReadToolContext = RunContext> extends ToolSpec {
  discovery?: { purpose: string; aliases?: readonly string[] };
  /** Only a retained planning handoff can select the template. The reference stays outside the result. */
  selectsOutlineTemplate?: (args: Record<string, unknown>, value: unknown) => boolean;
  readGuides?: GuideReader['readGuides'];
  execute: (args: Record<string, any>, ctx: Context) => Promise<unknown>;
  /** Report evidence for each actual handoff of this result. */
  onResultDispatched?: (result: ToolResult, report: ReportDiagnostic) => void;
  /** Apply the effect of the first handoff of this result. */
  onResultSent?: (result: ToolResult, report: ReportDiagnostic) => void;
}

/** A domain failure can carry a bounded tool result, without forwarding it to diagnostics. */
export class ToolFailure extends DiagnosticFailure {
  constructor(
    reason: string,
    message: string,
    readonly value?: unknown,
    feedback?: FeedbackMessage,
  ) {
    super(reason, message, { feedback });
  }
}

export const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
export const str = (description?: string, maxLength = 200_000) => ({
  type: 'string',
  minLength: 1,
  maxLength,
  ...(description && { description }),
});
