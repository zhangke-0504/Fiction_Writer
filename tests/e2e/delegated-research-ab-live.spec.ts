import { _electron as electron, expect, test } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { indexOutline } from '../../electron/agent/outline-index.js';
import { parseStoredProfiles } from '../../electron/agent/profile-records.js';
import { storyVisibility } from '../../electron/agent/story-visibility.js';
import { webSourceFingerprint } from '../../electron/agent/web-research.js';
import { readArchiveMarkdown, renderDocument } from '../../electron/documents.js';
import { WorkspaceService } from '../../electron/workspace.js';
import type { Manuscript, ModelCatalog, RuntimeView, Session } from '../../shared/contracts.js';
import { isOfficialDeepSeek } from '../../shared/model-providers.js';
import { readDiagnostics, type Log } from './diagnostic-files.js';
import {
  finalFindingCredits,
  planningCredits,
  reviewedContributions,
  prepareFindingBuild,
  readFindingProbe,
  type FindingProbeRow,
} from './delegated-finding-build.js';
import { materialPlans, reviewMaterials, compareMaterials } from './planning-materials.js';
import { planningEvidenceObservations } from './planning-evidence-observations.js';
import { catalogRpc, modelRef } from './model-fixtures.js';

const baselineCommit = 'fc606fe0ef50e9ce2dfe2c1d9f4d4645ce599dec';
const profileName = 'ds_for_test';
const modelName = 'deepseek-flash';
const sourceAttachment = 'E:/novel/沈衡角色设定.md';
const prompts = {
  outline: '根据附件内容，搜索漫威官方权威设定，生成小说的大纲、主体、伏笔。大纲体量要求200章左右',
  edit: '有个不合理的地方需要纠正，66章必须要把无限手套也留在地球，不然按照灭霸的刚烈性格，哪怕身体状态不好，回到花园也会以生命为代价打出那个响指的。所以这一点需要纠正。 让手套于第66章被留在地球，灭霸侥幸逃走，68依旧会追杀灭霸。这样改动相对较小',
};
const materialsPrompt =
  prompts.outline + '。只生成大纲、主体和伏笔，逐章计划写在大纲中，不生成章节目录和章节正文。';
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const store = (path: string, value: unknown) =>
  writeFile(path, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });

async function fingerprint(root: string, folder = ''): Promise<[string, string][]> {
  const paths = (await readdir(join(root, folder), { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const files: [string, string][] = [];
  for (const item of paths) {
    const relative = join(folder, item.name);
    if (item.isDirectory()) files.push(...(await fingerprint(root, relative)));
    else if (item.isFile()) files.push([relative, sha(await readFile(join(root, relative)))]);
  }
  return files;
}

function observations(rows: Log[]) {
  const at = (row: Log) => Date.parse((row as Log & { time: string }).time);
  const by = (event: string) => rows.filter((row) => row.event === event);
  const start = by('run.started')[0];
  const relative = (row?: Log) => (row && start ? at(row) - at(start) : null);
  const dispatch = by('model.budget_dispatched');
  const finish = by('model.finished');
  const parent = dispatch.filter(({ fields }) => fields.lane === 'agent');
  const canStart = (row?: Log) =>
    String(row?.fields.toolNames ?? '')
      .split(',')
      .includes('start_task');
  const toolStart = by('tool.started');
  const toolEnd = by('tool.finished');
  const taskStart = by('task.accepted');
  const taskEnd = by('task.finished');
  const commits = by('workspace.document.committed');
  const handoff = by('task.summary_dispatch').filter(({ fields }) => fields.delivery !== 'status');
  const full = by('task.report_dispatch').filter(({ fields }) => fields.delivery === 'full');
  const webTools = ['web_search', 'web_fetch'];
  const lookupTools = [...webTools, 'book_get_context', 'book_search_text'];
  const windows = (starts: Log[], ends: Log[], key: 'spanId' | 'callId', lane: string) =>
    starts
      .filter(({ fields }) => fields.lane === lane && fields[key])
      .flatMap((initial) => {
        const end = ends.find(
          (row) => row.fields[key] === initial.fields[key] && at(row) >= at(initial),
        );
        return end ? [[at(initial), at(end)] as const] : [];
      });
  const lookup = (lane: string, tools = lookupTools) =>
    windows(
      toolStart.filter(({ fields }) => tools.includes(fields.tool)),
      toolEnd,
      'callId',
      lane,
    );
  const overlap = (
    left: readonly (readonly [number, number])[],
    right: readonly (readonly [number, number])[],
  ) => left.filter((a) => right.some((b) => Math.min(a[1], b[1]) > Math.max(a[0], b[0]))).length;
  const afterHandoff = taskStart.some((a) =>
    handoff.some(
      (h) =>
        at(a) > at(h) &&
        taskStart.some(
          (s) =>
            at(s) < at(h) && taskEnd.some((e) => e.fields.taskId === s.fields.taskId && at(e) > at(a)),
        ),
    ),
  );
  const successful = (name: string, lane: string) =>
    toolEnd.filter(
      ({ fields }) => fields.tool === name && fields.lane === lane && fields.outcome === 'ok',
    );
  const focusedRead = by('book.context.source_dispatched').find(
    ({ fields }) => fields.lane === 'agent' && fields.chapterOrder >= 66 && fields.chapterOrder <= 68,
  );
  const childWeb = by('web.source_dispatched').filter(({ fields }) => fields.lane === 'task');
  const uniqueChildFetches = new Map(childWeb.map((row) => [row.fields.callId, row]));
  const uniqueChildSources = new Set(
    [...uniqueChildFetches.values()].map(({ fields }) =>
      JSON.stringify([fields.taskId, fields.fingerprint]),
    ),
  );
  const firstForTask = new Map<string, Log>();
  for (const row of handoff)
    if (!firstForTask.has(row.fields.taskId)) firstForTask.set(row.fields.taskId, row);
  const closure = by('task.research_report').filter(({ fields }) => fields.taskStatus !== 'running');
  const settled = new Map(closure.map((row) => [row.fields.taskId, row]));
  const findingDispatch = by('task.finding_dispatch');
  const last = by('run.finished').at(-1);
  const firstSummary = handoff[0] ?? full[0];
  const onlyChild = (event: string, key: string) => {
    const reads = by(event);
    const parentValues = new Set(
      reads.filter(({ fields }) => fields.lane === 'agent').map(({ fields }) => fields[key]),
    );
    return new Set(
      reads
        .filter(({ fields }) => fields.lane === 'task')
        .map(({ fields }) => fields[key])
        .filter((value) => value != null && !parentValues.has(value)),
    );
  };
  return {
    elapsedMs: last?.fields.elapsedMs ?? relative(last),
    runReason: last?.fields.reason,
    startTaskInFirstParentRequest: canStart(parent[0]),
    firstStartTaskDeclarationMs: relative(parent.find(canStart)),
    startTaskRequested: by('tool.requested').filter(({ fields }) => fields.tool === 'start_task').length,
    startTaskRejected: by('tool.rejected').filter(({ fields }) => fields.tool === 'start_task').length,
    firstParentWebLookupMs: relative(
      toolStart.find(({ fields }) => fields.lane === 'agent' && webTools.includes(fields.tool)),
    ),
    parentWebLookupsWithChildWeb: overlap(lookup('agent', webTools), lookup('task', webTools)),
    tasks: taskStart.length,
    planningTasks: taskStart.filter(({ fields }) => fields.planningResearch).length,
    planningEvidence: planningEvidenceObservations(rows),
    planningCompletions: closure.filter(({ fields }) => fields.taskStatus === 'completed').length,
    planningPartials: closure.filter(({ fields }) => fields.taskStatus === 'partial').length,
    planningFindingsReady: by('task.finding_ready').length,
    planningFindingsDispatched: findingDispatch.length,
    firstPlanningFindingMs: relative(findingDispatch[0]),
    childLookupsAfterPlanningClosure: settled.size
      ? toolStart.filter(({ fields, logSeq }) => {
          const terminal = settled.get(fields.taskId);
          return terminal && lookupTools.includes(fields.tool) && logSeq > terminal.logSeq;
        }).length
      : null,
    childFetchesStartedAfterSameTaskSummary: toolStart.filter(({ fields, logSeq }) => {
      const first = firstForTask.get(fields.taskId);
      return first && fields.tool === 'web_fetch' && fields.lane === 'task' && logSeq > first.logSeq;
    }).length,
    repeatChildFetchesWithSourceText: uniqueChildFetches.size - uniqueChildSources.size,
    failedWebSearches: toolEnd.filter(
      ({ fields }) => fields.tool === 'web_search' && fields.outcome === 'failed',
    ).length,
    firstTaskAcceptedMs: relative(taskStart[0]),
    childOutcomes: taskEnd.map(({ fields }) => ({ status: fields.taskStatus, reason: fields.reason })),
    parentRequests: parent.length,
    childRequests: dispatch.filter(({ fields }) => fields.lane === 'task').length,
    thinking: [
      ...new Set(dispatch.map(({ fields }) => fields.dispatchedThinkingOption).filter(Boolean)),
    ],
    parentModelSpansWithChild: overlap(
      windows(dispatch, finish, 'spanId', 'agent'),
      windows(dispatch, finish, 'spanId', 'task'),
    ),
    parentLookupsWithChild: overlap(lookup('agent'), lookup('task')),
    parentWebFetches: successful('web_fetch', 'agent').length,
    childWebFetches: successful('web_fetch', 'task').length,
    parentWebSearches: successful('web_search', 'agent').length,
    childWebSearches: successful('web_search', 'task').length,
    parentBookReads:
      successful('book_search_text', 'agent').length + successful('book_get_context', 'agent').length,
    childBookReads:
      successful('book_search_text', 'task').length + successful('book_get_context', 'task').length,
    progressSummaries: handoff.filter(({ fields }) => fields.delivery === 'progress').length,
    terminalSummaries: handoff.filter(({ fields }) => fields.delivery === 'terminal').length,
    fullReports: full.length,
    addedTaskWhileSiblingRunningAfterHandoff: afterHandoff,
    firstSummaryMs: relative(firstSummary),
    firstFindingCommitMs: relative(by('task.finding_committed')[0]),
    parentCommitsAfterFirstSummary: firstSummary
      ? commits.filter((row) => at(row) > at(firstSummary)).length
      : 0,
    uniqueChildOnlyWebPages: onlyChild('web.source_dispatched', 'fingerprint').size,
    childOnlyChapterOrders: [...onlyChild('book.context.source_dispatched', 'chapterOrder')].sort(
      (a, b) => a - b,
    ),
    firstParentWebTextMs: relative(
      by('web.source_dispatched').find(({ fields }) => fields.lane === 'agent'),
    ),
    firstTargetReadMs: relative(focusedRead),
    firstPatchMs: relative(toolStart.find(({ fields }) => fields.tool === 'book_patch_chapter')),
    firstCommitMs: relative(commits[0]),
    firstChapterCommitMs: relative(commits.find(({ fields }) => fields.docType === 'chapter')),
    waits: by('task.wait_finished').length,
    waitMs: by('task.wait_finished').reduce((sum, { fields }) => sum + (fields.elapsedMs ?? 0), 0),
    commits: commits.length,
  };
}

/** Outline-only requests may use numbered chapter tables without creating a chapter catalog. */
function chapterTablePlans(markdown: string) {
  const found = new Set<number>();
  let chapterTable = false;
  for (const line of markdown.split(/\r?\n/u)) {
    const row = line.trim();
    if (!row.startsWith('|')) {
      chapterTable = false;
      continue;
    }
    const cells = row
      .slice(1)
      .replace(/\|$/u, '')
      .split('|')
      .map((cell) => cell.trim());
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
    if (!/^\d{1,3}$/u.test(cells[0])) {
      chapterTable = /章|chapter/iu.test(cells[0]);
      continue;
    }
    const planCells = cells.length >= 3 ? cells.slice(2) : cells.slice(1);
    if (chapterTable && Number(cells[0]) > 0 && planCells.join('').length >= 10)
      found.add(Number(cells[0]));
  }
  return found.size;
}

function outputs(
  docs: Manuscript[],
  rows: Log[],
  probe?: FindingProbeRow[],
  planningSupported = false,
  materialsOnly = false,
) {
  const source = docs.find(({ type }) => type === 'outline');
  const outline = source?.body ?? '';
  const chapters = docs
    .filter(({ type }) => type === 'chapter')
    .sort((a, b) => (a.fields.order ?? 0) - (b.fields.order ?? 0));
  const indexed = indexOutline(outline, chapters, source);
  const usableChapterPlans = chapters.filter((chapter) =>
    indexed
      .forChapter(chapter, storyVisibility([], chapters, chapter))
      .parts.some(
        (part) =>
          ['chapter', 'beat', 'link', 'legacy'].includes(part.kind) && part.text.trim().length >= 10,
      ),
  ).length;
  const entries = [
    ...outline.matchAll(/^\s*(?:(?:#{1,6}|[-*]|\|)\s*)?(?:\*\*)?第\s*([0-9]{1,3})\s*章[^\n]*/gmu),
  ];
  const substantive = new Set(
    entries
      .filter((part, i) => {
        const start = part.index + part[0].length;
        const end = entries[i + 1]?.index ?? outline.length;
        return (
          outline.slice(start, end).trim().length > 20 ||
          part[0].split('|').filter((c) => c.trim()).length >= 3
        );
      })
      .map((part) => Number(part[1])),
  );
  const materials = docs.filter(
    (doc) => doc.type === 'outline' || doc.type === 'subject' || doc.type === 'clue',
  );
  const citations = new Set(
    materials.flatMap((doc) =>
      [...doc.body.matchAll(/https?:\/\/(?:[\w-]+\.)?marvel\.com(?:\/[^\s<>)\]"'，。；]+)?/giu)].map(
        (x) => x[0],
      ),
    ),
  );
  // Host-based coverage only; document-level relevance and version still require review.
  const otherOfficial = materials.flatMap((doc) =>
    [
      ...doc.body.matchAll(
        /https?:\/\/(?:[\w-]+\.)?(?:d23\.com|press\.disneyplus\.com)(?:\/[^\s<>)\]"'，。；]+)?/giu,
      ),
    ].map((x) => x[0]),
  );
  const officialSources = new Set(
    [...citations, ...otherOfficial].map(webSourceFingerprint).filter(Boolean),
  );
  const dispatched = new Set(
    rows
      .filter(({ event }) => event === 'web.source_dispatched')
      .map(({ fields }) => fields.fingerprint),
  );
  const web = rows.filter(({ event }) => event === 'web.source_dispatched');
  const relayed = new Set(
    rows
      .filter(({ event, fields }) => event === 'task.summary_dispatch' && fields.delivery !== 'status')
      .map(({ fields }) => fields.taskId),
  );
  const citedChildOnly = [...citations].filter((url) => {
    const ref = webSourceFingerprint(url);
    return (
      !!ref &&
      !web.some(({ fields }) => fields.lane === 'agent' && fields.fingerprint === ref) &&
      web.some(
        ({ fields }) =>
          fields.lane === 'task' && relayed.has(fields.taskId) && fields.fingerprint === ref,
      )
    );
  });
  const creditedLogs = rows.filter(({ event }) => event === 'task.finding_committed');
  const counted =
    probe?.some((row) => row.event === 'ready') &&
    creditedLogs.every(({ fields }) =>
      probe.some(
        (row) =>
          row.event === 'credit' &&
          row.callId === fields.callId &&
          row.taskId === fields.taskId &&
          row.creditId === fields.creditId &&
          !!row.planningFinding === !!fields.findingId,
      ),
    );
  const adopted = counted && probe ? finalFindingCredits(materials, rows, probe) : undefined;
  const retained = adopted && planningSupported ? planningCredits(adopted, rows) : undefined;
  const plans = materialPlans(outline);
  const coverage = { parentOnly: 0, childOnly: 0, both: 0, unknown: 0 };
  for (const fingerprint of officialSources) {
    const found = web.filter((r) => r.fields.fingerprint === fingerprint);
    const main = found.some((r) => r.fields.lane === 'agent');
    const child = found.some((r) => r.fields.lane === 'task');
    coverage[main ? (child ? 'both' : 'parentOnly') : child ? 'childOnly' : 'unknown']++;
  }
  return {
    officialHostCoverage: coverage,
    planningCredits: retained,
    contributions: retained ? reviewedContributions(retained) : null,
    adoptedFindingTasks: adopted ? new Set(adopted.map(({ taskId }) => taskId)).size : null,
    adoptedPlanningFindingTasks: retained ? new Set(retained.map((r) => r.taskId)).size : null,
    materialsWithAttributedFindings: adopted
      ? new Set(adopted.map(({ document }) => document)).size
      : null,
    outlineChars: outline.length,
    materialPlans: plans,
    chapterCommits: rows.filter(
      (r) => r.event === 'workspace.document.committed' && r.fields.docType === 'chapter',
    ).length,
    catalogLinkedPlans: usableChapterPlans,
    usableChapterPlans: materialsOnly ? plans.contiguous : usableChapterPlans,
    numberedTableChapterPlans: chapterTablePlans(outline),
    chapterDirectoryEntries: chapters.length,
    numberedHeadings: new Set(entries.map((part) => Number(part[1]))).size,
    substantiveNumberedEntries: materialsOnly ? plans.distinct : substantive.size,
    beatMarkers: new Set([...outline.matchAll(/<!--\s*beat:([^\s>]+)\s*-->/gu)].map((x) => x[1])).size,
    subjectCount: docs.filter((doc) => doc.type === 'subject' && doc.body.trim()).length,
    clueCount: docs.filter((doc) => doc.type === 'clue' && doc.body.trim()).length,
    savedMarvelComCitations: citations.size,
    savedOfficialHostSources: officialSources.size,
    savedOfficialHostSourcesWithReadText: [...officialSources].filter((source) => dispatched.has(source))
      .length,
    fetchedMarvelComCitations: [...citations].filter((url) => dispatched.has(webSourceFingerprint(url)))
      .length,
    savedMarvelCitationsFromChildOnlyWithHandoff: citedChildOnly.length,
    nonemptyChapterBodies: docs.filter((doc) => doc.type === 'chapter' && doc.body.trim()).length,
  };
}

type CaseName = keyof typeof prompts;

async function previousControl(root: string, caseName: CaseName) {
  const pairs = (await readdir(root, { withFileTypes: true })).filter(
    (entry) => entry.isDirectory() && entry.name.startsWith(caseName + '-trial-'),
  );
  expect(pairs).toHaveLength(1);
  const folder = join(root, pairs[0].name);
  const input = JSON.parse(await readFile(join(folder, 'pair.json'), 'utf8')) as {
    promptHash: string;
    builds: { dev: string; new_test: string };
    windowMs: number;
    originalHash?: string;
    attachmentHash?: string;
  };
  const run = JSON.parse(await readFile(join(folder, 'new_test', 'run.json'), 'utf8')) as {
    thinkingOption: string;
    profileName: string;
    modelName: string;
    runId: string;
  };
  const result = JSON.parse(await readFile(join(folder, 'new_test', 'result.json'), 'utf8'));
  expect(result.runId).toBe(run.runId);
  expect(result.status).toBe('completed');
  expect(run.profileName).toBe(profileName);
  expect(run.modelName).toBe(modelName);
  expect(input.promptHash).toBe(sha(prompts[caseName]));
  return { folder, input, run, elapsedMs: result.elapsedMs };
}

// Keep the frozen input and the two observed controls when retesting a corrected treatment.
async function planningControlPair(folder: string) {
  const input = JSON.parse(await readFile(join(folder, 'pair.json'), 'utf8'));
  expect(input.planningFix && !input.preflight && input.caseName === 'outline').toBe(true);
  expect(input.baselineCommit).toBe(baselineCommit);
  expect(input.promptHash).toBe(sha(prompts.outline));
  const controls = await Promise.all(
    ['before', 'dev'].map(async (arm) => {
      const run = JSON.parse(await readFile(join(folder, arm, 'run.json'), 'utf8'));
      const result = JSON.parse(await readFile(join(folder, arm, 'result.json'), 'utf8'));
      expect(result.runId).toBe(run.runId);
      expect(result.status).not.toBe('running');
      expect(run.profileName).toBe(profileName);
      expect(run.modelName).toBe(modelName);
      expect(run.thinkingOption).toBe('max');
      expect(result.thinking.every((effort: string) => effort === 'max')).toBe(true);
      return { arm, runId: run.runId, status: result.status, cutoff: result.cutoff };
    }),
  );
  return { folder, input, controls };
}

for (const caseName of ['outline', 'edit'] as const) {
  test(`delegated research A/B: ${caseName}`, async () => {
    test.skip(!!process.env.FW_DELEGATED_MATERIALS_REVIEW_PAIR, 'Offline review only');
    const preflight = process.env.FW_DELEGATED_RESEARCH_PREFLIGHT === '1';
    test.skip(
      !preflight && process.env.FW_DELEGATED_RESEARCH_LIVE !== '1',
      'Explicit live benchmark opt-in required',
    );
    test.setTimeout(0);
    const resultRoot = process.env.FW_DELEGATED_RESEARCH_AB_ROOT;
    if (!resultRoot)
      throw new Error('Point FW_DELEGATED_RESEARCH_AB_ROOT at the prepared comparison root.');
    test.skip(
      await stat(join(resultRoot, 'stop.request')).then(
        () => true,
        () => false,
      ),
      'The benchmark was stopped by the operator',
    );
    // Optional single-variable follow-up: reuse the earlier unexposed build's real Run and exact frozen inputs.
    const controlRoot = process.env.FW_DELEGATED_RESEARCH_EXPOSURE_CONTROL_ROOT;
    const adoption = process.env.FW_DELEGATED_RESEARCH_ADOPTION === '1';
    // First-finding verification reuses the frozen input, not dev/before binaries or control Runs.
    const evidenceInput = process.env.FW_DELEGATED_EVIDENCE_INPUT;
    const materialsOnly = process.env.FW_DELEGATED_MATERIALS_ONLY === '1';
    const compare = process.env.FW_DELEGATED_MATERIALS_COMPARE === '1';
    const replay = process.env.FW_DELEGATED_EVIDENCE_REPLAY === '1';
    if (replay && (!materialsOnly || compare))
      throw new Error('Evidence replay is for standalone materials only.');
    if (compare && !materialsOnly)
      throw new Error('A materials comparison must use the materials-only scope.');
    if (materialsOnly && !evidenceInput)
      throw new Error('Materials-only verification requires a frozen outline input.');
    const prompt = materialsOnly ? materialsPrompt : prompts[caseName];
    const planningFix = !!evidenceInput || process.env.FW_DELEGATED_PLANNING_FIX === '1';
    test.skip(
      planningFix && caseName !== 'outline',
      'Planning bugfix: only the original outline scenario',
    );
    if (planningFix && (controlRoot || adoption))
      throw new Error('Use freshly built controls for the planning bugfix comparison.');
    test.skip(
      adoption && caseName !== 'outline',
      'Adoption is measured only in the outline/materials case',
    );
    if (adoption && !controlRoot)
      throw new Error('Adoption mode requires the previous early-exposure run.');
    const control = controlRoot ? await previousControl(controlRoot, caseName) : undefined;
    const previousPlanning = process.env.FW_DELEGATED_PLANNING_CONTROL_PAIR;
    if (previousPlanning && !planningFix)
      throw new Error('The frozen planning comparison requires planning mode.');
    if (evidenceInput && previousPlanning)
      throw new Error('Choose the frozen evidence input or the earlier controls, not both.');
    const evidenceCase = evidenceInput
      ? {
          folder: evidenceInput,
          input: JSON.parse(await readFile(join(evidenceInput, 'pair.json'), 'utf8')),
        }
      : undefined;
    if (evidenceCase) {
      expect(evidenceCase.input.caseName).toBe('outline');
      expect(evidenceCase.input.preflight).toBe(false);
      expect(evidenceCase.input.promptHash).toBe(sha(prompts.outline));
      expect(evidenceCase.input.attachmentHash).toBeTruthy();
    }
    const planningControls = previousPlanning ? await planningControlPair(previousPlanning) : undefined;
    const baseline = compare
      ? resolve(evidenceInput!, '..', 'dev')
      : resolve(controlRoot ?? resultRoot, 'dev');
    const treatment = process.cwd();
    const beforeFix = resolve(resultRoot, 'before');
    const buildId = async (root: string) =>
      sha(await readFile(join(root, 'dist-electron/electron/agent/task-tools.js')));
    const builds = {
      ...((!evidenceCase || compare) && { dev: control?.input.builds.dev ?? (await buildId(baseline)) }),
      new_test: await buildId(treatment),
      ...(planningFix && !evidenceCase && { before: await buildId(beforeFix) }),
    };
    expect(new Set(Object.values(builds)).size).toEqual(Object.keys(builds).length);
    if (compare) {
      expect(evidenceCase?.input.baselineCommit).toBe(baselineCommit);
      expect(builds.dev).toBe(evidenceCase?.input.builds.dev);
    }
    if (planningControls) {
      expect(builds.dev).toBe(planningControls.input.builds.dev);
      expect(builds.before).toBe(planningControls.input.builds.before);
    }
    if (control && !adoption) expect(builds).toEqual(control.input.builds);
    if (control && adoption) expect(builds.new_test).not.toBe(control.input.builds.new_test);
    const windowMs = Number(
      process.env.FW_DELEGATED_RESEARCH_WINDOW_MS ??
        evidenceCase?.input.windowMs ??
        planningControls?.input.windowMs ??
        control?.input.windowMs ??
        30 * 60_000,
    );
    if (evidenceCase) expect(windowMs).toBe(evidenceCase.input.windowMs);
    if (control) expect(windowMs).toBe(control.input.windowMs);
    if (planningControls) expect(windowMs).toBe(planningControls.input.windowMs);
    expect(Number.isSafeInteger(windowMs) && windowMs > 0).toBe(true);
    const pair = await mkdtemp(
      join(resolve(resultRoot), `${caseName}-${preflight ? 'preflight' : 'trial'}-`),
    );
    const saved = parseStoredProfiles(await readFile('data/state/profiles.json', 'utf8')).profiles.find(
      (p) => p.name === profileName,
    );
    if (!saved || !isOfficialDeepSeek(saved))
      throw new Error('The authorized official DeepSeek profile is unavailable.');
    const { models, ...connection } = saved;
    const model = models.find((entry) => entry.model === modelName);
    if (!model) throw new Error('The requested model entry is unavailable.');
    const { os_crypt } = JSON.parse(
      await readFile(join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State'), 'utf8'),
    );
    if (!os_crypt) throw new Error('Cannot provision the existing encrypted test profile.');
    let originalRoot: string | undefined, originalHash: string | undefined;
    let frozenBook: string | undefined,
      attachment: string | undefined,
      attachmentHash: string | undefined;
    const frozen = evidenceCase ?? planningControls ?? control;
    const attachmentSource = frozen ? join(frozen.folder, '沈衡角色设定.md') : sourceAttachment;
    if (caseName === 'outline') {
      attachment = join(pair, '沈衡角色设定.md');
      await cp(attachmentSource, attachment, { force: false, errorOnExist: true });
      attachmentHash = sha(await readFile(attachment));
      expect(attachmentHash).toBe(sha(await readFile(attachmentSource)));
      if (frozen) expect(attachmentHash).toBe(frozen.input.attachmentHash);
    } else {
      if (control) originalRoot = join(control.folder, 'frozen-book');
      else {
        const source = new WorkspaceService({ libraryRoot: resolve('data/library') });
        const books = (await source.listBooks()).books.filter((book) => book.title === '星锋纪元');
        expect(books).toHaveLength(1);
        originalRoot = source.bookRoot(books[0].id);
      }
      originalHash = sha(JSON.stringify(await fingerprint(originalRoot)));
      if (control) expect(originalHash).toBe(control.input.originalHash);
      frozenBook = join(pair, 'frozen-book');
      await cp(originalRoot, frozenBook, { recursive: true, force: false, errorOnExist: true });
      expect(sha(JSON.stringify(await fingerprint(frozenBook)))).toBe(originalHash);
    }
    const input = {
      caseName,
      ...(evidenceCase && !compare ? { evidenceOnly: true } : { baselineCommit }),
      ...(compare && { materialsCompare: true, order: ['dev', 'new_test'] }),
      builds,
      windowMs,
      preflight,
      adoption,
      planningFix,
      ...(materialsOnly && { materialsOnly, originalPromptHash: sha(prompts.outline) }),
      ...(replay && { evidenceReplay: true }),
      promptHash: sha(prompt),
      attachmentHash,
      originalHash,
      ...(planningFix && {
        planningTreatmentFingerprint: sha(
          JSON.stringify(
            await Promise.all(
              [
                'dist-electron/electron/agent/task-planning.js',
                'dist-electron/electron/agent/task-sources.js',
                'dist-electron/electron/agent/task-context.js',
                'dist-electron/electron/agent/task-result.js',
                'dist-electron/electron/agent/task-findings.js',
                'dist-electron/electron/agent/task-tools.js',
                'dist-electron/electron/agent/loop.js',
                'dist-electron/electron/agent/run-tasks.js',
                'dist-electron/electron/worker.js',
                'skills/generate-novel/SKILL.md',
              ].map(async (name) => sha(await readFile(join(treatment, name)))),
            ),
          ),
        ),
      }),
      ...(planningControls && { planningControlRuns: planningControls.controls }),
      ...(control && {
        exposureControlRunId: control.run.runId,
        exposureControlElapsedMs: control.elapsedMs,
        workerHash: sha(await readFile(join(treatment, 'dist-electron/electron/worker.js'))),
      }),
    };
    if (compare && !preflight) {
      const single = process.env.FW_DELEGATED_MATERIALS_REVIEWED_TRIAL;
      if (!single) throw new Error('First review a standalone materials-only new_test Run.');
      const prior = await jsonAt(single, 'pair.json');
      expect(prior).toMatchObject({
        materialsOnly: true,
        evidenceOnly: true,
        preflight: false,
        promptHash: input.promptHash,
        attachmentHash: input.attachmentHash,
        planningTreatmentFingerprint: input.planningTreatmentFingerprint,
        windowMs,
      });
      const earlier = join(single, 'new_test');
      const run = await jsonAt(earlier, 'run.json');
      const result = await jsonAt(earlier, 'result.json');
      expect(run).toMatchObject({
        branch: 'new_test',
        profileName,
        modelName,
        thinkingOption: 'max',
        protocol: 'messages',
        runId: result.runId,
      });
      expect(reviewMaterials(result, await jsonAt(earlier, 'review.json')).readyForPair).toBe(true);
    }
    await store(join(pair, 'pair.json'), input);
    console.log(`${caseName}: ${pair}`);
    let sharedThinking: string | undefined = control?.run.thinkingOption;
    const branches = compare
      ? (['dev', 'new_test'] as const)
      : planningFix
        ? planningControls || evidenceCase
          ? (['new_test'] as const)
          : (['before', 'new_test', 'dev'] as const)
        : control
          ? (['new_test'] as const)
          : (['dev', 'new_test'] as const);
    for (const [index, branch] of branches.entries()) {
      const root = join(pair, branch);
      const library = join(root, 'library');
      const state = join(root, 'state');
      const userData = join(root, 'electron-user-data');
      for (const path of [library, state, userData]) await mkdir(path, { recursive: true });
      await store(join(state, 'profiles.json'), [
        {
          ...connection,
          model: model.model,
          capabilities: model.capabilities,
          manualLimits: model.manualLimits,
          manualThinking: model.manualThinking,
        },
      ]);
      await store(join(userData, 'Local State'), { os_crypt });
      const title = `星锋纪元--测试--${planningControls ? 2 : planningFix ? index + 1 : caseName === 'outline' ? 1 : 2}`;
      let bookId: string | undefined;
      if (frozenBook) {
        bookId = randomUUID();
        const destination = join(library, bookId);
        await cp(frozenBook, destination, { recursive: true, force: false, errorOnExist: true });
        expect(sha(JSON.stringify(await fingerprint(destination)))).toBe(originalHash);
        const raw = await readFile(join(destination, 'book.md'), 'utf8');
        const book = readArchiveMarkdown('book', raw);
        if (!book.fields) throw new Error('Frozen book is missing its metadata.');
        await writeFile(
          join(destination, 'book.md'),
          renderDocument({ type: 'book', id: bookId }, { ...book.fields, id: bookId, title }, book.body),
          'utf8',
        );
        const memory = join(destination, '.fiction-writer', 'memory.json');
        const data = await readFile(memory, 'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (data) await writeFile(memory, JSON.stringify({ ...JSON.parse(data), bookId }));
      }
      const workspace = new WorkspaceService({ libraryRoot: library });
      const trace =
        adoption || (planningFix && branch !== 'dev') ? join(root, 'finding-credits.jsonl') : undefined;
      const sourceBuild = branch === 'dev' ? baseline : branch === 'before' ? beforeFix : treatment;
      const appRoot = trace ? join(root, 'probe-build') : sourceBuild;
      if (trace) await prepareFindingBuild(appRoot, false, sourceBuild, replay);
      const app = await electron.launch({
        cwd: appRoot,
        args: ['.'],
        env: {
          ...process.env,
          FW_E2E: '1',
          FW_TEST_ROOT: root,
          FW_E2E_SHOW_WINDOW: '0',
          FW_TEST_DISABLE_DELEGATION: '',
          ...(trace && { FW_PROBE_TRACE: trace }),
        },
      });
      try {
        const page = await app.firstWindow();
        const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.list');
        const profile = catalog.profiles.find(
          (entry) => entry.name === profileName && entry.protocol === 'messages',
        );
        if (!profile || profile.models[0]?.model !== modelName)
          throw new Error('Test build does not see the agreed model/protocol.');
        const thinkingOption = profile.models[0].thinking.options.includes('max')
          ? 'max'
          : (profile.models[0].thinking.options.at(-1) ?? 'default');
        if (planningFix) expect(thinkingOption).toBe('max');
        sharedThinking ??= thinkingOption;
        expect(thinkingOption).toBe(sharedThinking);
        bookId ??= (
          await catalogRpc<{ id: string }>(page, 'book.create', { title, summary: '隔离测试新建作品。' })
        ).id;
        const session = await catalogRpc<Session>(page, 'session.create', { bookId });
        const before = (await workspace.readIndexed(bookId)).documents;
        const manifest = {
          branch,
          title,
          bookId,
          sessionId: session.id,
          thinkingOption,
          protocol: profile.protocol,
          profileName,
          modelName,
        };
        await store(join(root, 'manifest.json'), manifest);
        if (preflight) {
          const chapters = before.filter((doc) => doc.type === 'chapter');
          if (caseName === 'edit') expect(chapters.length).toBeGreaterThanOrEqual(68);
          else expect(chapters).toHaveLength(0);
          continue;
        }
        const now = performance.now();
        const { runId } = await catalogRpc<{ runId: string }>(page, 'session.start', {
          id: session.id,
          model: modelRef(profile),
          prompt,
          thinkingOption,
          ...(attachment && { attachments: [attachment] }),
        });
        await store(join(root, 'run.json'), { ...manifest, runId });
        console.log(`${caseName}/${branch}: Run ${runId}`);
        const logs = async () =>
          (await readDiagnostics(root, 'backend')).filter((row) => row.fields.runId === runId);
        const current = async () =>
          (await catalogRpc<RuntimeView>(page, 'runtime.snapshot')).sessions.find(
            (row) => row.session.id === session.id,
          )?.run;
        let checkpoint = 60_000;
        let cutoff: 'operator' | 'window' | undefined;
        let run = await current();
        while (run?.status === 'running') {
          const elapsed = performance.now() - now;
          if (elapsed >= checkpoint) {
            const step = { ...observations(await logs()), elapsedMs: Math.round(elapsed) };
            await appendFile(join(root, 'checkpoints.jsonl'), JSON.stringify(step) + '\n', 'utf8');
            console.log(
              `${caseName}/${branch}: ${Math.round(elapsed / 60_000)}min, ${step.tasks} tasks, ${step.parentRequests} parent and ${step.childRequests} child requests, ${step.commits} commits`,
            );
            checkpoint += 60_000;
          }
          const stop = await stat(join(resultRoot, 'stop.request')).then(
            () => true,
            () => false,
          );
          if (stop || elapsed >= windowMs) {
            cutoff = stop ? 'operator' : 'window';
            await catalogRpc(page, 'session.stop', { id: session.id });
            run = await current();
            break;
          }
          await delay(5000);
          run = await current();
        }
        if (!run || run.id !== runId) throw new Error('Could not retrieve the corresponding Run.');
        await delay(250);
        const after = (await workspace.readIndexed(bookId)).documents;
        const indexed = new Map(before.map((doc) => [doc.type + '/' + doc.id, doc.revision]));
        const changed = after.filter((doc) => indexed.get(doc.type + '/' + doc.id) !== doc.revision);
        const rows = await logs();
        const result = {
          branch,
          runId,
          status: run.status,
          actualTokens: null, // Current gateway diagnostics expose budgets, not measured token use.
          cutoff,
          feedback: run.errorFeedback?.id,
          ...observations(rows),
          output: outputs(
            after,
            rows,
            trace ? await readFindingProbe(trace) : undefined,
            planningFix && branch === 'new_test',
            materialsOnly,
          ),
          changedChapterOrders: changed
            .filter((doc) => doc.type === 'chapter')
            .flatMap((doc) => doc.fields.order ?? []),
          changedMaterialCount: changed.filter(
            (doc) => doc.type === 'subject' || doc.type === 'clue' || doc.type === 'outline',
          ).length,
        };
        await store(join(root, 'result.json'), result);
        if (materialsOnly) {
          // Keep the other arm even when the first fails a quality assertion.
          expect.soft(result.output.chapterCommits).toBe(0);
          if (result.status === 'completed') {
            expect.soft(result.output.materialPlans.complete).toBe(true);
            expect.soft(result.output.subjectCount).toBeGreaterThan(0);
            expect.soft(result.output.clueCount).toBeGreaterThan(0);
          }
          expect.soft(result.output.chapterDirectoryEntries).toBe(0);
          expect.soft(result.output.nonemptyChapterBodies).toBe(0);
        }
        if (control) expect(result.startTaskInFirstParentRequest).toBe(true);
        console.log(`${caseName}/${branch}: ${JSON.stringify(result)}`);
        if (cutoff === 'operator') break;
      } finally {
        await app.close();
      }
    }
    if (originalRoot) expect(sha(JSON.stringify(await fingerprint(originalRoot)))).toBe(originalHash);
    if (attachment) expect(sha(await readFile(attachmentSource))).toBe(attachmentHash);
  });
}

async function jsonAt(root: string, name: string) {
  return JSON.parse(await readFile(join(root, name), 'utf8'));
}

test('delegated materials: offline pair review', async () => {
  const pair = process.env.FW_DELEGATED_MATERIALS_REVIEW_PAIR;
  test.skip(!pair, 'Explicit offline review only');
  const input = await jsonAt(pair!, 'pair.json');
  expect(input).toMatchObject({
    preflight: false,
    caseName: 'outline',
    materialsOnly: true,
    materialsCompare: true,
    originalPromptHash: sha(prompts.outline),
    promptHash: sha(materialsPrompt),
    baselineCommit,
    order: ['dev', 'new_test'],
  });
  expect(input.builds.dev).not.toBe(input.builds.new_test);
  expect(input.attachmentHash).toBe(sha(await readFile(join(pair!, '沈衡角色设定.md'))));
  const [control, treatment] = await Promise.all(
    ['dev', 'new_test'].map(async (branch) => {
      const dir = join(pair!, branch);
      const result = await jsonAt(dir, 'result.json');
      const run = await jsonAt(dir, 'run.json');
      expect(run).toMatchObject({
        runId: result.runId,
        branch,
        profileName,
        modelName,
        thinkingOption: 'max',
        protocol: 'messages',
      });
      return { result, review: await jsonAt(dir, 'review.json') };
    }),
  );
  console.log(
    JSON.stringify(compareMaterials(control.result, treatment.result, control.review, treatment.review)),
  );
});
