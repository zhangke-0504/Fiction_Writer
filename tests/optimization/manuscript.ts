import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { recallBookMemory } from '../../electron/agent/book-memory.js';
import { readBookContext, bookSearchTool } from '../../electron/agent/book-read-tools.js';
import { bookSearchSources, type BookSearchPage } from '../../electron/agent/tool-context.js';
import { ReadProbe } from '../../electron/read-probe.js';
import { WorkspaceService } from '../../electron/workspace.js';
import {
  book,
  chapter,
  chapterFile,
  hash,
  passage,
  phases,
  queries,
  seedBook,
  sizes,
} from './fixtures.js';
import { trace, type Metrics, type Scenario } from './observations.js';

const signal = new AbortController().signal;
const summary = (ws: WorkspaceService) =>
  readBookContext(ws, book, { index: 'summary' }, signal).then((row) => row.value);
export async function search(ws: WorkspaceService, n: number, offset = 0, terms = queries, id = book) {
  const page = (await bookSearchTool(ws, id).execute(
    { queries: terms, scope: { from: 1, to: n }, offset },
    { signal, session: { bookId: id, cwd: ws.libraryRoot } },
  )) as BookSearchPage;
  return { page, sources: page[bookSearchSources] };
}
class MeasuredWorkspace extends WorkspaceService {
  constructor(
    root: string,
    readonly observer: ReadProbe | undefined,
    directReads = false,
  ) {
    super({ libraryRoot: root, probe: observer, batch: { concurrency: 4 }, directReads });
  }
  override async checkedRoot(id: string) {
    this.observer?.add('checkedRoot');
    return super.checkedRoot(id);
  }
  override async memoryDocuments(...args: Parameters<WorkspaceService['memoryDocuments']>) {
    const stop = this.observer?.timer('prepareCorpus');
    try {
      return await super.memoryDocuments(...args);
    } finally {
      stop?.();
    }
  }
  override async updateBookMemory<T>(
    id: string,
    edit: (source?: string) => { value: T; replacement?: string },
    options?: Parameters<WorkspaceService['updateBookMemory']>[2],
  ) {
    const stop = this.observer?.timer('sidecar');
    const wait = this.observer?.timer('sidecarWaitRead');
    const result = await super.updateBookMemory(
      id,
      (source) => {
        wait?.();
        this.observer?.add('sidecarBytes', Buffer.byteLength(source ?? ''));
        return edit(source);
      },
      options,
    );
    stop?.();
    this.observer?.add('sidecarWrites', Number(['created', 'updated'].includes(result.storage)));
    return result;
  }
}
function report(before: Metrics, after: Metrics, kind: string) {
  const delta = (key: string) => (after[key] ?? 0) - (before[key] ?? 0);
  const result: Metrics = {};
  for (const field of ['stat', 'enumerate', 'header', 'headerBytes', 'full', 'bytes', 'decode', 'parse'])
    result[field] = delta(`io:sample:${field}`);
  for (const [field, key] of Object.entries({
    parseMs: 'ms:parse',
    rootChecks: 'checkedRoot',
    matchBytes: 'batch.search.scanBytes',
    rescanBytes: 'batch.search.rescanBytes',
    sidecarWaitReadMs: 'ms:sidecarWaitRead',
    dependencies: 'index.dependencies.extracted',
    diagnostics: 'index.diagnostics.recomputed',
    evictions: 'index.bodies.evictions',
    matchHits: 'batch.search.hits',
    memoryHits: 'batch.memory.hits',
    extracts: 'batch.memory.extracts',
    searchEvictions: 'batch.search.evictions',
    memoryEvictions: 'batch.memory.evictions',
    extractMs: 'ms:batch.memory.extract',
    indexMs: 'ms:batch.memory.index',
    sidecarMs: 'ms:sidecar',
    sidecarBytes: 'sidecarBytes',
    sidecarWrites: 'sidecarWrites',
  }))
    result[field] = delta(key);
  // Optional observations are absent on versions without these probes, not zero.
  for (const [field, key] of Object.entries({
    scored: 'batch.memory.scored',
    identities: 'index.identity',
    revisions: 'index.digest',
    digestMs: 'ms:index.digest',
    prepareMs: 'ms:prepareCorpus',
    visibilityMs: 'ms:batch.memory.visibility',
    scoreMs: 'ms:batch.memory.score',
    excerptMs: 'ms:batch.memory.excerpt',
    prepareFactsMs: 'ms:batch.memory.prepareFacts',
  }))
    if (after[key] !== undefined) result[field] = delta(key);
  const prefix =
    kind === 'search' ? 'batch.search' : kind === 'summary' ? 'batch.diagnostics' : 'batch.memory';
  if (after['ms:' + prefix + '.queue'] !== undefined) result.queueMs = delta('ms:' + prefix + '.queue');
  // Gauges are not additive. Cache replacement can reset the underlying owner.
  if (after[prefix + '.cacheBytes'] !== undefined) result.cacheBytes = after[prefix + '.cacheBytes'];
  if (after['index.bodies.bytes'] !== undefined) result.bodyBytes = after['index.bodies.bytes'];
  return result;
}
export function manuscript(kind: 'summary' | 'search' | 'recall' | 'snapshot'): Scenario {
  return async (root, check, size) => {
    const [n, chars] = sizes[size];
    const probe = check ? new ReadProbe() : undefined;
    const library = join(root, 'ordinary');
    const state = trace(),
      metrics: Metrics = {};
    async function setup(path: string, direct = false) {
      const ws = new MeasuredWorkspace(path, direct ? undefined : probe, direct);
      await ws.init();
      const create = (id: string) => seedBook(path, n, (i) => passage(i, chars), id);
      const input = hash((await create(book)) + (await create('peer')));
      return { input, ws };
    }
    const { input, ws } = await setup(library);
    const reference = check ? await setup(join(root, 'reference'), true) : undefined;
    if (reference) assert.equal(input, reference.input);
    async function prepare(service: WorkspaceService) {
      if (kind === 'summary') return () => summary(service);
      if (kind === 'search') return () => search(service, n);
      // Drafting has already paid for this snapshot. Don't bill it twice.
      const documents =
        kind === 'snapshot' ? (await service.readAll(book, signal)).documents : undefined;
      return () =>
        recallBookMemory(service, book, {
          query: queries.join(''),
          chapterId: chapter(n).id,
          signal,
          documents,
        });
    }
    for (const phase of phases) {
      if (phase === 'changed')
        for (const service of reference ? [ws, reference.ws] : [ws]) {
          await writeFile(join(service.bookRoot(book), 'chapters', 'ch-1.md'), chapterFile(1, '   '));
        }
      if (phase === 'evictBodies') ws.discardIndex(true);
      if (phase === 'discard') ws.discardIndex();
      const prepareStart = performance.now();
      const work = await prepare(ws);
      if (kind === 'snapshot') metrics[phase + '.snapshotMs'] = performance.now() - prepareStart;
      const before = probe?.inspect();
      const start = performance.now();
      const value = await (probe ? probe.run<unknown>('sample', work) : work());
      metrics[phase + '.ms'] = performance.now() - start;
      metrics[phase + '.peakRss'] = process.resourceUsage().maxRSS * 1024;
      state.result.push(value);
      if (reference && probe && before) {
        for (const [key, count] of Object.entries(report(before, probe.inspect(), kind)))
          metrics[phase + '.' + key] = count;
        let oracle = reference.ws;
        if (kind === 'recall' || kind === 'snapshot') {
          // A direct reader alone still trusts persisted offsets on the baseline.
          // Keep the reference manuscript and durable memory, not derived state.
          oracle = new MeasuredWorkspace(reference.ws.libraryRoot, undefined, true);
          await oracle.init();
          await oracle.updateBookMemory(book, (text) => ({
            value: undefined,
            replacement: JSON.stringify({
              ...(text ? JSON.parse(text) : { version: 1, bookId: book, conventions: [] }),
              sources: {},
            }),
          }));
        }
        const expected = await (await prepare(oracle))();
        assert.deepEqual(value, expected);
        if (kind === 'summary') {
          const empty = Number(phase !== 'first' && phase !== 'repeat');
          assert.deepEqual((value as { chapters: unknown }).chapters, {
            catalog: n,
            withProse: n - empty,
            withoutProse: empty,
          });
        }
      }
      if (kind === 'search') {
        const { page } = value as Awaited<ReturnType<typeof search>>;
        assert.ok(page.nextOffset && page.search?.complete);
        const mark = probe?.inspect();
        const nextStart = performance.now();
        const nextPage = () => search(ws, n, page.nextOffset!);
        const next = await (probe ? probe.run('sample', nextPage) : nextPage());
        metrics[phase + '.nextMs'] = performance.now() - nextStart;
        if (mark && probe) {
          const io = report(mark, probe.inspect(), kind);
          metrics[phase + '.nextFull'] = io.full;
          metrics[phase + '.nextParse'] = io.parse;
          metrics[phase + '.nextRescanBytes'] = io.rescanBytes;
        }
        if (reference) assert.deepEqual(next, await search(reference.ws, n, page.nextOffset));
        state.result.push(next);
      }
    }
    return { input, metrics, trace: state };
  };
}
