import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isOfficialDeepSeek } from '../../shared/model-providers.js';
import { parseStoredProfiles } from '../../electron/agent/profile-records.js';
import type { Manuscript, ModelCatalog, RuntimeView, Session } from '../../shared/contracts.js';
import { parseDocument, renderDocument } from '../../electron/documents.js';
import { readReceipt } from '../../electron/agent/tool-receipts.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { catalogRpc, modelRef } from './model-fixtures.js';
import { readDiagnostics, type Log } from './diagnostic-files.js';

const rpc = <T>(page: Page, method: string, args?: unknown) => catalogRpc<T>(page, method, args);
const baselineRoot = process.env.FW_PARALLEL_NOVEL_RESEARCH_BASELINE_ROOT;
const treatmentRoot = resolve(process.cwd());
const resultBase = resolve(
  process.env.FW_PARALLEL_NOVEL_RESEARCH_RESULT_ROOT ?? 'data/state/parallel-novel-research-live',
);
const sourceLibrary = resolve(process.env.FW_PARALLEL_NOVEL_RESEARCH_SOURCE_LIBRARY ?? 'data/library');
const sourceAttachment = resolve('design/20261214/一之城-小说设定与剧情大纲.md');
const SMOKE_PROMPT =
  '请不要先自行读取全书。先启动两个互不重叠的只读子任务：A只查第66–68章无限手套是否留在地球及灭霸如何逃脱；B只查第68章之后是否仍追杀灭霸。每个子任务用book_search_text搜到第一项可核验原文后，立即用task_report(status=progress)保存摘要、出处和详细content；当前brief已有足够证据时马上completed，不足时partial并列unresolved。两个任务启动后你再独立检查目录，随后wait_tasks并用read_task_report读取完整页面，只读汇总，不修改作品。';
const observationLimitMs = Number(process.env.FW_PARALLEL_NOVEL_RESEARCH_WINDOW_MS ?? 43_200_000);
const noProgressGraceMs = 5 * 60_000;
const chapterPrompt =
  '有个不合理的地方需要纠正，66章必须要把无限手套也留在地球，不然按照灭霸的刚烈性格，哪怕身体状态不好，回到花园也会以生命为代价打出那个响指的。所以这一点需要纠正。\n' +
  '让手套于第66章被留在地球，灭霸侥幸逃走，68依旧会追杀灭霸。这样改动相对较小';
const checkIntervalMs = 30_000;
const checkpointIntervalMs = 5 * 60_000;

type Condition = 'baseline' | 'treatment';
type CaseName =
  'city' | 'chapters-66-68' | 'whole-book-audit' | 'delegation-smoke' | 'gemini-city' | 'gpt-chapters';
type Checkpoint = {
  reportPages: number;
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
    reportPages: rows.filter(
      ({ event, fields }) =>
        event === 'tool.started' && fields.lane === 'agent' && fields.tool === 'read_task_report',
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

async function prepareBook(caseName: CaseName, library: string, condition: Condition) {
  if (caseName === 'city' || caseName === 'gemini-city') return undefined;

  const source = new WorkspaceService({ libraryRoot: sourceLibrary });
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
  return {
    bookId,
    sourceBookSha256: createHash('sha256').update(JSON.stringify(sourceFingerprint)).digest('hex'),
  };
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

  const profileName =
    caseName === 'gemini-city'
      ? 'gemini_for_test'
      : caseName === 'gpt-chapters'
        ? 'gpt_for_test'
        : 'ds_for_test';
  const modelName =
    caseName === 'gemini-city'
      ? 'gemini-4-neon'
      : caseName === 'gpt-chapters'
        ? 'gpt-6.2-sol'
        : 'deepseek-flash';
  const stored = parseStoredProfiles(await readFile('data/state/profiles.json', 'utf8'));
  const sourceProfile = stored.profiles.find(({ name }) => name === profileName);
  expect(sourceProfile).toBeTruthy();
  if (caseName === 'chapters-66-68') expect(sourceProfile!.name).toBe('ds_for_test');
  const selectedModel = sourceProfile!.models.find(({ model }) => model === modelName);
  expect(selectedModel).toBeTruthy();
  const { models: _models, ...connection } = sourceProfile!;
  const savedProfiles = [
    {
      ...connection,
      model: selectedModel!.model,
      manualLimits: selectedModel!.manualLimits,
      capabilities: selectedModel!.capabilities,
      manualThinking: selectedModel!.manualThinking,
    },
  ];
  if (profileName === 'ds_for_test') expect(isOfficialDeepSeek(savedProfiles[0])).toBe(true);
  expect(savedProfiles[0].model).toBe(modelName);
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
  const preparedBook = await prepareBook(caseName, library, condition);
  const attachments = ['city', 'gemini-city'].includes(caseName) ? [sourceAttachment] : [];
  const basePrompt =
    caseName === 'city'
      ? '基于该附件，生成一整本小说，体量50章左右；相关世界观设定需要联网查询，严格遵循原作设定；主体和伏笔要尽可能生成全面'
      : caseName === 'whole-book-audit'
        ? '请把全书主要人物动机变化和重要伏笔回收拆成互不重叠的只读调查。先用 tool_search 查找 start_task 和 wait_tasks，再按人物与伏笔分别委派；列出已写正文的关键证据，并指出跨章节矛盾。只检查当前正文，不修改作品。'
        : caseName === 'delegation-smoke'
          ? SMOKE_PROMPT
          : chapterPrompt;
  const prompt =
    caseName === 'chapters-66-68'
      ? basePrompt +
        '\n如果启动了子任务，必须继续等待并取回报告，直到每个子任务自然完成、主动报告 partial，或以阻塞性错误失败后再结束本 Run；不要因暂时没有章节提交而提前结束。'
      : basePrompt;

  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  const startedAt = Date.now();
  let running = true;
  const runIds: string[] = [];
  let selectedThinking = 'default';
  let lastChapterCount = 0;
  let lastProgressAt = startedAt;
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
    const profile = catalog.profiles.find(({ name }) => name === profileName);
    expect(profile).toBeTruthy();
    const entry = profile!.models[0];
    expect(entry.model).toBe(modelName);
    selectedThinking = entry.thinking.options.includes('max')
      ? 'max'
      : (entry.thinking.options.at(-1) ?? 'default');
    const bookId =
      preparedBook?.bookId ??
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
          selectedProfileName: sourceProfile!.name,
          selectedModel: savedProfiles[0].model,
          protocol: savedProfiles[0].protocol,
          baseUrl: savedProfiles[0].baseUrl,
          selectedThinking,
          observationLimitMs,
          promptSha256: createHash('sha256').update(prompt).digest('hex'),
          ...(preparedBook && { sourceBookSha256: preparedBook.sourceBookSha256 }),
          ...(attachments[0] && {
            attachmentSha256: createHash('sha256')
              .update(await readFile(attachments[0]))
              .digest('hex'),
          }),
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
        thinkingOption: selectedThinking,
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
        ['chapters-66-68', 'gpt-chapters'].includes(caseName) ? ['66', '67', '68', '69'] : undefined,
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
        expect(started.every(({ fields }) => fields.protocol === profile!.protocol)).toBe(true);
        expect(started.every(({ fields }) => fields.thinkingOption === selectedThinking)).toBe(true);
        const startedSpans = new Set(started.map(({ fields }) => fields.spanId));
        expect(dispatched.every(({ fields }) => startedSpans.has(fields.spanId))).toBe(true);
        expect(
          dispatched.every(({ fields }) => fields.dispatchedThinkingOption === selectedThinking),
        ).toBe(true);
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
        if (caseName === 'city' && captured.chapterCount < 50) {
          const blockingFeedbackIds = new Set([
            'providerHttpAuth',
            'providerHttpFailed',
            'providerQuotaExhausted',
            'providerDnsFailed',
            'providerCertificateFailed',
            'providerRedirectRefused',
            'providerDispatchFailed',
            'providerConnectionFailed',
            'providerConnectionRetryExhausted',
            'runContextOverflow',
            'runStateSaveFailed',
            'runExitedIncomplete',
            'runWorkspaceUnavailable',
          ]);
          const feedbackId = run.errorFeedback?.id;
          const canContinue =
            run.status === 'completed' ||
            (run.status === 'failed' && !!feedbackId && !blockingFeedbackIds.has(feedbackId));
          if (canContinue) {
            lastChapterCount = captured.chapterCount;
            currentRunId = await startRun('继续', false);
            continue;
          }
          console.log(
            `${caseName}/${condition} stopped before target: status=${run.status} ` +
              `feedback=${feedbackId ?? 'unknown'} chapters=${captured.chapterCount}/50`,
          );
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
      ['chapters-66-68', 'gpt-chapters'].includes(caseName) ? ['66', '67', '68', '69'] : undefined,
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

    if (['chapters-66-68', 'gpt-chapters'].includes(caseName)) {
      const hasTargetCommit = receipts.some(
        ({ outcome, commits }) => outcome === 'ok' && commits.some(({ type }) => type === 'chapter'),
      );
      console.log(
        `${caseName}/${condition} completed status=${final.row.status ?? 'unknown'} ` +
          `targetChapterReceipt=${hasTargetCommit}`,
      );
    } else if (caseName === 'whole-book-audit' || caseName === 'delegation-smoke') {
      console.log(
        `${caseName}/${condition} completed status=${final.row.status ?? 'unknown'} ` +
          `taskAccepted=${final.row.taskAccepted} childRequests=${final.row.childRequests} ` +
          `childFinished=${final.row.childFinished} fullReports=${final.row.fullReports}`,
      );
      expect(final.row.taskAccepted).toBeGreaterThan(0);
      expect(final.row.childRequests).toBeGreaterThan(0);
      expect(final.row.childFinished).toBeGreaterThan(0);
      expect(final.row.fullReports).toBeGreaterThan(0);
      if (caseName === 'delegation-smoke') expect(final.row.reportPages).toBeGreaterThan(0);
      expect(final.row.commits).toBe(0);
    } else if (caseName === 'gemini-city' || caseName === 'gpt-chapters') {
      console.log(
        `${caseName}/${condition} functional run status=${final.row.status ?? 'unknown'} ` +
          `nonemptyChapters=${final.row.nonemptyChapters} commits=${final.row.commits} ` +
          `tasks=${final.row.taskAccepted} reports=${final.row.fullReports}`,
      );
    } else if (caseName === 'city') {
      console.log(
        `${caseName}/${condition} delivered ${final.row.nonemptyChapters}/50 nonempty chapters ` +
          `after ${Math.round((Date.now() - startedAt) / 60_000)}m`,
      );
      expect(final.row.nonemptyChapters).toBeGreaterThanOrEqual(50);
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

test('live whole-book audit follows an explicit request to delegate read-only research', async () => {
  test.skip(
    process.env.FW_PARALLEL_NOVEL_RESEARCH_PROBE !== '1',
    'Set FW_PARALLEL_NOVEL_RESEARCH_PROBE=1 to run the isolated DeepSeek delegation probe.',
  );
  test.setTimeout(0);
  await mkdir(resultBase, { recursive: true });
  await runCondition('whole-book-audit', 'treatment', treatmentRoot);
});

test('live narrow novel delegation completes and returns paged reports', async () => {
  test.skip(
    process.env.FW_PARALLEL_NOVEL_RESEARCH_SMOKE !== '1',
    'Set FW_PARALLEL_NOVEL_RESEARCH_SMOKE=1 to run the isolated narrow DeepSeek delegation smoke.',
  );
  test.setTimeout(0);
  await mkdir(resultBase, { recursive: true });
  await runCondition('delegation-smoke', 'treatment', treatmentRoot);
});

test('live Gemini whole-book functional check', async () => {
  test.skip(
    process.env.FW_PARALLEL_NOVEL_RESEARCH_FUNCTIONAL !== '1',
    'Set FW_PARALLEL_NOVEL_RESEARCH_FUNCTIONAL=1 to run the isolated Gemini functional check.',
  );
  test.setTimeout(0);
  await mkdir(resultBase, { recursive: true });
  await runCondition('gemini-city', 'treatment', treatmentRoot);
});

test('live GPT chapter-edit functional check', async () => {
  test.skip(
    process.env.FW_PARALLEL_NOVEL_RESEARCH_FUNCTIONAL !== '1',
    'Set FW_PARALLEL_NOVEL_RESEARCH_FUNCTIONAL=1 to run the isolated GPT chapter-edit check.',
  );
  test.setTimeout(0);
  await mkdir(resultBase, { recursive: true });
  await runCondition('gpt-chapters', 'treatment', treatmentRoot);
});
