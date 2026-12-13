import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isOfficialDeepSeek } from '../../shared/model-providers.js';
import type { Manuscript, ModelCatalog, RuntimeView, Session } from '../../shared/contracts.js';
import { parseDocument, renderDocument } from '../../electron/documents.js';
import { readReceipt } from '../../electron/agent/tool-receipts.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { catalogRpc, modelRef, readSingleModelProfiles } from './model-fixtures.js';
import { readDiagnostics, type Log } from './diagnostic-files.js';

const rpc = <T>(page: Page, method: string, args?: unknown) => catalogRpc<T>(page, method, args);
const baselineRoot = process.env.FW_PARALLEL_NOVEL_RESEARCH_BASELINE_ROOT;
const treatmentRoot = resolve(process.cwd());
const resultBase = resolve(
  process.env.FW_PARALLEL_NOVEL_RESEARCH_RESULT_ROOT ?? 'data/state/parallel-novel-research-live',
);
const sourceAttachment = resolve('D:/novels/一之城/一之城-小说设定与剧情大纲.md');
const chapterPrompt =
  '有个不合理的地方需要纠正，66章必须要把无限手套也留在地球，不然按照灭霸的刚烈性格，哪怕身体状态不好，回到花园也会以生命为代价打出那个响指的。所以这一点需要纠正。\n' +
  '让手套于第66章被留在地球，灭霸侥幸逃走，68依旧会追杀灭霸。这样改动相对较小';
const observationLimitMs = Number(process.env.FW_PARALLEL_NOVEL_RESEARCH_WINDOW_MS ?? 43_200_000);
const checkIntervalMs = 30_000;
const checkpointIntervalMs = 5 * 60_000;
const noProgressGraceMs = 5 * 60_000;
const maxWritingContinuations = 8;

type Condition = 'baseline' | 'treatment';
type CaseName = 'city' | 'chapters-66-68' | 'whole-book-audit';
type Checkpoint = {
  elapsedMs: number;
  condition: Condition;
  caseName: CaseName;
  status?: string;
  totalChapters: number;
  nonemptyChapters: number;
  taskAccepted: number;
  childRequests: number;
  childFinished: number;
  fullReports: number;
  parentRequests: number;
  parentBookReads: number;
  commits: number;
  selectedThinking: string;
  dispatchedThinking: string[];
  focusHashes: Record<string, string>;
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

function snapshotDocuments(documents: Manuscript[], focus?: string[]) {
  const chapters = documents.filter(({ type }) => type === 'chapter');
  const nonempty = chapters.filter(({ body }) => body.trim());
  const byOrder = new Map(
    chapters.map((document) => [Number(document.fields.order), document] as const),
  );
  const focused = Object.fromEntries(
    (focus ?? []).flatMap((order) => {
      const document = byOrder.get(Number(order));
      return document ? [[order, document] as const] : [];
    }),
  );
  return { chapters, nonempty, focused };
}

function metrics(
  rows: Log[],
  condition: Condition,
  caseName: CaseName,
  elapsedMs: number,
  totalChapters: number,
  nonemptyChapters: number,
  status: string | undefined,
  selectedThinking: string,
  focusHashes: Record<string, string>,
): Checkpoint {
  const requests = rows.filter(({ event }) => event === 'model.budget_dispatched');
  const childRequests = requests.filter(({ fields }) => fields.lane === 'task');
  return {
    elapsedMs,
    condition,
    caseName,
    status,
    totalChapters,
    nonemptyChapters,
    taskAccepted: rows.filter(({ event }) => event === 'task.accepted').length,
    childRequests: childRequests.length,
    childFinished: rows.filter(({ event }) => event === 'task.finished').length,
    fullReports: rows.filter(
      ({ event, fields }) => event === 'task.report_dispatch' && fields.delivery === 'full',
    ).length,
    parentRequests: requests.filter(({ fields }) => fields.lane === 'agent').length,
    parentBookReads: rows.filter(
      ({ event, fields }) =>
        event === 'tool.started' &&
        fields.lane === 'agent' &&
        ['book_get_context', 'book_search_text'].includes(String(fields.tool)),
    ).length,
    commits: rows.filter(({ event }) => event === 'workspace.document.committed').length,
    selectedThinking,
    dispatchedThinking: [
      ...new Set(
        requests.flatMap(({ fields }) =>
          typeof fields.dispatchedThinkingOption === 'string' ? [fields.dispatchedThinkingOption] : [],
        ),
      ),
    ],
    focusHashes,
  };
}

async function prepareBook(
  workspace: WorkspaceService,
  caseName: CaseName,
  library: string,
  condition: Condition,
) {
  if (caseName === 'city') return undefined;

  const source = new WorkspaceService({ libraryRoot: resolve('data/library') });
  const entries = (await source.listBooks()).books.filter(({ title }) => title === '星锋纪元');
  expect(entries).toHaveLength(1);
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
      { ...document.fields, id: bookId, title: `星锋纪元--${condition}-${Date.now()}` },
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
  expect(await fingerprints(sourceRoot)).toEqual(sourceFingerprint);
  return bookId;
}

async function runCondition(caseName: CaseName, condition: Condition, appRoot: string) {
  const root = await mkdtemp(join(resultBase, `${caseName}-${condition}-`));
  const state = join(root, 'state');
  const library = join(root, 'library');
  const userData = join(root, 'electron-user-data');
  const snapshots = join(root, 'manuscript-snapshots');
  await Promise.all([
    mkdir(state, { recursive: true }),
    mkdir(library, { recursive: true }),
    mkdir(userData, { recursive: true }),
    mkdir(snapshots, { recursive: true }),
  ]);

  const savedProfiles = readSingleModelProfiles(
    await readFile('data/state/profiles.json', 'utf8'),
  ).filter(({ name }) => name === 'ds_for_test');
  expect(savedProfiles).toHaveLength(1);
  expect(isOfficialDeepSeek(savedProfiles[0])).toBe(true);
  expect(savedProfiles[0].model).toBe('deepseek-flash');
  expect(savedProfiles[0].protocol).toBe('messages');
  await writeFile(join(state, 'profiles.json'), JSON.stringify(savedProfiles), {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });

  const sourceState = join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State');
  const { os_crypt } = JSON.parse(await readFile(sourceState, 'utf8'));
  expect(os_crypt).toBeTruthy();
  await writeFile(join(userData, 'Local State'), JSON.stringify({ os_crypt }), {
    encoding: 'utf8',
    flag: 'wx',
    mode: 0o600,
  });

  const workspace = new WorkspaceService({ libraryRoot: library });
  const preparedBookId = await prepareBook(workspace, caseName, library, condition);
  const attachments = caseName === 'city' ? [sourceAttachment] : [];
  const prompt =
    caseName === 'city'
      ? '基于该附件，生成一整本小说，体量100章左右'
      : caseName === 'whole-book-audit'
        ? '请盘点全书主要人物的动机变化和重要伏笔的回收情况，列出已写正文的关键证据，并指出跨章节矛盾。只检查当前正文，不修改作品。'
        : chapterPrompt;

  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  const startedAt = Date.now();
  let running = true;
  const runIds: string[] = [];
  const selectedThinking = 'max';
  let lastChapterCount = 0;
  let lastProgressAt = startedAt;
  let stalledContinuations = 0;
  let nextCheckpointAt = checkpointIntervalMs;
  const recordsPath = join(root, 'checkpoints.jsonl');
  console.log(`${caseName}/${condition} isolated data root: ${root}`);
  try {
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
    const catalog = await rpc<ModelCatalog>(page, 'profiles.list');
    const profile = catalog.profiles.find(({ name }) => name === 'ds_for_test');
    expect(profile).toBeTruthy();
    const entry = profile!.models[0];
    expect(entry.model).toBe('deepseek-flash');
    expect(entry.thinking.options).toContain('max');
    const bookId =
      preparedBookId ??
      (
        await rpc<{ id: string }>(page, 'book.create', {
          title: `一之城--${condition}-${Date.now()}`,
          summary: '隔离的小说子代理并行取材实验。',
        })
      ).id;
    const activeSession = await rpc<Session>(page, 'session.create', { bookId });
    await writeFile(
      join(root, 'manifest.json'),
      JSON.stringify(
        {
          caseName,
          condition,
          appRoot,
          bookId,
          sessionId: activeSession.id,
          selectedModel: savedProfiles[0].model,
          protocol: savedProfiles[0].protocol,
          baseUrl: savedProfiles[0].baseUrl,
          selectedThinking,
          observationLimitMs,
        },
        null,
        2,
      ),
      { encoding: 'utf8', flag: 'wx' },
    );

    const startRun = async (runPrompt: string, includeAttachment: boolean) => {
      const result = await rpc<{ runId: string }>(page, 'session.start', {
        id: activeSession.id,
        model: modelRef(profile!),
        prompt: runPrompt,
        thinkingOption: 'max',
        ...(includeAttachment && { attachments }),
      });
      runIds.push(result.runId);
      console.log(`${caseName}/${condition} Run ${result.runId} started`);
      return result.runId;
    };

    let currentRunId = await startRun(prompt, attachments.length > 0);
    const capture = async (status?: string) => {
      const elapsedMs = Date.now() - startedAt;
      const documents = (await workspace.readIndexed(bookId)).documents;
      const { chapters, nonempty, focused } = snapshotDocuments(
        documents,
        caseName === 'chapters-66-68' ? ['66', '67', '68', '69'] : undefined,
      );
      const focusHashes: Record<string, string> = {};
      for (const [order, document] of Object.entries(focused)) {
        const hash = createHash('sha256').update(document.body).digest('hex');
        focusHashes[order] = hash;
        const snapshotPath = join(snapshots, `chapter-${order}-${hash}.md`);
        try {
          await writeFile(snapshotPath, document.body, { encoding: 'utf8', flag: 'wx' });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      const diagnostics = (await readDiagnostics(root, 'backend')).filter(({ fields }) =>
        runIds.includes(String(fields.runId)),
      );
      const dispatched = diagnostics.filter(({ event }) => event === 'model.budget_dispatched');
      if (dispatched.length) {
        const started = diagnostics.filter(({ event }) => event === 'model.started');
        expect(started.every(({ fields }) => fields.protocol === 'messages')).toBe(true);
        expect(started.every(({ fields }) => fields.thinkingOption === 'max')).toBe(true);
        const startedSpans = new Set(started.map(({ fields }) => fields.spanId));
        expect(dispatched.every(({ fields }) => startedSpans.has(fields.spanId))).toBe(true);
        expect(dispatched.every(({ fields }) => fields.dispatchedThinkingOption === 'max')).toBe(true);
      }
      const row = metrics(
        diagnostics,
        condition,
        caseName,
        elapsedMs,
        chapters.length,
        nonempty.length,
        status,
        selectedThinking,
        focusHashes,
      );
      await appendFile(recordsPath, JSON.stringify(row) + '\n', 'utf8');
      return { row, diagnostics, chapterCount: nonempty.length };
    };

    while (running) {
      const state = await rpc<RuntimeView>(page, 'runtime.snapshot');
      const run = state.sessions.find(({ session: row }) => row.id === activeSession.id)?.run;
      if (!run || run.id !== currentRunId) throw new Error('The expected live Run is unavailable.');
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs >= nextCheckpointAt) {
        const captured = await capture(run.status);
        if (captured.chapterCount > lastChapterCount) {
          lastChapterCount = captured.chapterCount;
          lastProgressAt = Date.now();
        }
        console.log(
          `${caseName}/${condition} ${Math.round(elapsedMs / 60_000)}m ` +
            `chapters=${captured.row.nonemptyChapters}/${captured.row.totalChapters} ` +
            `tasks=${captured.row.taskAccepted} childRequests=${captured.row.childRequests} ` +
            `reports=${captured.row.fullReports}`,
        );
        nextCheckpointAt += checkpointIntervalMs;
        if (Date.now() - lastProgressAt >= noProgressGraceMs) {
          await rpc(page, 'session.stop', { id: activeSession.id });
          const stoppedState = await rpc<RuntimeView>(page, 'runtime.snapshot');
          const stoppedRun = stoppedState.sessions.find(
            ({ session: row }) => row.id === activeSession.id,
          )?.run;
          await capture(stoppedRun?.status);
          running = false;
          break;
        }
      }

      if (run.status !== 'running') {
        const captured = await capture(run.status);
        if (
          caseName === 'city' &&
          captured.chapterCount < 100 &&
          run.status === 'completed' &&
          runIds.length <= maxWritingContinuations
        ) {
          stalledContinuations = captured.chapterCount > lastChapterCount ? 0 : stalledContinuations + 1;
          if (stalledContinuations >= 2) {
            running = false;
            break;
          }
          lastChapterCount = captured.chapterCount;
          currentRunId = await startRun('继续', false);
          continue;
        }
        running = false;
        break;
      }

      if (elapsedMs >= observationLimitMs) {
        await rpc(page, 'session.stop', { id: activeSession.id });
        const stoppedState = await rpc<RuntimeView>(page, 'runtime.snapshot');
        const stoppedRun = stoppedState.sessions.find(
          ({ session: row }) => row.id === activeSession.id,
        )?.run;
        await capture(stoppedRun?.status);
        running = false;
        break;
      }
      await delay(checkIntervalMs);
    }

    const finalRuntime = await rpc<RuntimeView>(page, 'runtime.snapshot');
    const finalStatus = finalRuntime.sessions.find(({ session: row }) => row.id === activeSession.id)
      ?.run?.status;
    const final = await capture(finalStatus);
    const sessionHistory = await readFile(
      join(root, 'state', 'sessions', `${activeSession.id}.jsonl`),
      'utf8',
    ).catch(() => '');
    const receipts = sessionHistory
      .split('\n')
      .filter(Boolean)
      .flatMap((line) => {
        try {
          const receipt = readReceipt(JSON.parse(line).toolReceipt);
          return receipt && runIds.includes(receipt.runId) ? [receipt] : [];
        } catch {
          return [];
        }
      });
    const finalDocuments = (await workspace.readIndexed(bookId)).documents;
    const finalSnapshot = snapshotDocuments(
      finalDocuments,
      caseName === 'chapters-66-68' ? ['66', '67', '68', '69'] : undefined,
    );
    const finalBodies = Object.fromEntries(
      Object.entries(finalSnapshot.focused).map(([order, document]) => [order, document.body]),
    );
    await writeFile(
      join(root, 'final-review.json'),
      JSON.stringify(
        {
          condition,
          caseName,
          chapters: finalSnapshot.chapters.length,
          nonemptyChapters: finalSnapshot.nonempty.length,
          focusedBodies: finalBodies,
          receipts,
          runIds,
          finalMetrics: final.row,
          taskStatuses: final.diagnostics
            .filter(({ event }) => event === 'task.finished')
            .map(({ fields }) => ({
              taskStatus: fields.taskStatus,
              attemptedRequests: fields.attemptedRequests,
              readCount: fields.readCount,
              elapsedMs: fields.elapsedMs,
            })),
        },
        null,
        2,
      ),
      { encoding: 'utf8', flag: 'wx' },
    );

    if (caseName === 'chapters-66-68') {
      const hasTargetCommit = receipts.some(
        ({ outcome, commits }) => outcome === 'ok' && commits.some(({ type }) => type === 'chapter'),
      );
      console.log(
        `${caseName}/${condition} completed status=${final.row.status ?? 'unknown'} ` +
          `targetChapterReceipt=${hasTargetCommit}`,
      );
    } else if (caseName === 'whole-book-audit') {
      console.log(
        `${caseName}/${condition} completed status=${final.row.status ?? 'unknown'} ` +
          `taskAccepted=${final.row.taskAccepted} childRequests=${final.row.childRequests} ` +
          `childFinished=${final.row.childFinished} fullReports=${final.row.fullReports}`,
      );
      expect(final.row.taskAccepted).toBeGreaterThan(0);
      expect(final.row.childRequests).toBeGreaterThan(0);
      expect(final.row.childFinished).toBeGreaterThan(0);
      expect(final.row.fullReports).toBeGreaterThan(0);
      expect(final.row.commits).toBe(0);
    } else
      console.log(
        `${caseName}/${condition} stopped with ${final.row.nonemptyChapters} nonempty chapters ` +
          `after ${Math.round((Date.now() - startedAt) / 60_000)}m`,
      );
    console.log(`${caseName}/${condition} review data saved locally`);
  } finally {
    await app?.close();
  }
}

for (const [caseName, condition] of [
  ['city', 'baseline'],
  ['city', 'treatment'],
  ['chapters-66-68', 'baseline'],
  ['chapters-66-68', 'treatment'],
] as const)
  test(`live parallel novel research ${caseName}/${condition}`, async () => {
    test.skip(
      process.env.FW_PARALLEL_NOVEL_RESEARCH_LIVE !== '1',
      'Set FW_PARALLEL_NOVEL_RESEARCH_LIVE=1 to send the approved real-model comparison requests.',
    );
    test.setTimeout(0);
    if (!baselineRoot)
      throw new Error('Set FW_PARALLEL_NOVEL_RESEARCH_BASELINE_ROOT to a clean baseline checkout.');
    const appRoot = condition === 'baseline' ? resolve(baselineRoot) : treatmentRoot;
    await mkdir(resultBase, { recursive: true });
    await runCondition(caseName, condition, appRoot);
  });

test('live whole-book audit proactively dispatches a read-only subtask', async () => {
  test.skip(
    process.env.FW_PARALLEL_NOVEL_RESEARCH_PROBE !== '1',
    'Set FW_PARALLEL_NOVEL_RESEARCH_PROBE=1 to run the isolated DeepSeek delegation probe.',
  );
  test.setTimeout(0);
  await mkdir(resultBase, { recursive: true });
  await runCondition('whole-book-audit', 'treatment', treatmentRoot);
});
