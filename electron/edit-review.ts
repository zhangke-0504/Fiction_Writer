import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { Change, DocRef, Fields, Manuscript, WriteReport } from '../shared/contracts.js';
import type {
  EditReviewConflict,
  EditReviewDecision,
  EditReviewDecisionResult,
  EditReviewDetail,
  EditReviewDocument,
  EditReviewDraft,
  EditReviewOutcome,
  EditReviewRun,
  EditReviewScope,
  EditReviewSnapshot,
  ReviewMapping,
  ReviewDraftReceipt,
} from '../shared/edit-review.js';
import { digest, docKey, isId, renderDocument } from './documents.js';
import type { DocumentOccupancy } from './document-occupancy.js';
import { editorText, validReviewRange } from '../shared/review-ranges.js';
import {
  locateParts,
  reviewSource,
  mappedBinding,
  afterUndo,
  undoInDraft,
  type Target,
  type SavedRanges,
  type Binding,
} from './edit-review-ranges.js';
import {
  reviewUnits,
  type RecordedReviewCommit,
  type ReviewPart,
  type ReviewUnit,
} from './edit-review-units.js';
import type { ReviewBaseline, ReviewCommit, WorkspaceService } from './workspace.js';
import type { ReadProbe } from './read-probe.js';
import { ReviewReads } from './review-reads.js';

interface InverseWrite {
  doc: DocRef;
  before: string;
  after: string;
  status: 'prepared' | 'committed' | 'uncertain';
}

interface SavedRun {
  version: 1;
  run: EditReviewRun;
  startedAt: string;
  commits: RecordedReviewCommit[];
  mappings?: Record<string, SavedRanges>;
  boundaries?: string[];
  decisions: Record<string, { acceptedThrough?: string; kept?: boolean; undo: InverseWrite[] }>;
  unavailable?: boolean;
}

interface ReviewProjection {
  cutoff?: string;
  epochs: ReviewUnit[][];
}

type SnapshotStage = 'prepare' | 'confirm' | 'finish' | 'saved' | 'recover' | 'decision' | 'undo';
interface LocatedDocument {
  revision: string;
  mapping?: SavedRanges;
  locations: ReturnType<typeof locateParts>;
}

const refOf = ({ type, id }: DocRef): DocRef => ({ type, id });
const scopeOf = ({ bookId, sessionId, runId }: EditReviewRun): EditReviewRun => ({
  bookId,
  sessionId,
  runId,
});
const sameScope = (a: EditReviewScope, b: EditReviewScope) =>
  a.bookId === b.bookId && a.sessionId === b.sessionId;
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const revision = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const temporaryReview = /^\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRef(value: unknown): value is DocRef {
  return (
    isRecord(value) &&
    isId(value.id) &&
    (value.type === 'chapter' ||
      value.type === 'clue' ||
      value.type === 'subject' ||
      (value.type === 'outline' && value.id === 'outline'))
  );
}

function isReviewDocument(value: unknown, allowInitial = false): value is ReviewBaseline {
  return (
    isRef(value) &&
    isRecord(value) &&
    typeof value.body === 'string' &&
    isRecord(value.fields) &&
    (revision(value.revision) ||
      (allowInitial &&
        (value.type === 'subject' || value.type === 'clue') &&
        value.revision === null &&
        value.body === ''))
  );
}

function validMappings(mappings: unknown) {
  return (
    isRecord(mappings) &&
    Object.values(mappings).every((doc) => {
      if (
        !isRecord(doc) ||
        !revision(doc.revision) ||
        typeof doc.body !== 'string' ||
        !Array.isArray(doc.members)
      )
        return false;
      const body = doc.body;
      return doc.members.every(
        (member: Binding) =>
          member &&
          typeof member.restore === 'string' &&
          member.range &&
          revision(member.range.source) &&
          typeof member.range.tail === 'boolean' &&
          typeof member.range.deletion === 'boolean' &&
          validReviewRange(member.range, body),
      );
    })
  );
}

function isSavedRun(value: unknown, runId: string): value is SavedRun {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.startedAt !== 'string' ||
    !isRecord(value.run) ||
    !isId(value.run.bookId) ||
    !isId(value.run.sessionId) ||
    value.run.runId !== runId ||
    !Array.isArray(value.commits) ||
    (value.mappings !== undefined && !validMappings(value.mappings)) ||
    (value.boundaries !== undefined &&
      (!Array.isArray(value.boundaries) || !value.boundaries.every(isId))) ||
    !isRecord(value.decisions)
  )
    return false;
  const run = value.run;
  return (
    value.commits.every(
      (commit: unknown) =>
        isRecord(commit) &&
        isId(commit.changeId) &&
        typeof commit.coupled === 'boolean' &&
        (commit.published === undefined || typeof commit.published === 'boolean') &&
        (commit.uncertain === undefined || typeof commit.uncertain === 'boolean') &&
        isRecord(commit.origin) &&
        commit.origin.bookId === run.bookId &&
        commit.origin.sessionId === run.sessionId &&
        commit.origin.runId === runId &&
        isId(commit.origin.callId) &&
        Array.isArray(commit.files) &&
        commit.files.every(
          (file: unknown) =>
            isRecord(file) &&
            (file.status === 'prepared' || file.status === 'committed') &&
            isId(file.lineage) &&
            isReviewDocument(file.before, true) &&
            isReviewDocument(file.after) &&
            docKey(file.before) === docKey(file.after) &&
            Array.isArray(file.fields) &&
            (file.before.revision !== null || (file.fields.length === 0 && !!file.after.body.trim())) &&
            file.fields.every(
              (field) => field === 'beatIds' || field === 'setupBeatId' || field === 'payoffBeatId',
            ),
        ),
    ) &&
    Object.entries(value.decisions).every(
      ([key, decision]) =>
        revision(key) &&
        isRecord(decision) &&
        (decision.acceptedThrough === undefined || isId(decision.acceptedThrough)) &&
        Array.isArray(decision.undo) &&
        decision.undo.every(
          (write: unknown) =>
            isRecord(write) &&
            isRef(write.doc) &&
            revision(write.before) &&
            revision(write.after) &&
            (write.status === 'prepared' ||
              write.status === 'committed' ||
              write.status === 'uncertain'),
        ),
    )
  );
}

async function currentDocument(
  workspace: WorkspaceService,
  bookId: string,
  ref: DocRef,
  signal?: AbortSignal,
) {
  try {
    return await workspace.readSavedDocument(bookId, ref, signal);
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
}

function setField(current: Fields, before: Fields, field: 'beatIds' | 'setupBeatId' | 'payoffBeatId') {
  if (before[field] === undefined) delete current[field];
  else if (field === 'beatIds') current[field] = before[field];
  else current[field] = before[field];
}

function writeConflict(report: WriteReport): EditReviewConflict {
  if (report.reason === 'conflict') return 'changed';
  if (report.reason === 'invalid_references') return 'references';
  if (report.reason === 'cancelled') return 'cancelled';
  return 'write_failed';
}

export class EditReviewStore {
  private readonly directory: string;
  private readonly states = new Map<string, SavedRun>();
  private readonly projections = new WeakMap<SavedRun, ReviewProjection>();
  private readonly located = new WeakMap<
    SavedRun,
    { reviewVersion: string; location: string; docs: Map<string, LocatedDocument> }
  >();
  private readonly reads: ReviewReads;
  private readonly writes = new Map<string, Promise<void>>();
  private readonly decisions = new Map<string, Promise<unknown>>();
  private readonly generations = new Map<string, string>();
  private readonly initialGeneration = randomUUID();
  private readFailure = false;

  constructor(
    stateRoot: string,
    private readonly onChange: (bookId: string, sessionId: string) => void = () => {},
    private readonly occupancy?: DocumentOccupancy,
    private readonly probe?: ReadProbe,
  ) {
    this.reads = new ReviewReads(probe);
    this.directory = join(stateRoot, 'edit-review');
  }

  async init(signal?: AbortSignal) {
    try {
      await mkdir(this.directory, { recursive: true });
      const entries = await readdir(this.directory, { withFileTypes: true });
      for (const entry of entries) {
        signal?.throwIfAborted();
        if (entry.isFile() && temporaryReview.test(entry.name)) {
          await unlink(join(this.directory, entry.name)).catch((error: unknown) => {
            if (!absent(error)) this.readFailure = true;
          });
          continue;
        }
        const runId = entry.name.slice(0, -5);
        if (!entry.isFile() || !entry.name.endsWith('.json') || !isId(runId)) continue;
        try {
          const value: unknown = JSON.parse(await readFile(this.path(runId), 'utf8'));
          if (isSavedRun(value, runId)) this.states.set(runId, value);
          else this.readFailure = true;
        } catch {
          this.readFailure = true;
        }
      }
    } catch {
      signal?.throwIfAborted();
      this.readFailure = true;
    }
  }

  private path(runId: string) {
    return join(this.directory, `${runId}.json`);
  }

  private queueWrite<T>(runId: string, operation: () => Promise<T>): Promise<T> {
    const next = (this.writes.get(runId) ?? Promise.resolve()).then(operation);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.writes.set(runId, tail);
    void tail.then(() => {
      if (this.writes.get(runId) === tail) this.writes.delete(runId);
    });
    return next;
  }

  private async writeSnapshot(state: SavedRun, stage: SnapshotStage) {
    if (state.mappings) {
      const remaining = new Set(
        this.pendingUnits(state).flatMap(({ parts }) => parts.map(reviewSource)),
      );
      state.mappings = Object.fromEntries(
        Object.entries(state.mappings).flatMap(([key, doc]) => {
          const members = doc.members.filter((m) => remaining.has(m.range.source));
          return members.length ? [[key, { ...doc, members }]] : [];
        }),
      );
    }
    const serialized = this.probe?.timer('review:serialize:' + stage);
    const content = JSON.stringify(state);
    serialized?.();
    const persisted = this.probe?.timer('review:persist:' + stage);
    await mkdir(this.directory, { recursive: true });
    const target = this.path(state.run.runId);
    const temporary = join(this.directory, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(temporary, target);
      persisted?.();
      this.probe?.add('review:count:' + stage);
      this.probe?.add('review:bytes:' + stage, Buffer.byteLength(content));
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }

  private persist(state: SavedRun, stage: SnapshotStage) {
    return this.queueWrite(state.run.runId, () => this.writeSnapshot(state, stage));
  }

  private publish(state: SavedRun) {
    this.located.delete(state);
    this.syncOccupancy(state);
    const { bookId, sessionId } = state.run;
    this.onChange(bookId, sessionId);
  }

  private find(run: EditReviewRun) {
    const state = this.states.get(run.runId);
    return state && sameScope(run, state.run) ? state : undefined;
  }

  async saved(bookId: string, before: Manuscript, after: Manuscript, mapping: ReviewMapping) {
    if (
      mapping.base !== before.revision ||
      !Number.isSafeInteger(mapping.generation) ||
      !Array.isArray(mapping.ranges) ||
      docKey(before) !== docKey(after)
    )
      return;
    const submitted = new Map(mapping.ranges.map((range) => [range.source, range]));
    const key = docKey(before);
    for (const state of this.states.values()) {
      if (state.run.bookId !== bookId) continue;
      const matches = () =>
        this.pendingUnits(state).flatMap(({ unit, parts }) =>
          parts
            .filter((part) => part.edit && docKey(part.after) === key)
            .map((part) => ({ unit, part, source: reviewSource(part) })),
        );
      if (!matches().some(({ source }) => submitted.has(source))) continue;
      await this.queueWrite(state.run.runId, async () => {
        if (this.find(state.run) !== state) return;
        const selected = matches();
        const previous = state.mappings?.[key];
        const locations = locateParts(
          selected.map(({ part }) => part),
          before,
          previous,
        );
        const body = editorText(after.body);
        const members: Binding[] = [];
        for (const { unit, part, source } of selected) {
          const at = locations.get(part);
          const range = submitted.get(source);
          if (!at || typeof at === 'string' || !at.binding || !range) {
            // Do not turn a stale/unlocatable member into a new edit by text matching.
            if (previous?.members.some((m) => m.range.source === source))
              members.push({
                range: { source, from: 0, to: 0, tail: false, deletion: false, blocked: true },
                restore: '',
              });
            continue;
          }
          const next = mappedBinding(at.binding, range, body);
          const { from, to, blocked } = next.range;
          if (
            !blocked &&
            unit.parts.length === 1 &&
            !unit.unavailable &&
            !part.edit!.lineDiff?.removed &&
            !part.edit!.before &&
            !next.restore &&
            from === to &&
            at.binding.range.from !== at.binding.range.to
          ) {
            state.decisions[unit.id] = { kept: true, undo: [] };
          } else members.push(next);
        }
        state.mappings ??= {};
        state.mappings[key] = { revision: after.revision, body, members };
        try {
          await this.writeSnapshot(state, 'saved');
        } catch {
          state.unavailable = true;
        }
        this.publish(state);
      });
    }
  }

  async prepare(commit: ReviewCommit) {
    const { origin } = commit;
    if (![origin.bookId, origin.sessionId, origin.runId, origin.callId].every(isId)) return;
    const existing = this.states.get(origin.runId);
    if (existing && !sameScope(existing.run, origin)) return;
    const state: SavedRun = existing ?? {
      version: 1,
      run: scopeOf(origin),
      startedAt: new Date().toISOString(),
      commits: [],
      decisions: {},
    };
    state.commits.push({
      ...commit,
      published: false,
      files: commit.files.map((file) => ({
        ...file,
        status: 'prepared',
        lineage:
          this.generations.get(`${origin.bookId}/${docKey(file.before)}`) ?? this.initialGeneration,
      })),
    });
    this.states.set(origin.runId, state);
    await this.persist(state, 'prepare');
  }

  interrupt(bookId: string, documents: DocRef[]) {
    for (const ref of documents) this.generations.set(`${bookId}/${docKey(ref)}`, randomUUID());
  }

  async confirm(commit: ReviewCommit, document: DocRef, identity?: string) {
    const state = this.find(commit.origin);
    const file = state?.commits
      .find((entry) => entry.changeId === commit.changeId)
      ?.files.find(({ after }) => docKey(after) === docKey(document));
    if (!state || !file) return;
    file.status = 'committed';
    file.afterIdentity = identity;
    await this.persist(state, 'confirm');
  }

  async finish(commit: ReviewCommit, committed: DocRef[]) {
    const state = this.find(commit.origin);
    if (!state) return;
    const recorded = state.commits.find((entry) => entry.changeId === commit.changeId);
    if (!recorded) return;
    if (this.probe) await this.probe.pause('review-publish');
    const actual = new Set(committed.map(docKey));
    recorded.files = recorded.files.filter((file) => actual.has(docKey(file.after)));
    for (const file of recorded.files) file.status = 'committed';
    recorded.published = true;
    state.commits = state.commits.filter(({ files }) => files.length > 0);
    this.projections.delete(state);
    try {
      await this.persist(state, 'finish');
    } catch {
      state.unavailable = true;
    }
    this.publish(state);
  }

  async recover(_workspace: WorkspaceService, signal?: AbortSignal) {
    let deadline = performance.now() + 4;
    for (const state of this.states.values()) {
      if (performance.now() >= deadline) {
        await setImmediate();
        deadline = performance.now() + 4;
      }
      signal?.throwIfAborted();
      let changed = false;
      for (const commit of state.commits) {
        const confirmed = commit.files.filter(({ status }) => status === 'committed');
        if (confirmed.length !== commit.files.length) {
          changed = true;
          // Matching current bytes cannot establish who performed an unconfirmed replacement.
          state.unavailable = true;
          if (commit.coupled) commit.uncertain = true;
        }
        commit.files = confirmed;
        if (commit.published === false) {
          commit.published = true;
          changed = true;
        }
      }
      state.commits = state.commits.filter(({ files }) => files.length > 0);
      for (const decision of Object.values(state.decisions)) {
        for (const write of decision.undo) {
          if (write.status === 'prepared') {
            write.status = 'uncertain';
            changed = true;
          }
        }
      }
      if (changed) {
        this.projections.delete(state);
        await this.persist(state, 'recover').catch(() => (state.unavailable = true));
        this.publish(state);
      } else this.syncOccupancy(state);
    }
  }

  private projection(state: SavedRun): ReviewProjection {
    const cached = this.projections.get(state);
    if (cached) return cached;
    const done = this.probe?.timer('review:diff');
    const published = state.commits.filter(({ published }) => published !== false);
    const boundaries = new Set(state.boundaries);
    const epochs: ReviewUnit[][] = [];
    let batch: RecordedReviewCommit[] = [];
    for (const commit of published) {
      batch.push(commit);
      if (boundaries.has(commit.changeId)) {
        epochs.push(reviewUnits(batch));
        batch = [];
      }
    }
    if (batch.length) epochs.push(reviewUnits(batch));
    const result = { cutoff: published.at(-1)?.changeId, epochs };
    done?.();
    this.projections.set(state, result);
    return result;
  }

  private remaining(state: SavedRun, unit: ReviewUnit) {
    const decision = state.decisions[unit.id];
    if (decision?.kept) return [];
    const reverted = new Set(
      decision?.undo.filter((write) => write.status === 'committed').map(({ doc }) => docKey(doc)),
    );
    return unit.parts.filter((part) => !reverted.has(docKey(part.after)));
  }

  private pendingUnits(state: SavedRun) {
    return this.projection(state).epochs.flatMap((units, epoch) =>
      units
        .map((unit) => ({ epoch, unit, parts: this.remaining(state, unit) }))
        .filter(({ parts }) => parts.length > 0),
    );
  }

  private pendingDocuments(pending: ReturnType<EditReviewStore['pendingUnits']>) {
    const docs = new Map<string, DocRef>();
    for (const { parts } of pending)
      for (const { after } of parts) docs.set(docKey(after), refOf(after));
    return [...docs.values()];
  }

  private syncOccupancy(state: SavedRun) {
    this.occupancy?.setPending(
      state.run,
      this.states.get(state.run.runId) === state ? this.pendingDocuments(this.pendingUnits(state)) : [],
    );
  }

  private pendingProjection(state: SavedRun) {
    const { cutoff } = this.projection(state);
    const pending = this.pendingUnits(state);
    const reviewVersion = digest(
      JSON.stringify([
        state.run,
        cutoff,
        state.boundaries ?? [],
        Object.entries(state.mappings ?? {}).map(([key, value]) => [key, value.revision]),
        pending.map(({ unit, parts }) => [
          unit.id,
          unit.unavailable,
          parts.map(({ id, after }) => [id, after.revision]),
        ]),
      ]),
    );
    return { cutoff, pending, reviewVersion };
  }

  snapshot(scope: { bookId: string; sessionId?: string }): EditReviewSnapshot {
    const runs = [];
    let unavailable = this.readFailure;
    for (const state of this.states.values()) {
      if (
        state.run.bookId !== scope.bookId ||
        (scope.sessionId !== undefined && state.run.sessionId !== scope.sessionId)
      )
        continue;
      unavailable ||= !!state.unavailable;
      const pending = this.pendingUnits(state);
      if (pending.length || state.unavailable)
        runs.push({
          ...state.run,
          pending: pending.length,
          pendingDocuments: this.pendingDocuments(pending),
          startedAt: state.startedAt,
        });
    }
    runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return { runs, ...(unavailable && { unavailable }) };
  }

  prioritize(bookId: string, doc: DocRef) {
    this.reads.prioritize(bookId, doc);
  }

  private locate(
    state: SavedRun,
    reviewVersion: string,
    location: string,
    grouped: Map<string, ReviewPart[]>,
    current: Map<string, Manuscript | undefined>,
  ) {
    const cache = this.located.get(state);
    const matching = cache?.reviewVersion === reviewVersion && cache.location === location;
    const docs = new Map<string, LocatedDocument>();
    const locations: ReturnType<typeof locateParts> = new Map();
    for (const [key, parts] of grouped) {
      const doc = current.get(key);
      const mapping = state.mappings?.[key];
      const previous = matching && cache.docs.get(key);
      let resolved: ReturnType<typeof locateParts>;
      if (
        previous &&
        doc?.revision === previous.revision &&
        previous.mapping === mapping &&
        parts.length === previous.locations.size &&
        parts.every((part) => previous.locations.has(part))
      ) {
        resolved = previous.locations;
        this.probe?.add('review:reused', parts.length);
      } else {
        const done = this.probe?.timer('review:locate');
        resolved = locateParts(parts, doc, mapping);
        done?.();
        this.probe?.add('review:located', parts.length);
      }
      for (const [part, value] of resolved) locations.set(part, value);
      if (doc) docs.set(key, { revision: doc.revision, mapping, locations: resolved });
    }
    // Cache only the latest locations per Run. Linked conflicts always use every member below.
    this.located.set(state, { reviewVersion, location, docs });
    return locations;
  }

  async detail(
    run: EditReviewRun,
    workspace: WorkspaceService,
    signal?: AbortSignal,
    priority?: DocRef,
  ): Promise<EditReviewDetail> {
    for (;;) {
      signal?.throwIfAborted();
      const state = this.find(run);
      if (!state)
        return {
          ...scopeOf(run),
          pending: 0,
          documents: [],
          reviewVersion: digest(JSON.stringify(scopeOf(run))),
          ...(this.readFailure && { unavailable: true }),
        };
      const source = await workspace.captureSource(run.bookId, signal);
      const { pending: units, reviewVersion } = this.pendingProjection(state);
      const grouped = new Map<string, ReviewPart[]>();
      for (const { parts } of units)
        for (const part of parts) {
          const key = docKey(part.after);
          const documentParts = grouped.get(key) ?? [];
          documentParts.push(part);
          grouped.set(key, documentParts);
        }
      const current = new Map<string, Manuscript | undefined>();
      await this.reads.run(
        run.bookId,
        grouped.keys(),
        async (key) => {
          current.set(
            key,
            await currentDocument(workspace, run.bookId, grouped.get(key)![0].after, signal),
          );
        },
        signal,
        priority,
      );
      const latest = await workspace.captureSource(run.bookId, signal);
      signal?.throwIfAborted();
      if (
        this.find(run) !== state ||
        source.location !== latest.location ||
        source.version !== latest.version ||
        reviewVersion !== this.pendingProjection(state).reviewVersion
      ) {
        this.probe?.add('review:obsolete');
        continue;
      }
      const locations = this.locate(state, reviewVersion, source.location, grouped, current);
      return this.describe(state, units, current, locations, reviewVersion);
    }
  }

  private describe(
    state: SavedRun,
    units: ReturnType<EditReviewStore['pendingUnits']>,
    current: Map<string, Manuscript | undefined>,
    locations: ReturnType<typeof locateParts>,
    reviewVersion: string,
  ): EditReviewDetail {
    const documents: EditReviewDocument[] = [];
    const byDoc = new Map<string, { document: EditReviewDocument; order: number }>();
    for (const { unit, parts } of units) {
      const located = parts.map((part) => ({ part, location: locations.get(part)! }));
      const conflict =
        unit.unavailable || state.decisions[unit.id]?.undo.some(({ status }) => status === 'uncertain')
          ? 'unavailable'
          : located.find(({ location }) => typeof location === 'string')?.location;
      for (const { part, location } of located) {
        if (!part.edit) continue;
        const key = docKey(part.after);
        const doc = current.get(key);
        const fields = doc?.fields ?? part.after.fields;
        const line = part.edit.lineDiff;
        let entry = byDoc.get(key);
        if (!entry) {
          entry = {
            document: {
              doc: refOf(part.after),
              title: fields.title ?? fields.name,
              revision: doc?.revision,
              hunks: [],
            },
            order: fields.order ?? 0,
          };
          byDoc.set(key, entry);
        }
        entry.document.hunks.push({
          id: part.hunkId ?? part.id,
          unitId: unit.id,
          before: part.edit.before,
          after: part.edit.after,
          linkedDocuments: [
            ...new Map(
              parts
                .filter(({ after }) => docKey(after) !== key)
                .map(({ after }) => [docKey(after), refOf(after)] as const),
            ).values(),
          ],
          ...(typeof location === 'object'
            ? { from: location.from, to: location.to, tracking: location.binding?.range }
            : {}),
          ...(typeof conflict === 'string' && { conflict }),
          ...(line && {
            lineDiff: {
              before: line.before,
              added: line.added,
              removed: line.removed,
              ...(typeof location === 'object' && location.line),
            },
          }),
        });
      }
    }
    for (const { document } of [...byDoc.values()].sort(
      (a, b) =>
        a.document.doc.type.localeCompare(b.document.doc.type) ||
        a.order - b.order ||
        a.document.doc.id.localeCompare(b.document.doc.id),
    )) {
      document.hunks.sort((a, b) => (a.from ?? Infinity) - (b.from ?? Infinity));
      if (document.hunks.every(({ lineDiff }) => lineDiff !== undefined)) {
        document.lineCounts = document.hunks.reduce(
          ({ added, removed }, { lineDiff }) => ({
            added: added + lineDiff!.added,
            removed: removed + lineDiff!.removed,
          }),
          { added: 0, removed: 0 },
        );
      }
      documents.push(document);
    }
    return {
      ...state.run,
      startedAt: state.startedAt,
      pending: units.length,
      documents,
      memberRevisions: Object.fromEntries(
        [...current].map(([key, doc]) => [key, doc?.revision ?? null]),
      ),
      reviewVersion,
      ...(state.unavailable && { unavailable: true }),
    };
  }

  decide(
    input: EditReviewDecision,
    workspace: WorkspaceService,
    signal?: AbortSignal,
  ): Promise<EditReviewDecisionResult> {
    const next = (this.decisions.get(input.runId) ?? Promise.resolve()).then(async () => {
      let release: (() => void) | undefined;
      try {
        return await this.apply(input, workspace, signal, (documents) => {
          release = this.occupancy?.reserve(input.bookId, input.sessionId, documents, 'decision');
        });
      } finally {
        release?.();
      }
    });
    const tail = next.catch(() => undefined);
    this.decisions.set(input.runId, tail);
    void tail.then(() => {
      if (this.decisions.get(input.runId) === tail) this.decisions.delete(input.runId);
    });
    return next;
  }

  private async apply(
    input: EditReviewDecision,
    workspace: WorkspaceService,
    signal: AbortSignal | undefined,
    reserveDecision: (documents: DocRef[]) => void,
  ): Promise<EditReviewDecisionResult> {
    const state = this.find(input);
    const outcomes: EditReviewOutcome[] = [];
    if (!state || signal?.aborted) return { outcomes };
    const admission = await this.queueWrite(state.run.runId, async () => {
      if (signal?.aborted) return { outcomes };
      const { cutoff, pending, reviewVersion } = this.pendingProjection(state);
      if (input.reviewVersion !== reviewVersion) return { outcomes, stale: true };
      const selected = pending.filter(({ unit }) => !input.unitId || unit.id === input.unitId);
      if (!cutoff || !selected.length) return input.unitId ? { outcomes, stale: true } : { outcomes };
      reserveDecision(this.pendingDocuments(selected));

      const earlier = state.boundaries ?? [];
      const boundaries = earlier.at(-1) === cutoff ? earlier : [...earlier, cutoff];
      const decisions = { ...state.decisions };
      for (const { unit } of selected) {
        decisions[unit.id] = {
          acceptedThrough: cutoff,
          undo: decisions[unit.id]?.undo ?? [],
          ...(input.action === 'keep' && { kept: true }),
        };
      }
      // A failed admission must not appear in later publication/persistence of the shared state.
      try {
        const updated = { ...state, boundaries, decisions };
        await this.writeSnapshot(updated, 'decision');
        state.mappings = updated.mappings;
      } catch {
        for (const { unit } of selected)
          outcomes.push({ unitId: unit.id, status: 'failed', reason: 'unavailable' });
        return { outcomes };
      }
      state.boundaries = boundaries;
      state.decisions = decisions;
      if (boundaries !== earlier) this.projections.delete(state);
      return { selected };
    });
    if (!admission.selected) return admission;
    const { selected } = admission;
    const receipts = new Map<string, ReviewDraftReceipt>();

    if (input.action === 'keep') {
      for (const { unit } of selected) outcomes.push({ unitId: unit.id, status: 'kept' });
    } else {
      const drafts = new Map(input.drafts?.map((d) => [docKey(d.doc), d]));
      // Later epochs may modify earlier pending text. Unwind the latest changes first.
      for (const { unit } of [...selected].sort((a, b) => b.epoch - a.epoch)) {
        if (signal?.aborted) outcomes.push({ unitId: unit.id, status: 'failed', reason: 'cancelled' });
        else outcomes.push(await this.undo(state, unit, drafts, receipts, workspace, signal));
      }
    }
    if (outcomes.length) this.publish(state);
    return receipts.size ? { outcomes, receipts: [...receipts.values()] } : { outcomes };
  }

  private async undo(
    state: SavedRun,
    unit: ReviewUnit,
    drafts: Map<string, EditReviewDraft>,
    receipts: Map<string, ReviewDraftReceipt>,
    workspace: WorkspaceService,
    signal?: AbortSignal,
  ): Promise<EditReviewOutcome> {
    const { id: unitId } = unit;
    const { bookId } = state.run;
    const conflict = (reason: EditReviewConflict): EditReviewOutcome => ({
      unitId,
      status: 'conflict',
      reason,
    });
    const decision = state.decisions[unitId] ?? { undo: [] };
    if (unit.unavailable || decision.undo.some(({ status }) => status !== 'committed'))
      return conflict('unavailable');
    const grouped = new Map<string, ReviewPart[]>();
    for (const part of this.remaining(state, unit)) {
      const key = docKey(part.after);
      grouped.set(key, [...(grouped.get(key) ?? []), part]);
    }
    const changes: Change[] = [];
    const inverse: InverseWrite[] = [];
    const commits = new Map<string, () => void>();
    for (const parts of grouped.values()) {
      const current = await currentDocument(workspace, bookId, parts[0].after);
      if (!current) return conflict('missing');
      const fields = { ...current.fields };
      const edits: Target[] = [];
      const locations = locateParts(parts, current, state.mappings?.[docKey(current)]);
      // A reference field may have been cleaned up more than once in one continuous run.
      for (const part of [...parts].reverse()) {
        for (const field of part.fields) {
          if (JSON.stringify(fields[field]) !== JSON.stringify(part.after.fields[field]))
            return conflict('references');
          setField(fields, part.before.fields, field);
        }
        const location = locations.get(part)!;
        if (typeof location === 'string') return conflict(location);
        if (part.edit) edits.push(location);
      }
      edits.sort((a, b) => b.from - a.from || b.to - a.to);
      if (
        edits.some(
          (edit, i) => i > 0 && (edits[i - 1].from < edit.to || edits[i - 1].from === edit.from),
        )
      )
        return conflict('ambiguous');
      const key = docKey(current);
      const draft = drafts.get(key);
      const updated = draft && undoInDraft(draft, current, edits);
      if (draft && !updated) return conflict('draft');
      let body = current.body;
      for (const edit of edits) body = body.slice(0, edit.from) + edit.insert + body.slice(edit.to);
      const ref = refOf(current);
      changes.push({ ...ref, expect: current.revision, body, fields });
      const after = digest(renderDocument(ref, fields, body));
      inverse.push({ doc: ref, before: current.revision, after, status: 'prepared' });
      commits.set(key, () => {
        const saved = state.mappings?.[key];
        if (saved) state.mappings![key] = afterUndo(saved, current, edits, body, after);
        if (!updated || !draft) return;
        // Chain successful members on this document only. The renderer sees a
        // single receipt from its original generation to the final revision.
        drafts.set(key, { ...draft, ...updated, base: after, baseText: body });
        receipts.set(key, {
          doc: ref,
          generation: draft.generation,
          before: receipts.get(key)?.before ?? draft.base,
          after,
          body,
          ...updated,
        });
      });
    }

    const previous = decision.undo;
    decision.undo = [...previous, ...inverse];
    state.decisions[unitId] = decision;
    try {
      await this.persist(state, 'undo');
    } catch {
      decision.undo = previous;
      return { unitId, status: 'failed', reason: 'unavailable' };
    }
    const report = await workspace.writeChanges(
      bookId,
      changes,
      signal,
      [],
      undefined,
      false,
      undefined,
      {
        reviewUndo: true,
        onCommitted: async (document, revision) => {
          const write = inverse.find(({ doc }) => docKey(doc) === docKey(document));
          if (!write) return;
          write.status = 'committed';
          if (write.after === revision) commits.get(docKey(document))?.();
          await this.persist(state, 'undo');
        },
      },
    );
    const committed = new Set(report.committed.map(docKey));
    decision.undo = [...previous, ...inverse.filter(({ doc }) => committed.has(docKey(doc)))];
    for (const write of decision.undo) write.status = 'committed';
    await this.persist(state, 'undo').catch(() => (state.unavailable = true));
    const reason = report.error && writeConflict(report);
    if (!reason) return { unitId, status: 'undone', committed: report.committed };
    if (report.committed.length || previous.length)
      return { unitId, status: 'partial', reason, committed: report.committed, pending: report.pending };
    return {
      unitId,
      status: reason === 'write_failed' || reason === 'cancelled' ? 'failed' : 'conflict',
      reason,
    };
  }

  private async remove(state: SavedRun) {
    const { runId } = state.run;
    await this.queueWrite(runId, async () => {
      await unlink(this.path(runId)).catch((error: unknown) => {
        if (!absent(error)) throw error;
      });
      this.states.delete(runId);
    });
    this.publish(state);
  }

  async removeSession(sessionId: string) {
    for (const state of this.states.values())
      if (state.run.sessionId === sessionId) await this.remove(state);
  }

  async removeBook(bookId: string) {
    for (const state of this.states.values()) if (state.run.bookId === bookId) await this.remove(state);
  }

  async pruneSessions(
    keep: (scope: EditReviewScope) => boolean | Promise<boolean>,
    signal?: AbortSignal,
  ) {
    for (const state of this.states.values()) {
      signal?.throwIfAborted();
      if (await keep(state.run)) continue;
      // A failed orphan cleanup must not skip recovery of other sessions' document claims.
      try {
        await this.remove(state);
      } catch {
        this.readFailure = true;
      }
    }
  }
}
