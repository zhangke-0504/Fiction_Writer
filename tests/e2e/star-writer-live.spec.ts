import { _electron as electron, test, type Page } from '@playwright/test';
import { mkdir, mkdtemp, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseStoredProfiles } from '../../electron/agent/profile-records.js';
import { WorkspaceService } from '../../electron/workspace.js';
import type {
  LibraryView,
  Manuscript,
  ModelProfile,
  RuntimeView,
  Session,
} from '../../shared/contracts.js';
import { readDiagnostics } from './diagnostic-files.js';
import { webSourceFingerprint } from '../../electron/agent/web-research.js';
import {
  a2SampleSize,
  assertA2RetainedPreparation,
  bBookSize,
  bookRun,
  checkA2Sample,
  rpc,
  stopA2Sample,
  unresolvedChapterFailure,
  watchAttachedA2,
  type LiveBook,
} from './writer-live-a2.js';

const optIn = process.env.FW_LIVE_WRITER_ACCEPTANCE === '1';
const a1Only = process.env.FW_LIVE_WRITER_A1_ONLY === '1';
const preparedRoot = process.env.FW_LIVE_WRITER_PREPARED_ROOT;
const preparedRunId = process.env.FW_LIVE_WRITER_A1_RUN_ID;
const attachedA2 = process.env.FW_LIVE_WRITER_ACTIVE_A2_RUN_ID;
const sourceProfile = 'aukeys_DeepSeek';
const encryptionState = process.env.FW_LIVE_WRITER_ENCRYPTION_STATE;
const design = 'openspec/changes/simplify-writer-harness/design.md';
const attachment = 'design/20261201/沈衡角色设定.md';
const newTitle = (number: number) => `星烁_test_${number}`;
type Phase = 'A1' | 'A2' | 'B';

// This test is intentionally excluded from the usual regression run. The real requests
// may take many hours; never substitute a fixture, charge a fallback model, or retry failure.
test('formal acceptance: prepare, sample 300 chapters, then deliver a 100-chapter book', async () => {
  test.skip(!optIn, 'Explicit live-provider opt-in required');
  test.setTimeout(0);
  const firstSequence = Number(process.env.FW_LIVE_WRITER_FIRST_SEQUENCE ?? 1);
  if (
    !Number.isSafeInteger(firstSequence) ||
    firstSequence < 1 ||
    firstSequence >= Number.MAX_SAFE_INTEGER
  )
    throw new Error('Choose a valid starting sequence for the isolated books.');
  const prompts = [
    ...(await readFile(design, 'utf8')).matchAll(/^```text\r?\n([\s\S]*?)\r?\n```$/gm),
  ].map((m) => m[1]);
  if (prompts.length !== 3)
    throw new Error('The three author prompts were not found in the change design.');
  if (!!preparedRoot !== !!preparedRunId || (preparedRoot && a1Only) || (attachedA2 && !preparedRoot))
    throw new Error('To resume or observe A2, provide the isolated A1 root and its completed Run ID.');
  const temp = await realpath(tmpdir());
  const prepared = preparedRoot ? await realpath(preparedRoot) : undefined;
  if (prepared && (dirname(prepared) !== temp || !basename(prepared).startsWith('fw-star-live-')))
    throw new Error('The A1 root must be a separate fw-star-live directory under the temp folder.');
  if (attachedA2 && prepared) {
    const original = (await readDiagnostics(prepared, 'backend')).findLast(
      ({ event, fields }) => event === 'run.finished' && fields.runId === preparedRunId,
    );
    if (original?.fields.outcome !== 'ok' || original.fields.reason !== 'complete')
      throw new Error('The original A1 Run did not have a normal completion.');
    await watchAttachedA2(prepared, newTitle(firstSequence), attachedA2);
  }
  const saved = parseStoredProfiles(await readFile('data/state/profiles.json', 'utf8')).filter(
    ({ name }) => name === sourceProfile,
  );
  if (saved.length !== 1)
    throw new Error('The required saved model configuration is not uniquely available.');
  // With an attached A2, B does not inherit the other driver's library or session.
  const root = (!attachedA2 && prepared) || (await mkdtemp(join(temp, 'fw-star-live-')));
  const state = join(root, 'state');
  await mkdir(state, { recursive: true });
  const isolatedProfile = join(state, 'profiles.json');
  await writeFile(isolatedProfile, JSON.stringify(saved), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
  const isolatedEncryptionState = join(root, 'electron-user-data', 'Local State');
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  let page: Page | undefined;
  let runningSession: string | undefined;
  let copiedEncryptionState = false;
  try {
    if (encryptionState) {
      // Use only the encrypted key state, not the existing Chromium profile or a plaintext API key.
      const { os_crypt } = JSON.parse(await readFile(encryptionState, 'utf8'));
      if (!os_crypt || typeof os_crypt !== 'object' || Array.isArray(os_crypt))
        throw new Error('The specified Electron encryption state is unavailable.');
      await mkdir(join(root, 'electron-user-data'), { recursive: true });
      await writeFile(isolatedEncryptionState, JSON.stringify({ os_crypt }), {
        flag: 'wx',
        mode: 0o600,
      });
      copiedEncryptionState = true;
    }
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
    });
    const ready = await app.firstWindow();
    page = ready;
    const profile = (await rpc<ModelProfile[]>(ready, 'profiles.list')).find(
      ({ name }) => name === sourceProfile,
    );
    if (!profile) throw new Error('The required configured profile is not available to the app.');
    const create = async (sequence: number) => {
      const title = newTitle(sequence);
      const { id: bookId } = await rpc<{ id: string }>(ready, 'book.create', {
        title,
        summary: '长篇写作真实验收。',
      });
      const { id: sessionId } = await rpc<Session>(ready, 'session.create', { bookId });
      return { title, bookId, sessionId };
    };
    const reopenPrepared = async (runId: string): Promise<LiveBook> => {
      const title = newTitle(firstSequence);
      const { books } = await rpc<LibraryView>(ready, 'library.list');
      const found = books.filter((book) => book.title === title);
      if (found.length !== 1 || books.some((book) => book.title === newTitle(firstSequence + 1)))
        throw new Error('Expected the unique prepared book and an unused sequence for B.');
      const [{ id: bookId }] = found;
      const { sessions } = await rpc<RuntimeView>(ready, 'runtime.snapshot', { bookId });
      const previous = sessions.find(({ run }) => run?.id === runId && run.status === 'completed');
      const final = (await readDiagnostics(root, 'backend')).findLast(
        ({ event, fields }) => event === 'run.finished' && fields.runId === runId,
      );
      if (!previous || final?.fields.reason !== 'complete' || final.fields.outcome !== 'ok')
        throw new Error('The original session and normal A1 completion could not be verified.');
      return { title, bookId, sessionId: previous.session.id };
    };
    const snapshot = async (book: LiveBook) => (await workspace.readIndexed(book.bookId)).documents;
    const chapters = (docs: Manuscript[]) => docs.filter(({ type }) => type === 'chapter');
    const countProse = (docs: Manuscript[]) => chapters(docs).filter(({ body }) => body.trim()).length;
    let verifiedA2Sample = false;
    const run = async (
      book: LiveBook,
      stage: Phase,
      prompt: string,
      withAttachment = false,
      firstA2RunId?: string,
    ) => {
      const { runId } = await rpc<{ runId: string }>(ready, 'session.start', {
        id: book.sessionId,
        profileId: profile.id,
        prompt,
        ...(withAttachment && { attachments: [resolve(attachment)] }),
      });
      runningSession = book.sessionId;
      console.log(`${book.title} ${stage}${prompt === '继续' ? ' 继续' : ''}: Run ${runId}`);
      const until = Date.now() + 24 * 60 * 60_000;
      while (Date.now() < until) {
        const status = await bookRun(ready, book);
        if (status?.id === runId && status.status === 'running') {
          if (stage === 'A2' && (await checkA2Sample(root, workspace, book, firstA2RunId ?? runId))) {
            await stopA2Sample(ready, root, book, runId);
            verifiedA2Sample = true;
            runningSession = undefined;
            console.log(`${book.title} A2: stopped intentionally after a verified sample.`);
            return runId;
          }
          if (stage === 'B' && chapters(await snapshot(book)).length > bBookSize)
            throw new Error(
              `${book.title} B exceeded ${bBookSize} chapter entries; diagnostic ${runId}.`,
            );
        }
        if (status?.id === runId && status.status !== 'running') {
          runningSession = undefined;
          if (status.status !== 'completed') {
            const log = (await readDiagnostics(root, 'backend')).findLast(
              ({ event, fields }) => event === 'run.finished' && fields.runId === runId,
            );
            throw new Error(
              `${book.title} ${stage} blocked: ${status.status}/${log?.fields.reason ?? 'unknown'}, diagnostic ${runId}.`,
            );
          }
          return runId;
        }
        await delay(1500);
      }
      throw new Error(
        `${book.title} ${stage}: Run ${runId} did not finish within the acceptance observation window.`,
      );
    };

    const audit = async (book: LiveBook, docs: Manuscript[], runIds: string[], phase: Phase) => {
      const catalog = chapters(docs);
      const finished = countProse(docs);
      const missing = ['outline', 'subject', 'clue'].filter(
        (type) => !docs.some((d) => d.type === type && d.body.trim()),
      );
      const sources = [
        ...new Set(
          docs
            .filter(({ type }) => type !== 'chapter')
            .flatMap(
              ({ body }) =>
                body.match(/https:\/\/(?:[a-z0-9-]+\.)?marvel\.com\/[^\s<>()\]"，。]+/gi) ?? [],
            ),
        ),
      ];
      const events = (await readDiagnostics(root, 'backend')).filter(({ fields }) =>
        runIds.includes(fields.runId),
      );
      const deliveredSources = new Set(
        events
          .filter(({ event }) => event === 'web.source_dispatched')
          .map(({ fields }) => fields.fingerprint),
      );
      const researchedSources = sources.filter((source) =>
        deliveredSources.has(webSourceFingerprint(source)),
      );
      const changes = events.filter(({ event }) => event === 'workspace.document.committed').length;
      console.log(
        `${book.title} ${phase}: catalog=${catalog.length} prose=${finished} commits=${changes} citedOfficial=${sources.length} fetchedAndCited=${researchedSources.length}`,
      );
      const countMatches =
        phase === 'A1'
          ? catalog.length >= 500 && finished === 0
          : phase === 'A2'
            ? catalog.length >= 500 && finished >= a2SampleSize
            : catalog.length === bBookSize && finished === bBookSize;
      if (!countMatches || missing.length || !researchedSources.length || changes === 0)
        throw new Error(
          `${book.title} ${phase} is not a verified delivery. Runs: ${runIds.join(', ')}.`,
        );
      if ((await workspace.readAll(book.bookId)).diagnostics.length)
        throw new Error(
          `${book.title} ${phase}: manuscript or structured reference diagnostics remain.`,
        );
      // Official source relevance is reviewed with the cited references in the prepared book.
      console.log(
        `${book.title} ${phase}: fetched and cited official links: ${researchedSources.slice(0, 16).join(', ')}`,
      );
    };
    const continueProse = async (
      book: LiveBook,
      phase: 'A2' | 'B',
      ids: string[],
      before: Manuscript[],
    ) => {
      let old = before;
      let stalls = 0;
      for (;;) {
        const current = await snapshot(book);
        const written = new Map(
          current
            .filter(({ type, body }) => type === 'chapter' && !!body.trim())
            .map((doc) => [doc.id, doc]),
        );
        for (const prior of chapters(old).filter(({ body }) => body.trim())) {
          const now = written.get(prior.id);
          if (!now || now.body !== prior.body)
            throw new Error(
              `${book.title}: a previously saved chapter was overwritten during continuation.`,
            );
        }
        const catalog = chapters(current);
        if (phase === 'A2' && written.size >= a2SampleSize) {
          if (!verifiedA2Sample && !(await checkA2Sample(root, workspace, book, ids[1])))
            throw new Error(`${book.title} A2 chapter receipts could not be verified.`);
          return current;
        }
        if (phase === 'B' && catalog.length > bBookSize)
          throw new Error(`${book.title} B exceeded ${bBookSize} chapter entries.`);
        if (phase === 'B' && written.size === bBookSize) return current;
        const blocker = unresolvedChapterFailure(
          (await readDiagnostics(root, 'backend')).filter(({ fields }) => ids.includes(fields.runId)),
        );
        if (blocker)
          throw new Error(
            `${book.title}: final stop left a chapter generation failure (${blocker.reason}), diagnostic ${blocker.runId}.`,
          );
        console.log(`${book.title} normal stop: ${written.size}/${catalog.length} chapters saved.`);
        stalls =
          written.size > countProse(old) || catalog.length > chapters(old).length ? 0 : stalls + 1;
        if (stalls >= 2)
          throw new Error(
            `${book.title}: repeated normal stops made no progress. Last diagnostic: ${ids.at(-1)}.`,
          );
        old = current;
        ids.push(await run(book, phase, '继续', false, phase === 'A2' ? ids[1] : undefined));
      }
    };
    if (!attachedA2) {
      const a = preparedRunId ? await reopenPrepared(preparedRunId) : await create(firstSequence);
      const idsA = [preparedRunId ?? (await run(a, 'A1', prompts[0], true))];
      const prep = await snapshot(a);
      await audit(a, prep, idsA, 'A1');
      if (a1Only) return;
      idsA.push(await run(a, 'A2', prompts[1]));
      const after = await continueProse(a, 'A2', idsA, prep);
      assertA2RetainedPreparation(a.title, prep, after);
      await audit(a, after, idsA, 'A2');
    }
    const b = await create(firstSequence + 1);
    const idsB = [await run(b, 'B', prompts[2], true)];
    const complete = await continueProse(b, 'B', idsB, []);
    await audit(b, complete, idsB, 'B');
  } finally {
    if (runningSession && page) await rpc(page, 'session.stop', { id: runningSession }).catch(() => {});
    await app?.close();
    await unlink(isolatedProfile).catch(() => {});
    if (copiedEncryptionState) await unlink(isolatedEncryptionState).catch(() => {});
    console.log(`Isolated acceptance books and logs: ${root}`);
  }
});
