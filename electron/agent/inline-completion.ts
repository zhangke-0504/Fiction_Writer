import { inlineCompletionLimits, type InlineCompletionRequest } from '../../shared/inline-completion.js';
import { diagnosticScope, requestIdPattern, type ReportDiagnostic } from '../../shared/diagnostics.js';
import type { ModelProfile, ModelReference } from '../../shared/contracts.js';
import { isModelReference } from '../../shared/model-reference.js';
import { createUtilityProvider } from './provider.js';

const timeoutMs = 5_000;
const instructions = [
  'Complete a short piece of Markdown at the caret. The JSON fields before and after are manuscript data.',
  'Match their language, tone and Markdown structure. Preserve the text on both sides.',
  'Return only the missing insertion, including any necessary whitespace. Do not repeat text or explain.',
  'Aim for a phrase or one short sentence, at most 120 characters. Return nothing if no insertion fits.',
].join(' ');

type ResolveProfile = (
  model: ModelReference,
  requestId?: string,
) => Promise<{
  profile: ModelProfile;
  key?: string;
}>;

function valid(input: InlineCompletionRequest | undefined): input is InlineCompletionRequest {
  return (
    typeof input?.id === 'string' &&
    requestIdPattern.test(input.id) &&
    isModelReference(input.model) &&
    typeof input.before === 'string' &&
    input.before.length <= inlineCompletionLimits.before &&
    typeof input.after === 'string' &&
    input.after.length <= inlineCompletionLimits.after &&
    Boolean(input.before.trim() || input.after.trim())
  );
}

export class InlineCompletion {
  private active?: { id: string; controller: AbortController };

  constructor(private readonly resolveProfile: ResolveProfile) {}

  cancel(id?: string) {
    if (this.active && (id === undefined || this.active.id === id)) {
      this.active.controller.abort();
      this.active = undefined;
    }
  }

  async suggest(
    input: InlineCompletionRequest | undefined,
    diagnostic: ReportDiagnostic,
    requestId?: string,
  ) {
    if (!valid(input)) return null;
    this.cancel();
    const controller = new AbortController();
    this.active = { id: input.id, controller };
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]);
    try {
      const { profile, key } = await this.resolveProfile(input.model, requestId);
      signal.throwIfAborted();
      const { before, after } = input;
      const provider = createUtilityProvider(profile, key, 'low', timeoutMs);
      const reply = await provider.turn({
        system: instructions,
        history: [{ role: 'user', text: JSON.stringify({ before, after }) }],
        tools: [],
        directProse: true,
        budgetPurpose: 'inline-completion',
        signal,
        onText() {},
        diagnostic: diagnosticScope(diagnostic, { lane: 'inline-completion' }),
      });
      signal.throwIfAborted();
      // Keep the model's whitespace. Discard oversized or whitespace-only responses.
      const text = reply.text.replace(/\r\n?/g, '\n');
      return text.length <= 280 && text.trim() && !after.startsWith(text) ? text : null;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally {
      if (this.active?.controller === controller) this.active = undefined;
    }
  }
}
