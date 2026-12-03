import type { DesktopBridge, InterfaceTheme } from '../shared/rpc';
import { attachmentRevealMethod, displayThemeMethod, type AttachmentRevealArgs } from '../shared/rpc';
import type { FeedbackMessage } from '../shared/feedback';
declare global {
  interface Window {
    fw: DesktopBridge;
  }
}
export class DesktopRequestError extends Error {
  constructor(
    message: string,
    readonly requestId?: string,
    readonly feedback?: FeedbackMessage,
  ) {
    super(message);
  }
}

export const api = {
  async request<T>(method: string, args?: unknown): Promise<T> {
    const reply = await window.fw.requestReply<T>(method, args);
    if ('error' in reply) throw new DesktopRequestError(reply.error, reply.requestId, reply.feedback);
    return reply.result;
  },
  subscribe: window.fw.subscribe,
  diagnostic: window.fw.diagnostic,
};
export function revealAttachment(args: AttachmentRevealArgs) {
  return api.request<void>(attachmentRevealMethod, args);
}
export function reportTheme(theme: InterfaceTheme) {
  void window.fw.request(displayThemeMethod, { theme }).catch(() => {
    /* The window keeps its initial material when the report cannot be delivered. */
  });
}
