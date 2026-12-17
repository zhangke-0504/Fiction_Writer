import {
  cancelReadMethod,
  extendReadMethod,
  isViewReadMethod,
  type ReadCoverage,
  type RpcRequest,
  type RpcResponse,
  type ViewRead,
} from '../shared/rpc.js';
import { DiagnosticFailure } from './diagnostics/trace.js';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
  readId?: string;
  control: boolean;
}

/** One connection owns its requests, including cancellation when the renderer goes away. */
export class WorkerRequests {
  private serial = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly reads = new Set<string>();

  constructor(
    private readonly workerId: string,
    private readonly post: (message: RpcRequest) => void,
    private readonly timeoutMs = 90_000,
  ) {}

  get size() {
    return this.pending.size;
  }

  request(method: string, args: unknown, requestId?: string): Promise<unknown> {
    const control = method === extendReadMethod || method === cancelReadMethod;
    if (control && !this.reads.has((args as ViewRead | undefined)?.id ?? ''))
      return Promise.resolve(method === extendReadMethod ? false : undefined);
    const readId = isViewReadMethod(method) ? (args as { read?: ViewRead })?.read?.id : undefined;
    return new Promise((resolve, reject) => {
      if (readId && this.reads.has(readId))
        throw new DiagnosticFailure('invalid_request', '重复的读取请求');
      const id = ++this.serial;
      const timeout = setTimeout(() => {
        this.release(id);
        reject(new DiagnosticFailure('timeout', '后台请求超时', { feedback: { id: 'backendTimeout' } }));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timeout, readId, control });
      if (readId) this.reads.add(readId);
      try {
        this.post({ id, method, args, requestId });
      } catch (error) {
        this.take(id);
        reject(error);
      }
    });
  }

  private take(id: number) {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pending.delete(id);
    if (pending.readId) this.reads.delete(pending.readId);
    return pending;
  }

  private release(id: number) {
    const pending = this.take(id);
    if (!pending?.readId) return;
    try {
      // The original caller is gone. No timeout or reply handler for this cancellation.
      this.post({ id: ++this.serial, method: cancelReadMethod, args: { id: pending.readId } });
    } catch {
      // This worker may already have exited. Never forward a cancellation to its successor.
    }
  }

  receive(message: RpcResponse) {
    const current = this.take(message.id);
    if (!current) return;
    if ('error' in message) {
      current.reject(
        new DiagnosticFailure(message.reason ?? 'unknown', message.error, {
          feedback: message.feedback,
        }),
      );
      return;
    }
    if (current.readId) {
      const coverage = (message.result as { coverage?: ReadCoverage })?.coverage;
      if (coverage?.id !== current.readId) {
        current.reject(new DiagnosticFailure('invalid_request', '读取请求不匹配'));
        return;
      }
      coverage.workerId = this.workerId;
    } else if (current.control && message.result && typeof message.result === 'object')
      (message.result as ReadCoverage).workerId = this.workerId;
    current.resolve(message.result);
  }

  releaseViews() {
    for (const [id, pending] of this.pending) {
      if (!pending.readId && !pending.control) continue;
      this.release(id);
      pending.reject(new DiagnosticFailure('cancelled', '页面已关闭'));
    }
  }

  exit() {
    for (const [id, pending] of this.pending) {
      this.take(id);
      pending.reject(
        new DiagnosticFailure('backend_exit', '后台进程已退出', { feedback: { id: 'backendExited' } }),
      );
    }
  }
}
