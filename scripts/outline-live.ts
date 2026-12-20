import { _electron as electron } from '@playwright/test';
import { readFile, readdir, mkdir, mkdtemp, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseStoredProfiles } from '../electron/agent/profile-records.js';
import { ProfileStore } from '../electron/agent/profiles.js';
import { digest } from '../electron/documents.js';
import { WorkspaceService } from '../electron/workspace.js';
import { guideIds } from '../shared/writing-guides.js';
import { guideMethods, type GuideLibrary } from '../shared/guide-rpc.js';
import { resolveModelRoute } from '../shared/model-routes.js';
import { mapHarnessThinking } from '../shared/thinking-capabilities.js';
import type { ModelCatalog, RuntimeView, Session } from '../shared/contracts.js';
import { catalogRpc } from '../tests/e2e/model-fixtures.js';
import { readDiagnostics } from '../tests/e2e/diagnostic-files.js';
import {
  auditTrial,
  book,
  builtPlanningPreface,
  isolatedCatalog,
  prompt,
  requireTrial,
  TrialError,
  verifyCatalog,
  verifyGuides,
  type Check,
  type Trial,
} from './outline-trial.js';

const output = resolve('data/state/outline-live');
const profiles = resolve('data/state/profiles.json');
const json = (value: unknown) => JSON.stringify(value, null, 2);
const readChecks = async (root: string): Promise<Check[]> =>
  (await readFile(join(root, 'checks.jsonl'), 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

async function buildFingerprint() {
  const files: string[] = [];
  for (const dir of ['dist-electron', 'dist', 'skills']) {
    for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && /\.(?:js|html|md)$/.test(entry.name))
        files.push(join(entry.parentPath, entry.name));
    }
  }
  const parts = await Promise.all(
    files.sort().map(async (path) => [path, digest(await readFile(path))]),
  );
  return digest(json(parts));
}

async function audit(root: string) {
  const trial: Trial = JSON.parse(await readFile(join(root, 'trial.json'), 'utf8'));
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
  const { documents, diagnostics } = await workspace.readAll(trial.bookId);
  const history = await readFile(join(root, 'state', 'sessions', trial.sessionId + '.jsonl'), 'utf8');
  const logs = await readDiagnostics(root, 'backend');
  const result = auditTrial(documents, history, logs, await readChecks(root), trial);
  const { requests, ...summary } = result;
  const closed = await readFile(join(root, 'verified'), 'utf8').catch(() => undefined);
  const report = {
    ...summary,
    settingsVerified: closed === 'ok',
    diagnostics: diagnostics.length,
    dispatches: requests.length,
    failures: requests.filter((r) => !r.routeOk || !r.guidesOk || !r.finished || r.outcome !== 'ok'),
  };
  await writeFile(join(root, 'report.json'), json({ ...report, requests }));
  console.log(json(report));
  if (
    closed !== 'ok' ||
    diagnostics.length ||
    !result.singleRun ||
    !result.chaptersOk ||
    !result.materialsOk ||
    !result.plansOk ||
    !result.setupSent ||
    !result.payoffSent ||
    !result.dispatchOk ||
    !result.guidesOk
  )
    process.exitCode = 1;
}

async function launch(mode: 'off' | 'on' | 'preflight') {
  const enabled = mode === 'on';
  const live = mode !== 'preflight';
  const original = await readFile(profiles, 'utf8');
  const selected = isolatedCatalog(parseStoredProfiles(original));
  const build = await buildFingerprint();
  await mkdir(output, { recursive: true });
  const root = await mkdtemp(join(output, mode + '-'));
  const state = join(root, 'state');
  const userData = join(root, 'electron-user-data');
  const localState = join(userData, 'Local State');
  const isolatedProfiles = join(state, 'profiles.json');
  await Promise.all([state, userData, join(root, 'library')].map((dir) => mkdir(dir)));
  console.log('trial', basename(root));
  try {
    const { os_crypt } = JSON.parse(
      await readFile(join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State'), 'utf8'),
    );
    requireTrial(os_crypt, 'Encrypted storage unavailable');
    const options = { flag: 'wx', mode: 0o600 };
    await writeFile(localState, JSON.stringify({ os_crypt }), options);
    await writeFile(isolatedProfiles, JSON.stringify(selected), options);
    const store = new ProfileStore(state, async () => {
      throw new TrialError('Unexpected credential access');
    });
    await store.init();
    const expected = store.snapshot();
    const { active, model, thinkingOption, entry } = verifyCatalog(expected, selected);
    const mapped = mapHarnessThinking({ ...active, ...entry }, thinkingOption);
    requireTrial(
      mapped && mapped.option === thinkingOption && active.protocol !== 'genai',
      'Unable to verify selected model effort',
    );
    const suffix = { messages: '/messages', chat: '/chat/completions', responses: '/responses' }[
      active.protocol
    ];
    const endpoint = digest(resolveModelRoute(active).baseUrl + suffix);
    const outlinePreface = await builtPlanningPreface();
    await writeFile(
      join(root, 'check.json'),
      json({ live, ids: guideIds, endpoint, thinking: mapped.fields, outlinePreface }),
      options,
    );

    const app = await electron.launch({
      args: ['-r', resolve('scripts/outline-live-monitor.cjs'), '.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_E2E_SHOW_WINDOW: '0',
        FW_TEST_ROOT: root,
        FW_OUTLINE_TRIAL: '1',
        FW_TEST_DREAMS_INTERVAL_MS: '86400000',
      },
    });
    try {
      const page = await app.firstWindow();
      const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.list');
      verifyCatalog(catalog, selected);
      requireTrial(json(catalog) === json(expected), 'Built catalog changed');
      const settings = async () =>
        verifyGuides(await catalogRpc<GuideLibrary>(page, guideMethods.list), enabled);
      await catalogRpc(page, guideMethods.toggle, { enabled });
      const fingerprints = await settings();
      const readiness = await readChecks(root);
      requireTrial(
        readiness.length === 1 &&
          readiness[0].event === 'ready' &&
          readiness[0].hooked &&
          readiness[0].guideCount === guideIds.length + 2,
        'Transport monitor unavailable',
      );
      const conditions = digest(
        json({
          book,
          prompt,
          build,
          model,
          thinkingOption,
          endpoint,
          limits: entry.capabilities,
          fingerprints,
          outlinePreface,
        }),
      );
      console.log('preflight ok', { build, conditions, thinkingOption, enabled });
      if (live) {
        const { id: bookId } = await catalogRpc<{ id: string }>(page, 'book.create', book);
        const { id: sessionId } = await catalogRpc<Session>(page, 'session.create', { bookId });
        const { runId } = await catalogRpc<{ runId: string }>(page, 'session.start', {
          id: sessionId,
          model,
          thinkingOption,
          prompt,
        });
        const trial: Trial = {
          runId,
          sessionId,
          bookId,
          thinking: thinkingOption,
          enabled,
          build,
          conditions,
          fingerprints,
        };
        await writeFile(join(root, 'trial.json'), json(trial), options);
        console.log('started', runId);
        const started = Date.now();
        let next = 0;
        for (;;) {
          const status = await page.evaluate(
            async ({ bookId, sessionId, runId }) => {
              const view = await window.fw.request<RuntimeView>('runtime.snapshot', { bookId });
              const run = view.sessions.find((s) => s.session.id === sessionId)?.run;
              return run?.id === runId ? run.status : undefined;
            },
            { bookId, sessionId, runId },
          );
          requireTrial(status, 'Run unavailable');
          if (status !== 'running') break;
          if (Date.now() >= next) {
            const checks = await readChecks(root);
            const logs = await readDiagnostics(root, 'backend');
            const chapters = new Set(
              logs
                .filter(
                  (row) =>
                    row.event === 'chapter.generation.finished' &&
                    row.fields.runId === runId &&
                    row.fields.outcome === 'ok',
                )
                .map((row) => row.fields.documentRef),
            );
            console.log('progress', {
              seconds: Math.floor((Date.now() - started) / 1000),
              dispatches: checks.filter((c) => c.event === 'wire').length,
              generated: chapters.size,
            });
            next = Date.now() + 30000;
          }
          await delay(2000);
        }
      }
      requireTrial(json(await settings()) === json(fingerprints), 'Guide settings changed during trial');
      requireTrial(
        json(await catalogRpc(page, 'profiles.list')) === json(expected),
        'Trial catalog changed',
      );
    } finally {
      await app.close();
    }
    requireTrial(
      (await readFile(profiles, 'utf8')) === original,
      'Source profiles changed during trial',
    );
    requireTrial((await buildFingerprint()) === build, 'Build changed during trial');
    await writeFile(join(root, 'verified'), 'ok', options);
  } finally {
    // Do not retain even an encrypted credential after closing the isolated Electron app.
    for (const file of [isolatedProfiles, localState]) {
      await unlink(file).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err;
      });
    }
  }
  if (live) await audit(root);
}

const args = process.argv.slice(2);
try {
  if (!args.length)
    console.log('Skipped. Build first, then use --preflight or explicitly --live off / --live on.');
  else if (args.length === 1 && args[0] === '--preflight') await launch('preflight');
  else if (args.length === 2 && args[0] === '--live' && (args[1] === 'on' || args[1] === 'off'))
    await launch(args[1]);
  else if (args.length === 2 && args[0] === '--audit' && /^(?:on|off)-[a-zA-Z0-9]{6}$/.test(args[1]))
    await audit(join(output, args[1]));
  else throw new TrialError('Use --preflight, --live off, --live on or --audit <trial>.');
} catch (error) {
  console.error(
    error instanceof TrialError
      ? error.message
      : 'Trial unavailable. Check the isolated run status and local diagnostics.',
  );
  process.exitCode = 1;
}
