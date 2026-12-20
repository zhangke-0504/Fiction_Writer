import {
  attachmentRevealMethod,
  runtimeProjectMethod,
  cancelReadMethod,
  extendReadMethod,
  type CancelViewRead,
  type ViewRead,
  type ViewReadMethod,
  type ReadCoverage,
  displayThemeMethod,
  duplicateBookMethod,
  transferMethods,
  type AttachmentRevealArgs,
  type DesktopBridge,
  type DuplicateBookArgs,
  type InterfaceTheme,
} from '../shared/rpc';
import type { FeedbackMessage } from '../shared/feedback';
import { guideMethods, type GuideApi } from '../shared/guide-rpc';
import type { RuntimeQuery, RuntimeProjection, RuntimeView } from '../shared/contracts';
import type { PendingCopy, TransferSnapshot, TransferReply, TransferRequest } from '../shared/contracts';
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
  onCloseRequest: window.fw.onCloseRequest,
  closeState: window.fw.closeState,
  diagnostic: window.fw.diagnostic,
};
export const runtimeApi = {
  project: (query: RuntimeQuery) => api.request<RuntimeProjection>(runtimeProjectMethod, query),
  snapshot: (bookId: string | null) => api.request<RuntimeView>('runtime.snapshot', { bookId }),
};

export const guideApi: GuideApi = {
  settings: () => api.request(guideMethods.settings),
  list: () => api.request(guideMethods.list),
  toggle: (enabled, id) => api.request(guideMethods.toggle, { enabled, id }),
  save: (id, text) => api.request(guideMethods.save, { id, text }),
  restore: (ids) => api.request(guideMethods.restore, { ids }),
};

export function duplicateBook(args: DuplicateBookArgs) {
  return api.request<PendingCopy>(duplicateBookMethod, args);
}
export function revealAttachment(args: AttachmentRevealArgs) {
  return api.request<void>(attachmentRevealMethod, args);
}
export function reportTheme(theme: InterfaceTheme) {
  void window.fw.request(displayThemeMethod, { theme }).catch(() => {
    /* The window keeps its initial material when the report cannot be delivered. */
  });
}

export const transferApi = {
  start: (args: TransferRequest) => api.request<TransferReply>(transferMethods.start, args),
  list: () => api.request<TransferSnapshot>(transferMethods.list),
  cancel: (taskId: string) => api.request<boolean>(transferMethods.cancel, { taskId }),
};

export const viewReadApi = {
  start(method: ViewReadMethod, args: object, read: ViewRead) {
    return api.request<{ coverage: ReadCoverage }>(method, { ...args, read });
  },
  extend: (read: ViewRead) => api.request<ReadCoverage | boolean>(extendReadMethod, read),
  cancel: (args: CancelViewRead) => api.request<void>(cancelReadMethod, args),
  metric(event: 'demand' | 'shared' | 'followUp' | 'cancel') {
    window.fw.readMetric?.(event);
  },
};
