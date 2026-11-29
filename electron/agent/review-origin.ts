import type { EditReviewOrigin } from '../workspace.js';
import type { RunContext } from './runs.js';

export function reviewOrigin(ctx: RunContext, bookId: string): EditReviewOrigin | undefined {
  if (ctx.session.bookId !== bookId || !ctx.callId) return;
  return { bookId, sessionId: ctx.session.id, runId: ctx.id, callId: ctx.callId };
}
