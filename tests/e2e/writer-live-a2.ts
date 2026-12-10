import { modelFixtureRpc } from './model-fixtures';
import { chromium, type Page } from '@playwright/test';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readReceipt } from '../../electron/agent/tool-receipts.js';
import { WorkspaceService } from '../../electron/workspace.js';
import type { LibraryView, Manuscript, RunInfo, RuntimeView } from '../../shared/contracts.js';
import { readDiagnostics, type Log } from './diagnostic-files.js';

export const a2SampleSize = 300;
export const bBookSize = 100;
export type LiveBook = { title: string; bookId: string; sessionId: string };
export const rpc = <T>(page: Page, method: string, args?: unknown) =>
  modelFixtureRpc<T>(page, method, args);

export const bookRun = (page: Page, { bookId, sessionId }: LiveBook) =>
  page.evaluate(
    async ({ bookId, sessionId }) => {
      const { sessions } = await window.fw.request<RuntimeView>('runtime.snapshot', { bookId });
      const run = sessions.find(({ session }) => session.id === sessionId)?.run;
      return run && { id: run.id, status: run.status };
    },
    { bookId, sessionId },
  );

export function unresolvedChapterFailure(events: Log[]) {
  const failed = new Map<string, Log>();
  for (const row of events) {
    if (row.event !== 'chapter.generation.finished') continue;
    const { fields } = row;
    if (fields.outcome === 'ok') failed.delete(fields.documentRef);
    else failed.set(fields.documentRef, row);
  }
  return [...failed.values()].at(-1)?.fields;
}

export async function checkA2Sample(
  root: string,
  workspace: Pick<WorkspaceService, 'readIndexed'>,
  book: LiveBook,
  firstRunId: string,
) {
  const history = await readFile(join(root, 'state', 'sessions', `${book.sessionId}.jsonl`), 'utf8');
  const ids = new Set<string>();
  const chapterRuns = new Map<string, string>();
  const revisions = new Map<string, string>();
  let rewroteEarlierRun = false;
  for (const line of history.split('\n')) {
    if (!line) continue;
    let entry: { run?: RunInfo; toolReceipt?: unknown };
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // A concurrent session append may leave the last line incomplete.
    }
    if (entry.run && (ids.size || entry.run.id === firstRunId)) ids.add(entry.run.id);
    if (!entry.toolReceipt) continue;
    const receipt = readReceipt(entry.toolReceipt);
    if (!receipt || !ids.has(receipt.runId)) continue;
    for (const commit of receipt.commits) {
      if (commit.type !== 'chapter' || commit.operation !== 'write' || !commit.revision) continue;
      const chapterRun = chapterRuns.get(commit.id);
      // Same-Run edits do not create another chapter. A later Run must reuse saved prose.
      if (receipt.tool === 'book_generate_chapter' || receipt.tool === 'book_patch_chapter') {
        rewroteEarlierRun ||= !!chapterRun && chapterRun !== receipt.runId;
      }
      if (receipt.tool === 'book_generate_chapter' && !chapterRun)
        chapterRuns.set(commit.id, receipt.runId);
      if (chapterRuns.has(commit.id)) revisions.set(commit.id, commit.revision);
    }
  }
  if (chapterRuns.size < a2SampleSize) return;
  const { documents, diagnostics } = await workspace.readIndexed(book.bookId);
  const saved = documents.filter(({ type, body }) => type === 'chapter' && body.trim());
  const events = (await readDiagnostics(root, 'backend')).filter(({ fields }) => ids.has(fields.runId));
  const commits = events.filter(
    ({ event, fields }) =>
      event === 'workspace.document.committed' &&
      fields.docType === 'chapter' &&
      fields.operation === 'write',
  );
  const failed = events.find(({ event, fields }) => event === 'run.finished' && fields.outcome !== 'ok');
  const blocker = unresolvedChapterFailure(events);
  if (failed || blocker)
    throw new Error(
      `${book.title} A2 has an unresolved failure: ${(failed?.fields ?? blocker)?.reason}.`,
    );
  // Chapter commits, the session receipt, and the daily log are persisted separately.
  if (
    saved.length > revisions.size ||
    new Set(commits.map(({ fields }) => fields.documentRef)).size < a2SampleSize
  )
    return;
  if (
    rewroteEarlierRun ||
    diagnostics.length ||
    saved.length !== revisions.size ||
    saved.some(({ id, revision }) => revisions.get(id) !== revision)
  )
    throw new Error(`${book.title} A2 sample does not match the saved revisions and chapter commits.`);
  return { saved: saved.length, documents, runIds: [...ids] };
}

export async function stopA2Sample(page: Page, root: string, book: LiveBook, runId: string) {
  // The earlier driver can close its Electron instance after seeing cancellation.
  // Inspect the terminal and author-stop records even if that closes this RPC connection.
  await rpc(page, 'session.stop', { id: book.sessionId }).catch(() => {});
  for (let attempt = 0; attempt < 20; attempt++) {
    const events = (await readDiagnostics(root, 'backend')).filter(
      ({ fields }) => fields.runId === runId,
    );
    const requested = events.some(
      ({ event, fields }) => event === 'run.stop_requested' && fields.reason === 'user',
    );
    const finished = events.findLast(({ event }) => event === 'run.finished');
    if (requested && finished?.fields.outcome === 'cancelled' && finished.fields.reason === 'cancelled')
      return;
    if (finished && finished.fields.outcome !== 'cancelled') break;
    await delay(500);
  }
  throw new Error(`${book.title} did not confirm the intentional A2 stop. Diagnostic ${runId}.`);
}

const chapterOrder = (docs: Manuscript[]) =>
  docs.filter(({ type }) => type === 'chapter').map(({ id, fields }) => [id, fields.order]);

export function assertA2RetainedPreparation(title: string, before: Manuscript[], after: Manuscript[]) {
  const assets = before.filter(
    ({ type, body }) => ['outline', 'clue', 'subject'].includes(type) && body.trim(),
  );
  const retained = new Set(
    after.filter(({ body }) => body.trim()).map(({ type, id }) => `${type}/${id}`),
  );
  if (
    JSON.stringify(chapterOrder(before)) !== JSON.stringify(chapterOrder(after)) ||
    assets.some(({ type, id }) => !retained.has(`${type}/${id}`))
  )
    throw new Error(`${title} did not retain the A1 chapter order and saved materials.`);
}

/** Observe an already-running, isolated A2 without submitting a second author request. */
export async function watchAttachedA2(root: string, title: string, runId: string) {
  const [port] = (await readFile(join(root, 'electron-user-data', 'DevToolsActivePort'), 'utf8')).split(
    /\r?\n/u,
  );
  if (!/^\d{1,5}$/u.test(port) || Number(port) > 65535 || Number(port) < 1)
    throw new Error('The isolated A2 window has no local DevTools port.');
  const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  try {
    const pages = app
      .contexts()
      .flatMap((context) => context.pages())
      .filter((page) => page.url().startsWith('file:'));
    if (pages.length !== 1) throw new Error('Could not identify the isolated Writer window.');
    const [page] = pages;
    const { libraryRoot } = await rpc<{ libraryRoot: string }>(page, 'ping');
    if ((await realpath(libraryRoot)) !== (await realpath(join(root, 'library'))))
      throw new Error('The observed Writer window is not using the isolated acceptance library.');
    const { books } = await rpc<LibraryView>(page, 'library.list');
    const prepared = books.find((book) => book.title === title);
    if (!prepared) throw new Error('The original A1 book was not found.');
    const { sessions } = await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId: prepared.id });
    const active = sessions.find(({ run }) => run?.id === runId && run.status === 'running');
    if (!active) throw new Error(`Could not identify the active A2 Run ${runId}.`);
    const book = { title, bookId: prepared.id, sessionId: active.session.id };
    const workspace = new WorkspaceService({ libraryRoot });
    const before = await workspace.readIndexed(book.bookId);
    console.log(`${title} A2: watching Run ${runId} for ${a2SampleSize} saved chapters.`);
    const until = Date.now() + 24 * 60 * 60_000;
    while (Date.now() < until) {
      const sample = await checkA2Sample(root, workspace, book, runId);
      const current = await bookRun(page, book);
      if (
        current &&
        sample &&
        sample.runIds.includes(current.id) &&
        (current.status === 'running' || current.status === 'completed')
      ) {
        assertA2RetainedPreparation(title, before.documents, sample.documents);
        if (current.status === 'running') await stopA2Sample(page, root, book, current.id);
        const end = current.status === 'running' ? 'intentional stop' : 'normal completion';
        console.log(
          `${title} A2: passed with ${sample.saved} saved chapters (${end}), Run ${current.id}.`,
        );
        return;
      }
      if (!current || ['failed', 'cancelled', 'interrupted'].includes(current.status))
        throw new Error(
          `${title} A2 stopped before a verified sample; diagnostic ${current?.id ?? runId}.`,
        );
      await delay(2000);
    }
    throw new Error(`${title} A2 did not reach the cutoff within the observation window.`);
  } finally {
    await app.close();
  }
}
