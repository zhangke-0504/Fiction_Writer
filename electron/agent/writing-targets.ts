import type { DocRef, Fields, ToolResult } from '../../shared/contracts.js';
import { digest, docKey } from '../documents.js';
import type { CommitBatch, UnlinkField } from '../manuscript-commits.js';
import { containsOutlineAddition, placementFields } from './material-effects.js';
import { patchVerdict, patchSnapshot, type PatchEffect, type PatchSnapshot } from './patch-effects.js';
import type { DocumentPage, ReadDocument } from './tool-context.js';

type Effect =
  | PatchEffect
  | { kind: 'field'; field: keyof Fields; hash: string | null }
  | { kind: 'body' | 'operation'; hash: string }
  | { kind: 'append'; length: number; hash: string }
  | { kind: 'exists' | 'nonempty' }
  | { kind: 'unlink'; field: UnlinkField; beat: string };

type Attempt = 'missing' | 'committed' | 'satisfied' | 'partial';
interface Target {
  effect: Effect;
  // A tool failure doesn't retract an earlier submission. A read never creates one.
  submitted?: string;
  partial?: boolean;
  proof?: { revision: string; supports: boolean };
  // Only verdicts, not raw pages. Absence of a verdict means uncovered, not false.
  observations?: Map<string, boolean>;
  // A retry or an uncovered new version can use existing facts, not force a new read.
  checkRevision?: boolean;
}

function confirm(target: Target, attempt: Attempt, revision: string | undefined, supports = true) {
  if (attempt === 'missing') {
    if (target.proof?.supports) target.checkRevision = true;
    return;
  }
  if (supports && (attempt === 'committed' || attempt === 'partial')) target.submitted = revision;
  target.partial = attempt === 'partial';
  target.proof = revision && !target.partial ? { revision, supports } : undefined;
  target.checkRevision = false;
  target.observations = undefined;
}

function reconcile(target: Target, current: string | undefined) {
  const observed = current === undefined ? undefined : target.observations?.get(current);
  if (current !== undefined && observed !== undefined) {
    target.proof = { revision: current, supports: observed };
  } else if (current !== undefined && target.submitted === current && !target.partial) {
    target.proof = { revision: current, supports: true };
  } else if (target.proof?.revision !== current) {
    // A new revision with no coverage cannot resurrect an older success.
    target.proof = undefined;
  }
  target.observations = undefined;
  target.checkRevision = false;
}
interface DocumentTargets {
  ref: DocRef;
  targets: Map<string, Target>;
}

type Observation = { fields?: Fields; body?: string; bodyHash?: string; patch?: PatchSnapshot };

// An uncovered field is not a contradiction. An explicit contrary value is.
function matches(effect: Effect, seen: Observation): boolean | undefined {
  const { fields, body } = seen;
  switch (effect.kind) {
    case 'gap':
    case 'passage':
      return body === undefined ? undefined : patchVerdict(effect, (seen.patch ??= patchSnapshot(body)));
    case 'field': {
      // get_context projects the whole fields object or omits it. A reference
      // without that object cannot prove that an optional key was deleted.
      if (!fields) return;
      const value = fields[effect.field];
      if (effect.hash === null) return !Object.hasOwn(fields, effect.field);
      return value === undefined ? false : digest(JSON.stringify(value)) === effect.hash;
    }
    case 'body':
      return body === undefined ? undefined : (seen.bodyHash ??= digest(body)) === effect.hash;
    case 'append':
      return body === undefined ? undefined : containsOutlineAddition(body, effect);
    case 'nonempty':
      return body === undefined ? undefined : !!body.trim();
    case 'exists':
      return true;
    case 'unlink': {
      if (!fields) return;
      const value = fields[effect.field];
      return Array.isArray(value) ? !value.includes(effect.beat) : value !== effect.beat;
    }
    default:
      return undefined;
  }
}

function supersedes(prior: Effect, next: Effect, sameBase: boolean) {
  // A second intentional edit of this exact submitted passage replaces it.
  if (sameBase && prior.kind === 'passage' && next.kind === 'passage')
    return (
      prior.after.hash === next.before?.hash &&
      JSON.stringify(prior.left) === JSON.stringify(next.left) &&
      JSON.stringify(prior.right) === JSON.stringify(next.right)
    );
  if (prior.kind === 'body')
    return next.kind === 'append' || (next.kind === 'body' && next.hash !== prior.hash);
  return (
    prior.kind === 'field' &&
    next.kind === 'field' &&
    prior.field === next.field &&
    prior.hash !== next.hash
  );
}

function effectsFor(tool: string, op: Record<string, any>, patches?: PatchEffect[]): Effect[] {
  if (patches?.length) return patches;
  if (tool === 'book_apply_changes') {
    const effects: Effect[] = [];
    for (const field of Object.keys(op.fields ?? {}) as (keyof Fields)[]) {
      const value = op.fields[field];
      if (value !== undefined) {
        const clear = value === null && placementFields.includes(field);
        effects.push({ kind: 'field', field, hash: clear ? null : digest(JSON.stringify(value)) });
      }
    }
    if (op.action === 'fill') effects.push({ kind: 'nonempty' });
    else if (typeof op.body === 'string') effects.push({ kind: 'body', hash: digest(op.body) });
    if (op.action === 'create') effects.push({ kind: 'exists' });
    if (typeof op.append === 'string') {
      const addition = op.append.trim();
      effects.push({ kind: 'append', length: addition.length, hash: digest(addition) });
    }
    return effects;
  }
  // A generation direction or anchored patch doesn't specify a whole replacement.
  // Match only the same requested operation, preserving order within arrays.
  const { revision: _revision, taskFindings: _findings, ...intent } = op;
  const stable = JSON.stringify(intent, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
  const operation: Effect = { kind: 'operation', hash: digest(tool + ':' + stable) };
  return [operation];
}

/** One Run in one book. Track only comparable effects, not raw arguments or manuscript data. */
export class WritingTargets {
  private readonly documents = new Map<string, DocumentTargets>();
  private unknown = false;

  unresolved() {
    this.unknown = true;
  }

  private forDocument(ref: DocRef) {
    const key = docKey(ref);
    let doc = this.documents.get(key);
    if (!doc) {
      doc = { ref: { type: ref.type, id: ref.id }, targets: new Map() };
      this.documents.set(key, doc);
    }
    return doc.targets;
  }

  linked(stopped: NonNullable<CommitBatch['stopped']>) {
    const pending = stopped.failed ? [stopped.failed, ...stopped.unattempted] : stopped.unattempted;
    const unmatched = new Set(pending.map(docKey));
    for (const { ref, field, beat } of stopped.unlinks ?? []) {
      const effect: Effect = { kind: 'unlink', field, beat };
      this.forDocument(ref).set(JSON.stringify(effect), { effect });
      unmatched.delete(docKey(ref));
    }
    if (unmatched.size) this.unresolved();
  }

  record(
    ref: DocRef,
    tool: string,
    op: Record<string, any>,
    state: Attempt,
    revision?: string,
    patchedBody?: string,
    patches?: PatchEffect[],
  ) {
    const targets = this.forDocument(ref);
    const effects = effectsFor(tool, op, patches);
    if (!effects.length && state === 'missing') this.unresolved();
    if (state === 'committed' || state === 'satisfied') {
      // A later intentional write can replace a previously satisfied field. It does
      // not cancel an independent failed request, or a different field on this file.
      for (const [key, target] of targets) {
        const prior = target.effect;
        if (
          target.proof?.supports &&
          effects.some((next) => supersedes(prior, next, target.proof?.revision === op.revision))
        ) {
          targets.delete(key);
          continue;
        }
        // Only compare what this operation actually supplied. A successful body
        // replacement can also satisfy a previous addition, without another read.
        let met: boolean | undefined;
        if (prior.kind === 'body' && patchedBody === prior.hash) met = true;
        if (prior.kind === 'unlink' && op.fields && Object.hasOwn(op.fields, prior.field))
          met = matches(prior, { fields: op.fields });
        if (
          (prior.kind === 'append' || prior.kind === 'nonempty') &&
          typeof op.body === 'string' &&
          (op.action !== 'fill' || state === 'committed')
        )
          met = matches(prior, { body: op.body });
        if (met !== undefined) {
          confirm(target, state, revision, met);
        }
      }
    }
    for (const effect of effects) {
      const key = 'id' in effect ? effect.id : JSON.stringify(effect);
      const target = targets.get(key) ?? { effect };
      if (state !== 'missing') target.effect = effect;
      confirm(target, state, revision);
      targets.set(key, target);
    }
  }

  observeRead(result: ToolResult) {
    if (!result.ok || !result.value || !this.documents.size) return;
    const page = result.value as Partial<DocumentPage> & { documents?: ReadDocument[] };
    if (page.document && page.pageState !== 'complete' && page.pageState !== 'partial') return;
    for (const doc of page.document ? [page.document] : (page.documents ?? [])) {
      const tracked = this.documents.get(docKey(doc));
      if (!tracked || typeof doc.revision !== 'string') continue;
      const full =
        !page.document ||
        (page.pageState === 'complete' && page.range?.[0] === 0 && page.range[1] === doc.bodyLength);
      const body =
        full && typeof doc.body === 'string' && doc.body.length === doc.bodyLength
          ? doc.body
          : undefined;
      const seen: Observation = { fields: doc.fields, body };
      for (const target of tracked.targets.values()) {
        if (
          target.effect.kind === 'operation' ||
          target.proof?.revision === doc.revision ||
          target.observations?.has(doc.revision)
        )
          continue;
        const verdict = matches(target.effect, seen);
        // A narrower read leaves any same-version positive or negative evidence intact.
        if (verdict !== undefined) (target.observations ??= new Map()).set(doc.revision, verdict);
        else if (target.proof?.supports) target.checkRevision = true;
      }
    }
  }

  // The current revision selects observations. Dispatch order and revision hashes
  // do not order versions. This projection never rewrites an execution receipt.
  async settle(revision?: (ref: DocRef, observed: boolean) => Promise<string | undefined>) {
    let missing = this.unknown,
      committed = false,
      delivered = false;
    for (const { ref, targets } of this.documents.values()) {
      const entries = [...targets.values()];
      const observed = entries.some((target) => target.observations);
      if (revision && (observed || entries.some((target) => target.checkRevision))) {
        const current = await revision(ref, observed);
        for (const target of entries)
          if (target.observations || target.checkRevision) reconcile(target, current);
      }
      for (const target of entries) {
        const met = target.proof?.supports === true;
        missing ||= !met;
        delivered ||= met || !!target.partial;
        committed ||= met && !!target.submitted;
      }
    }
    return { missing, committed, delivered };
  }
}
