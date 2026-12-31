import type { TaskOutcome } from '../../shared/contracts.js';

export type Delivery = Exclude<TaskOutcome, 'cancelled' | 'interrupted'>;
export type DeliverySource = 'book' | 'independent' | { maintenanceId: string };

/** One contribution per workflow in this Run. Updating a job replaces only that job. */
export class DeliverySummary {
  private readonly sources = new Map<string, Delivery>();

  update(value: Delivery, source: DeliverySource = 'book'): Delivery | undefined {
    // A standalone action can contribute to a known job without inventing one.
    const key = typeof source === 'string' ? 'book' : source.maintenanceId;
    const supplemental = source === 'independent';
    this.sources.set(key, value);
    if (supplemental && this.sources.size === 1) return;
    let delivered = false,
      submitted = false,
      missing = false;
    for (const outcome of this.sources.values()) {
      if (outcome === 'partial') return outcome;
      missing ||= outcome === 'incomplete';
      submitted ||= outcome === 'fulfilled';
      delivered ||= outcome === 'fulfilled' || outcome === 'no_write_needed';
    }
    if (missing) return delivered ? 'partial' : 'incomplete';
    return submitted ? 'fulfilled' : 'no_write_needed';
  }
}
