import { createHash } from 'node:crypto';
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { _electron as electron, chromium, type ElectronApplication, type Page } from '@playwright/test';
import {
  goalChapterCount,
  inspectNovelGoal,
  readNovelTask,
  sameChapterIds,
  validChapterIds,
  type GoalAsset,
  type NovelTaskState,
} from '../electron/agent/novel-goal.js';
import { isOfficialDeepSeek, isOfficialZhipuChat } from '../electron/agent/provider-capabilities.js';
import { parseStoredProfiles } from '../electron/agent/profile-records.js';
import { readReceipt, type ToolReceipt } from '../electron/agent/tool-receipts.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { ChatLine, ModelCatalog, ModelProfile, RunInfo, RuntimeView } from '../shared/contracts.js';
import type { DesktopBridge } from '../shared/rpc.js';

const project = fileURLToPath(new URL('../', import.meta.url));
const source = join(project, 'data');
const bookId = '543c7de8-1e40-41da-b3e9-0c0cb9725ddd';
const sessionId = '892c62ad-bdf6-4959-9e89-664c5b679861';
const authorPrompt = '继续';
const title = '星烁';
const chapterCount = 600;
const minimumPreservedChapters = 20;
const pollMs = 3_000;
const watchPollMs = 15_000;
const manifestFile = 'star-acceptance.json';
const driverLock = 'star-acceptance.lock';
const runIdPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
let driverPhase = 'arguments';

class AcceptanceError extends Error {}

type StoredProfile = ModelProfile & { cipher: string };

function readEncryptedModels(text: string): StoredProfile[] {
  return parseStoredProfiles(text).profiles.flatMap(({ models, cipher, ...connection }) =>
    cipher
      ? models.map(({ model, capabilities, manualLimits }) => ({
          ...connection,
          model,
          capabilities,
          manualLimits,
          cipher,
        }))
      : [],
  );
}
type Manifest = {
  version: 1;
  createdAt: string;
  profileId: string;
  targetIds: string[];
  originalChapters: Record<string, string>;
  requiredAssets: GoalAsset[];
  previousRuns: string[];
};
type SessionRecord = {
  session?: { id?: string; bookId?: string };
  line?: ChatLine;
  novelTask?: unknown;
  run?: RunInfo;
  toolReceipt?: unknown;
};
type DriverOwner = { pid: number; electronPid?: number };
type LogRow = {
  event: string;
  fields?: Record<string, string | number | boolean | undefined>;
};

const sessionPath = (root: string) => join(root, 'state', 'sessions', `${sessionId}.jsonl`);
const events = (value: unknown) => console.log(JSON.stringify(value));
const own = (path: string) =>
  lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });

function must(condition: unknown, message: string): asserts condition {
  if (!condition) throw new AcceptanceError(message);
}

function rows<T>(input: string): T[] {
  return input.split(/\r?\n/u).flatMap((line) => {
    if (!line) return [];
    try {
      return [JSON.parse(line) as T];
    } catch {
      return [];
    }
  });
}

async function readSession(root: string) {
  const text = await readFile(sessionPath(root), 'utf8');
  const entries = rows<SessionRecord>(text);
  must(
    entries[0]?.session?.id === sessionId && entries[0].session.bookId === bookId,
    'The journal is not the expected bound Session.',
  );
  const messages: ChatLine[] = [];
  const runs = new Map<string, RunInfo>();
  const receipts: ToolReceipt[] = [];
  let goal: NovelTaskState | undefined;
  let lastGoal: NovelTaskState | undefined;
  let lastRun: RunInfo | undefined;
  for (const entry of entries) {
    if (entry.line) messages.push(entry.line);
    if (entry.novelTask === null) goal = undefined;
    else if (entry.novelTask !== undefined) {
      const valid = readNovelTask(entry.novelTask, messages);
      if (valid) goal = lastGoal = valid;
    }
    if (entry.run) {
      runs.set(entry.run.id, entry.run);
      lastRun = entry.run;
    }
    const receipt = readReceipt(entry.toolReceipt);
    if (receipt) receipts.push(receipt);
  }
  return { text, goal, lastGoal, lastRun, runs, receipts };
}

async function noLinks(path: string) {
  const info = await lstat(path);
  must(info.isDirectory() && !info.isSymbolicLink(), 'The copied directory must be a real directory.');
  const descendants = await readdir(path, { recursive: true, withFileTypes: true });
  must(
    descendants.every((row) => row.isDirectory() || row.isFile()),
    'The copied directory contains a link or a nonregular entry.',
  );
}

async function prepare() {
  const session = await readSession(source);
  must(session.lastRun?.status !== 'running', 'The source Session still has an active Run.');
  const goal = session.goal;
  must(
    goal && goalChapterCount(goal) === chapterCount && goal.chapterIds.length === chapterCount,
    'The source Session does not have the complete registered 600-chapter goal.',
  );

  const sourceBook = join(source, 'library', bookId);
  await noLinks(sourceBook);
  const appData = process.env.APPDATA;
  must(appData, 'Windows APPDATA is required to locate the original encrypted profile.');
  const userData = join(appData, 'fiction-writer');
  const profiles = readEncryptedModels(await readFile(join(userData, 'profiles.json'), 'utf8'));
  const original = profiles.filter(
    (profile) => isOfficialZhipuChat(profile) && hasEncryptedKey(profile),
  );
  must(original.length === 1, 'Expected one encrypted original Zhipu Chat profile.');
  const [profile] = original;

  const root = await mkdtemp(join(tmpdir(), 'fw-star-'));
  await mkdir(dirname(sessionPath(root)), { recursive: true });
  await mkdir(join(root, 'electron-user-data'));
  await cp(sourceBook, join(root, 'library', bookId), {
    recursive: true,
    errorOnExist: true,
    force: false,
  });
  for (const extension of ['.drafts', '.writing-artifacts']) {
    const from = join(dirname(sessionPath(source)), sessionId + extension);
    if (!(await own(from))) continue;
    await noLinks(from);
    await cp(from, join(dirname(sessionPath(root)), sessionId + extension), {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
  }
  await writeFile(sessionPath(root), session.text, { flag: 'wx' });
  await writeFile(join(root, 'state', 'profiles.json'), JSON.stringify([profile]), {
    flag: 'wx',
    mode: 0o600,
  });
  await copyFile(join(userData, 'Local State'), join(root, 'electron-user-data', 'Local State'));

  const view = await new WorkspaceService({ libraryRoot: join(root, 'library') }).readAll(bookId);
  must(
    view.documents.find((doc) => doc.type === 'book')?.fields.title === title,
    'The copied book title does not match the requested work.',
  );
  const current = inspectNovelGoal(
    view,
    goal.chapterIds,
    goal.pendingReferences,
    goal.knownCatalog,
    goal.requiredAssets,
  );
  must(
    !current.catalogConflict && !view.diagnostics.length,
    'The copied manuscript has diagnostics or differs from the registered chapter order.',
  );
  const written = new Map(
    view.documents
      .filter((doc) => doc.type === 'chapter' && doc.body.trim())
      .map(({ id, revision }) => [id, revision]),
  );
  must(
    goal.chapterIds.slice(0, minimumPreservedChapters).every((id) => written.has(id)),
    'The initial 20 completed chapters are missing from the copied manuscript.',
  );
  const manifest: Manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    profileId: profile.id,
    targetIds: [...goal.chapterIds],
    originalChapters: Object.fromEntries(written),
    requiredAssets: goal.requiredAssets ?? [],
    previousRuns: [...session.runs.keys()],
  };
  must(
    (await readFile(sessionPath(source), 'utf8')) === session.text,
    'The source Session changed during copying. Prepare again after it settles.',
  );
  await writeFile(join(root, manifestFile), JSON.stringify(manifest), { flag: 'wx', mode: 0o600 });
  events({ event: 'prepared', root, ...(await audit(root, manifest)) });
}

async function openRoot(input: string) {
  const root = await realpath(resolve(input));
  const fromProduction = relative(await realpath(source), root);
  must(
    fromProduction === '..' || fromProduction.startsWith('..' + sep) || isAbsolute(fromProduction),
    'The acceptance root must be outside the production data directory.',
  );
  for (const entry of [
    'library',
    join('library', bookId),
    'state',
    join('state', 'sessions'),
    join('state', 'profiles.json'),
    join('state', 'sessions', `${sessionId}.jsonl`),
    'electron-user-data',
  ]) {
    const local = join(root, entry);
    must(
      !relative(local, await realpath(local)),
      'An acceptance path resolves outside its isolated location.',
    );
  }
  const manifest = JSON.parse(await readFile(join(root, manifestFile), 'utf8')) as Manifest;
  must(
    manifest.version === 1 &&
      validChapterIds(manifest.targetIds) &&
      manifest.targetIds.length === chapterCount &&
      Array.isArray(manifest.previousRuns) &&
      Array.isArray(manifest.requiredAssets) &&
      Object.keys(manifest.originalChapters).length >= minimumPreservedChapters,
    'The acceptance manifest is missing or invalid.',
  );
  return { root, manifest };
}

async function audit(root: string, manifest: Manifest) {
  const session = await readSession(root);
  const view = await new WorkspaceService({ libraryRoot: join(root, 'library') }).readIndexed(bookId);
  const chapters = new Map(
    view.documents.filter((doc) => doc.type === 'chapter').map((doc) => [doc.id, doc]),
  );
  const previous = new Set(manifest.previousRuns);
  const ownRuns = [...session.runs.values()].filter(({ id }) => !previous.has(id));
  const launch = new Set(ownRuns.map(({ id }) => id));
  const latest = ownRuns.at(-1);
  const lastGoal = session.lastGoal;
  const goalsMatch = !!lastGoal && sameChapterIds(manifest.targetIds, lastGoal.chapterIds);
  const protectedChapters = new Set(Object.keys(manifest.originalChapters));
  const protectedChanged = Object.entries(manifest.originalChapters).filter(
    ([id, revision]) => chapters.get(id)?.revision !== revision,
  );
  const allAssets = [
    ...new Map(
      [...manifest.requiredAssets, ...(lastGoal?.requiredAssets ?? [])].map((ref) => [
        `${ref.type}/${ref.id}`,
        ref,
      ]),
    ).values(),
  ];
  const goal = inspectNovelGoal(
    view,
    manifest.targetIds,
    lastGoal?.pendingReferences,
    lastGoal?.knownCatalog,
    allAssets,
  );
  const drafts = new Map<string, Set<string>>();
  const revisions = new Map<string, Set<string>>();
  const remember = (to: Map<string, Set<string>>, key: string, value: string) => {
    const found = to.get(key);
    if (found) found.add(value);
    else to.set(key, new Set([value]));
  };
  for (const receipt of session.receipts) {
    if (!launch.has(receipt.runId)) continue;
    for (const commit of receipt.commits) {
      if (commit.type !== 'chapter' || commit.operation !== 'write' || !commit.revision) continue;
      remember(revisions, commit.id, commit.revision);
      if (receipt.tool === 'book_generate_chapter')
        remember(drafts, commit.id, `${receipt.runId}/${receipt.callRef}`);
    }
  }
  const newWritten = manifest.targetIds.filter(
    (id) => !protectedChapters.has(id) && chapters.get(id)?.body.trim(),
  );
  const unverified = newWritten.filter(
    (id) => drafts.get(id)?.size !== 1 || !revisions.get(id)?.has(chapters.get(id)!.revision),
  );
  const duplicates = [...drafts.values()].filter((refs) => refs.size > 1).length;
  const latestRun = latest
    ? {
        id: latest.id,
        status: latest.status,
        taskOutcome: latest.taskOutcome,
        feedbackId: latest.errorFeedback?.id,
      }
    : undefined;
  const satisfied = goalsMatch && !protectedChanged.length && !unverified.length && !duplicates;
  return {
    total: chapterCount,
    catalog: chapters.size,
    written: goal.done,
    nextChapter: goal.firstUnwritten ? manifest.targetIds.indexOf(goal.firstUnwritten) + 1 : undefined,
    missingCatalog: goal.missingChapters.length,
    missingMaterials: goal.missingAssets.length,
    materialIssues: goal.rejectedReferences.length,
    manuscriptDiagnostics: view.diagnostics.length,
    catalogConflict: goal.catalogConflict,
    verifiedNewChapters: newWritten.length - unverified.length,
    protectedChapters: protectedChapters.size,
    protectedChanged: protectedChanged.length,
    unverifiedChapters: unverified.length,
    duplicateDrafts: duplicates,
    goalsMatch,
    runs: ownRuns.map(({ id }) => id),
    latestRun,
    complete:
      satisfied &&
      goal.complete &&
      latest?.status === 'completed' &&
      latest.taskOutcome === 'fulfilled' &&
      session.goal === undefined,
  };
}

async function diagnostics(root: string, runId: string) {
  const path = join(root, 'state', 'logs');
  const all = (await own(path)) ? await readdir(path) : [];
  const counts: Record<string, number> = {};
  let reason: LogRow['fields'] | undefined;
  let scope: LogRow['fields'] | undefined;
  let transport: LogRow['fields'] | undefined;
  const chatProfiles = new Set<string>();
  let chatQuotaExhausted = false;
  for (const name of all.filter((name) => /^backend-\d{4}-\d{2}-\d{2}\.jsonl$/u.test(name)).sort()) {
    for (const { event, fields } of rows<LogRow>(await readFile(join(path, name), 'utf8'))) {
      if (fields?.runId !== runId) continue;
      if (event === 'run.finished') reason = fields;
      if (event === 'writing.task_scope_result') scope = fields;
      if (event === 'model.finished') {
        if (fields.reason) transport = fields;
        if (
          fields.protocol === 'chat' &&
          typeof fields.profileRef === 'string' &&
          /^[a-f0-9]{16}$/u.test(fields.profileRef)
        ) {
          chatProfiles.add(fields.profileRef);
          if (
            fields.reason === 'quota_exhausted' &&
            fields.outcome === 'failed' &&
            fields.httpStatus === 429
          )
            chatQuotaExhausted = true;
        }
      }
      const key =
        event === 'workspace.document.committed'
          ? fields.docType === 'chapter' && fields.lane === 'draft'
            ? 'draft.committed'
            : undefined
          : event === 'model.output_limit_recovery' && fields.recovery === 'dispatched'
            ? 'recovery.dispatched'
            : ['loop.window.started', 'model.budget_dispatched', 'skill.applied'].includes(event)
              ? event
              : undefined;
      if (key) counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return {
    counts,
    reason: reason?.reason,
    outcome: reason?.outcome,
    chatQuotaExhausted: chatQuotaExhausted && chatProfiles.size === 1,
    scope: scope && { stage: scope.stage, decision: scope.decision },
    transport: transport && {
      reason: transport.reason,
      spanId: transport.spanId,
      lane: transport.lane,
      timeoutPhase: transport.timeoutPhase,
      stopSource: transport.stopSource,
    },
  };
}

function officialDeepSeekMessages(profile: ModelProfile) {
  return (
    profile.providerId === 'deepseek' && profile.protocol === 'messages' && isOfficialDeepSeek(profile)
  );
}

function hasEncryptedKey(profile: StoredProfile) {
  return typeof profile.cipher === 'string' && profile.cipher.length > 0;
}

async function readCopiedProfiles(root: string, manifest: Manifest) {
  const path = join(root, 'state', 'profiles.json');
  const contents = await readFile(path, 'utf8');
  const [original, fallback, ...otherProfiles] = readEncryptedModels(contents);
  must(
    original?.id === manifest.profileId &&
      original.providerId === 'zhipu' &&
      original.protocol === 'chat' &&
      hasEncryptedKey(original),
    'The original encrypted profile is unavailable.',
  );
  must(
    !otherProfiles.length &&
      (fallback === undefined ||
        (fallback?.id &&
          fallback.id !== original.id &&
          officialDeepSeekMessages(fallback) &&
          hasEncryptedKey(fallback))),
    'The copied provider profiles do not match the expected configurations.',
  );
  return { path, contents, original, fallback };
}

async function savedDeepSeekProfile() {
  const appData = process.env.APPDATA;
  must(appData, 'Windows APPDATA is required to locate the saved DeepSeek profile.');
  const profiles = readEncryptedModels(
    await readFile(join(appData, 'fiction-writer', 'profiles.json'), 'utf8'),
  );
  const matching = profiles.filter(
    (profile) => officialDeepSeekMessages(profile) && hasEncryptedKey(profile),
  );
  must(matching.length === 1, 'Expected one saved encrypted official DeepSeek Messages profile.');
  return matching[0];
}

async function replaceProfiles(path: string, contents: string) {
  const temporary = path + '.' + process.pid + '.tmp';
  await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
  try {
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function bridge<T>(page: Page, method: string, args?: unknown) {
  return page.evaluate(
    ({ method, args }) => {
      const { fw } = globalThis as unknown as { fw: DesktopBridge };
      return fw.request(method, args);
    },
    { method, args },
  ) as Promise<T>;
}

async function readLiveRun(page: Page) {
  return page.evaluate((id) => {
    const { fw } = globalThis as unknown as { fw: DesktopBridge };
    return fw.request<RuntimeView>('runtime.snapshot').then(({ sessions }) => {
      const session = sessions.find(({ session }) => session.id === id);
      const run = session?.run;
      return {
        bookId: session?.session.bookId,
        cwd: session?.session.cwd,
        run: run && {
          id: run.id,
          status: run.status,
          taskOutcome: run.taskOutcome,
          written: run.progress?.whole?.chapters?.done ?? run.progress?.done,
        },
      };
    });
  }, sessionId);
}

function alive(pid: number | undefined) {
  if (!Number.isSafeInteger(pid) || !pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function acquire(root: string) {
  const path = join(root, driverLock);
  const owner: DriverOwner = { pid: process.pid };
  const create = () => writeFile(path, JSON.stringify(owner), { flag: 'wx' });
  try {
    await create();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const guardPath = path + '.reclaim';
    const guard = await open(guardPath, 'wx');
    try {
      const old = JSON.parse(await readFile(path, 'utf8')) as DriverOwner;
      must(
        !alive(old.pid) && !alive(old.electronPid),
        'A driver or Electron process still owns this workspace.',
      );
      await rm(path);
      await create();
    } finally {
      await guard.close();
      await rm(guardPath);
    }
  }
  return { path, owner };
}

async function hasLiveDriver(root: string) {
  const path = join(root, driverLock);
  const file = await own(path);
  if (!file) return false;
  must(file.isFile(), 'The acceptance driver lock is invalid.');
  const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (text === undefined) return false;
  const owner = JSON.parse(text) as DriverOwner;
  return alive(owner.pid) || alive(owner.electronPid);
}

async function stopRun(root: string, manifest: Manifest, expectedRunId?: string) {
  driverPhase = 'verify_stop_owner';
  const lock = join(root, driverLock);
  const lockFile = await own(lock);
  must(lockFile?.isFile(), 'This copy has no active acceptance driver lock.');
  const lockContents = await readFile(lock, 'utf8');
  const owner = JSON.parse(lockContents) as DriverOwner;
  must(
    alive(owner.pid) && alive(owner.electronPid),
    'The recorded driver or Electron process has exited.',
  );
  const { lastRun } = await readSession(root);
  must(
    lastRun?.status === 'running' && !manifest.previousRuns.includes(lastRun.id),
    'This copy has no active acceptance Run.',
  );
  must(!expectedRunId || lastRun.id === expectedRunId, 'The active Run differs from the requested Run.');

  const portFile = join(root, 'electron-user-data', 'DevToolsActivePort');
  must((await own(portFile))?.isFile(), 'The isolated Electron debug endpoint is unavailable.');
  const [portText, endpoint] = (await readFile(portFile, 'utf8')).trim().split(/\r?\n/u);
  const port = Number(portText);
  must(
    /^\d{1,5}$/u.test(portText) &&
      port > 0 &&
      port <= 65535 &&
      endpoint?.startsWith('/devtools/browser/') &&
      runIdPattern.test(endpoint.slice('/devtools/browser/'.length)),
    'The isolated Electron debug endpoint is invalid.',
  );

  driverPhase = 'connect_stop_target';
  const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${port}${endpoint}`, {
    noDefaults: true,
    timeout: 5_000,
  });
  try {
    const [page, ...otherPages] = browser.contexts().flatMap((context) => context.pages());
    must(page && !otherPages.length, 'The isolated Electron process does not expose one app window.');
    const live = await readLiveRun(page);
    must(
      live.bookId === bookId &&
        live.cwd &&
        !relative(join(root, 'library', bookId), live.cwd) &&
        live.run?.id === lastRun.id &&
        live.run.status === 'running' &&
        (await readFile(lock, 'utf8')) === lockContents,
      'The app no longer reports the same active Run in this isolated Session.',
    );
    driverPhase = 'request_stop';
    await bridge(page, 'session.stop', { id: sessionId }).catch(async (error: unknown) => {
      // The driver may close its app as soon as the Run settles.
      const settled = (await readSession(root)).runs.get(lastRun.id);
      if (!settled || settled.status === 'running') throw error;
    });
  } finally {
    await browser.close();
  }
  driverPhase = 'verify_stop';
  const settled = (await readSession(root)).runs.get(lastRun.id);
  must(
    settled && settled.status !== 'running',
    'The stop request has no persisted terminal Run status.',
  );
  events({ event: 'stop.settled', root, runId: settled.id, status: settled.status });
}

async function run(
  root: string,
  manifest: Manifest,
  {
    resume,
    preflight,
    deepseek,
    fallbackFrom,
  }: { resume?: boolean; preflight?: boolean; deepseek?: boolean; fallbackFrom?: string },
) {
  driverPhase = 'claim_workspace';
  const { path, owner } = await acquire(root);
  const stage = path + '.' + process.pid;
  let app: ElectronApplication | undefined;
  let page: Page | undefined;
  let runId: string | undefined;
  let restoreProfiles: (() => Promise<void>) | undefined;
  const stop = new AbortController();
  const onStop = () => stop.abort();
  process.once('SIGINT', onStop);
  process.once('SIGTERM', onStop);
  try {
    driverPhase = 'verify_manuscript';
    const before = await audit(root, manifest);
    if (fallbackFrom) {
      must(
        before.latestRun?.id === fallbackFrom && before.latestRun.status !== 'running',
        'The watched Run changed before the provider handoff could start.',
      );
    }
    if (!preflight) {
      must(
        resume ? before.runs.length > 0 : before.runs.length === 0,
        resume
          ? 'This copy has no acceptance Run to resume.'
          : 'Use --resume to continue this existing copy.',
      );
      must(!before.complete, 'The copied goal is already complete.');
    }
    must(
      before.goalsMatch &&
        !before.protectedChanged &&
        !before.unverifiedChapters &&
        !before.duplicateDrafts &&
        !before.catalogConflict &&
        !before.manuscriptDiagnostics,
      'Copied progress failed verification. Inspect status before resuming.',
    );
    await noLinks(join(root, 'library', bookId));
    driverPhase = 'read_profile';
    const {
      path: profilePath,
      contents: previousProfiles,
      original,
      fallback: savedFallback,
    } = await readCopiedProfiles(root, manifest);
    must(
      !fallbackFrom || !savedFallback,
      'Another operation already enabled DeepSeek for this acceptance copy.',
    );
    let fallback = savedFallback;
    if (deepseek && !fallback) {
      driverPhase = 'verify_deepseek_eligibility';
      const latest = before.latestRun;
      must(
        latest && latest.status !== 'running' && (await diagnostics(root, latest.id)).chatQuotaExhausted,
        'DeepSeek requires a settled acceptance Run with verified Zhipu quota_exhausted.',
      );
      driverPhase = 'copy_deepseek_profile';
      fallback = await savedDeepSeekProfile();
      must(fallback.id && fallback.id !== original.id, 'The saved DeepSeek profile ID is invalid.');
      await replaceProfiles(profilePath, JSON.stringify([original, fallback]));
      restoreProfiles = () => replaceProfiles(profilePath, previousProfiles);
    }
    const profile = fallback ?? original;
    const provider = fallback ? 'deepseek/messages' : 'zhipu/chat';
    driverPhase = 'verify_build';
    const built = await Promise.all(
      ['main.js', 'agent/loop.js', 'agent/provider.js', 'agent/task-scope.js'].map((file) =>
        readFile(join(project, 'dist-electron', 'electron', file)),
      ),
    );
    const digest = createHash('sha256');
    for (const file of built) digest.update(file);
    events({
      event: 'ready',
      root,
      provider,
      build: digest.digest('hex').slice(0, 16),
      startChapter: before.nextChapter,
    });

    driverPhase = 'launch_electron';
    app = await electron.launch({
      args: ['.'],
      cwd: project,
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_TEST_ROOT: root,
        FW_E2E_SHOW_WINDOW: '0',
        FW_E2E_FAIL_LOAD: '0',
        FW_TEST_DISABLE_DELEGATION: '0',
      },
    });
    driverPhase = 'claim_electron';
    owner.electronPid = app.process().pid;
    await writeFile(stage, JSON.stringify(owner), { flag: 'wx' });
    await rename(stage, path);
    driverPhase = 'first_window';
    page = await app.firstWindow();
    driverPhase = 'decrypt_profile';
    const decryptable = await app.evaluate(async ({ safeStorage }, cipher) => {
      try {
        return Boolean((await safeStorage.decryptStringAsync(Buffer.from(cipher, 'base64'))).result);
      } catch {
        return false;
      }
    }, profile.cipher);
    must(decryptable, 'The isolated Electron process could not decrypt the selected profile.');
    driverPhase = 'verify_session';
    await page.waitForFunction(() => 'fw' in globalThis);
    const live = await readLiveRun(page);
    must(
      live.bookId === bookId &&
        live.cwd &&
        !relative(join(root, 'library', bookId), live.cwd) &&
        live.run?.status !== 'running',
      'The running app did not load the isolated Session.',
    );
    driverPhase = 'verify_profile';
    const available = await bridge<ModelCatalog>(page, 'profiles.list');
    const connection = available.profiles.find((item) => item.id === profile.id);
    const row = connection?.models.find((item) => item.model === profile.model);
    must(
      connection &&
        row &&
        connection.providerId === profile.providerId &&
        connection.protocol === profile.protocol &&
        connection.baseUrl === profile.baseUrl,
      'The isolated app does not expose the selected provider profile.',
    );
    if (preflight) {
      events({ event: 'preflight.passed', root, provider, decrypted: true, sessionIsolated: true });
      return;
    }
    driverPhase = 'start_session';
    stop.signal.throwIfAborted();
    if (available.activeProfileId !== profile.id)
      await bridge(page, 'profiles.activate', { id: profile.id });
    restoreProfiles = undefined;
    ({ runId } = await bridge<{ runId: string }>(page, 'session.start', {
      id: sessionId,
      model: { profileId: profile.id, modelEntryId: row.id },
      prompt: authorPrompt,
    }));
    events({ event: 'started', root, runId, provider });
    driverPhase = 'monitor_run';
    let lastProgress: number | undefined;
    for (;;) {
      const { run: current } = await readLiveRun(page);
      must(current?.id === runId, 'The app no longer reports this acceptance Run.');
      if (current.status !== 'running') break;
      if (current.written !== undefined && current.written !== lastProgress) {
        lastProgress = current.written;
        events({ event: 'progress', runId, written: lastProgress });
      }
      if (stop.signal.aborted) {
        await bridge(page, 'session.stop', { id: sessionId });
        break;
      }
      await delay(pollMs, undefined, { signal: stop.signal }).catch((error: unknown) => {
        if (!stop.signal.aborted) throw error;
      });
    }
    driverPhase = 'close_application';
    await app.close();
    app = undefined;
    driverPhase = 'verify_run';
    const result = await audit(root, manifest);
    events({
      event: result.complete ? 'completed' : 'paused',
      root,
      runId,
      provider,
      ...result,
      diagnostic: await diagnostics(root, runId),
    });
    if (!result.complete) process.exitCode = 2;
  } finally {
    process.removeListener('SIGINT', onStop);
    process.removeListener('SIGTERM', onStop);
    await app?.close().catch(() => undefined);
    if (!alive(owner.electronPid)) {
      try {
        await restoreProfiles?.();
      } finally {
        await rm(path, { force: true });
        await rm(stage, { force: true });
      }
    }
  }
}

async function watch(root: string, manifest: Manifest) {
  driverPhase = 'watch_run';
  const { lastRun } = await readSession(root);
  must(
    lastRun && !manifest.previousRuns.includes(lastRun.id),
    'This copy has no acceptance Run to watch.',
  );
  const runId = lastRun.id;
  const { fallback } = await readCopiedProfiles(root, manifest);
  const provider = fallback ? 'deepseek/messages' : 'zhipu/chat';
  events({ event: 'watch.started', root, runId, provider });

  // The driver closes Electron and flushes its diagnostics before releasing its lock.
  while (await hasLiveDriver(root)) {
    must((await readSession(root)).lastRun?.id === runId, 'Another Run replaced the watched Run.');
    await delay(watchPollMs);
  }
  driverPhase = 'verify_watched_run';
  const progress = await audit(root, manifest);
  must(progress.latestRun?.id === runId, 'Another Run replaced the watched Run.');
  must(
    progress.latestRun.status !== 'running',
    'The driver exited without a persisted terminal status for the watched Run.',
  );
  const diagnostic = await diagnostics(root, runId);
  const deepseekFallback = !progress.complete && !fallback && diagnostic.chatQuotaExhausted;
  events({ event: 'watch.settled', root, runId, provider, ...progress, diagnostic, deepseekFallback });
  if (deepseekFallback) await run(root, manifest, { resume: true, deepseek: true, fallbackFrom: runId });
  else if (!progress.complete) process.exitCode = 2;
}

function driverFailure(error: unknown) {
  if (!(error instanceof Error)) return { errorClass: 'unknown' };
  const code = (error as NodeJS.ErrnoException).code;
  const errorClass = /^[A-Za-z]{1,40}$/u.test(error.name) ? error.name : 'Error';
  const launch =
    driverPhase === 'launch_electron' &&
    (/Cannot find.*Electron|Electron failed to install/iu.test(error.message)
      ? 'executable_unavailable'
      : /spawn.*ENOENT|Executable doesn't exist/iu.test(error.message)
        ? 'spawn_missing'
        : /Process failed|process has exited|process did exit|Unable to find Electron app/iu.test(
              error.message,
            )
          ? 'process_exited'
          : undefined);
  return {
    errorClass,
    errorCode: typeof code === 'string' && /^[A-Z0-9_]{1,40}$/u.test(code) ? code : undefined,
    startupFailure: typeof launch === 'string' ? launch : undefined,
  };
}

try {
  const [mode, path, flag, followup, ...extra] = process.argv.slice(2);
  const resume = mode === 'run' && flag === '--resume';
  const deepseek = resume ? followup === '--deepseek' : mode === 'preflight' && flag === '--deepseek';
  if (mode === 'prepare' && !path) {
    driverPhase = 'prepare_copy';
    await prepare();
  } else if (
    (mode === 'status' ||
      mode === 'run' ||
      mode === 'preflight' ||
      mode === 'stop' ||
      mode === 'watch') &&
    path &&
    !extra.length &&
    ((!flag && !followup) ||
      (resume && (!followup || deepseek)) ||
      (!followup && (deepseek || (mode === 'stop' && flag && runIdPattern.test(flag)))))
  ) {
    driverPhase = 'read_manifest';
    const { root, manifest } = await openRoot(path);
    if (mode === 'stop') await stopRun(root, manifest, flag?.toLowerCase());
    else if (mode === 'watch') await watch(root, manifest);
    else if (mode !== 'status')
      await run(root, manifest, { resume, preflight: mode === 'preflight', deepseek });
    else {
      driverPhase = 'inspect_state';
      const progress = await audit(root, manifest);
      const runId = progress.latestRun?.id;
      events({
        event: 'status',
        root,
        ...progress,
        diagnostic: runId && (await diagnostics(root, runId)),
      });
    }
  } else
    throw new AcceptanceError(
      'Usage: star-acceptance.ts prepare | status ROOT | watch ROOT | preflight ROOT [--deepseek] | run ROOT [--resume [--deepseek]] | stop ROOT [RUN_ID]',
    );
} catch (error) {
  events({
    event: 'driver.failed',
    phase: driverPhase,
    reason: error instanceof AcceptanceError ? error.message : 'driver_error',
    ...driverFailure(error),
  });
  process.exitCode = 1;
}
