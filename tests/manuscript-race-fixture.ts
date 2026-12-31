import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { aigcTool, type AigcResult } from '../electron/agent/aigc-tool.js';
import { digest, parseDocument } from '../electron/documents.js';
import type { ReportDiagnostic } from '../shared/diagnostics.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';
import { book, chapter, chapterFile, seedBook } from './optimization/fixtures.js';

export const observers = ['strong', 'desktop', 'guard', 'raw'] as const;
type Observer = (typeof observers)[number];

// No watcher. Check the actual revision reported by the rejected write, never
// read the file through a second workspace API that could mask a missed signal.
export async function transfer(
  t: TestContext,
  kind: 'diagnostics' | 'search' | 'memory',
  reverse: boolean,
  directReads = false,
) {
  const root = await mkdtemp(join(tmpdir(), 'writer-transfer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const probe = new ReadProbe();
  const ws = new WorkspaceService({ libraryRoot: root, probe, directReads });
  await ws.init();
  assert.equal(ws.batches.width, 4);
  const signal = new AbortController().signal;
  const other = kind === 'memory' ? '无关信息' : ' ';
  const body = (n: number, changed: boolean) => (n === (changed !== reverse ? 6 : 1) ? '金钥匙' : other);
  await seedBook(root, kind === 'memory' ? 7 : 6, (n) => body(n, false));
  const file = (n: number) => join(ws.bookRoot(book), 'chapters', chapter(n).id + '.md');
  const observe = async (via: Observer) => {
    const ref = chapter(1);
    const expected = digest(chapterFile(1, body(1, true)));
    if (via === 'strong') {
      assert.equal((await ws.readSavedDocument(book, ref, signal)).revision, expected);
      return;
    }
    const old = parseDocument(ref, Buffer.from(chapterFile(1, body(1, false))));
    const draft = { ...old, body: '不可提交' };
    let actual: unknown,
      prior: unknown,
      committed = 0;
    const trace: ReportDiagnostic = (event, fields) => {
      if (event === 'workspace.conflict') {
        actual = fields?.actualRevision;
        prior = fields?.expectedRevision;
      }
      if (event === 'workspace.document.committed') committed++;
    };
    if (via === 'raw') {
      await assert.rejects(
        ws.writeRaw(book, ref, chapterFile(1, draft.body), signal, old.revision, trace),
        { code: 'conflict' },
      );
    } else {
      const result =
        via === 'desktop'
          ? await ws.writeDesktopDocument(book, draft, trace)
          : await ws.writeChanges(
              book,
              [{ ...draft, expect: old.revision }],
              signal,
              [{ ...ref, revision: old.revision }],
              trace,
            );
      assert.equal(result.reason, 'conflict');
      assert.deepEqual(result.committed, []);
    }
    assert.equal(actual, expected);
    assert.equal(prior, old.revision);
    assert.equal(committed, 0);
  };
  // Return the actual final stat, but let a newer observer finish before the
  // cold reader receives it. No preflight read through the workspace.
  const beforeRegistration = async <T>(
    run: () => Promise<T>,
    change: 'clear' | 'move' | 'same',
    via: Observer = 'raw',
  ) => {
    let read = false,
      entered = false,
      verified = false;
    const { readFile, lstat } = fs;
    const bytes = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof readFile>) => {
      const result = await readFile(...args);
      if (args[0] === file(1)) read = true;
      return result;
    });
    const stat = t.mock.method(fs, 'lstat', async (...args: Parameters<typeof lstat>) => {
      const result = await lstat(...args);
      if (!entered && read && args[0] === file(1)) {
        entered = true;
        if (change === 'same') {
          await assert.rejects(
            ws.writeRaw(book, chapter(1), chapterFile(1, '不可提交'), signal, '0'.repeat(64)),
            { code: 'conflict' },
          );
        } else {
          await writeFile(file(1), chapterFile(1, body(1, true)));
          if (change === 'move') await writeFile(file(6), chapterFile(6, body(6, true)));
          await observe(via);
        }
        verified = true;
      }
      return result;
    });
    try {
      const result = await run();
      assert.ok(entered && verified);
      return result;
    } finally {
      stat.mock.restore();
      bytes.mock.restore();
    }
  };
  const interleave = async <T>(
    run: () => Promise<T>,
    intervene: () => Promise<void>,
    width = ws.batches.width,
    fallback = false,
  ) => {
    let paused = false,
      verified = false;
    const checkpoint = ws.batches.checkpoint.bind(ws.batches);
    const hook = t.mock.method(
      ws.batches,
      'checkpoint',
      async (...args: Parameters<typeof checkpoint>) => {
        // Search navigation also uses checkpoints; wait for the actual candidate reads.
        if (
          !paused &&
          args[0] === kind &&
          (!fallback || !!probe.inspect()['batch.memory.fullFallback']) &&
          (kind !== 'search' || probe.inspect()['io:transfer:full'] === width)
        ) {
          paused = true;
          await intervene();
          verified = true;
        }
        return checkpoint(...args);
      },
    );
    const result = await probe.run('transfer', run);
    hook.mock.restore();
    assert.ok(paused && verified);
    return result;
  };
  const during = <T>(
    run: () => Promise<T>,
    via: Observer = 'strong',
    mode: 'both' | 'onlyFirst' | 'fallback' = 'both',
  ) =>
    interleave(
      run,
      async () => {
        for (const n of mode === 'onlyFirst' ? [1] : [1, 6])
          await writeFile(file(n), chapterFile(n, body(n, true)));
        await observe(via);
      },
      ws.batches.width,
      mode === 'fallback',
    );

  // Only an inventory observation: never open the deleted file to prove it is missing.
  const confirmMissing = async () => {
    let scores = 0;
    const tool = aigcTool(ws, book, async () => ({ mode: 'local', score: async () => ++scores }));
    const result = (await tool.execute(
      { scope: 'chapters', chapterIds: ['ch-1'] },
      { signal, session: { bookId: book, cwd: ws.bookRoot(book) } },
    )) as AigcResult;
    assert.deepEqual(result.missingChapterIds, ['ch-1']);
    assert.equal(scores, 0);
  };
  const removeDuring = <T>(
    run: () => Promise<T>,
    via: 'id' | 'inventory' | 'planning' = 'id',
    { byId = false, directory = false }: { byId?: boolean; directory?: boolean } = {},
  ) =>
    interleave(
      run,
      async () => {
        await unlink(file(1));
        if (directory) await fs.mkdir(file(1));
        if (via === 'id') return confirmMissing();
        if (via === 'inventory') {
          const facts = await ws.readFacts(book, signal);
          assert.ok(facts.complete);
          assert.equal(facts.documents.filter((d) => d.type === 'chapter').length, 5);
          assert.ok(!facts.documents.some((d) => d.id === 'ch-1'));
          return;
        }
        const second = parseDocument(chapter(2), Buffer.from(chapterFile(2, other)));
        const before = probe.inspect()['plan:full'] ?? 0;
        const report = await ws.writeChanges(
          book,
          [{ ...second, expect: '0'.repeat(64), body: '不应提交' }],
          signal,
        );
        assert.equal(probe.inspect()['plan:full'] - before, 1);
        assert.equal(report.reason, 'conflict');
        assert.deepEqual(report.committed, []);
      },
      byId ? 1 : ws.batches.width,
    );
  return {
    ws,
    book,
    signal,
    during,
    beforeRegistration,
    removeDuring,
    confirmMissing,
    observe,
    probe,
    file,
    expected: chapter(reverse ? 1 : 6).id,
  };
}
