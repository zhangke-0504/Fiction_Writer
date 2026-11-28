import type { ReportableUiEvents, UiEventName } from './diagnostics.js';
import type { FeedbackMessage } from './feedback.js';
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
export interface DesktopBridge {
  request<T>(method: string, args?: unknown): Promise<T>;
  requestReply<T>(method: string, args?: unknown): Promise<DesktopReply<T>>;
  subscribe(listener: (event: Push) => void): () => void;
  diagnostic<E extends UiEventName>(event: E, fields: ReportableUiEvents[E]): void;
}
