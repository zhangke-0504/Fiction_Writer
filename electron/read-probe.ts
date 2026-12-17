import { Gate } from './agent/scripted.js';

/** Enabled only in an explicitly instrumented E2E process. No file or request contents. */
export class ReadProbe {
  suppressWatch = false;
  private counts: Record<string, number> = Object.create(null);
  private holds = new Map<string, Gate>();
  private waiting = new Map<string, Gate>();

  add(key: string, value = 1) {
    this.counts[key] = (this.counts[key] ?? 0) + value;
  }

  pause(point: string, signal?: AbortSignal) {
    const gate = this.holds.get(point);
    if (!gate) return;
    this.holds.delete(point);
    this.waiting.set(point, gate);
    this.add('paused:' + point);
    return gate.wait(signal ?? new AbortController().signal).finally(() => {
      this.waiting.delete(point);
    });
  }

  inspect({
    hold,
    release,
    suppressWatch,
  }: { hold?: string; release?: string; suppressWatch?: boolean } = {}) {
    if (suppressWatch !== undefined) this.suppressWatch = suppressWatch;
    if (hold) this.holds.set(hold, new Gate());
    if (release) {
      this.holds.delete(release);
      this.waiting.get(release)?.release();
    }
    return { ...this.counts };
  }
}
