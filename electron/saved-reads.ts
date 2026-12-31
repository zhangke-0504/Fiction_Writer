import type { DocRef } from '../shared/contracts.js';
import { docKey, isId } from './documents.js';

/** Scope of a targeted read, not a restriction on what a caller may request. */
export interface ReadScope {
  type?: DocRef['type'];
  ids?: ReadonlySet<string>;
  /** Scoring has no dependency on diagnostics for invalid chapter filenames. */
  chapterSelection?: boolean;
}

export const staleRead = Symbol('saved source changed');

type Token = {
  value: string | undefined;
  order?: number;
  observed: number;
  retired: boolean;
  pending?: boolean;
  members?: Set<string>;
  stamp?: string;
};

// Only live readers retain tokens. Index eviction cannot remove a dependency,
// and these records never retain manuscript bytes or query results.
export class SavedReads {
  private readonly current = new Map<string, WeakRef<Token>>();
  // Only explicit subscriptions need a reverse lookup when a name disappears.
  private readonly requested = new Set<string>();
  private readonly cleanup = new FinalizationRegistry<string>((key) => {
    if (!this.current.get(key)?.deref()) {
      this.current.delete(key);
      this.requested.delete(key);
    }
  });
  private serial = 0;
  generation = 0;

  begin() {
    return ++this.serial;
  }

  // Until a reader registers its token, keep only the revision it must agree
  // with. No dependency on the newer reader (or its WeakRef) staying alive.
  private readonly inFlight = new Map<string, Map<number, string | null | undefined>>();

  start(key: string) {
    const started = this.begin();
    let reads = this.inFlight.get(key);
    if (!reads) {
      reads = new Map();
      this.inFlight.set(key, reads);
    }
    reads.set(started, undefined);
    return {
      started,
      [Symbol.dispose]: () => {
        reads.delete(started);
        if (!reads.size) this.inFlight.delete(key);
      },
    };
  }

  // undefined: no later observation. null: unreadable or conflicting observations
  // (even if the bytes subsequently revert). A byte check never certifies a parse.
  observeRevision(key: string, started: number, revision?: string) {
    const reads = this.inFlight.get(key);
    if (!reads) return true;
    const newer = reads.get(started);
    if (newer !== undefined && newer !== revision) return false;
    for (const [earlier, expected] of reads) {
      if (earlier >= started) continue;
      if (expected === undefined) reads.set(earlier, revision ?? null);
      else if (expected !== revision) reads.set(earlier, null);
    }
    return true;
  }

  private checkDirectory(location: string, type: string, id: string, started: number, present: boolean) {
    const key = location + '/directory/' + type;
    const directory = this.current.get(key)?.deref();
    if (!directory || directory.retired || directory.members?.has(id + '.md') === present) return true;
    if (directory.observed > started) return false;
    // Agreement about one member must never advance the clock of its siblings.
    this.disprove(key, started, () => true);
    return true;
  }

  member(location: string, ref: DocRef, started: number, present: boolean) {
    if (ref.type === 'book' || ref.type === 'outline') return;
    this.disprove(
      location + '/member/' + docKey(ref),
      started,
      (prior) => prior.value !== String(present),
    );
    this.checkDirectory(location, ref.type, ref.id, started, present);
  }

  selected(location: string, type: string, id: string, started: number, present: boolean) {
    const key = location + '/member/' + type + '/' + id;
    const prior = this.current.get(key)?.deref();
    if (prior && prior.observed > started && (prior.retired || prior.value !== String(present))) return;
    if (!this.checkDirectory(location, type, id, started, present)) return;
    this.requested.add(key);
    return this.record(key, String(present), started);
  }

  directory(location: string, type: string, ids: string[], started: number) {
    const key = location + '/directory/' + type;
    const value = JSON.stringify(ids.sort());
    const prior = this.current.get(key)?.deref();
    const names = prior?.value === value && prior.members ? prior.members : new Set(ids);
    const prefix = location + '/member/' + type + '/';
    let superseded: Set<string> | undefined;
    for (const selected of this.requested) {
      if (!selected.startsWith(prefix)) continue;
      const token = this.current.get(selected)?.deref();
      if (!token) continue;
      const name = selected.slice(prefix.length) + '.md';
      const present = String(names.has(name));
      if (token.observed > started && (token.retired || token.value !== present)) {
        (superseded ??= new Set()).add(name);
      } else this.disprove(selected, started, (old) => old.value !== present);
    }
    if (superseded) {
      // This list can't be published. It can still disprove an older inventory
      // for an ID that wasn't covered by the later, narrower observation.
      const previous = prior?.members;
      if (previous && previous !== names && prior.observed < started) {
        for (const name of [...previous, ...names]) {
          if (!superseded.has(name) && previous.has(name) !== names.has(name)) {
            this.disprove(key, started, () => true);
            break;
          }
        }
      }
      return;
    }
    const directory = this.record(key, value, started);
    directory.members = names;
    return directory;
  }

  // A file-specific watcher event calls for proof, not a new revision. A later
  // read of identical bytes can settle the hint, never a retired dependency.
  hint(location: string, ref: DocRef) {
    const started = this.begin();
    const inventory = this.current.get(location + '/directory/' + ref.type)?.deref();
    if (inventory?.members && !inventory.members.has(ref.id + '.md'))
      this.disprove(location + '/directory/' + ref.type, started, () => true);
    for (const part of ['header', 'body', 'order', 'member']) {
      const token = this.current.get(location + '/' + part + '/' + docKey(ref))?.deref();
      if (token && !token.retired) {
        token.pending = true;
        token.observed = started;
        this.generation++;
      }
    }
  }

  // Navigation proves order and header readability, not the revision of the
  // prose. Keep the old revision until an actual byte check resolves the hint.
  metadata(key: string, started: number, stamp?: string, order?: number) {
    const prior = this.current.get(key)?.deref();
    if (!prior || prior.retired || prior.observed > started || prior.value === undefined) return;
    if (!stamp || prior.order !== order) {
      this.disprove(key, started, () => true);
    } else if (prior.stamp !== stamp) {
      prior.pending = true;
      prior.observed = started;
      this.generation++;
    }
  }

  needsProof(key: string) {
    return this.current.get(key)?.deref()?.pending === true;
  }

  // A byte check can disprove a saved revision, but cannot establish that the
  // manuscript parses. Never promote an expected/proposed revision to a read.
  disprove(key: string, started: number, different: (prior: Token) => boolean) {
    const prior = this.current.get(key)?.deref();
    if (!prior || prior.observed > started || prior.retired) return;
    prior.observed = started;
    if (different(prior)) {
      // Leave a weak tombstone while the old reader still owns the token.
      // An even older completion must not re-establish this version.
      prior.retired = true;
      this.generation++;
    } else if (prior.pending) {
      prior.pending = false;
      this.generation++;
    }
  }

  record(key: string, value: string | undefined, started: number): Token {
    const prior = this.current.get(key)?.deref();
    if (prior && !prior.retired && prior.value === value) {
      if (started >= prior.observed) {
        if (prior.pending) {
          prior.pending = false;
          this.generation++;
        }
        prior.observed = started;
      }
      return prior;
    }
    const token = { value, observed: started, retired: false };
    if (prior) {
      // A late completion can invalidate its own result, not a newer observation.
      if (prior.observed > started) return { ...token, retired: true };
      if (!prior.retired) {
        prior.retired = true;
        this.generation++;
      }
    }
    this.current.set(key, new WeakRef(token));
    this.cleanup.register(token, key);
    return token;
  }
}

export class ReadSet {
  private readonly tokens = new Set<Token>();
  private checked = -1;
  private listed = false;
  private stale = false;
  private pending = false;

  constructor(
    private readonly saved: SavedReads,
    private readonly location: string,
    readonly scope?: ReadScope,
  ) {}

  private track(key: string, value: string | undefined, started: number) {
    const token = this.saved.record(this.location + '/' + key, value, started);
    this.retain(token);
    return token;
  }

  private retain(token: Token | undefined) {
    if (!token || token.retired) {
      this.stale = true;
      return;
    }
    if (token.pending) this.checked = -1;
    this.tokens.add(token);
  }

  start(ref: DocRef) {
    return this.saved.start(this.location + '/body/' + docKey(ref));
  }

  needsBytes(ref: DocRef) {
    return this.saved.needsProof(this.location + '/body/' + docKey(ref));
  }

  // Metadata consumers retain their own header (or just eligibility/order).
  // Full readers depend on the verified revision, not the incidental stamp.
  header(
    ref: DocRef,
    started: number,
    stamp?: string,
    order?: number,
    revision?: string,
    eligibilityOnly = false,
  ) {
    const key = docKey(ref);
    if (
      revision !== undefined &&
      !this.saved.observeRevision(this.location + '/body/' + key, started, revision)
    )
      return this.invalidate();
    if (stamp && ref.type !== 'book' && ref.type !== 'outline') {
      // A standalone reader didn't acquire a membership dependency via enumerate.
      if (!this.listed) this.retain(this.saved.selected(this.location, ref.type, ref.id, started, true));
      else this.saved.member(this.location, ref, started, true);
    }
    const position = stamp ? String(order) : undefined;
    const header = stamp && stamp + '/' + (order ?? '');
    if (revision === undefined)
      this.saved.metadata(this.location + '/body/' + key, started, stamp, order);
    if (!revision && (eligibilityOnly || (this.scope && ref.type === 'chapter'))) {
      const token = this.track('order/' + key, position, started);
      if (started === token.observed) token.stamp = stamp;
    } else {
      this.saved.disprove(this.location + '/order/' + key, started, (prior) => {
        if (prior.value !== position) return true;
        prior.stamp = stamp;
        return false;
      });
      if (!revision) {
        this.track('header/' + key, header, started);
        return;
      }
      const token = this.track('body/' + key, revision, started);
      if (token.observed === started) {
        token.stamp = stamp;
        token.order = order;
      }
    }
    this.saved.disprove(this.location + '/header/' + key, started, (prior) => prior.value !== header);
  }

  body(ref: DocRef, started: number, revision?: string) {
    const key = 'body/' + docKey(ref);
    if (!this.saved.observeRevision(this.location + '/' + key, started, revision))
      return this.invalidate();
    this.track(key, revision, started);
  }

  // Direct byte checks may refute a previous success, never establish a parse.
  observe(ref: DocRef, started: number, revision?: string, stamp?: string) {
    const key = docKey(ref);
    if (!this.saved.observeRevision(this.location + '/body/' + key, started, revision))
      return this.invalidate();
    if (stamp) this.saved.member(this.location, ref, started, true);
    let sameRevision = false;
    this.saved.disprove(this.location + '/body/' + key, started, (prior) => {
      if (prior.value === undefined) return false;
      if (prior.value !== revision) return true;
      prior.stamp = stamp;
      sameRevision = true;
      return false;
    });
    this.saved.disprove(this.location + '/header/' + key, started, (prior) =>
      stamp ? !prior.value?.startsWith(stamp + '/') : prior.value !== undefined,
    );
    this.saved.disprove(
      this.location + '/order/' + key,
      started,
      (prior) => !sameRevision && prior.stamp !== stamp,
    );
  }

  // A commit signals affected readers but does not certify a post-rename stamp.
  committed(ref: DocRef, revision?: string, order?: number) {
    const started = this.saved.begin();
    const key = docKey(ref);
    this.saved.observeRevision(this.location + '/body/' + key, started, revision);
    this.saved.member(this.location, ref, started, revision !== undefined);
    this.saved.disprove(this.location + '/body/' + key, started, (prior) => prior.value !== revision);
    this.saved.disprove(this.location + '/header/' + key, started, () => true);
    this.saved.disprove(
      this.location + '/order/' + key,
      started,
      (prior) => order === undefined || prior.value !== String(order),
    );
  }

  inventory(type: string, names: string[], started: number, invalid: string[] = []) {
    this.listed = true;
    if (this.scope?.ids) {
      const present = new Set(names);
      for (const id of this.scope.ids) {
        if (type === 'chapter' && !isId(id)) continue;
        this.retain(this.saved.selected(this.location, type, id, started, present.has(id + '.md')));
      }
      return;
    }
    // A full diagnostic listing also depends on invalid entries. Keep this
    // dependency separate so it cannot retire another reader's valid selection.
    if (type === 'chapter' && !this.scope?.chapterSelection)
      this.track('invalid/chapter', JSON.stringify(invalid.sort()), started);
    this.retain(this.saved.directory(this.location, type, names, started));
  }

  invalidate() {
    this.stale = true;
  }

  // Pending readers can become valid again before publication. Only retirement
  // is a safe reason to stop building the result early.
  get retired() {
    if (!this.stale && this.checked !== this.saved.generation) {
      this.checked = this.saved.generation;
      this.pending = false;
      for (const token of this.tokens) {
        if (token.retired) {
          this.stale = true;
          break;
        }
        if (token.pending) this.pending = true;
      }
    }
    return this.stale;
  }

  get valid() {
    return !this.retired && !this.pending;
  }
}
