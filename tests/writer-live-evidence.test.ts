import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { ToolReceipt } from '../electron/agent/tool-receipts.js';
import type { Manuscript } from '../shared/contracts.js';
import { a2SampleSize, checkA2Sample } from './e2e/writer-live-a2.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const jsonl = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n';

test('the A2 cutoff counts distinct committed chapters at their current revisions', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fw-live-evidence-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const book = { sessionId: randomUUID(), bookId: randomUUID(), title: 'Cutoff fixture' };
  const first = randomUUID();
  const later = randomUUID();
  const state = join(root, 'state');
  await mkdir(join(state, 'logs'), { recursive: true });
  await mkdir(join(state, 'sessions'), { recursive: true });
  const historyFile = join(state, 'sessions', `${book.sessionId}.jsonl`);
  const logFile = join(state, 'logs', 'backend-fixture.jsonl');
  const documents: Manuscript[] = Array.from({ length: a2SampleSize }, (_, i) => ({
    type: 'chapter',
    id: `chapter-${i + 1}`,
    revision: digest(`draft-${i}`),
    fields: { order: i + 1 },
    body: 'Fixture prose.',
  }));
  const read = {
    readIndexed: async () => ({ documents, diagnostics: [], warnings: [] }),
  };
  let round = 0;
  const receipt = ({ id, revision }: Manuscript, runId = first, tool = 'book_generate_chapter') => ({
    toolReceipt: {
      runId,
      round: ++round,
      callRef: digest(`tool-${round}`).slice(0, 24),
      tool,
      outcome: 'ok',
      commits: [{ type: 'chapter', id, operation: 'write', revision }],
      commitCount: 1,
    } satisfies ToolReceipt,
  });
  const commitEvents = documents.map(({ id }) => ({
    event: 'workspace.document.committed',
    fields: { runId: first, docType: 'chapter', operation: 'write', documentRef: id },
  }));
  const starts = { run: { id: first, status: 'running' } };
  const drafts = documents.map((doc) => receipt(doc));
  documents[0].revision = digest('corrected same run');
  const correction = receipt(documents[0]);
  documents[1].revision = digest('updated chapter metadata');
  const metadata = receipt(documents[1], first, 'book_apply_changes');
  await writeFile(logFile, jsonl(commitEvents));
  await writeFile(historyFile, jsonl([starts, ...drafts.slice(0, -1), correction, metadata]));
  assert.equal(await checkA2Sample(root, read, book, first), undefined);
  await writeFile(historyFile, jsonl([starts, ...drafts, correction, metadata]));
  assert.equal((await checkA2Sample(root, read, book, first))?.saved, a2SampleSize);

  const failure = {
    event: 'chapter.generation.finished',
    fields: { runId: first, documentRef: 'pending', outcome: 'failed', reason: 'timeout' },
  };
  await writeFile(logFile, jsonl([...commitEvents, failure]));
  await assert.rejects(checkA2Sample(root, read, book, first), /unresolved failure: timeout/u);
  await writeFile(logFile, jsonl(commitEvents));
  const rewrite = { ...documents[0], revision: digest('rewritten in a later Run') };
  await writeFile(
    historyFile,
    jsonl([starts, ...drafts, correction, metadata, { run: { id: later } }, receipt(rewrite, later)]),
  );
  documents[0] = rewrite;
  await assert.rejects(checkA2Sample(root, read, book, first), /does not match/u);
});
