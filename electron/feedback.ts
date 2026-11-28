import type { FeedbackMessage } from '../shared/feedback.js';

export class FeedbackError extends Error {
  declare readonly feedback?: FeedbackMessage;

  constructor(message: string, feedback?: FeedbackMessage, options?: ErrorOptions) {
    super(message, options);
    if (feedback) Object.defineProperty(this, 'feedback', { value: feedback });
  }
}

export function feedbackOf(error: unknown) {
  return error instanceof FeedbackError ? error.feedback : undefined;
}
