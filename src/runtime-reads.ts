import type { RuntimeProjection, RuntimeQuery, RuntimeScope, RuntimeView } from '../shared/contracts';
import type { Push } from '../shared/rpc';
import {
  mergeRuntime,
  projectSnapshot,
  runtimeProtocol,
  type ProjectedRuntime,
} from '../shared/runtime-projection';

interface Transport {
  project(query: RuntimeQuery): Promise<RuntimeProjection>;
  snapshot(bookId: string | null): Promise<RuntimeView>;
}

function relevant(scope: RuntimeScope, event: Push) {
  if (event.type !== 'runtime-change' || !event.kind) return true;
  if (typeof event.bookId === 'string' && scope.bookId !== event.bookId) return false;
  switch (event.kind) {
    case 'create':
      return scope.scope === 'panel';
    case 'preview':
    case 'splice':
      return scope.scope === 'book' && !!scope.chapterId;
    case 'line':
      return !!event.hasTitle || (scope.scope === 'panel' && scope.sessionId === event.sessionId);
    case 'activity':
    case 'stream':
      return scope.scope === 'panel' && scope.sessionId === event.sessionId;
    default:
      return true;
  }
}

function matches(scope: RuntimeScope, response: RuntimeProjection) {
  return (
    response.protocol === runtimeProtocol &&
    response.scope === scope.scope &&
    response.bookId === scope.bookId &&
    response.chapterId === scope.chapterId &&
    response.sessionId === scope.sessionId &&
    !!response.workerId &&
    Number.isSafeInteger(response.cursor) &&
    response.cursor >= 0
  );
}

interface Reader {
  scope: RuntimeScope;
  wake(reset: boolean, event?: Push): void;
}

/** Each subscription owns its base. A busy conversation must never serialize chapter reads. */
export class RuntimeReads {
  private readonly readers = new Set<Reader>();
  private incompatible = false;
  constructor(private readonly api: Transport) {}

  // Installed by the page's global notification listener. The return value records diagnostic completion.
  started?: (
    scope: RuntimeScope,
  ) => (outcome: 'ok' | 'failed' | 'superseded', view?: RuntimeView) => void;

  wake(reset = false, event?: Push, except?: RuntimeScope) {
    if (reset) this.incompatible = false;
    for (const reader of this.readers) {
      if (reader.scope !== except) reader.wake(reset, event);
    }
  }

  subscribe(scope: RuntimeScope, publish: (view: RuntimeView | undefined, error?: unknown) => void) {
    let base: ProjectedRuntime | undefined;
    let disposed = false,
      busy = false,
      pending = false,
      epoch = 0,
      barrier = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (current: number) => {
      const previous = base;
      if (!this.incompatible) {
        for (const prior of previous ? [previous, undefined] : [undefined]) {
          let response: RuntimeProjection;
          try {
            response = await this.api.project({
              ...scope,
              protocol: runtimeProtocol,
              workerId: prior?.workerId,
              base: prior?.version,
            });
          } catch {
            // An older backend may only implement runtime.snapshot.
            break;
          }
          if (disposed || current !== epoch) return;
          if (!matches(scope, response)) {
            if (response.protocol !== runtimeProtocol) this.incompatible = true;
            break;
          }
          const merged = mergeRuntime(
            prior?.workerId === response.workerId ? prior : undefined,
            response,
          );
          if (merged) {
            base = merged;
            return merged;
          }
          // Retry an unusable delta once with a scope-only baseline.
        }
      }
      if (disposed || current !== epoch) return;
      const snapshot = await this.api.snapshot(scope.bookId);
      if (disposed || current !== epoch) return;
      base = undefined;
      // A transient failure must not permanently switch every view to full snapshots.
      return projectSnapshot(snapshot, scope);
    };
    const schedule = () => {
      if (busy || timer || disposed || !pending) return;
      timer = setTimeout(() => {
        timer = undefined;
        void load();
      }, 24);
    };
    const load = async () => {
      busy = true;
      pending = false;
      const current = epoch;
      const finish = this.started?.(scope);
      try {
        const view = await read(current);
        if (!view || disposed || current !== epoch) {
          finish?.('superseded');
          return;
        }
        // A delayed history can supply a useful base even if a terminal push arrived in the meantime.
        if (barrier && view.cursor < barrier && pending) {
          finish?.('superseded');
          return;
        }
        finish?.('ok', view);
        if (!disposed && current === epoch) publish(view);
      } catch (error) {
        const stale = disposed || current !== epoch;
        finish?.(stale ? 'superseded' : 'failed');
        if (!stale) publish(undefined, error);
      } finally {
        busy = false;
        schedule();
      }
    };
    const reader: Reader = {
      scope,
      wake: (reset, event) => {
        if (reset) {
          epoch++;
          barrier = 0;
          base = undefined;
          publish(undefined);
        } else if (event && !relevant(scope, event)) return;
        // Stream append wakeups can safely chase a moving tip. Recovery, removal and
        // replacement must not momentarily expose a superseded transcript or preview.
        if (event && event.kind !== 'stream' && event.kind !== 'splice' && typeof event.seq === 'number')
          barrier = Math.max(barrier, event.seq);
        pending = true;
        schedule();
      },
    };
    this.readers.add(reader);
    void load();
    return () => {
      disposed = true;
      clearTimeout(timer);
      this.readers.delete(reader);
    };
  }
}
