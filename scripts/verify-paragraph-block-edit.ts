import { _electron as electron } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseStoredProfiles } from '../electron/agent/profile-records.js';
import { readReceipt } from '../electron/agent/tool-receipts.js';
import { parseDocument, renderDocument } from '../electron/documents.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { ModelCatalog, RuntimeView, Session } from '../shared/contracts.js';
import { readDiagnostics } from '../tests/e2e/diagnostic-files.js';
import { catalogRpc, modelRef } from '../tests/e2e/model-fixtures.js';

const appRoot = resolve(process.cwd());
const sourceLibrary = resolve('data/library');
const resultBase = resolve('data/state/paragraph-block-edit-live');
const windowMs = Number(process.env.FW_VERIFY_WINDOW_MS ?? 240_000);

type CaseMode = 'scoped-hint' | 'unscoped-story';

const prompts: Record<CaseMode, string> = {
  'scoped-hint':
    '有个不合理的地方需要纠正，66章必须要把无限手套也留在地球，不然按照灭霸的刚烈性格，哪怕身体状态不好，回到花园也会以生命为代价打出那个响指的。所以这一点需要纠正。\n' +
    '让手套于第66章被留在地球，灭霸侥幸逃走，68依旧会追杀灭霸。这样改动相对较小。',
  'unscoped-story':
    '请修正瓦坎达决战后无限手套随灭霸撤离的情节。无限手套要留在地球，灭霸仍侥幸逃到花园，众人之后仍去追杀他。只改与这次变化直接相关的内容，尽量保持其他剧情。',
};

async function fingerprints(directory: string, prefix = ''): Promise<[string, string][]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const result: [string, string][] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name);
    const relative = prefix + entry.name;
    if (entry.isDirectory()) result.push(...(await fingerprints(path, relative + '/')));
    else if (entry.isFile())
      result.push([
        relative,
        createHash('sha256')
          .update(await readFile(path))
          .digest('hex'),
      ]);
  }
  return result;
}

async function prepareBookCopy(library: string, label: string) {
  const source = new WorkspaceService({ libraryRoot: sourceLibrary });
  const entries = (await source.listBooks()).books.filter(({ title }) => title === '星锋纪元');
  if (entries.length !== 1) throw new Error(`Expected 1 《星锋纪元》 book, got ${entries.length}`);
  const original = entries[0];
  const sourceRoot = source.bookRoot(original.id);
  const sourceFingerprint = await fingerprints(sourceRoot);
  const bookId = randomUUID();
  const destination = join(library, bookId);
  await cp(sourceRoot, destination, { recursive: true, errorOnExist: true, force: false });
  const sourceBook = await readFile(join(destination, 'book.md'));
  const document = parseDocument({ type: 'book', id: original.id }, sourceBook);
  await writeFile(
    join(destination, 'book.md'),
    renderDocument(
      { type: 'book', id: bookId },
      { ...document.fields, id: bookId, title: `星锋纪元--${label}-${Date.now()}` },
      document.body,
    ),
    'utf8',
  );
  const memoryFile = join(destination, '.fiction-writer', 'memory.json');
  const memoryText = await readFile(memoryFile, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (memoryText) {
    const memory = JSON.parse(memoryText);
    await writeFile(memoryFile, JSON.stringify({ ...memory, bookId }), 'utf8');
  }
  return { bookId, sourceRoot, sourceFingerprint };
}

async function runCase(mode: CaseMode, profileName = 'ds_for_test', modelName = 'deepseek-flash') {
  await mkdir(resultBase, { recursive: true });
  const root = await mkdtemp(join(resultBase, `${mode}-`));
  const state = join(root, 'state');
  const library = join(root, 'library');
  const userData = join(root, 'electron-user-data');
  await Promise.all([
    mkdir(state, { recursive: true }),
    mkdir(library, { recursive: true }),
    mkdir(userData, { recursive: true }),
  ]);

  const stored = parseStoredProfiles(await readFile('data/state/profiles.json', 'utf8'));
  const sourceProfile = stored.profiles.find(({ name }) => name === profileName);
  if (!sourceProfile) throw new Error(`Profile ${profileName} not found`);
  const selectedModel = sourceProfile.models.find(({ model }) => model === modelName);
  if (!selectedModel) throw new Error(`Model ${modelName} not found`);
  const { models: _models, ...connection } = sourceProfile;
  await writeFile(
    join(state, 'profiles.json'),
    JSON.stringify([
      {
        ...connection,
        model: selectedModel.model,
        manualLimits: selectedModel.manualLimits,
        capabilities: selectedModel.capabilities,
        manualThinking: selectedModel.manualThinking,
      },
    ]),
    { encoding: 'utf8', flag: 'wx', mode: 0o600 },
  );
  const sourceState = join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State');
  const { os_crypt } = JSON.parse(await readFile(sourceState, 'utf8'));
  await writeFile(join(userData, 'Local State'), JSON.stringify({ os_crypt }), {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });

  const { bookId, sourceRoot, sourceFingerprint } = await prepareBookCopy(library, mode);
  const workspace = new WorkspaceService({ libraryRoot: library });
  const beforeDocs = (await workspace.readIndexed(bookId)).documents.filter(
    ({ type }) => type === 'chapter',
  );
  const beforeByOrder = new Map(beforeDocs.map((d) => [Number(d.fields.order), d]));

  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  const startedAt = Date.now();
  try {
    // Launch Electron with hidden window (FW_E2E_SHOW_WINDOW=0) and drive directly via window.fw IPC/RPC.
    app = await electron.launch({
      args: ['.'],
      cwd: appRoot,
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_E2E_SHOW_WINDOW: '0',
        FW_TEST_ROOT: root,
      },
    });
    const page = await app.firstWindow();
    const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.list');
    const profile = catalog.profiles.find(({ name }) => name === profileName)!;
    const thinkingOption = profile.models[0].thinking.options.includes('high')
      ? 'high'
      : (profile.models[0].thinking.options.at(-1) ?? 'default');
    const session = await catalogRpc<Session>(page, 'session.create', { bookId });
    const { runId } = await catalogRpc<{ runId: string }>(page, 'session.start', {
      id: session.id,
      model: modelRef(profile),
      prompt: prompts[mode],
      thinkingOption,
    });
    console.log(`[${mode}] started runId=${runId} thinking=${thinkingOption} root=${root}`);

    let finalStatus = 'running';
    let firstCommitAt: number | undefined;
    while (Date.now() - startedAt < windowMs) {
      const snap = await catalogRpc<RuntimeView>(page, 'runtime.snapshot', { bookId });
      const run = snap.sessions.find(({ session: s }) => s.id === session.id)?.run;
      if (!run) throw new Error('Run disappeared');
      const events = (await readDiagnostics(root, 'backend')).filter(
        ({ fields }) => fields.runId === runId,
      );
      const commits = events.filter(({ event }) => event === 'workspace.document.committed');
      if (commits.length && firstCommitAt === undefined) {
        firstCommitAt = Date.now() - startedAt;
        console.log(`[${mode}] first commit at ${(firstCommitAt / 1000).toFixed(1)}s`);
      }
      finalStatus = run.status;
      if (run.status !== 'running') break;
      await delay(2_000);
    }

    if (finalStatus === 'running') {
      await catalogRpc(page, 'session.stop', { id: session.id });
      await delay(1_000);
      finalStatus = 'cancelled';
    }
    const elapsedMs = Date.now() - startedAt;
    const events = (await readDiagnostics(root, 'backend')).filter(
      ({ fields }) => fields.runId === runId,
    );
    const rounds = events.filter(({ event }) => event === 'loop.round.started').length;
    const toolCounts: Record<string, number> = {};
    for (const { event, fields } of events) {
      if (event === 'tool.started') {
        const name = String(fields.tool);
        toolCounts[name] = (toolCounts[name] ?? 0) + 1;
      }
    }
    const sessionText = await readFile(join(root, 'state', 'sessions', `${session.id}.jsonl`), 'utf8');
    const receipts = sessionText
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        try {
          const r = readReceipt(JSON.parse(line).toolReceipt);
          return r && r.runId === runId ? [r] : [];
        } catch {
          return [];
        }
      });
    const afterDocs = (await workspace.readIndexed(bookId)).documents.filter(
      ({ type }) => type === 'chapter',
    );
    const changedOrders = afterDocs
      .filter((d) => beforeByOrder.get(Number(d.fields.order))?.revision !== d.revision)
      .map((d) => Number(d.fields.order))
      .sort((a, b) => a - b);

    const afterFingerprint = await fingerprints(sourceRoot);
    if (JSON.stringify(afterFingerprint) !== JSON.stringify(sourceFingerprint)) {
      throw new Error('CRITICAL: Production 《星锋纪元》 directory was modified!');
    }

    const summary = {
      mode,
      model: modelName,
      thinkingOption,
      status: finalStatus,
      elapsedSec: Number((elapsedMs / 1000).toFixed(1)),
      firstCommitSec: firstCommitAt !== undefined ? Number((firstCommitAt / 1000).toFixed(1)) : null,
      rounds,
      toolCounts,
      changedChapters: changedOrders,
      receiptCount: receipts.filter((r) => r.commitCount > 0).length,
      sourceUntouched: true,
    };
    await writeFile(join(root, 'verify-summary.json'), JSON.stringify(summary, null, 2), 'utf8');
    console.log(`[${mode}] RESULT:`, JSON.stringify(summary));
    return summary;
  } finally {
    await app?.close();
  }
}

const selected = (process.argv[2] as CaseMode | 'all' | undefined) ?? 'all';
const modes: CaseMode[] = selected === 'all' ? ['scoped-hint', 'unscoped-story'] : [selected];
for (const mode of modes) {
  await runCase(mode);
}
