import type { ReportableUiEvents, UiEventName } from './diagnostics.js';
import type { FeedbackMessage } from './feedback.js';
import type { ModelReference } from './contracts.js';

/** Opt-in for ordinary renderer reads. Commit verification uses the original RPCs unmodified. */
export interface ViewRead {
  id: string;
  generation: number;
  reconcile?: boolean;
}
export interface ReadCoverage extends ViewRead {
  workerId: string;
  startSeq: number;
}
export const extendReadMethod = 'view.read.extend';
export const runtimeProjectMethod = 'runtime.project';
export const cancelReadMethod = 'view.read.cancel';
export interface CancelViewRead {
  id: string;
}
const viewMethods = [
  'library.list',
  'book.navigation.read',
  'book.doc.read',
  'book.diagnostics.read',
  'review.bookSnapshot',
  'review.detail',
] as const;
export type ViewReadMethod = (typeof viewMethods)[number];
export function isViewReadMethod(method: string): method is ViewReadMethod {
  return viewMethods.some((candidate) => candidate === method);
}

export interface RpcRequest {
  id: number;
  method: string;
  args: unknown;
  requestId?: string;
}
export type RpcResponse =
  | { id: number; result: unknown }
  | { id: number; error: string; reason?: string; feedback?: FeedbackMessage };
export type DesktopReply<T = unknown> =
  { result: T } | { error: string; requestId?: string; feedback?: FeedbackMessage };
export interface Push {
  type: string;
  [key: string]: unknown;
}
export type InterfaceTheme = 'light' | 'dark';
/** The renderer reports the applied theme so the window material can follow it. */
export const displayThemeMethod = 'display.theme';
export const attachmentRevealMethod = 'session.attachment.reveal';
export interface AttachmentRevealArgs {
  sessionId: string;
  attachmentId: string;
}
export const bookDreamsStartMethod = 'dreams.start';
export const duplicateBookMethod = 'book.duplicate';
export interface DuplicateBookArgs {
  bookId: string;
}
export type BookDreamProfileChoices = Record<string, ModelReference[]>;
export interface DisplayThemeArgs {
  theme: unknown;
}
/** Colors the main process owns: the window behind the page and the system window controls overlay. */
export interface WindowMaterial {
  backgroundColor: string;
  overlay: { color: string; symbolColor: string; height: number };
}
export type CloseState =
  { state: 'ready'; language: string } | { id: string; state: 'prompt' | 'cancel' | 'proceed' };
export interface DesktopBridge {
  readMetric?(
    event:
      | 'demand'
      | 'shared'
      | 'followUp'
      | 'cancel'
      | 'libraryReady'
      | 'moduleRequest'
      | 'moduleReady'
      | 'editorMounted',
  ): void;
  onCloseRequest(listener: (id: string) => void): () => void;
  closeState(state: CloseState): void;
  request<T>(method: string, args?: unknown): Promise<T>;
  requestReply<T>(method: string, args?: unknown): Promise<DesktopReply<T>>;
  subscribe(listener: (event: Push) => void): () => void;
  diagnostic<E extends UiEventName>(event: E, fields: ReportableUiEvents[E]): void;
}

export const transferMethods = {
  start: 'book.transfer.start',
  list: 'book.transfer.list',
  cancel: 'book.transfer.cancel',
  changed: 'book.transfer.changed',
} as const;
export interface TransferEvent extends Push {
  type: typeof transferMethods.changed;
  snapshot: import('./contracts.js').TransferSnapshot;
}
