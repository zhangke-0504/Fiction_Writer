import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { net } from 'electron';
import {
  bookDreamsStartMethod,
  runtimeProjectMethod,
  cancelReadMethod,
  duplicateBookMethod,
  extendReadMethod,
  isViewReadMethod,
  transferMethods,
  type TransferEvent,
  type BookDreamProfileChoices,
  type RpcRequest,
} from '../shared/rpc.js';
import { BookTransferManager } from './book-transfers.js';
import { BookCopies } from './book-copies.js';
import { aigcSettingsMethods } from '../shared/aigc.js';
import { guideMethods } from '../shared/guide-rpc.js';
import { WritingGuideStore } from './writing-guide-store.js';
import { inlineCompletionMethods, type InlineCompletionRequest } from '../shared/inline-completion.js';
import type {
  Change,
  DocRef,
  DesktopDocumentWrite,
  ModelReference,
  StartRun,
  WriteReport,
} from '../shared/contracts.js';
import { isModelReference } from '../shared/model-reference.js';
import type {
  EditReviewDecision,
  EditReviewDecisionResult,
  EditReviewRun,
  EditReviewScope,
} from '../shared/edit-review.js';
import type { FeedbackMessage } from '../shared/feedback.js';
import { WorkspaceService } from './workspace.js';
import { BookDeletions } from './book-deletions.js';
import { FeedbackError, feedbackOf } from './feedback.js';
import { Journal } from './journal.js';
import { ReadProbe } from './read-probe.js';
import { ViewReads, waitForRead, type ViewReadContext } from './view-reads.js';
import { EditReviewStore } from './edit-review.js';
import { DocumentOccupancy } from './document-occupancy.js';
import { RunManager } from './agent/runs.js';
import { Gate, ScriptedProvider } from './agent/scripted.js';
import { ProfileStore } from './agent/profiles.js';
import { legacyThinkingOptions } from '../shared/thinking-capabilities.js';
import type { InlineCompletion } from './agent/inline-completion.js';
import { FileTools } from './agent/files.js';
import type { SkillCatalog } from './agent/skills.js';
import { isId } from './documents.js';
import { BookMaintenance } from './agent/book-maintenance.js';
import { WritingArtifacts } from './agent/writing-artifacts.js';
import { AigcLocalModel } from './agent/aigc-local.js';
import type { loadAigcTokenizer } from './agent/aigc-scoring.js';
import { AigcSettings } from './agent/aigc-settings.js';
import {
  diagnosticScope,
  isDiagnosticMethod,
  type DiagnosticFields,
  type ReportDiagnostic,
} from '../shared/diagnostics.js';
import {
  classified,
  DiagnosticFailure,
  elapsed,
  responseDiagnostic,
  safeReporter,
} from './diagnostics/trace.js';
const port = process.parentPort;
if (!port) throw new Error('Missing Electron parent port');
const [libraryRoot, stateRoot, userData, mode, skillsPath] = process.argv.slice(2);
if (!libraryRoot || !stateRoot || !userData || !skillsPath) throw new Error('Missing worker roots');
const test = mode === 'test';
const probe = test && process.env.FW_E2E_READ_PROBE === '1' ? new ReadProbe() : undefined;
if (test && process.env.FW_E2E_HOLD_READY === '1') probe?.inspect({ hold: 'ready' });
if (test && process.env.FW_E2E_HOLD_HISTORY === '1') probe?.inspect({ hold: 'history' });
probe?.set('startup:moduleReady', performance.now());
function post(message: unknown) {
  port!.postMessage(message);
}
const diagnostic: ReportDiagnostic = safeReporter((event, fields) =>
  post({ diagnostic: { event, fields } }),
);
const journal = new Journal((event) => post({ event }));
const occupancy = new DocumentOccupancy((id) => runs.sessionLabel(id));
const editReviews = new EditReviewStore(
  stateRoot,
  (bookId, sessionId) => {
    journal.emit({ type: 'review-change', bookId, sessionId });
  },
  occupancy,
  probe,
);
let testSaveGate: { gate: Gate; reached: boolean } | undefined;
const workspace = new WorkspaceService({
  probe,
  beforeReplace: test
    ? async () => {
        const pending = testSaveGate;
        if (!pending || pending.reached) return;
        pending.reached = true;
        await pending.gate.wait(new AbortController().signal);
      }
    : undefined,
  libraryRoot,
  review: editReviews,
  occupancy,
  onChange: (bookId, documents, changeId, autosaveId) =>
    journal.emit({
      type: 'book-change',
      bookId,
      documents,
      changeId,
      ...(autosaveId && { autosaveId }),
    }),
});
let workspaceDiagnostic: { scanId: string; controller: AbortController } | undefined;
let skillCatalog: SkillCatalog | undefined;
const guideStore = new WritingGuideStore(skillsPath, stateRoot);
const aigcAssets = join(dirname(skillsPath), 'resources', 'aigc');
const fetchWithElectron: typeof fetch = (input, init) =>
  net.fetch(input instanceof URL ? input.href : input, init);
const aigcLocal = new AigcLocalModel(
  join(dirname(stateRoot), 'models', 'aigc_text_detector'),
  aigcAssets,
  test && process.env.FW_E2E_AIGC_TIMEOUT === '1'
    ? async () => {
        throw new Error('net::ERR_CONNECTION_TIMED_OUT');
      }
    : fetchWithElectron,
);
const aigcSettings = new AigcSettings(
  stateRoot,
  (update, signal) => aigcLocal.prepare(update, signal),
  diagnostic,
);
let aigcTokenizer: ReturnType<typeof loadAigcTokenizer> | undefined;
async function aigcBackend() {
  const { createAigcApiScorer, loadAigcTokenizer, scoreAigcChapter } =
    await import('./agent/aigc-scoring.js');
  const { mode } = await aigcSettings.get();
  const scoreChunk = mode === 'local' ? aigcLocal.score : createAigcApiScorer(fetchWithElectron);
  return {
    mode,
    async score(body: string, signal: AbortSignal) {
      const tokenizer = await (aigcTokenizer ??= loadAigcTokenizer(aigcAssets));
      return scoreAigcChapter(body, tokenizer, scoreChunk, signal);
    },
  };
}
const writingArtifacts = new WritingArtifacts(stateRoot);
const bookMaintenance = new BookMaintenance(stateRoot);
const reviewDecisions = new Map<
  string,
  {
    bookId: string;
    sessionId: string;
    controller: AbortController;
    result: Promise<EditReviewDecisionResult>;
  }
>();
const runs = new RunManager(stateRoot, journal, diagnostic, {
  async cancelDecisions(sessionId) {
    const decisions = [...reviewDecisions.values()].filter((entry) => entry.sessionId === sessionId);
    for (const { controller } of decisions) controller.abort();
    await Promise.allSettled(decisions.map(({ result }) => result));
  },
  clearReviews: (sessionId) => editReviews.removeSession(sessionId),
  async clearArtifacts(sessionId) {
    await writingArtifacts.removeSession(sessionId);
    await bookMaintenance.removeSession(sessionId);
  },
});
let reviewAvailable = true;
let secretTicket = 0;
const pendingSecrets = new Map<
  number,
  {
    resolve: (key: string) => void;
    reject: (reason: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
function decrypt(cipher: string, requestId?: string) {
  const ticket = ++secretTicket;
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingSecrets.delete(ticket);
      reject(
        new DiagnosticFailure('credential_unavailable', '无法读取系统凭据', {
          feedback: { id: 'credentialReadFailed' },
        }),
      );
    }, 6000);
    pendingSecrets.set(ticket, { resolve, reject, timer });
    post({ secretTicket: ticket, cipher, requestId });
  });
}
const profiles = new ProfileStore(stateRoot, decrypt, undefined, { publicMetadata: !test });
function invalidate(reason: 'watcher' | 'command' | 'recovery', bookId?: string, report = diagnostic) {
  const changeId = randomUUID();
  const journalSeq = journal.emit({ type: 'book-change', bookId, changeId });
  report('workspace.notified', { journalSeq, changeId, workspaceRef: bookId, reason });
}
const files = new FileTools(
  workspace,
  stateRoot,
  (report) => invalidate('command', undefined, report),
  userData,
);
const bookCopies = new BookCopies(workspace, (id) => invalidate('command', id));
let heldTransfers: Set<Gate> | undefined;
const transfers = new BookTransferManager(
  workspace,
  (snapshot) => post({ event: { type: transferMethods.changed, snapshot } satisfies TransferEvent }),
  (bookId) => invalidate('command', bookId),
  async (signal) => {
    if (!heldTransfers) return;
    const gate = new Gate();
    heldTransfers.add(gate);
    try {
      await gate.wait(signal);
    } finally {
      heldTransfers?.delete(gate);
    }
  },
);
let testCopyGate: { gate: Gate; ready: Promise<void> } | undefined;
const bookDeletions = new BookDeletions(
  stateRoot,
  workspace,
  runs,
  (bookId, report) => invalidate(report ? 'command' : 'recovery', bookId, report),
  diagnostic,
  (bookId) => editReviews.removeBook(bookId),
  async (bookId) => {
    const decisions = [...reviewDecisions.values()].filter((entry) => entry.bookId === bookId);
    for (const { controller } of decisions) controller.abort();
    await Promise.allSettled(decisions.map(({ result }) => result));
  },
);
let closeWatcher: (() => void) | undefined;
let cleanup: Promise<void> | undefined;
const startup = new AbortController();

async function initializeLibrary() {
  const done = probe?.timer('startup:library');
  await workspace.init();
  await transfers.init();
  const identified = probe?.timer('startup:identifyDeletions');
  const pending = await bookDeletions.identify();
  identified?.();
  if (probe) await probe.pause('ready', startup.signal);
  startup.signal.throwIfAborted();
  // The watcher also enables deferred library time reconciliation on the very first list.
  closeWatcher = workspace.watchExternal((bookId) => invalidate('watcher', bookId));
  done?.();
  return pending;
}

async function recoverSessions(pending: Awaited<ReturnType<typeof initializeLibrary>>) {
  if (probe) await probe.pause('history', startup.signal);
  const history = probe?.timer('startup:history');
  await runs.init((bookId) => workspace.bookRoot(bookId), startup.signal);
  history?.();
  startup.signal.throwIfAborted();
  const review = probe?.timer('startup:review');
  try {
    await editReviews.init(startup.signal);
    startup.signal.throwIfAborted();
    await editReviews.pruneSessions(
      ({ bookId, sessionId }) => runs.mayOwnReview(bookId, sessionId),
      startup.signal,
    );
    await editReviews.recover(workspace, startup.signal);
  } catch {
    reviewAvailable = false;
  }
  review?.();
  startup.signal.throwIfAborted();
  const deletion = probe?.timer('startup:registerDeletions');
  const finalized = probe?.timer('startup:finishDeletions');
  await bookDeletions.resume(pending);
  deletion?.();
  cleanup = runs.cleanMissingBookSessions(
    async (bookId) => !startup.signal.aborted && (await bookDeletions.confirmedMissing(bookId)),
  );
  if (finalized) void Promise.all([cleanup, bookDeletions.settle()]).then(finalized);
  probe?.set('startup:ready', performance.now());
  diagnostic('worker.ready', { pid: process.pid });
}

const libraryReady = initializeLibrary();
const ready = libraryReady.then(recoverSessions);
void ready.catch(() => {
  if (!startup.signal.aborted)
    diagnostic('worker.initialization_failed', { reason: 'initialization_failed' });
});

function readyFor(method: string, bookId?: string | null) {
  switch (method) {
    case 'library.list':
    case 'book.navigation.read':
    case 'book.doc.read':
    case 'book.diagnostics.read':
    case 'book.diagnostics.cancel':
    case 'profiles.list':
    case guideMethods.settings:
    case guideMethods.list:
    case guideMethods.save:
    case guideMethods.restore:
    case guideMethods.toggle:
    case transferMethods.list:
    case 'runtime.after':
      return libraryReady;
    case runtimeProjectMethod:
    case 'runtime.snapshot':
      return bookId === null ? libraryReady : ready;
    default:
      return ready;
  }
}

function checkPendingRemoval(bookId?: string) {
  if (isId(bookId) && bookDeletions.pendingPersonalRemoval(bookId))
    throw new FeedbackError('作品已有待清理记录', { id: 'bookTrashPending' });
}
const viewReads = new ViewReads(
  ready,
  () => journal.cursor,
  (id) => workspace.locationEpoch(id),
);
const profileInit = profiles.init().then(
  () => undefined,
  (error) => error as Error,
);
async function ensureProfiles() {
  const error = await profileInit;
  if (error) throw error;
}

const dreamProfiles = new Map<string, ModelReference[]>();
const dreamLife = new AbortController();
const testDreamInterval = test ? Number(process.env.FW_TEST_DREAMS_INTERVAL_MS) : NaN;
const dreamInterval =
  Number.isSafeInteger(testDreamInterval) && testDreamInterval > 0 ? testDreamInterval : 30 * 60_000;
let dreaming = false;
let dreamTimer: ReturnType<typeof setTimeout> | undefined;

async function checkBookDreams(signal: AbortSignal) {
  if (!dreamProfiles.size) return;
  await ensureProfiles();
  const catalog = profiles.snapshot();
  const active = catalog.profiles.find(({ id }) => id === catalog.activeProfileId);
  if (!active) return;
  const available = new Set(active.models.map(({ id }) => id));
  const { books } = await workspace.listBooks();
  for (const { id } of books) {
    if (signal.aborted) return;
    if (bookDeletions.pendingPersonalRemoval(id)) continue;
    const model = dreamProfiles
      .get(id)
      ?.find((candidate) => candidate.profileId === active.id && available.has(candidate.modelEntryId));
    if (!model) continue;
    try {
      const { createUtilityProvider } = await import('./agent/provider.js');
      const { consolidateBookDreams } = await import('./agent/book-dreams.js');
      signal.throwIfAborted();
      const { profile, key } = await profiles.resolve(model);
      await consolidateBookDreams(
        workspace,
        runs,
        id,
        createUtilityProvider(profile, key, 'low'),
        signal,
        diagnosticScope(diagnostic, { workspaceRef: id }),
      );
    } catch {
      // A failed book stays unread and does not stop this sweep.
    }
  }
}

function runBookDreams() {
  const { signal } = dreamLife;
  void checkBookDreams(signal)
    .catch(() => {})
    .finally(() => {
      if (!signal.aborted) dreamTimer = setTimeout(runBookDreams, dreamInterval);
    });
}

let inlineCompletion: Promise<InlineCompletion> | undefined;
async function createInlineCompletion() {
  const { InlineCompletion } = await import('./agent/inline-completion.js');
  return new InlineCompletion(async (model, requestId) => {
    await ensureProfiles();
    return profiles.resolve(model, requestId);
  });
}

async function startSession(args: StartRun, report: ReportDiagnostic, requestId?: string) {
  const { id, model, chapterId, attachments, effort: legacyEffort } = args;
  const view = runs.get(id);
  checkPendingRemoval(view.session.bookId);
  const epoch = runs.targetEpoch(view.session);
  await ensureProfiles();
  if (!isModelReference(model))
    throw new DiagnosticFailure('profile_missing', '请选择已保存的模型配置', {
      feedback: { id: 'profileRequired' },
    });
  if (view.session.missing || !(await stat(view.session.cwd).catch(() => undefined))?.isDirectory())
    throw new DiagnosticFailure('unavailable', '工作区已不存在', {
      feedback: { id: 'runWorkspaceMissing' },
    });
  if (view.session.bookId)
    await workspace.readDocument(view.session.bookId, { type: 'book', id: view.session.bookId });
  const prompt = args.prompt?.trim() ?? '';
  if (!prompt || prompt.length > 24_000)
    throw new DiagnosticFailure('input_validation', '请输入任务，且不超过 24,000 字符', {
      feedback: { id: 'runPromptInvalid' },
    });
  const [{ profile, key, thinking, assertCurrent }, references] = await Promise.all([
    profiles.resolve(model, requestId),
    files.attachments(attachments).catch((error) => {
      throw new DiagnosticFailure(
        'attachment_invalid',
        error instanceof Error ? error.message : '无法读取附件',
        {
          feedback: error instanceof Error ? feedbackOf(error) : { id: 'runAttachmentReadFailed' },
        },
      );
    }),
  ]);
  if (legacyEffort !== undefined && !legacyThinkingOptions.includes(legacyEffort))
    throw new DiagnosticFailure('invalid_options', '运行选项无效', {
      feedback: { id: 'runOptionsInvalid' },
    });
  const thinkingOption =
    args.thinkingOption === undefined
      ? legacyEffort && thinking.options.includes(legacyEffort)
        ? legacyEffort
        : thinking.defaultOption
      : args.thinkingOption;
  if (!thinking.options.includes(thinkingOption))
    throw new DiagnosticFailure('invalid_options', '所选模型不支持此思考选项', {
      feedback: { id: 'runOptionsInvalid' },
    });
  const { createHarnessProvider, SkillCatalog, executeHarness } =
    await import('./agent/harness-execution.js');
  const skills = (skillCatalog ??= new SkillCatalog(skillsPath, guideStore));
  const arm = test && process.env.FW_E2E_CHAPTER_SESSION;
  const headerTrial = arm
    ? (await import('./chapter-session-probe.js')).chapterSessionProbe(
        arm,
        stateRoot,
        () => runs.stop(id, report),
        process.env.FW_E2E_CHAPTER_SESSION_TARGET === '10' ? 10 : 1,
      )
    : undefined;
  const provider = createHarnessProvider(profile, key, thinkingOption, headerTrial?.provider);
  const selectedChapterId =
    view.session.bookId && isId(chapterId)
      ? (
          await workspace
            .readDocument(view.session.bookId, { type: 'chapter', id: chapterId })
            .catch(() => undefined)
        )?.id
      : undefined;
  startup.signal.throwIfAborted();
  assertCurrent();
  const started = runs.start(
    id,
    prompt,
    async (ctx) => {
      headerTrial?.attach(ctx, workspace);
      const delegation = !test || process.env.FW_TEST_DISABLE_DELEGATION !== '1';
      try {
        await executeHarness(
          ctx,
          { prompt, provider, selectedChapterId, references, delegation },
          {
            workspace,
            files,
            skills,
            guideStore,
            bookMaintenance,
            writingArtifacts,
            attachment: (sessionId, attachmentId) => runs.attachment(sessionId, attachmentId),
            fetchWithElectron,
            aigcBackend,
          },
        );
      } finally {
        headerTrial?.flush();
      }
    },
    provider.effort,
    report,
    epoch,
    references.map(({ attachment }) => attachment),
    provider.thinkingOption,
  );
  if (view.session.bookId) dreamProfiles.set(view.session.bookId, [model]);
  return started;
}
const gates = new Map<string, Gate>();
const testReviewDetailGates = new Map<string, { promise: Promise<void>; resolve: () => void }>();
function holdTestReviewDetail(sessionId: string) {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  testReviewDetailGates.set(sessionId, { promise, resolve });
}
function releaseTestReviewDetail(sessionId: string) {
  testReviewDetailGates.get(sessionId)?.resolve();
  testReviewDetailGates.delete(sessionId);
}
async function createSession(bookId?: string, cwd?: string, report = diagnostic) {
  if (bookId !== undefined) {
    return runs.create({ cwd: workspace.bookRoot(bookId), bookId }, '新会话', report, () =>
      workspace.readDocument(bookId, { type: 'book', id: bookId }),
    );
  }
  if (!cwd || !(await stat(cwd)).isDirectory())
    throw new FeedbackError('请选择工作目录', { id: 'runSelectWorkspace' });
  return runs.create(
    { cwd: await realpath(cwd) },
    cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd,
    report,
  );
}
async function writeReply<T extends WriteReport>(pending: Promise<T>): Promise<T> {
  const report = await pending;
  return report.errorFeedback ? { ...report, errorFeedback: report.errorFeedback } : report;
}

function checkReviewAccess({ bookId, sessionId, runId }: EditReviewRun) {
  if (!isId(runId)) throw new DiagnosticFailure('input_validation', '无效审阅轮次');
  const activeRun = runs.reviewAccess(bookId, sessionId);
  if (!reviewAvailable) throw new DiagnosticFailure('unavailable', '改动审阅记录暂不可用');
  return activeRun === runId;
}

async function decideReview(args: EditReviewDecision) {
  const session = runs.get(args.sessionId).session;
  const epoch = runs.targetEpoch(session);
  await workspace.checkedRoot(args.bookId);
  if (runs.targetEpoch(session) !== epoch)
    throw new DiagnosticFailure('unavailable', '作品已移动', {
      feedback: { id: 'runWorkspaceUnavailable' },
    });
  checkReviewAccess(args);
  if (args.action !== 'keep' && args.action !== 'undo')
    throw new DiagnosticFailure('input_validation', '无效审阅操作');
  if (typeof args.reviewVersion !== 'string' || !/^[a-f0-9]{64}$/.test(args.reviewVersion))
    throw new DiagnosticFailure('input_validation', '无效审阅版本');
  const id = args.decisionId ?? randomUUID();
  if (reviewDecisions.has(id)) throw new DiagnosticFailure('unavailable', '该审阅操作正在处理');
  const controller = new AbortController();
  const result = editReviews.decide(args, workspace, controller.signal);
  reviewDecisions.set(id, { bookId: args.bookId, sessionId: args.sessionId, controller, result });
  try {
    return await result;
  } finally {
    reviewDecisions.delete(id);
  }
}

async function handle(
  method: string,
  args: any,
  report: ReportDiagnostic,
  requestId?: string,
): Promise<unknown> {
  if (probe && method === 'test.readProbe') {
    if (args?.evictBodies) workspace.discardIndex(true);
    return probe.inspect(args);
  }
  const waiting = probe && performance.now();
  probe?.add('ipc:' + method);
  if (method === extendReadMethod) {
    const accepted = viewReads.extend(args);
    if (accepted === true) probe?.add('extended');
    return accepted;
  }
  if (method === cancelReadMethod) {
    if (viewReads.cancel(args.id)) probe?.add('cancelled');
    return;
  }
  if (method === 'shutdown') {
    startup.abort();
    await ready.catch(() => {});
    return handleReady(method, args, report, requestId);
  }
  const required = readyFor(method, args?.bookId);
  const dispatch = (read?: ViewReadContext) => {
    startup.signal.throwIfAborted();
    checkPendingRemoval(method === 'internal.transferStart' ? args?.input?.bookId : args?.bookId);
    if (waiting !== undefined) probe?.add('waitMs:' + method, performance.now() - waiting);
    if (probe) {
      const scope =
        method === 'book.doc.read'
          ? 'document'
          : method === 'book.navigation.read'
            ? 'navigation'
            : method === 'book.diagnostics.read'
              ? 'diagnostics'
              : method === 'library.list'
                ? 'library'
                : undefined;
      if (scope) return probe.run(scope, () => handleReady(method, args, report, requestId, read));
    }
    return handleReady(method, args, report, requestId, read);
  };
  if (isViewReadMethod(method) && args?.read)
    return viewReads.run(
      args.read,
      method === 'library.list' ? undefined : args.bookId,
      dispatch,
      required,
    );
  await required;
  return dispatch();
}

async function handleReady(
  method: string,
  args: any,
  report: ReportDiagnostic,
  requestId?: string,
  read?: ViewReadContext,
): Promise<unknown> {
  switch (method) {
    case 'ping':
      return { pid: process.pid, libraryRoot };
    case 'internal.exportTitle':
      return (await workspace.readDocument(args.bookId, { type: 'book', id: args.bookId })).fields.title;
    case 'internal.transferStart':
      return transfers.start(args.input, args.file, args.selectedStamp);
    case transferMethods.list:
      return transfers.snapshot();
    case transferMethods.cancel:
      return transfers.cancel(args?.taskId);
    case 'test.holdTransfer': {
      if (!test) throw new Error('仅在 E2E 模式可用');
      heldTransfers?.forEach((gate) => gate.release());
      heldTransfers = args.hold ? new Set() : undefined;
      return;
    }
    case 'library.list': {
      const reconcile = read?.begin().reconcile || args?.reconcile;
      return bookCopies.libraryView(
        () => bookDeletions.libraryView(read?.signal, reconcile),
        read?.signal,
      );
    }
    case bookDreamsStartMethod:
      for (const [id, choices] of Object.entries((args ?? {}) as BookDreamProfileChoices)) {
        if (Array.isArray(choices)) dreamProfiles.set(id, choices.filter(isModelReference));
      }
      if (!dreaming && !dreamLife.signal.aborted) {
        dreaming = true;
        runBookDreams();
      }
      return;
    case duplicateBookMethod: {
      const gate = test && testCopyGate;
      return bookCopies.start(args?.bookId, gate ? () => gate.ready : undefined);
    }
    case 'book.create':
      return workspace.createBook(args, report);
    case 'book.read':
      return workspace.readBook(args.bookId);
    case 'book.navigation.read':
      return workspace.readNavigation(args.bookId, read?.signal, read?.begin);
    case 'book.diagnostics.read': {
      if (read) return workspace.readDiagnostics(args.bookId, read.signal, read.begin);
      workspaceDiagnostic?.controller.abort();
      const scan = { scanId: args.scanId as string, controller: new AbortController() };
      workspaceDiagnostic = scan;
      try {
        return await workspace.readDiagnostics(args.bookId, scan.controller.signal);
      } finally {
        if (workspaceDiagnostic === scan) workspaceDiagnostic = undefined;
      }
    }
    case 'book.diagnostics.cancel':
      if (workspaceDiagnostic && workspaceDiagnostic.scanId === args?.scanId)
        workspaceDiagnostic.controller.abort();
      return;
    case 'internal.bookDirectory':
      return workspace.checkedRoot(args?.bookId);
    case 'internal.attachmentPath':
      return runs.attachment(args?.sessionId, args?.attachmentId)?.path;
    case 'book.doc.read':
      if (args.foreground === true) editReviews.prioritize(args.bookId, args.doc);
      return workspace.readDocument(
        args.bookId,
        args.doc as DocRef,
        read?.signal,
        args.foreground === true,
        read?.begin,
      );
    case 'book.doc.write': {
      const { bookId, doc, review, autosaveId } = args as DesktopDocumentWrite;
      return writeReply(workspace.writeDesktopDocument(bookId, doc, report, review, autosaveId));
    }
    case 'book.changes.write':
      return writeReply(workspace.writeDesktopChanges(args.bookId, args.changes as Change[], report));
    case 'book.doc.delete':
      return writeReply(workspace.deleteDocument(args.bookId, args.doc as DocRef, undefined, report));
    case 'book.delete':
      return bookDeletions.move(args?.bookId, report);
    case 'book.restore':
      return bookDeletions.restore(args?.bookId, report);
    case 'book.purge':
      return bookDeletions.purge(args?.bookId, report);
    case runtimeProjectMethod:
      return runs.project(args);
    case 'runtime.snapshot':
      return runs.snapshot(args?.bookId);
    case 'runtime.after':
      return journal.after(args.cursor);
    case 'review.snapshot': {
      const scope = args as EditReviewScope;
      await workspace.checkedRoot(scope.bookId);
      const activeRun = runs.reviewAccess(scope.bookId, scope.sessionId);
      if (!reviewAvailable) return { runs: [], unavailable: true };
      const snapshot = editReviews.snapshot(scope);
      return {
        ...snapshot,
        runs: snapshot.runs.map((run) => ({ ...run, running: run.runId === activeRun })),
      };
    }
    case 'review.bookSnapshot': {
      const bookId: unknown = args?.bookId;
      if (!isId(bookId)) throw new DiagnosticFailure('input_validation', '无效作品 ID');
      read?.begin();
      await workspace.checkedRoot(bookId);
      read?.signal.throwIfAborted();
      if (!reviewAvailable) return { runs: [], unavailable: true };
      const snapshot = editReviews.snapshot({ bookId });
      const rows = snapshot.runs.flatMap((run) => {
        try {
          const activeRun = runs.reviewAccess(bookId, run.sessionId);
          return [{ ...run, running: run.runId === activeRun }];
        } catch {
          return [];
        }
      });
      return { ...snapshot, runs: rows };
    }
    case 'review.detail': {
      const run = args as EditReviewRun;
      read?.begin();
      await workspace.checkedRoot(run.bookId);
      read?.signal.throwIfAborted();
      checkReviewAccess(run);
      const hold = test && testReviewDetailGates.get(run.sessionId);
      if (hold) await waitForRead(hold.promise, read?.signal);
      const detail = await editReviews.detail(run, workspace, read?.signal, args.priority);
      return { ...detail, running: checkReviewAccess(run) };
    }
    case 'review.decide':
      return decideReview(args as EditReviewDecision);
    case 'review.cancel':
      reviewDecisions.get(args.decisionId)?.controller.abort();
      return;
    case 'session.create':
      return createSession(args?.bookId, args?.cwd, report);
    case 'session.start':
      try {
        return await startSession(args, report, requestId);
      } catch (error) {
        report('run.rejected', { reason: classified(error) });
        throw error;
      }
    case inlineCompletionMethods.suggest: {
      const service = await (inlineCompletion ??= createInlineCompletion());
      startup.signal.throwIfAborted();
      return service.suggest(args as InlineCompletionRequest | undefined, report, requestId);
    }
    case inlineCompletionMethods.cancel:
      if (typeof args?.id === 'string') (await inlineCompletion)?.cancel(args.id);
      return;
    case aigcSettingsMethods.get:
      return aigcSettings.get();
    case aigcSettingsMethods.choose:
      return aigcSettings.choose(args?.mode);
    case guideMethods.settings:
      return guideStore.settings();
    case guideMethods.list:
      return guideStore.list();
    case guideMethods.toggle:
      return guideStore.toggle(args?.enabled, args?.id);
    case guideMethods.save:
      return guideStore.save(args?.id, args?.text);
    case guideMethods.restore:
      return guideStore.restore(args?.ids);
    case 'profiles.list':
      await ensureProfiles();
      return profiles.snapshot();
    case 'profiles.save': {
      await ensureProfiles();
      const profile = await profiles.save(args, requestId);
      journal.emit({ type: 'profiles-change' });
      return profile;
    }
    case 'profiles.delete':
      await ensureProfiles();
      await profiles.remove(args.id);
      journal.emit({ type: 'profiles-change' });
      return profiles.snapshot();
    case 'profiles.activate':
      await ensureProfiles();
      await profiles.activate(args.id);
      journal.emit({ type: 'profiles-change' });
      return profiles.snapshot();
    case 'profiles.check': {
      await ensureProfiles();
      const { checkProvider } = await import('./agent/provider.js');
      if (args.profileId !== undefined) {
        const { profile, key } = await profiles.resolveFirstModel(args.profileId, requestId);
        const result = await checkProvider(profile, key, AbortSignal.timeout(58_000), report);
        return { ...result, model: profile.model };
      }
      const { profile, key } = await (args.draft
        ? profiles.resolveDraft(args.draft, requestId)
        : profiles.resolve(args.model, requestId, false));
      return checkProvider(profile, key, AbortSignal.timeout(58_000), report);
    }
    case 'profiles.discover':
      await ensureProfiles();
      return profiles.discoverDraft(args, requestId);
    case 'session.stop':
      return runs.stop(args.id, report);
    case 'session.delete':
      return runs.remove(args.id, report);
    case 'shutdown':
      dreamLife.abort();
      workspaceDiagnostic?.controller.abort();
      clearTimeout(dreamTimer);
      closeWatcher?.();
      (await inlineCompletion?.catch(() => undefined))?.cancel();
      for (const { controller } of reviewDecisions.values()) controller.abort();
      await Promise.all([
        bookDeletions.settle(),
        cleanup,
        transfers.shutdown(),
        runs.stopAll(),
        aigcSettings.stop(),
        guideStore.settle(),
        Promise.allSettled([...reviewDecisions.values()].map((entry) => entry.result)),
      ]);
      return;
    case 'test.holdSave': {
      if (!test) throw new Error('仅在 E2E 模式可用');
      if (args.hold !== undefined) {
        testSaveGate?.gate.release();
        testSaveGate = args.hold ? { gate: new Gate(), reached: false } : undefined;
      }
      return testSaveGate?.reached ?? false;
    }
    case 'test.holdCopy': {
      if (!test) throw new Error('仅在 E2E 模式可用');
      testCopyGate?.gate.release();
      testCopyGate = undefined;
      if (args.hold) {
        const gate = new Gate();
        testCopyGate = { gate, ready: gate.wait(new AbortController().signal) };
      }
      return;
    }
    case 'test.crash': {
      if (!test) throw new Error('仅在 E2E 模式可用');
      process.exit(23);
    }
    case 'test.start': {
      if (!test) throw new Error('仅在 E2E 模式可用');
      const { draftChapter } = await import('./agent/draft.js');
      const {
        bookId,
        chapterId,
        addSubject = true,
        reviewAssets = false,
        reviewOutline,
        reviewOutlineNext,
        holdNextReviewDetail = false,
      } = args;
      const session = args.sessionId ? runs.get(args.sessionId).session : await createSession(bookId);
      await workspace.checkedRoot(bookId);
      if (session.bookId !== bookId || runs.reviewAccess(bookId, session.id))
        throw new Error('测试会话不可用');
      const gate = new Gate(),
        finish = new Gate();
      gates.set(`${session.id}:next`, gate);
      gates.set(`${session.id}:finish`, finish);
      const { runId } = runs.start(
        session.id,
        '测试章节续写',
        async (ctx) => {
          const recordReview =
            reviewAssets || typeof reviewOutline === 'string' || typeof reviewOutlineNext === 'string';
          const origin = () => ({ bookId, sessionId: session.id, runId: ctx.id, callId: randomUUID() });
          const write = async (changes: Change[], review = false) => {
            const report = await workspace.writeChanges(
              bookId,
              changes,
              ctx.signal,
              [],
              ctx.diagnostic,
              false,
              undefined,
              review ? { origin: origin() } : undefined,
            );
            if (report.error) throw new Error(report.error);
          };
          const reviewSubject = { type: 'subject', id: 'review-subject' } as const;
          try {
            if (typeof reviewOutline === 'string') {
              const outline = await workspace.readDocument(bookId, { type: 'outline', id: 'outline' });
              await write([{ ...outline, expect: outline.revision, body: reviewOutline }], true);
            }
            if (addSubject) {
              await write([
                {
                  type: 'subject',
                  id: 'tidal-key',
                  expect: null,
                  fields: { name: '潮汐钥匙', kind: 'item' },
                  body: '等待潮水退去时出现。',
                },
              ]);
            }
            if (reviewAssets) {
              await write(
                [
                  {
                    ...reviewSubject,
                    expect: null,
                    fields: { name: '守塔人', kind: 'character' },
                    body: '总在天黑之前点灯。',
                  },
                  {
                    type: 'clue',
                    id: 'review-clue',
                    expect: null,
                    fields: {
                      title: '缺了一声的钟',
                      subjectIds: [reviewSubject.id],
                      setupChapterId: chapterId,
                    },
                    body: '守夜那晚少敲了一声钟。',
                  },
                ],
                true,
              );
            }
            const provider = new ScriptedProvider([
              // The large-book fixture has earlier chapters eligible for a selection turn.
              ...(args.plan
                ? [() => ({ role: 'assistant' as const, text: '无需回读', calls: [] })]
                : []),
              async ({ onText, signal }) => {
                onText('海面亮了。');
                await gate.wait(signal);
                if (typeof reviewOutlineNext === 'string') {
                  if (holdNextReviewDetail) holdTestReviewDetail(session.id);
                  const outline = await workspace.readDocument(
                    bookId,
                    { type: 'outline', id: 'outline' },
                    signal,
                  );
                  await write([{ ...outline, expect: outline.revision, body: reviewOutlineNext }], true);
                }
                if (reviewAssets) {
                  const subject = await workspace.readDocument(bookId, reviewSubject, signal);
                  await write(
                    [{ ...subject, expect: subject.revision, body: '总在听到第二声钟后点灯。' }],
                    true,
                  );
                }
                onText('潮水开始退却。');
                await finish.wait(signal);
                if (args.fail) throw new Error('测试模型中断');
                return { role: 'assistant', text: '海面亮了。潮水开始退却。', calls: [] };
              },
            ]);
            await draftChapter(
              workspace,
              recordReview ? { ...ctx, callId: randomUUID() } : ctx,
              provider,
              chapterId,
              'append',
              '续写一个潮汐场景',
              { plan: args.plan },
            );
          } finally {
            releaseTestReviewDetail(session.id);
            gates.delete(`${session.id}:next`);
            gates.delete(`${session.id}:finish`);
          }
        },
        'high',
      );
      return { sessionId: session.id, runId };
    }
    case 'test.release': {
      if (!test) throw new Error('仅在 E2E 模式可用');
      if (args.step === 'review-detail') releaseTestReviewDetail(args.sessionId);
      else gates.get(`${args.sessionId}:${args.step}`)?.release();
      return true;
    }
    default:
      throw new Error(`未知请求：${method}`);
  }
}
port.on(
  'message',
  async ({
    data,
  }: {
    data:
      RpcRequest | { secretTicket: number; key?: string; error?: string; feedback?: FeedbackMessage };
  }) => {
    if ('secretTicket' in data) {
      const pending = pendingSecrets.get(data.secretTicket);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingSecrets.delete(data.secretTicket);
      if (data.key) pending.resolve(data.key);
      else
        pending.reject(
          new DiagnosticFailure('credential_unavailable', data.error || '无法解密 API Key', {
            feedback: data.feedback ?? (!data.error ? { id: 'credentialDecryptionFailed' } : undefined),
          }),
        );
      return;
    }
    const tracked = isDiagnosticMethod(data.method),
      started = performance.now();
    const report = diagnosticScope(diagnostic, { requestId: data.requestId });
    if (tracked) report('ipc.worker.started', { method: data.method });
    let outcome = 'ok',
      reason: string | undefined;
    let responseFields: DiagnosticFields = {};
    try {
      const result = await handle(data.method, data.args, report, data.requestId);
      if (probe) await probe.pause('reply:' + data.method);
      if (tracked) responseFields = responseDiagnostic(data.method, result);
      post({ id: data.id, result });
    } catch (error) {
      reason = classified(error);
      outcome = reason === 'cancelled' ? 'cancelled' : 'failed';
      const feedback = error instanceof Error ? feedbackOf(error) : ({ id: 'backendFailed' } as const);
      post({
        id: data.id,
        error: error instanceof Error ? error.message : '后台请求失败',
        reason,
        ...(feedback && { feedback }),
      });
    } finally {
      if (tracked)
        report('ipc.worker.finished', {
          method: data.method,
          outcome,
          reason,
          ...responseFields,
          elapsedMs: elapsed(started),
        });
    }
  },
);
