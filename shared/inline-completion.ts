import type { ModelReference } from './contracts.js';

export const inlineCompletionMethods = {
  suggest: 'completion.suggest',
  cancel: 'completion.cancel',
} as const;

// UTF-16 offsets, matching CodeMirror's document positions.
export const inlineCompletionLimits = { before: 2_400, after: 768 } as const;

export interface InlineCompletionRequest {
  id: string;
  model: ModelReference;
  before: string;
  after: string;
}
