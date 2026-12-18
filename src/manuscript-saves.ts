import type {
  DesktopDocumentWrite,
  DesktopDocumentWriteReport,
  DocRef,
  Manuscript,
} from '../shared/contracts';
import type { ReviewRange } from '../shared/edit-review';
import type { ManuscriptEdit } from './manuscript-edit';
import { Drafts, draftAfterCommit, reviewForSave, type Draft } from './workspace-drafts';

export const documentKey = (bookId: string, doc: DocRef) => [bookId, doc.type, doc.id].join('/');
const preference = 'fiction-writer.autosave';
export function readAutosave() {
  try {
    return localStorage.getItem(preference) !== 'false';
  } catch {
    return true;
  }
}
export function saveAutosave(enabled: boolean) {
  try {
    localStorage.setItem(preference, String(enabled));
  } catch {
    /* Apply for this window if storage is unavailable. */
  }
}
const browserClock = {
  now: () => performance.now(),
  set: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
  clear: (timer: number) => window.clearTimeout(timer),
};
export type SaveProblem = 'manual' | 'failed' | 'conflict' | 'missing';
type Entry = {
  key: string;
  bookId: string;
  title: string;
  original: Manuscript;
  first?: number;
  timer?: number;
  due?: 'auto' | 'manual';
  running?: Promise<void>;
  problem?: SaveProblem;
  error?: unknown;
  submitted?: string;
  confirmedClear?: string;
};
type Update = {
  doc?: Manuscript;
  ranges?: ReviewRange[];
  refresh?: boolean;
  partial?: DesktopDocumentWriteReport;
};

/** One owner per application, not per editor mount. Only edit() schedules new content. */
export class ManuscriptSaves {
  private readonly entries = new Map<string, Entry>();
  private readonly suspended = new Map<string, number>();
  private readonly composing = new Set<string>();
  private epoch = 0;
  private readonly localWrites = new Set<string>();
  owns(id: unknown) {
    return typeof id === 'string' && this.localWrites.has(id);
  }
  backendReset() {
    this.epoch++;
    for (const e of this.entries.values()) if (e.running) this.problem(e, 'failed');
  }
  onUpdate?: (key: string, update: Update) => void;
  onProblems?: () => void;
  constructor(
    readonly drafts: Drafts,
    private readonly api: { request<T>(method: string, args: unknown): Promise<T> },
    private enabled: boolean,
    private readonly clock = browserClock,
  ) {}

  state(key: string) {
    return this.entries.get(key);
  }
  problems() {
    return [...this.entries.values()].filter((e) => e.problem);
  }
  private cancelTimer(e: Entry) {
    if (e.timer !== undefined) this.clock.clear(e.timer);
    e.timer = undefined;
  }
  private reset(e: Entry) {
    this.cancelTimer(e);
    e.first = undefined;
    e.due = undefined;
    e.confirmedClear = undefined;
  }
  discard(key: string) {
    const e = this.entries.get(key);
    if (e) this.reset(e);
    this.entries.delete(key);
    this.drafts.delete(key);
    if (e?.problem) this.onProblems?.();
    this.onUpdate?.(key, {});
  }
  private problem(e: Entry, problem: SaveProblem, error?: unknown) {
    this.reset(e);
    e.problem = problem;
    e.error = error;
    this.onProblems?.();
    this.onUpdate?.(e.key, {});
  }
  observe(key: string, doc?: Manuscript) {
    const e = this.entries.get(key),
      draft = this.drafts.get(key);
    if (!e || !draft || e.running || this.suspended.has(key)) return;
    if (!doc || draft.base !== doc.revision) this.problem(e, doc ? 'conflict' : 'missing');
    else if (e.problem === 'conflict' || e.problem === 'missing') {
      e.problem = undefined;
      e.error = undefined;
      this.onProblems?.();
      this.onUpdate?.(key, {});
    }
  }

  edit(
    bookId: string,
    title: string,
    doc: Manuscript,
    text: string,
    ranges?: ReviewRange[],
    edit?: ManuscriptEdit,
  ) {
    const key = documentKey(bookId, doc),
      pending = this.drafts.get(key);
    const e: Entry = this.entries.get(key) ?? { key, bookId, title, original: doc };
    if (!e.running && text === doc.body && (!pending || pending.base === doc.revision))
      return this.discard(key);
    this.entries.set(key, e);
    // A queued explicit save (especially a clear confirmation) never authorizes a later edit.
    if (e.due === 'manual') this.reset(e);
    this.drafts.set(key, {
      base: pending?.base ?? doc.revision,
      baseText: pending?.baseText ?? doc.body,
      text,
      ranges: ranges?.length ? ranges : undefined,
      edit,
    });
    if (e.problem === 'manual') {
      e.problem = undefined;
      this.onProblems?.();
    }
    if (!e.running && pending && pending.base !== doc.revision && !this.suspended.has(key))
      this.problem(e, 'conflict');
    else this.schedule(e);
    this.onUpdate?.(key, {});
  }

  /** Readbacks are shared with property and ordering commits; never substitute external metadata. */
  async reconcile(
    bookId: string,
    original: Manuscript,
    revision: string | undefined,
    submitted?: Draft,
  ) {
    if (revision === undefined) return false;
    const key = documentKey(bookId, original);
    const epoch = this.epoch;
    const accept = this.drafts.trackRead(key, 'readback');
    const latest = await this.api.request<Manuscript>('book.doc.read', {
      bookId,
      doc: { type: original.type, id: original.id },
    });
    if (
      epoch !== this.epoch ||
      documentKey(bookId, latest) !== key ||
      accept(latest.revision) === 'superseded'
    )
      return false;
    const e = this.entries.get(key),
      pending = this.drafts.get(key);
    const next = draftAfterCommit(pending, original, latest, revision, submitted?.text);
    let ranges: ReviewRange[] | undefined;
    if (next !== pending) {
      if (next) {
        this.drafts.set(key, next);
        if (e) e.original = latest;
      } else {
        ranges = submitted && reviewForSave(original, submitted)?.ranges;
        this.drafts.delete(key);
      }
    }
    this.onUpdate?.(key, { doc: latest, ranges });
    if (pending && next === pending && original.revision !== revision) return false;
    return latest.revision === revision;
  }

  private async commit(e: Entry, draft: Draft, automatic: boolean) {
    const { bookId, original, key } = e,
      epoch = this.epoch;
    const autosaveId = automatic ? crypto.randomUUID() : undefined;
    if (autosaveId) this.localWrites.add(autosaveId);
    let report: DesktopDocumentWriteReport | undefined;
    try {
      report = await this.api.request<DesktopDocumentWriteReport>('book.doc.write', {
        bookId,
        doc: { ...original, revision: draft.base, body: draft.text },
        review: reviewForSave(original, draft),
        autosaveId,
      } satisfies DesktopDocumentWrite);
      if (this.entries.get(key) !== e || epoch !== this.epoch) return;
      if (report.reason === 'manual_required') {
        if (this.drafts.get(key)?.text === draft.text) this.problem(e, 'manual');
        return;
      }
      const confirmed = await this.reconcile(bookId, original, report.committedRevision, draft);
      if (report.error && confirmed && !this.drafts.has(key)) {
        // A manual outline save can commit its target before failing on a linked file.
        this.onUpdate?.(key, { partial: report });
      } else if (report.error || !confirmed) {
        this.problem(
          e,
          report.reason === 'conflict' ? 'conflict' : 'failed',
          report.error ? report : undefined,
        );
      }
    } catch (error) {
      this.problem(e, 'failed', report?.error ? report : error);
    } finally {
      if (autosaveId) this.localWrites.delete(autosaveId);
      e.running = undefined;
      e.submitted = undefined;
      if (this.entries.get(key) === e) {
        if (!this.drafts.has(key) && !e.problem) {
          this.reset(e);
          this.entries.delete(key);
        }
        this.onUpdate?.(key, { refresh: !automatic || (!!e.problem && e.problem !== 'manual') });
        this.pump(e);
      }
    }
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) for (const e of this.entries.values()) if (e.due !== 'manual') this.reset(e);
  }
  private schedule(e: Entry) {
    if (!this.enabled || e.problem || e.due) return;
    this.cancelTimer(e);
    const now = this.clock.now();
    e.first ??= now;
    if (this.composing.has(e.key) || this.suspended.has(e.key)) return;
    e.timer = this.clock.set(
      () => this.leave(e.key),
      Math.max(0, Math.min(2000, e.first + 15000 - now)),
    );
  }
  composition(key: string, active: boolean) {
    const e = this.entries.get(key);
    if (active) {
      this.composing.add(key);
      if (e) this.cancelTimer(e);
      return;
    }
    this.composing.delete(key);
    if (e) {
      if (e.due) this.pump(e);
      else if (e.first !== undefined) this.schedule(e);
    }
  }
  leave(key: string) {
    const e = this.entries.get(key);
    if (!e || e.first === undefined || !this.enabled || e.problem) return;
    this.cancelTimer(e);
    e.due ??= 'auto';
    this.pump(e);
  }
  manual(key: string, confirmedClear?: string) {
    const e = this.entries.get(key);
    if (!e || e.problem === 'conflict' || e.problem === 'missing' || this.composing.has(key)) return;
    this.reset(e);
    e.due = 'manual';
    e.confirmedClear = confirmedClear;
    e.problem = undefined;
    e.error = undefined;
    this.onProblems?.();
    this.pump(e);
  }
  private pump(e: Entry) {
    if (!e.due || e.running || e.problem || this.composing.has(e.key) || this.suspended.has(e.key))
      return;
    const pending = this.drafts.get(e.key);
    if (!pending || this.entries.get(e.key) !== e) return;
    const automatic = e.due === 'auto';
    const clearAllowed = e.confirmedClear === pending.base;
    this.reset(e);
    if (pending.base !== e.original.revision || pending.baseText !== e.original.body)
      return this.problem(e, 'conflict');
    if (
      !pending.text.trim() &&
      (e.original.type === 'book' ||
        (e.original.body.trim() && (automatic || (e.original.type === 'outline' && !clearAllowed))))
    )
      return this.problem(e, 'manual');
    e.submitted = pending.text;
    e.running = this.commit(e, pending, automatic);
    this.onUpdate?.(e.key, {});
  }

  /** Hold only affected documents. A review can change the text and baseline while held. */
  pause(keys: string[]) {
    const targets = [...new Set(keys)];
    for (const key of targets) {
      this.suspended.set(key, (this.suspended.get(key) ?? 0) + 1);
      const e = this.entries.get(key);
      if (e) this.cancelTimer(e);
    }
    const ready = Promise.all(targets.map((k) => this.entries.get(k)?.running));
    let finished = false;
    return {
      ready,
      resume: (unsafe: string[] = []) => {
        if (finished) return;
        finished = true;
        for (const key of targets) {
          const count = this.suspended.get(key)! - 1;
          if (count) this.suspended.set(key, count);
          else this.suspended.delete(key);
          const e = this.entries.get(key);
          if (!e || e.running) continue;
          if (!this.drafts.has(key)) {
            this.discard(key);
            continue;
          }
          if (unsafe.includes(key)) {
            this.problem(e, 'failed');
            continue;
          }
          if (count) continue;
          if (e.due === 'manual') this.pump(e);
          else if (e.first !== undefined) {
            this.reset(e);
            this.schedule(e);
          }
        }
      },
    };
  }
  reviewCommitted(bookId: string, latest: Manuscript) {
    const key = documentKey(bookId, latest),
      e = this.entries.get(key);
    if (e) e.original = latest;
  }
  hold(key: string) {
    const e = this.entries.get(key);
    if (e) this.problem(e, 'failed');
  }
  missing(key: string) {
    const e = this.entries.get(key);
    if (e) this.problem(e, 'missing');
  }
  invalidate(bookId: string) {
    for (const e of this.entries.values()) if (e.bookId === bookId) this.problem(e, 'missing');
  }
  forBook(bookId: string) {
    return [...this.entries.values()].filter((e) => e.bookId === bookId).map((e) => e.key);
  }
  async flush(signal?: AbortSignal) {
    for (;;) {
      if (signal?.aborted) return false;
      for (const key of this.entries.keys()) this.leave(key);
      const pending = [...this.entries.values()].flatMap((e) => (e.running ? [e.running] : []));
      if (!pending.length) return !this.enabled || (!this.drafts.size && !this.problems().length);
      await Promise.all(pending);
    }
  }
}
