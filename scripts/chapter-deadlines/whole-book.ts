import { _electron as electron, type ElectronApplication } from '@playwright/test';
import { mkdir, mkdtemp, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import type {} from '../../src/bridge.js';
import type { BookSummary, ModelCatalog, Session } from '../../shared/contracts.js';
import { parseStoredProfiles, type StoredProfile } from '../../electron/agent/profile-records.js';
import { digest } from '../../electron/documents.js';
import { sendLimitFor, type SessionTarget } from '../../electron/chapter-session-probe.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { catalogRpc, modelRef, saveModelFixture } from '../../tests/e2e/model-fixtures.js';
import { bookRun } from '../../tests/e2e/writer-live-a2.js';
import { buildId } from './conditions.js';
import { fixtureProfile } from './plan.js';
import { sessionReport, type Arm, type SessionIds } from './session-report.js';

type Case = { title: string; summary: string; prompt: string };
const config = resolve('data/state/profiles.json');
function exact(value: unknown): asserts value {
  if (!value) throw new Error('Trial conditions not met');
}

// Only the no-cost exercise uses this server. The live path starts with an empty novel, no script.
async function fixture(target: SessionTarget) {
  let calls = 0;
  const server = createServer(async (req, res) => {
    for await (const _ of req) {
      /* drain the test request without logging it */
    }
    const turn = ++calls;
    const parts =
      turn === 1
        ? [
            {
              functionCall: {
                name: 'book_apply_changes',
                args: {
                  operations: Array.from({ length: target + 1 }, (_, index) => index + 1).map(
                    (order) => ({
                      type: 'chapter',
                      id: `ch${order}`,
                      action: 'create',
                      fields: { order, title: `Part ${order}` },
                    }),
                  ),
                },
              },
            },
          ]
        : turn % 2 === 0
          ? [
              {
                functionCall: {
                  name: 'book_generate_chapter',
                  args: { chapterId: 'ch' + turn / 2, mode: 'draft', direction: 'Open the door.' },
                },
              },
            ]
          : [{ text: 'The door opened.' }];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(
      `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { totalTokenCount: 20 } })}\n\n`,
    );
  });
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1beta`,
    calls: () => calls,
  };
}

async function run(
  root: string,
  arm: Arm,
  book: Case,
  signal: AbortSignal,
  target: SessionTarget,
  saved?: StoredProfile,
) {
  const state = join(root, 'state'),
    chromium = join(root, 'electron-user-data');
  const copy = join(state, 'profiles.json'),
    localState = join(chromium, 'Local State');
  await mkdir(root);
  await Promise.all([mkdir(state), mkdir(chromium)]);
  const mock = saved ? undefined : await fixture(target);
  let app: ElectronApplication | undefined;
  let ids: SessionIds | undefined;
  const remove = async (file: string) =>
    unlink(file).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
  try {
    if (saved) {
      const { os_crypt } = JSON.parse(
        await readFile(join(process.env.APPDATA!, 'fiction-writer', 'Local State'), 'utf8'),
      );
      exact(os_crypt);
      await writeFile(localState, JSON.stringify({ os_crypt }), { flag: 'wx', mode: 0o600 });
      await writeFile(
        copy,
        JSON.stringify({ version: 2, activeProfileId: saved.id, profiles: [saved] }),
        { flag: 'wx', mode: 0o600 },
      );
    }
    app = await electron.launch({
      args: ['.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_E2E_SHOW_WINDOW: '0',
        FW_TEST_ROOT: root,
        FW_TEST_DISABLE_DELEGATION: '0',
        FW_TEST_DREAMS_INTERVAL_MS: '86400000',
        FW_E2E_CHAPTER_SESSION: arm,
        FW_E2E_CHAPTER_SESSION_TARGET: String(target),
      },
    });
    const page = await app.firstWindow();
    const ping = await catalogRpc<{ libraryRoot: string }>(page, 'ping');
    exact(resolve(ping.libraryRoot) === join(root, 'library'));
    if (mock)
      await saveModelFixture(page, {
        name: 'offline',
        baseUrl: mock.url,
        protocol: 'genai',
        providerId: 'custom',
        providerGroupId: 'antigravity',
        model: fixtureProfile.model,
        manualLimits: fixtureProfile.manualLimits,
        apiKey: 'fixture-only',
      });
    const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.list');
    const profile = catalog.profiles[0];
    exact(
      catalog.profiles.length === 1 &&
        catalog.activeProfileId === profile.id &&
        profile.protocol === 'genai' &&
        profile.models.length === 1 &&
        profile.models[0].thinking.options.includes('xhigh'),
    );
    if (saved)
      exact(
        profile.id === saved.id &&
          profile.models[0].id === saved.models[0].id &&
          profile.models[0].model === saved.models[0].model,
      );
    await remove(copy);
    const { id: bookId } = await catalogRpc<BookSummary>(page, 'book.create', {
      title: book.title,
      summary: book.summary,
    });
    const ws = new WorkspaceService({ libraryRoot: ping.libraryRoot });
    const initial = await ws.readAll(bookId);
    const meta = initial.documents.find((d) => d.type === 'book');
    exact(
      initial.documents.length === 2 &&
        meta?.fields.title === book.title &&
        meta.body.trim() === book.summary &&
        initial.documents.some((d) => d.type === 'outline' && !d.body.trim()),
    );
    const session = await catalogRpc<Session>(page, 'session.create', { bookId });
    exact(session.bookId === bookId);
    signal.throwIfAborted();
    const { runId } = await catalogRpc<{ runId: string }>(page, 'session.start', {
      id: session.id,
      model: modelRef(profile),
      thinkingOption: 'xhigh',
      attachments: [],
      prompt: book.prompt,
    });
    ids = { bookId, sessionId: session.id, runId };
    console.log('Started', arm, runId);
    const start = performance.now();
    for (;;) {
      if (signal.aborted || performance.now() - start >= (saved ? 3_600_000 : 60_000)) {
        await catalogRpc(page, 'session.stop', { id: session.id });
        break;
      }
      await delay(1500);
      const current = await bookRun(page, { title: book.title, bookId, sessionId: session.id });
      exact(current?.id === runId);
      if (current.status !== 'running') break;
    }
  } finally {
    try {
      await app?.close();
    } finally {
      mock?.server.close();
      await Promise.all([remove(copy), remove(localState)]);
    }
  }
  if (mock) exact(mock.calls() === 1 + 2 * target);
  const result = await sessionReport(root, arm, ids, target);
  await writeFile(join(root, 'summary.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log('Finished', arm, {
    verified: result.verified,
    sends: result.sends,
    stop: result.stop,
    chapters: result.catalog,
    written: result.nonempty,
  });
  return result;
}

async function fingerprint() {
  const files: string[] = [];
  for (const dir of ['dist-electron', 'dist', 'skills'])
    for (const name of await readdir(dir, { recursive: true }))
      if (/\.(?:c?js|html|md)$/.test(name)) files.push(join(dir, name));
  return digest(
    JSON.stringify([
      await buildId(),
      ...(await Promise.all(files.sort().map(async (f) => digest(await readFile(f))))),
    ]),
  );
}

async function main() {
  const args = process.argv.slice(2);
  const target: SessionTarget = args[0] === '--ten' ? 10 : 1;
  if (target === 10) args.shift();
  // A separately authorised supplemental run never replays the other arm or replaces its report.
  const only = args[0] === '--arm' ? args.splice(0, 2) : undefined;
  const arm = only?.[1];
  if (only) exact(arm === 'A' || arm === 'B');
  const order: Arm[] = arm === 'A' || arm === 'B' ? [arm] : target === 10 ? ['B', 'A'] : ['A', 'B'];
  if (args.length === 0) {
    console.log('Whole-book trial: [--ten] [--arm A|B] --offline or --live <private case JSON>', {
      target,
      order,
      maxSendsPerArm: sendLimitFor(target),
      maxMinutesPerArm: 60,
    });
    return;
  }
  const live = args[0] === '--live' && args.length === 2;
  exact(live || (args.length === 1 && args[0] === '--offline'));
  const book: Case = live
    ? JSON.parse(await readFile(args[1], 'utf8'))
    : { title: 'Test', summary: 'An isolated exercise.', prompt: 'Write the whole book.' };
  exact(
    [book.title, book.summary, book.prompt].every((v) => typeof v === 'string' && v && v === v.trim()),
  );
  const original = live ? await readFile(config, 'utf8') : undefined;
  const choices = original
    ? parseStoredProfiles(original).profiles.filter((p) => p.name === 'gemini_for_test')
    : [];
  const saved = live ? choices[0] : undefined;
  if (live)
    exact(
      choices.length === 1 && saved?.protocol === 'genai' && saved.cipher && saved.models.length === 1,
    );
  const worker = await readFile('dist-electron/electron/worker.js', 'utf8');
  exact(worker.includes('FW_E2E_CHAPTER_SESSION_TARGET'));
  const build = await fingerprint();
  const parent = resolve('data/state');
  await mkdir(parent, { recursive: true });
  const prefix = live ? 'whole-headers-live-' : 'whole-headers-offline-';
  const root = await mkdtemp(
    join(parent, prefix + (target === 10 ? 'ten-' : '') + (arm ? 'supplement-' + arm + '-' : '')),
  );
  console.log('Trial root:', root);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  const results = [];
  try {
    for (const arm of order) {
      controller.signal.throwIfAborted();
      const r = await run(join(root, arm), arm, book, controller.signal, target, saved);
      results.push(r);
      exact(
        build === (await fingerprint()) && (!original || original === (await readFile(config, 'utf8'))),
      );
      if (!r.handoffsMatch || !r.sends || r.stop === 'io' || r.stop === 'unexpected') break;
    }
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    await writeFile(
      join(root, 'report.json'),
      JSON.stringify(
        {
          mode: live ? 'live' : 'offline',
          phase: 'headers',
          supplemental: !!arm,
          target,
          order,
          maxSendsPerArm: sendLimitFor(target),
          build,
          results,
        },
        null,
        2,
      ) + '\n',
      { flag: 'wx' },
    );
  }
  if (results.length !== order.length || !results.every((r) => r.verified)) process.exitCode = 1;
}
main().catch(() => {
  console.error('Whole-book trial incomplete; inspect the isolated status before any further action.');
  process.exitCode = 1;
});
