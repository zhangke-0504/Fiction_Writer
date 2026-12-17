import type { UiRefreshContext } from '../shared/diagnostics';
import type { ReadCoverage, ViewRead, ViewReadMethod } from '../shared/rpc';

export interface ViewRefresh extends UiRefreshContext {
  epoch?: number;
  /** Increases on invalidations without a usable journal sequence, including focus. */
  generation?: number;
  reconcile?: boolean;
  /** Cumulative within this workspace. Navigation and diagnostics cover it independently. */
  manuscriptCheck?: number;
}

interface Transport {
  start(method: ViewReadMethod, args: object, read: ViewRead): Promise<{ coverage: ReadCoverage }>;
  extend(read: ViewRead): Promise<ReadCoverage | boolean>;
  cancel(args: { id: string }): Promise<void>;
  metric(event: 'demand' | 'shared' | 'followUp' | 'cancel'): void;
}

interface Demand {
  order: number;
  generation: number;
  reconcile: boolean;
  workerId?: string;
  seq?: number;
}

interface Reader extends Demand {
  args: object;
  manuscriptCheck: number;
  deferred: boolean;
  start?: () => unknown;
  guard?: unknown;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

interface Flight extends Demand {
  id: string;
  firstOrder: number;
  guard?: unknown;
  coverage?: ReadCoverage;
  unavailable?: boolean;
  result?: object;
}

interface Slot {
  method: ViewReadMethod;
  subscribed: number;
  readers: Set<Reader>;
  flight?: Flight;
  last?: { generation?: number; cause: unknown };
  generation: number;
  pendingCheck?: boolean;
  checked: number;
}

const cancelled = new Error('View read released');
export const isReadCancelled = (error: unknown) => error === cancelled;

// A dispatch after a demand proves ordering directly. A later journal event needs the
// worker's actual start cursor. The cursor cannot cover a later unnumbered invalidation.
function covers(read: Flight, target: Demand) {
  if (target.order <= read.order) return true;
  const started = read.coverage;
  if ((started ?? read).generation < target.generation) return false;
  if (target.reconcile && !(started ?? read).reconcile) return false;
  if (target.seq === undefined) return true;
  if (read.workerId === target.workerId && read.seq !== undefined && read.seq >= target.seq) return true;
  return (
    !!started &&
    !!target.workerId &&
    started.workerId === target.workerId &&
    started.startSeq >= target.seq
  );
}

/** One instance per mounted view and worker epoch. A slot never serializes unrelated documents. */
export class ReadCoordinator {
  private slots = new Map<string, Slot>();
  private order = 0;

  constructor(private readonly api: Transport) {}

  read<T, G = undefined>(
    method: ViewReadMethod,
    args: object,
    refresh: ViewRefresh,
    options: { key?: string; cause?: unknown; onStart?: () => G; deferred?: boolean } = {},
  ) {
    const key = method + '/' + (options.key ?? '');
    let slot = this.slots.get(key);
    if (!slot) {
      slot = { method, readers: new Set(), generation: 0, subscribed: 0, checked: 0 };
      this.slots.set(key, slot);
    }
    const group = slot;
    const { generation, workerId, journalSeq: seq, reconcile } = refresh;
    const manuscriptCheck =
      method === 'book.navigation.read' || method === 'book.diagnostics.read'
        ? (refresh.manuscriptCheck ?? 0)
        : 0;
    if (!group.last || generation !== group.last.generation || options.cause !== group.last.cause)
      group.generation++;
    group.last = { generation, cause: options.cause };
    let accept!: (value: T) => void, fail!: (error: unknown) => void;
    const result = new Promise<T>((resolve, reject) => {
      accept = resolve;
      fail = reject;
    });
    const reader: Reader = {
      order: ++this.order,
      args,
      deferred: !!options.deferred,
      start: options.onStart,
      generation: group.generation,
      manuscriptCheck,
      // The first strong read may satisfy a queued reader's check before its follow-up starts.
      get reconcile() {
        return !!reconcile || manuscriptCheck > group.checked;
      },
      workerId,
      seq,
      resolve: (value) => accept(value as T),
      reject: fail,
    };
    this.api.metric('demand');
    let active = true;
    group.subscribed++;
    group.readers.add(reader);
    this.pump(group);
    return {
      result,
      resume: () => {
        if (!active || !reader.deferred) return;
        reader.deferred = false;
        this.pump(group);
      },
      get guard() {
        return reader.guard as G;
      },
      release: () => {
        if (!active) return;
        active = false;
        group.subscribed--;
        group.readers.delete(reader);
        reader.reject(cancelled);
        // React runs the previous cleanup before the next effect. Let it transfer
        // ownership synchronously without cancelling the very read it still needs.
        queueMicrotask(() => {
          if (!group.subscribed && this.slots.get(key) === group) {
            this.slots.delete(key);
            this.stop(group);
          } else if (!group.readers.size && !group.flight?.result) this.stop(group);
          else this.pump(group);
        });
      },
    };
  }

  private stop(group: Slot) {
    const flight = group.flight;
    group.flight = undefined;
    if (!flight || flight.result) return;
    this.api.metric('cancel');
    void this.api.cancel({ id: flight.id }).catch(() => {});
  }

  private pump(group: Slot) {
    if (!group.readers.size) return;
    const flight = group.flight;
    if (!flight) {
      this.dispatch(group);
      return;
    }
    const readers = Array.from(group.readers);
    const pending = readers.filter((reader) => !covers(flight, reader));
    if (flight.result) {
      for (const reader of readers) {
        if (covers(flight, reader)) this.deliver(group, reader, flight);
      }
      if (pending.length) this.dispatch(group, true);
      return;
    }
    if (!pending.length || group.pendingCheck) return;
    if (flight.coverage || flight.unavailable) {
      // The old work is still useful if any reader accepts that version.
      if (pending.length === readers.length) {
        this.stop(group);
        this.dispatch(group, true);
      }
      return;
    }

    group.pendingCheck = true;
    const generation = group.generation;
    const reconcile = pending.some((reader) => reader.reconcile);
    const latest = pending.at(-1)!;
    void this.api
      .extend({ id: flight.id, generation, reconcile })
      .catch(() => false)
      .then((response) => {
        if (group.flight !== flight || flight.result) return;
        group.pendingCheck = false;
        if (response === true) {
          flight.order = latest.order;
          flight.generation = generation;
          flight.reconcile ||= reconcile;
          flight.seq = latest.seq;
          flight.workerId = latest.workerId;
        } else if (response) {
          flight.coverage = response;
        } else {
          // A delayed reply has no usable start proof yet. A newer demand must
          // not block behind that reply when no one still needs the old version.
          flight.unavailable = true;
        }
        this.pump(group);
      });
  }

  private dispatch(group: Slot, followUp = false) {
    const readers = Array.from(group.readers);
    if (readers.every((reader) => reader.deferred)) return;
    if (followUp) this.api.metric('followUp');
    const latest = readers.at(-1)!;
    const read: ViewRead = {
      id: crypto.randomUUID(),
      generation: group.generation,
      reconcile: readers.some((reader) => reader.reconcile),
    };
    const flight: Flight = {
      ...read,
      firstOrder: latest.order,
      order: latest.order,
      reconcile: !!read.reconcile,
      workerId: latest.workerId,
      seq: latest.seq,
      guard: latest.start?.(),
    };
    group.flight = flight;
    group.pendingCheck = false;
    void this.api.start(group.method, latest.args, read).then(
      ({ coverage, ...result }) => {
        if (group.flight !== flight) return;
        flight.coverage = coverage;
        flight.result = result;
        this.pump(group);
      },
      (error) => {
        if (group.flight !== flight) return;
        group.flight = undefined;
        for (const reader of group.readers) {
          if (!covers(flight, reader)) continue;
          reader.guard = flight.guard;
          group.readers.delete(reader);
          reader.reject(error);
        }
        if (group.readers.size) this.dispatch(group, true);
      },
    );
  }

  private deliver(group: Slot, reader: Reader, flight: Flight) {
    group.readers.delete(reader);
    if (reader.manuscriptCheck > group.checked && flight.coverage?.reconcile)
      group.checked = reader.manuscriptCheck;
    if (reader.order !== flight.firstOrder) this.api.metric('shared');
    reader.guard = flight.guard;
    reader.resolve(flight.result);
  }
}
