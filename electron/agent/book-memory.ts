import { randomUUID } from 'node:crypto';
import { staleRead } from '../saved-reads.js';
import { DerivedCache } from '../batch-work.js';
import type { PlainChapter } from '../book-index.js';
import type { DocRef, Manuscript } from '../../shared/contracts.js';
import { docKey, isId, digest } from '../documents.js';
import {
  diagnosticScope,
  noDiagnostic,
  type DiagnosticFields,
  type ReportDiagnostic,
} from '../../shared/diagnostics.js';
import { classified, DiagnosticFailure, elapsed, safeReporter } from '../diagnostics/trace.js';
import type { BatchSource, WorkspaceService } from '../workspace.js';
import { object, str, type LocalTool } from './loop.js';
import { indexOutline } from './outline-index.js';
import { storyLabel as title, storyPart, type NoteExcerpt } from './story-notes.js';
import { storyVisibility } from './story-visibility.js';

type CorpusDocument = Manuscript | PlainChapter;
const hasText = (doc: CorpusDocument): doc is Manuscript => 'body' in doc;
// Internal fallback only. Never treat missing offsets or words as negative evidence.
const needText = Symbol('complete corpus required');

type Range = [start: number, end: number];
type Indexed = { revision: string; passages: Range[] };
type Convention = { id: string; text: string };
export type BookDreamMemory = { notes: string[]; through: Record<string, number> };
type MemoryFile = {
  version: 1;
  bookId: string;
  conventions: Convention[];
  sources: Record<string, Indexed>;
  dreams?: BookDreamMemory;
};
type Evidence = DocRef & {
  title: string;
  revision: string;
  range: Range;
  excerpt: string;
  chapterOrder?: number;
  setupChapterId?: string;
  payoffChapterId?: string;
};
export type BookRecall = {
  conventions: Convention[];
  dreamNotes?: string[];
  earlierStory: Evidence[];
  plans: Evidence[];
  reference: Evidence[];
};
const passageSize = 480;
const cacheLimit = 24_000;
const ruleSize = 360;
const ruleCount = 16;
const rulesBudget = 3000;
const empty = (bookId: string): MemoryFile => ({ version: 1, bookId, conventions: [], sources: {} });
const plain = (text: string) => text.normalize('NFKC').replace(/\s+/gu, ' ').trim();

function load(source: string | undefined, bookId: string): MemoryFile {
  if (source === undefined) return empty(bookId);
  const file = JSON.parse(source) as MemoryFile;
  if (
    file?.version !== 1 ||
    file.bookId !== bookId ||
    !file.sources ||
    typeof file.sources !== 'object' ||
    Array.isArray(file.sources) ||
    !Array.isArray(file.conventions) ||
    file.conventions.length > ruleCount ||
    file.conventions.some(
      (row) =>
        !isId(row?.id) || typeof row.text !== 'string' || !row.text.trim() || row.text.length > ruleSize,
    ) ||
    file.conventions.reduce((sum, row) => sum + row.text.length, 0) > rulesBudget
  )
    throw new DiagnosticFailure('invalid_memory', '作品记忆文件格式无效');
  return file;
}

export async function readBookDreams(workspace: WorkspaceService, bookId: string, signal: AbortSignal) {
  const { value } = await workspace.updateBookMemory(
    bookId,
    (source) => {
      const { dreams = { notes: [], through: {} }, conventions } = load(source, bookId);
      return { value: { dreams, conventions: conventions.map(({ text }) => text) } };
    },
    { signal },
  );
  return value;
}

export async function saveBookDreams(
  workspace: WorkspaceService,
  bookId: string,
  dreams: BookDreamMemory,
  signal: AbortSignal,
) {
  await workspace.updateBookMemory(
    bookId,
    (source) => ({ value: undefined, replacement: JSON.stringify({ ...load(source, bookId), dreams }) }),
    { signal },
  );
}

/** The cache only stores offsets. Excerpts are always sliced from a verified Markdown snapshot. */
function passages(body: string): Range[] {
  const output: Range[] = [];
  for (let start = 0; start < body.length;) {
    let end = Math.min(start + passageSize, body.length);
    if (end < body.length) {
      const tail = body.slice(start + 280, end);
      const boundary = Math.max(tail.lastIndexOf('\n'), tail.lastIndexOf('。'), tail.lastIndexOf('. '));
      if (boundary >= 0) end = start + 281 + boundary;
      // Don't split a surrogate pair at a window boundary.
      if (/^[\uDC00-\uDFFF]/u.test(body[end] ?? '')) end--;
    }
    if (body.slice(start, end).trim()) output.push([start, end]);
    if (end === body.length) break;
    start = end - 70;
    if (/^[\uDC00-\uDFFF]/u.test(body[start] ?? '')) start--;
  }
  return output;
}
// Matching manuscript revisions do not authenticate disk offsets. Only canonical
// cuts from the original body can prove completeness, overlap and UTF-16 safety.
function samePassages(row: Indexed | undefined, revision: string, ranges: Range[]) {
  return (
    row?.revision === revision &&
    Array.isArray(row.passages) &&
    row.passages.length === ranges.length &&
    ranges.every(([start, end], i) => {
      const pair = row.passages[i];
      return Array.isArray(pair) && pair.length === 2 && pair[0] === start && pair[1] === end;
    })
  );
}
function terms(text: string): Set<string> {
  const found = new Set<string>();
  for (const word of plain(text)
    .toLowerCase()
    .match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[\p{L}\p{N}]+/gu) ?? []) {
    if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(word)) {
      const chars = Array.from(word);
      for (let i = 1; i < chars.length; i++) {
        found.add(chars[i - 1] + chars[i]);
        if (i > 1) found.add(chars[i - 2] + chars[i - 1] + chars[i]);
      }
    } else if (word.length >= 2 && word.length <= 50) {
      // A Latin word may be a slice of the original manuscript. Detach long substrings
      // before retaining them in a byte-limited cache.
      found.add(Buffer.from(word, 'utf16le').toString('utf16le'));
    }
  }
  return found;
}

// Remember at most one complex inventory as a hint to start with full reads.
// A hint never authorizes deferral: the current inventory must prove eligibility.
const fullReadHint = new WeakMap<object, string>();
type MemoryEntry = string[] | { ranges: Range[] };
const termCaches = new WeakMap<object, DerivedCache<MemoryEntry>>();
function memoryCache(workspace: WorkspaceService) {
  const { batches } = workspace;
  let cache = termCaches.get(batches.cacheOwner);
  if (!cache) {
    cache = new DerivedCache(batches.memoryBytes, 'memory', batches.probe);
    termCaches.set(batches.cacheOwner, cache);
  }
  return cache;
}

// This key names both the passage and extraction rules, never a target or a query.
const cachePrefix = (source: BatchSource, doc: CorpusDocument) =>
  `v1/${source.location}/${docKey(doc)}/${doc.revision}/`;

function extractor(workspace: WorkspaceService) {
  const { batches } = workspace;
  const cache = memoryCache(workspace);
  return (key: string, text: string | undefined, start = 0, end = text?.length ?? 0) => {
    const reused = cache.get(key);
    if (Array.isArray(reused)) return reused;
    if (text === undefined) throw needText;
    const finish = batches.probe?.timer('batch.memory.extract');
    const words = [...terms(text.slice(start, end))];
    finish?.();
    batches.probe?.add('batch.memory.extracts');
    batches.probe?.add('batch.memory.scanBytes', (end - start) * 2);
    if (batches.memoryBytes) {
      // Include the array, references and extracted strings, not just their UTF-16 payload.
      const bytes = words.reduce((n, word) => n + 40 + word.length * 2, 64);
      cache.put(key, words, bytes);
    }
    return words;
  };
}
const chapterList = <T extends CorpusDocument>(documents: T[]) =>
  documents
    .filter((doc) => doc.type === 'chapter')
    .sort((a, b) => (a.fields.order ?? 0) - (b.fields.order ?? 0));
type Visibility = ReturnType<typeof storyVisibility>;
type Selection = { visibility: Visibility; parts: readonly NoteExcerpt[] };

function clueParts(doc: Manuscript, visibility: Visibility) {
  const phase = visibility.phases.get(doc.id);
  if (!phase?.surfaceAllowed) return [];
  const select = visibility.ranges(doc.body);
  const parts = [...visibility.surface(doc).parts];
  const reveal = phase.revealAllowed && storyPart(doc.body, 'reveal');
  if (reveal) parts.unshift(reveal);
  return parts.flatMap((part) => select(part.range));
}

function planParts(
  outline: Manuscript | undefined,
  chapters: Manuscript[],
  target: Manuscript,
  visibility: Visibility,
  direction: string,
): NoteExcerpt[] {
  if (!outline) return [];
  const position = chapters.findIndex((doc) => doc.id === target.id);
  const prior = chapters
    .slice(0, Math.max(position, 0))
    .reverse()
    .find((doc) => doc.body.trim());
  const cues = [
    direction,
    visibility.visible(target.body),
    visibility
      .proseSpans(prior?.body ?? '')
      .map((part) => part.text)
      .join('\n\n')
      .slice(-2400),
  ].join('\n');
  return indexOutline(outline.body, chapters, outline).forChapter(target, visibility, cues).parts;
}

/** Reuse the chapter's selected plan. Never extract terms from unfiltered prefixes. */
export function chapterMemoryQuery(
  documents: Manuscript[],
  target: Manuscript,
  prompt: string,
  selection?: Selection,
) {
  const chapters = chapterList(documents);
  const clues = documents.filter((doc) => doc.type === 'clue');
  const visibility = selection?.visibility ?? storyVisibility(clues, chapters, target);
  const direction = visibility.visible(prompt);
  const related =
    selection?.parts ??
    planParts(
      documents.find((doc) => doc.type === 'outline'),
      chapters,
      target,
      visibility,
      direction,
    );
  const due: string[] = [];
  for (const doc of clues) {
    const phase = visibility.phases.get(doc.id);
    if (!phase?.due) continue;
    const parts = clueParts(doc, visibility);
    if (!parts.length) continue;
    const label =
      visibility.safe(title(doc)) && (phase.revealAllowed || !visibility.surface(doc).staged)
        ? title(doc)
        : '';
    due.push(
      `${label} ${parts
        .map((part) => part.text)
        .join(' ')
        .slice(0, 100)}`,
    );
    if (due.length === 4) break;
  }
  return [
    direction.length > 640 ? `${direction.slice(0, 360)} ${direction.slice(-280)}` : direction,
    visibility.safe(title(target)) ? title(target) : '',
    ...due,
    ...related.slice(0, 3).map(({ text }) => text.slice(0, 200)),
  ].join('\n');
}

export type ReportMemoryDispatch = (report: ReportDiagnostic, included?: BookRecall) => void;

type RecallOptions = {
  query: string;
  includeDreamNotes?: boolean;
  /** Prose receives plans and references from its dedicated, separately budgeted blocks. */
  storyOnly?: boolean;
  /** Supplied by the caller for the lifetime of just this immutable draft snapshot. */
  selection?: Selection & { documents: Manuscript[]; target: Manuscript };
  chapterId?: string;
  documents?: Manuscript[];
  signal?: AbortSignal;
  limit?: number;
  diagnostic?: {
    trigger: 'draft' | 'tool';
    report?: ReportDiagnostic;
    captureDispatch?: (dispatch: ReportMemoryDispatch) => void;
  };
};

/** Keep the on-disk offsets target-neutral. Derive this query's eligible windows from the current snapshot. */
function chapterRecall(
  documents: Manuscript[],
  chapters: Manuscript[],
  target: Manuscript,
  options: RecallOptions,
) {
  const visibility =
    options.selection?.documents === documents && options.selection.target === target
      ? options.selection.visibility
      : storyVisibility(
          documents.filter((doc) => doc.type === 'clue'),
          chapters,
          target,
        );
  const query = visibility.visible(options.query);
  function parts(doc: Manuscript): NoteExcerpt[] {
    if (doc.type === 'chapter') return visibility.proseSpans(doc.body);
    if (options.storyOnly) return [];
    if (doc.type === 'outline') return planParts(doc, chapters, target, visibility, query);
    if (doc.type === 'clue') return clueParts(doc, visibility);
    if (doc.type === 'subject') {
      const stable = storyPart(doc.body, 'stable');
      return stable ? visibility.ranges(doc.body)(stable.range) : [];
    }
    return visibility.spans(doc.body);
  }
  return {
    query,
    safe: visibility.safe,
    visibleTitle(doc: CorpusDocument) {
      return (
        visibility.safe(title(doc)) &&
        (doc.type !== 'clue' ||
          visibility.phases.get(doc.id)?.revealAllowed ||
          !visibility.surface(doc).staged)
      );
    },
    ranges(doc: Manuscript, cached: Range[]): Range[] {
      const selected = parts(doc);
      if (selected.length === 1 && selected[0].text === doc.body) return cached;
      return selected.flatMap(({ text, range: [offset] }) =>
        passages(text).map(([start, end]): Range => [offset + start, offset + end]),
      );
    },
  };
}

const memoryCounts = (result: BookRecall) => ({
  storyCount: result.earlierStory.length,
  planCount: result.plans.length,
  referenceCount: result.reference.length,
  conventionCount: result.conventions.length,
  ...(result.dreamNotes && { dreamNoteCount: result.dreamNotes.length }),
});

/** Keep only bounded metadata about the memory result actually sent to a model. */
function memoryDispatchResult(
  result: BookRecall,
  link: DiagnosticFields,
  counts: ReturnType<typeof memoryCounts>,
): ReportMemoryDispatch {
  const groups = [
    ['story', result.earlierStory],
    ['plan', result.plans],
    ['reference', result.reference],
  ] as const;
  const seen = new Set<string>();
  const sources: DiagnosticFields[] = [];
  for (const [sourceType, rows] of groups) {
    for (const { type, id, revision, chapterOrder } of rows) {
      const documentRef = docKey({ type, id });
      const key = `${documentRef}\0${revision}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (sources.length < 8)
        sources.push({
          sourceType,
          documentRef,
          revision,
          docType: type,
          sourceChapterOrder: chapterOrder,
        });
    }
  }
  const summary = { ...counts, sourceCount: seen.size, omittedSources: seen.size - sources.length };
  return (report) => {
    const trace = diagnosticScope(safeReporter(report), link);
    trace('memory.context.dispatched', summary);
    for (const source of sources) trace('memory.context.source', source);
  };
}

export async function recallBookMemory(
  workspace: WorkspaceService,
  bookId: string,
  options: RecallOptions,
): Promise<BookRecall> {
  const diag = options.diagnostic;
  if (!diag) return recall(workspace, bookId, options);
  const link = {
    workspaceRef: bookId,
    recallId: randomUUID(),
    trigger: diag.trigger,
    ...(isId(options.chapterId) && { documentRef: docKey({ type: 'chapter', id: options.chapterId }) }),
  };
  const trace = diagnosticScope(safeReporter(diag.report ?? noDiagnostic), link);
  const started = performance.now();
  try {
    const result = await recall(workspace, bookId, options, trace);
    const counts = memoryCounts(result);
    trace('memory.recall.finished', { ...counts, outcome: 'ok', elapsedMs: elapsed(started) });
    if (diag.captureDispatch && Object.values(counts).some(Boolean)) {
      try {
        diag.captureDispatch((report, included = result) => {
          const dispatched = memoryCounts(included);
          if (Object.values(dispatched).some(Boolean))
            memoryDispatchResult(included, link, dispatched)(report);
        });
      } catch {
        // An observer may not alter the recall result.
      }
    }
    return result;
  } catch (error) {
    const reason = classified(error, options.signal);
    trace('memory.recall.finished', {
      outcome: options.signal?.aborted || reason === 'cancelled' ? 'cancelled' : 'failed',
      reason,
      elapsedMs: elapsed(started),
    });
    throw error;
  }
}

async function recall(
  workspace: WorkspaceService,
  bookId: string,
  options: RecallOptions,
  report?: ReportDiagnostic,
  retryLocation?: string,
): Promise<BookRecall> {
  const { signal } = options;
  signal?.throwIfAborted();
  const source = await workspace.captureSource(bookId, signal, options.documents).catch((reason) => {
    if (reason === staleRead) throw new DiagnosticFailure('conflict', '写章快照已变化，请重新读取。');
    throw reason;
  });
  if (source.snapshot && options.documents) {
    const { selection, documents } = options;
    const target =
      selection?.documents === documents
        ? source.snapshot[documents.indexOf(selection.target)]
        : undefined;
    options = {
      ...options,
      documents: source.snapshot,
      selection: selection && target ? { ...selection, documents: source.snapshot, target } : undefined,
    };
  }
  if (retryLocation !== undefined && retryLocation !== source.location)
    throw new DiagnosticFailure('conflict', '作品位置已变化，请重新召回。');
  const owner = workspace.batches.cacheOwner;
  const allowDeferred =
    !options.documents &&
    retryLocation === undefined &&
    workspace.batches.memoryBytes > 0 &&
    termCaches.has(owner) &&
    (options.chapterId === undefined || fullReadHint.get(owner) !== source.location);
  let defer = allowDeferred;
  for (;;) {
    try {
      return await recallFromSource(workspace, bookId, options, source, report, defer);
    } catch (reason) {
      signal?.throwIfAborted();
      // A cache miss may expand this preparation, never acquire a newer source
      // or reset the single whole-corpus retry allowed for independent recall.
      if (reason === needText && defer && workspace.sourceCurrent(bookId, source)) {
        workspace.batches.probe?.add('batch.memory.fullFallback');
        defer = false;
        continue;
      }
      if (reason !== staleRead && reason !== needText) throw reason;
      if (!options.documents && retryLocation === undefined) {
        workspace.batches.probe?.add('batch.memory.rerank');
        return recall(workspace, bookId, options, report, source.location);
      }
      throw new DiagnosticFailure('conflict', '作品在召回期间已变化，请重新读取。');
    }
  }
}

async function recallFromSource(
  workspace: WorkspaceService,
  bookId: string,
  options: RecallOptions,
  source: BatchSource,
  report: ReportDiagnostic | undefined,
  allowDeferred: boolean,
): Promise<BookRecall> {
  const { signal, chapterId } = options;
  const prepare = workspace.batches.probe?.timer('batch.memory.prepareFacts');
  const { documents, complete } = options.documents
    ? { documents: options.documents, complete: false }
    : await workspace.memoryDocuments(
        bookId,
        signal,
        allowDeferred ? { except: chapterId } : undefined,
        source,
      );
  prepare?.();
  if (!workspace.sourceCurrent(bookId, source)) throw staleRead;
  // Any clue or nonempty outline can require a literal check across prior prose.
  // Only an unmasked, untrimmed chapter has exactly its original passage cuts.
  const loaded = documents.every(hasText) ? documents : documents.filter(hasText);
  const complex = loaded.some(
    (doc) => doc.type === 'clue' || (doc.type === 'outline' && doc.body.trim()),
  );
  if (!options.documents && complete) {
    const owner = workspace.batches.cacheOwner;
    if (complex) fullReadHint.set(owner, source.location);
    else if (fullReadHint.get(owner) === source.location) fullReadHint.delete(owner);
  }
  if (loaded.length !== documents.length) {
    if (!complete || (chapterId !== undefined && complex)) throw needText;
    workspace.batches.probe?.add('batch.memory.deferred', documents.length - loaded.length);
  }
  const chapters = chapterList(documents);
  const target = chapterId === undefined ? 0 : chapters.findIndex((doc) => doc.id === chapterId);
  if (target < 0) throw new DiagnosticFailure('missing', '记忆查询的目标章节不存在');
  const allowed = new Set(chapters.slice(0, target).map((doc) => doc.id));
  const cache = memoryCache(workspace);
  const indexed = (file: MemoryFile) => {
    if (!workspace.sourceCurrent(bookId, source)) throw staleRead;
    const sources: MemoryFile['sources'] = {};
    const storedKeys = Object.keys(file.sources);
    let count = 0,
      sourceCount = 0,
      reusedCount = 0,
      rebuiltCount = 0,
      staleCount = 0;
    let updated = false;
    const retain = (key: string, entry: Indexed) => {
      if (count + entry.passages.length > cacheLimit || sourceCount >= 1200) return false;
      sources[key] = entry;
      count += entry.passages.length;
      sourceCount++;
      return true;
    };
    // Establish coverage before filtering blanks. Only a complete inventory can
    // prove deletion. Reserve space for unobserved rows before admitting new ones.
    if (!complete || report) {
      const remaining = new Set(storedKeys);
      for (const doc of documents) {
        const key = docKey(doc);
        const old = file.sources[key];
        if (remaining.delete(key) && typeof old?.revision === 'string' && old.revision !== doc.revision)
          staleCount++;
      }
      for (const key of remaining) {
        const row = file.sources[key];
        if (typeof row?.revision !== 'string') continue;
        if (complete) staleCount++;
        else if (Array.isArray(row.passages)) retain(key, row);
      }
    }
    const rows = documents
      .filter((doc) => !hasText(doc) || doc.body.trim())
      .map((doc) => {
        const key = docKey(doc);
        const old = file.sources[key];
        const cacheKey = cachePrefix(source, doc) + 'passages';
        const proof = cache.get(cacheKey, 'passageHits');
        let ranges: Range[];
        if (proof && !Array.isArray(proof) && old?.revision === doc.revision) ranges = proof.ranges;
        else {
          if (!hasText(doc)) throw needText;
          ranges = passages(doc.body);
          // Share the existing byte budget with terms. Eviction only costs work.
          cache.put(cacheKey, { ranges }, 64 + 96 * ranges.length);
        }
        const same = samePassages(old, doc.revision, ranges);
        if (same) reusedCount++;
        else rebuiltCount++;
        if (retain(key, { revision: doc.revision, passages: ranges }) && !same) updated = true;
        // Admission limits the sidecar, never the eligible corpus.
        return { doc, ranges };
      });
    // If no admitted value changed, equal cardinality also rules out deletion.
    // Reordered keys or new entries that didn't fit don't warrant a rewrite.
    const unchanged = !updated && sourceCount === storedKeys.length;
    return {
      rows,
      next: unchanged ? file : { ...file, sources },
      stats: { reusedCount, rebuiltCount, staleCount },
    };
  };
  const started = performance.now();
  let failedStage: 'read_failed' | 'invalid_format' | 'processing_failed' = 'read_failed';
  const indexFinished = (fields: DiagnosticFields) =>
    report?.('memory.index.finished', { ...fields, elapsedMs: elapsed(started) });
  const { batches } = workspace;
  await batches.probe?.pause('batch.memory.index', signal);
  let expectedMemory = source.memoryRevision;
  const { rows, next } = await workspace
    .updateBookMemory(
      bookId,
      (source) => {
        failedStage = 'invalid_format';
        const file = load(source, bookId);
        failedStage = 'processing_failed';
        const finish = batches.probe?.timer('batch.memory.index');
        const value = indexed(file);
        const replacement = value.next === file ? source : JSON.stringify(value.next);
        finish?.();
        return { value, replacement };
      },
      { signal, bestEffort: true, source },
    )
    .then(
      ({ value, storage }) => {
        if (storage === 'created' || storage === 'updated') expectedMemory++;
        const degraded = storage === 'write_failed';
        indexFinished({
          ...value.stats,
          cacheAction: degraded ? 'degraded' : storage,
          cacheIssue: degraded ? 'write_failed' : undefined,
          outcome: degraded ? 'partial' : 'ok',
        });
        return value;
      },
      (reason) => {
        if (reason === needText || reason === staleRead) throw reason;
        if (signal?.aborted) {
          indexFinished({ cacheAction: 'cancelled', outcome: 'cancelled' });
          signal.throwIfAborted();
        }
        const value = indexed(empty(bookId));
        indexFinished({
          ...value.stats,
          staleCount: undefined,
          cacheAction: 'degraded',
          cacheIssue: failedStage,
          outcome: 'partial',
        });
        return value;
      },
    );
  signal?.throwIfAborted();

  const visibilityTimer = batches.probe?.timer('batch.memory.visibility');
  const targetDocument = chapters[target];
  let scope: ReturnType<typeof chapterRecall> | undefined;
  if (chapterId !== undefined) {
    if (!hasText(targetDocument)) throw needText;
    scope = chapterRecall(loaded, chapterList(loaded), targetDocument, options);
  }
  visibilityTimer?.();
  const query = terms((scope?.query ?? options.query).slice(0, 1400));
  const extract = extractor(workspace);
  const frequencies = new Map<string, number>();
  const candidates: {
    doc: CorpusDocument;
    label: string;
    range: Range;
    hits: string[];
    cue: number;
    score: number;
  }[] = [];
  let population = 0;
  let work = 0;
  for (const { doc, ranges: original } of rows) {
    if (!query.size || (doc.type === 'chapter' && !allowed.has(doc.id))) continue;
    const ranges = scope && hasText(doc) ? scope.ranges(doc, original) : original;
    if (batches.probe?.observeRanking)
      batches.probe.observeRanking(digest(JSON.stringify([docKey(doc), doc.revision, ranges])));
    if (!ranges.length) continue;
    const prefix = cachePrefix(source, doc);
    const hiddenTitle = scope && !scope.visibleTitle(doc);
    const label = hiddenTitle ? doc.id : title(doc);
    const meta = extract(prefix + (hiddenTitle ? 'id' : 'title'), `${label} ${doc.id}`);
    const cue = meta.filter((word) => query.has(word)).length;
    population += ranges.length;
    for (const range of ranges) {
      if (++work % 32 === 0) await batches.checkpoint('memory', signal);
      const hits = extract(
        prefix + range.join('/'),
        hasText(doc) ? doc.body : undefined,
        ...range,
      ).filter((word) => query.has(word));
      for (const word of hits) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
      // Title-only matches need one excerpt, not all of the document's passages.
      if (hits.length || (cue && range === ranges[0]))
        candidates.push({ doc, label, range, hits, cue, score: 0 });
    }
  }
  const scoreTimer = batches.probe?.timer('batch.memory.score');
  for (const row of candidates) {
    if (++work % 512 === 0) await batches.checkpoint('memory', signal);
    row.score = row.hits.reduce(
      (sum, word) =>
        sum + Math.log1p(population / (1 + frequencies.get(word)!)) * (word.length >= 3 ? 1.5 : 1),
      Math.min(row.cue, 6),
    );
  }
  if (batches.probe?.observeRanking)
    batches.probe.observeRanking(
      digest(
        JSON.stringify([
          population,
          [...frequencies],
          candidates.map(({ doc, label, range, hits, cue, score }) => [
            docKey(doc),
            label,
            range,
            hits,
            cue,
            score,
          ]),
        ]),
      ),
    );
  candidates.sort((a, b) => b.score - a.score);
  scoreTimer?.();
  const excerptTimer = batches.probe?.timer('batch.memory.excerpt');
  const dreamNotes = options.includeDreamNotes && !options.storyOnly ? next.dreams?.notes : undefined;
  const result: BookRecall = {
    conventions: scope ? next.conventions.filter(({ text }) => scope.safe(text)) : next.conventions,
    ...(dreamNotes?.length && { dreamNotes: scope ? dreamNotes.filter(scope.safe) : dreamNotes }),
    earlierStory: [],
    plans: [],
    reference: [],
  };
  const chosen = new Map<string, Range[]>();
  const originals = new Map<string, Manuscript>();
  let count = 0;
  for (const { doc, label, range } of candidates) {
    if (++work % 512 === 0) await batches.checkpoint('memory', signal);
    const key = docKey(doc);
    const used = chosen.get(key) ?? [];
    if (
      used.length >= 2 ||
      used.some(([start, end]) => Math.min(end, range[1]) - Math.max(start, range[0]) > 70)
    )
      continue;
    let original = hasText(doc) ? doc : originals.get(key);
    if (!original) {
      original = await batches
        .read('memory', signal, () => workspace.readSavedDocument(bookId, doc, signal))
        .catch(() => undefined);
      signal?.throwIfAborted();
      if (!original || original.revision !== doc.revision) throw staleRead;
      originals.set(key, original);
    }
    const evidence: Evidence = {
      type: doc.type,
      id: doc.id,
      revision: doc.revision,
      title: label.slice(0, 120),
      range: [...range],
      excerpt: original.body.slice(...range),
      chapterOrder: doc.fields.order,
      setupChapterId: doc.fields.setupChapterId,
      payoffChapterId: doc.fields.payoffChapterId,
    };
    const set =
      doc.type === 'chapter'
        ? result.earlierStory
        : doc.type === 'outline' || doc.type === 'clue'
          ? result.plans
          : result.reference;
    set.push(evidence);
    chosen.set(key, [...used, range]);
    if (++count >= (options.limit ?? 8)) break;
  }
  excerptTimer?.();
  const current = await workspace.captureSource(bookId, signal);
  if (current.location !== source.location)
    throw new DiagnosticFailure('conflict', '作品位置已变化，请重新召回。');
  if (
    !workspace.sourceCurrent(bookId, source) ||
    (!options.documents && current.memoryRevision !== expectedMemory)
  )
    throw staleRead;
  return result;
}

export function bookMemoryTools(workspace: WorkspaceService, bookId: string): LocalTool[] {
  const change = (id: string | undefined, text: string | undefined, signal: AbortSignal) => {
    if (id !== undefined && !isId(id)) throw new DiagnosticFailure('invalid_arguments', '约定 ID 无效');
    if (text !== undefined && (!text.trim() || text.length > ruleSize))
      throw new DiagnosticFailure('invalid_arguments', '约定应为非空文本，且不超过长度限制');
    return workspace
      .updateBookMemory(
        bookId,
        (source) => {
          const file = load(source, bookId);
          const pos = id ? file.conventions.findIndex((rule) => rule.id === id) : -1;
          if (id && pos < 0) throw new DiagnosticFailure('missing', '这条作者约定不存在');
          if (text === undefined) {
            file.conventions.splice(pos, 1);
            return { value: { id, removed: true }, replacement: JSON.stringify(file) };
          }
          const existing = file.conventions.find((rule) => rule.text === text.trim());
          if (!id && existing) return { value: { id: existing.id, removed: false } };
          const row = { id: id ?? randomUUID(), text: text.trim() };
          if (pos >= 0) file.conventions[pos] = row;
          else file.conventions.push(row);
          if (
            file.conventions.length > ruleCount ||
            file.conventions.reduce((sum, item) => sum + item.text.length, 0) > rulesBudget
          )
            throw new DiagnosticFailure('memory_limit', '作品约定已满，请更正或移除已有约定');
          return { value: { id: row.id, removed: false }, replacement: JSON.stringify(file) };
        },
        { signal },
      )
      .then(({ value }) => value);
  };
  return [
    {
      name: 'book_memory_recall',
      description:
        '取回本书已保存的前情、计划、作者显式约定和从会话整理的梦记。需要了解写作习惯时可查梦记；它不是正文事实，以本轮作者指令和显式约定优先。取前情时用关键词和已定位的目标章 ID，仅返回更早章节正文。仅查询，不修改稿件。',
      discovery: {
        purpose: '取回本书的前情、计划、作者约定和整理自会话的写作习惯',
        aliases: ['回顾前情', '查作品记忆', '查写作约定', '查写作习惯'],
      },
      schema: object(
        {
          query: {
            type: 'string',
            maxLength: 1024,
            description: '人物、物件或原句关键词；留空只列显式约定和梦记',
          },
          chapterId: str('目标章节 ID', 80),
        },
        [],
      ),
      execute: (args, ctx) =>
        recallBookMemory(workspace, bookId, {
          query: typeof args.query === 'string' ? args.query : '',
          chapterId: typeof args.chapterId === 'string' ? args.chapterId : undefined,
          signal: ctx.signal,
          includeDreamNotes: true,
          diagnostic: {
            trigger: 'tool',
            report: ctx.diagnostic,
            captureDispatch: (observe) =>
              ctx.onToolResultDispatch?.(
                (report, result) => observe(report, result.value as BookRecall),
                { diagnosticOnly: true },
              ),
          },
        }),
    },
    {
      name: 'book_memory_remember',
      description:
        '作者希望长期保留或更正本书的写作约定时使用。text 可以是忠实整理的话，不必逐字引用；普通讨论不用保存。传已有约定 id 可更正，不传则新增。',
      discovery: {
        purpose: '新增或更正作者长期写作约定',
        aliases: ['记住写作习惯', '保存约定'],
      },
      schema: object({ text: str('整理后的长期写作约定', ruleSize), id: str('要更正的约定 ID', 80) }, [
        'text',
      ]),
      execute: async (args, ctx) => {
        if (typeof args.text !== 'string')
          throw new DiagnosticFailure('invalid_arguments', '缺少作者约定');
        return change(args.id, args.text, ctx.signal);
      },
    },
    {
      name: 'book_memory_forget',
      description: '作者不再希望保留某条长期约定时，使用已保存的约定 ID 删除，不修改稿件。',
      discovery: { purpose: '删除已有作者长期约定', aliases: ['忘记写作约定'] },
      schema: object({ id: str('要删除的约定 ID', 80) }),
      execute: async (args, ctx) => {
        if (!isId(args.id)) throw new DiagnosticFailure('invalid_arguments', '缺少约定 ID');
        return change(args.id, undefined, ctx.signal);
      },
    },
  ];
}
