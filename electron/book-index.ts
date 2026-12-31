import { isDeepStrictEqual } from 'node:util';
import { serialize } from 'node:v8';
import type { DocMetadata, DocRef, DocSummary, Manuscript } from '../shared/contracts.js';
import { docKey, documentReferences, referenceKey, storyBeats, type Reference } from './documents.js';
import type { ReadProbe } from './read-probe.js';

export interface IndexBudgets {
  metadata: number;
  versions: number;
  dependencies: number;
  bodies: number;
}

const mib = 1024 * 1024;
const defaults: IndexBudgets = {
  metadata: 4 * mib,
  versions: 2 * mib,
  dependencies: 8 * mib,
  bodies: 4 * mib,
};

/** Without surrounding whitespace or Markdown comments the original passage cuts
 * are also the visible ones, provided this query has no cross-document masks. */
export interface PlainChapter extends DocSummary {
  type: 'chapter';
  bodyLength: number;
}

export interface DocumentFacts extends DocSummary {
  bodyLength: number;
  hasBody: boolean;
  references: Map<string, Reference>;
  beats: Map<string, number>;
}

/** Extract once from a parsed revision, without retaining its text. */
export function documentFacts(doc: Manuscript): DocumentFacts {
  const { type, id, revision, fields } = doc;
  const beats = new Map<string, number>();
  if (type === 'outline')
    for (const beat of storyBeats(doc.body)) beats.set(beat, (beats.get(beat) ?? 0) + 1);
  return {
    type,
    id,
    revision,
    fields,
    bodyLength: doc.body.length,
    hasBody: !!doc.body.trim(),
    references: documentReferences(doc),
    beats,
  };
}

type Probe = Pick<ReadProbe, 'add'>;
type Entry<T> = { key: string; stamp: string; size: number; value: T };
// Different spellings of a Windows file invalidate each other. A hit still requires the exact ID.
const slot = (key: string) => (process.platform === 'win32' ? key.toLowerCase() : key);

/** Each layer can lose a different set of entries. Only a matching stamp is reusable. */
class Layer<T> {
  private readonly entries = new Map<string, Entry<T>>();
  bytes = 0;

  constructor(
    private readonly name: keyof IndexBudgets,
    private readonly budget: number,
    private readonly probe?: Probe,
    private readonly release?: (value: T) => void,
  ) {}

  peek(key: string) {
    const entry = this.entries.get(slot(key));
    return entry?.key === key ? entry : undefined;
  }

  get(key: string, stamp: string) {
    const entry = this.peek(key);
    if (!entry || entry.stamp !== stamp) {
      this.probe?.add(`index.${this.name}.misses`);
      return;
    }
    this.probe?.add(`index.${this.name}.hits`);
    this.entries.delete(slot(key));
    this.entries.set(slot(key), entry);
    return entry.value;
  }

  private resize(delta: number) {
    this.bytes += delta;
    this.probe?.add(`index.${this.name}.bytes`, delta);
  }

  put(key: string, stamp: string, value: T, payload: number, evict = true) {
    this.remove(key);
    const size = 96 + 2 * (key.length + stamp.length) + payload;
    if (!Number.isFinite(this.budget) || size > this.budget) {
      this.probe?.add(`index.${this.name}.oversize`);
      return false;
    }
    if (!evict && this.bytes + size > this.budget) {
      this.probe?.add(`index.${this.name}.bypassed`);
      return false;
    }
    while (this.entries.size && this.bytes + size > this.budget)
      this.remove(this.entries.keys().next().value!, 'evictions');
    this.entries.set(slot(key), { key, stamp, size, value });
    this.resize(size);
    return true;
  }

  remove(key: string, reason?: 'invalidations' | 'evictions') {
    const entry = this.entries.get(slot(key));
    if (!entry) return;
    this.entries.delete(slot(key));
    this.release?.(entry.value);
    this.resize(-entry.size);
    if (reason) this.probe?.add(`index.${this.name}.${reason}`);
  }

  prune(keep?: Set<string>, reason: 'invalidations' | 'evictions' = 'invalidations') {
    for (const { key } of this.entries.values()) if (!keep?.has(key)) this.remove(key, reason);
  }
}

interface Source {
  facts: DocumentFacts;
  targets: string[];
  broken?: string[];
}

function targetsOf(facts: DocumentFacts) {
  const targets = new Set<string>();
  for (const { target } of facts.references.values()) targets.add(referenceKey(target));
  return [...targets];
}

/**
 * One verified book location. WorkspaceService owns scan ordering, disk checks and invalidation.
 * Incoming and outgoing mutable data are isolated from the retained copies.
 */
export class BookIndex {
  private readonly headers: Layer<DocMetadata>;
  private readonly versions: Layer<{ revision: string; plainLength?: number }>;
  private readonly sources: Layer<Source>;
  private readonly bodies: Layer<Manuscript>;
  private readonly reverse = new Map<string, { sources: Set<Source>; count?: number }>();

  constructor(
    private readonly probe?: Probe,
    budgets: Partial<IndexBudgets> = {},
  ) {
    const limits = { ...defaults, ...budgets };
    this.headers = new Layer('metadata', limits.metadata, probe);
    this.versions = new Layer('versions', limits.versions, probe);
    this.bodies = new Layer('bodies', limits.bodies, probe);
    this.sources = new Layer('dependencies', limits.dependencies, probe, (source) => {
      for (const key of source.targets) {
        const target = this.reverse.get(key)!;
        target.sources.delete(source);
        if (!target.sources.size) this.reverse.delete(key);
      }
    });
  }

  bytes(): IndexBudgets {
    return {
      metadata: this.headers.bytes,
      versions: this.versions.bytes,
      dependencies: this.sources.bytes,
      bodies: this.bodies.bytes,
    };
  }

  clearBodies() {
    this.bodies.prune(undefined, 'evictions');
  }

  invalidate(ref?: DocRef) {
    for (const layer of [this.headers, this.versions, this.sources, this.bodies])
      if (ref) layer.remove(docKey(ref), 'invalidations');
      else layer.prune();
  }

  /** Only a complete enumeration can prove absence. */
  prune(refs: readonly DocRef[]) {
    const keep = new Set(refs.map(docKey));
    for (const layer of [this.headers, this.versions, this.sources, this.bodies]) layer.prune(keep);
  }

  metadata(ref: DocRef, stamp: string) {
    const value = this.headers.get(docKey(ref), stamp);
    return value && structuredClone(value);
  }

  revision(ref: DocRef, stamp: string) {
    return this.versions.get(docKey(ref), stamp)?.revision;
  }

  plainChapter(ref: DocRef, stamp: string): PlainChapter | undefined {
    if (ref.type !== 'chapter') return;
    const version = this.versions.get(docKey(ref), stamp);
    if (!version?.plainLength) return;
    const metadata = this.metadata(ref, stamp);
    if (metadata)
      return {
        ...metadata,
        type: 'chapter',
        revision: version.revision,
        bodyLength: version.plainLength,
      };
  }

  document(ref: DocRef, stamp: string) {
    const value = this.bodies.get(docKey(ref), stamp);
    return value && { ...value, fields: structuredClone(value.fields) };
  }

  /** Caller supplies an independently verified revision at this location. */
  atRevision(ref: DocRef, revision: string) {
    const body = this.bodies.peek(docKey(ref));
    if (body?.value.revision === revision) return this.document(ref, body.stamp);
  }

  facts(ref: DocRef, stamp: string) {
    const value = this.sources.get(docKey(ref), stamp);
    return value && structuredClone(value.facts);
  }

  private knownRevision(key: string) {
    return (
      this.versions.peek(key)?.value.revision ??
      this.bodies.peek(key)?.value.revision ??
      this.sources.peek(key)?.value.facts.revision
    );
  }

  /** A guard checks actual bytes but cannot publish a parse or a new stamp. */
  checkBytes(ref: DocRef, stamp: string, revision: string) {
    const key = docKey(ref);
    const prior = this.knownRevision(key);
    // Other stamps already miss. Retire even a matching stamp when contradicted.
    if (
      prior !== revision &&
      [this.headers, this.versions, this.bodies, this.sources].some(
        (layer) => layer.peek(key)?.stamp === stamp,
      )
    )
      this.invalidate(ref);
  }

  private remember(doc: DocMetadata, stamp: string, revision?: string, plainLength?: number) {
    const key = docKey(doc);
    // A strong disk check may find a new revision even with the same stamp.
    const header = this.headers.peek(key);
    const prior = this.knownRevision(key);
    if (
      !stamp ||
      (revision !== undefined && prior !== undefined && prior !== revision) ||
      (!revision && header?.stamp === stamp && !isDeepStrictEqual(header.value.fields, doc.fields)) ||
      [this.headers, this.versions, this.sources, this.bodies].some((layer) => {
        const previous = layer.peek(key);
        return previous && previous.stamp !== stamp;
      })
    )
      this.invalidate(doc);
    if (!stamp) return;
    const metadata = { type: doc.type, id: doc.id, fields: doc.fields };
    // V8 serialization also handles cyclic YAML aliases and unrecognized frontmatter fields.
    const size = serialize(metadata).byteLength;
    this.headers.put(key, stamp, structuredClone(metadata), size);
    if (revision) this.versions.put(key, stamp, { revision, plainLength }, 48 + 2 * revision.length);
    return size;
  }

  putMetadata(doc: DocMetadata, stamp: string) {
    this.remember(doc, stamp);
  }

  // A scan can fill spare capacity, never evict a different document to do so.
  putDocument(doc: Manuscript, stamp: string, scan = false) {
    const plainLength =
      doc.type === 'chapter' && doc.body.trim().length === doc.body.length && !doc.body.includes('<!--')
        ? doc.body.length
        : undefined;
    const size = this.remember(doc, stamp, doc.revision, plainLength);
    if (size === undefined) return;
    const bytes = size + 2 * (doc.body.length + doc.revision.length);
    this.bodies.put(docKey(doc), stamp, { ...doc, fields: structuredClone(doc.fields) }, bytes, !scan);
  }

  putFacts(facts: DocumentFacts, stamp: string) {
    this.probe?.add('index.dependencies.extracted');
    const key = docKey(facts);
    // A single stable read commonly publishes the document and then its dependencies.
    const prior = this.versions.peek(key);
    if (prior?.stamp !== stamp || prior.value.revision !== facts.revision || !this.headers.peek(key)) {
      if (this.remember(facts, stamp, facts.revision) === undefined) return;
    }
    const copy = structuredClone(facts);
    const source: Source = { facts: copy, targets: targetsOf(copy) };
    // Charge reverse edges and room for the broken target list to the same source.
    let bytes = serialize(facts).byteLength + 96 * (facts.references.size + facts.beats.size);
    for (const key of source.targets) bytes += 192 + 2 * key.length;
    if (!this.sources.put(key, stamp, source, bytes)) return;
    for (const key of source.targets) {
      let target = this.reverse.get(key);
      if (!target) this.reverse.set(key, (target = { sources: new Set() }));
      target.sources.add(source);
    }
  }

  /** Pass the complete ordered snapshot of readable documents, including uncached entries. */
  diagnose(documents: readonly DocumentFacts[]) {
    const present = new Set(documents.map(docKey));
    const beats = documents.find((doc) => doc.type === 'outline')?.beats;
    const duplicateBeats = !!beats && [...beats.values()].some((count) => count > 1);
    const countOf = (key: string) =>
      key.startsWith('beat/') ? (beats?.get(key.slice(5)) ?? 0) : Number(present.has(key));
    // Keep edges to absent targets. Membership changes invalidate all affected cached sources.
    for (const [key, target] of this.reverse) {
      const count = countOf(key);
      if (count !== target.count) {
        target.count = count;
        for (const source of target.sources) source.broken = undefined;
      }
    }
    const broken = new Map<string, string[]>();
    for (const doc of documents) {
      const key = docKey(doc);
      const entry = this.sources.peek(key)?.value;
      const source = entry?.facts.revision === doc.revision ? entry : undefined;
      let errors = source?.broken;
      if (!errors) {
        this.probe?.add('index.diagnostics.recomputed');
        errors = (source?.targets ?? targetsOf(doc)).filter((target) => !countOf(target));
        if (source) source.broken = errors;
      }
      if (errors.length) broken.set(key, [...errors]);
    }
    return { duplicateBeats, broken };
  }
}
