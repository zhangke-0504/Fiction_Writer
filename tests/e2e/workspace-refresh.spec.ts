import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { initializeHistory } from '../../electron/library-history';
import type {
  DesktopChangesWriteReport,
  DesktopDocumentWriteReport,
  Manuscript,
  RuntimeView,
} from '../../shared/contracts';
import type { Push, ReadCoverage, ViewRead } from '../../shared/rpc';
import { readDiagnostics } from './diagnostic-files';
import { firstWindowInChinese } from './interface-language';
import { holdWorkspaceReply, manualSaves } from './workspace-ipc';

const a = 'book-a';
const b = 'book-b';
const chapter = 'one';
const title = (bookId: string) => `刷新夹具 ${bookId}`;
const chapterTitle = '刷新测试章';
const nextChapter = 'two';
const nextChapterTitle = '排序测试章';
const chapterText = (body: string, name = chapterTitle, order = 1) =>
  `---\ntitle: ${name}\norder: ${order}\n---\n${body}\n`;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const editor = (page: Page) => page.getByLabel('Markdown 编辑器', { exact: true });
const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([method, args]) => window.fw.request<T>(method, args), [method, args] as const);

const workspaceReads = [
  'book.navigation.read',
  'book.doc.read',
  'book.diagnostics.read',
  'review.bookSnapshot',
  'review.detail',
];

type Notice = Push & { seq: number; workerId: string; changeId: string; bookId: string };
type Read = { method: string; cursor?: number; workerId?: string; request?: ViewRead };
type Probe = {
  pushes: Push[];
  reads: Read[];
  holdBookChanges: boolean;
  snapshotGate?: { promise: Promise<void>; resolve: () => void };
  send: (...pushes: Push[]) => void;
};
type MainProbe = typeof globalThis & { refreshProbe: Probe };

async function instrument(app: ElectronApplication) {
  await app.evaluate(
    ({ BrowserWindow, ipcMain }, { bookId, methods }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const send = contents.send.bind(contents);
      const state: Probe = ((globalThis as MainProbe).refreshProbe = {
        pushes: [],
        reads: [],
        holdBookChanges: false,
        send: (...pushes) => pushes.forEach((push) => send('fw:push', push)),
      });
      contents.send = (channel, ...args) => {
        if (channel === 'fw:push') {
          const push = args[0] as Push;
          // Measure explicit refresh causes, not host window focus.
          if (push.type === 'focus') return;
          state.pushes.push(push);
          if (state.holdBookChanges && push.type === 'book-change') return;
        }
        send(channel, ...args);
      };

      type Handler = (
        event: Electron.IpcMainInvokeEvent,
        method: string,
        args?: { bookId?: string },
      ) => Promise<{ result?: RuntimeView }>;
      const channel = 'fw:request';
      const original = (
        ipcMain as typeof ipcMain & { _invokeHandlers: Map<string, Handler> }
      )._invokeHandlers.get(channel)!;
      ipcMain.removeHandler(channel);
      ipcMain.handle(
        channel,
        async (event, method: string, args?: { bookId?: string; read?: ViewRead }) => {
          if (args?.bookId !== bookId || !methods.includes(method)) return original(event, method, args);
          const observation: Read = { method, request: args.read };
          state.reads.push(observation);
          const runtime = method === 'runtime.snapshot' || method === 'runtime.project';
          if (runtime) await state.snapshotGate?.promise;
          const reply = await original(event, method, args);
          if (runtime) {
            observation.cursor = reply.result?.cursor;
            observation.workerId = reply.result?.workerId;
          }
          return reply;
        },
      );
    },
    { bookId: b, methods: [...workspaceReads, 'runtime.snapshot', 'runtime.project'] },
  );

  return {
    pushes: () => app.evaluate(() => (globalThis as MainProbe).refreshProbe.pushes),
    reads: () => app.evaluate(() => (globalThis as MainProbe).refreshProbe.reads),
    holdBookChanges: () =>
      app.evaluate(() => {
        (globalThis as MainProbe).refreshProbe.holdBookChanges = true;
      }),
    send: (...pushes: Push[]) =>
      app.evaluate((_, pushes) => (globalThis as MainProbe).refreshProbe.send(...pushes), pushes),
    pauseSnapshots: () =>
      app.evaluate(() => {
        (globalThis as MainProbe).refreshProbe.snapshotGate = Promise.withResolvers<void>();
      }),
    resumeSnapshots: () =>
      app.evaluate(() => {
        const state = (globalThis as MainProbe).refreshProbe;
        state.snapshotGate?.resolve();
        state.snapshotGate = undefined;
      }),
  };
}

type Instrument = Awaited<ReturnType<typeof instrument>>;

async function launch(root: string, sortOrders?: readonly [number, number]) {
  for (const id of [a, b]) {
    const dir = join(root, 'library', id);
    await mkdir(join(dir, 'chapters'), { recursive: true });
    await writeFile(join(dir, 'book.md'), `---\ntitle: ${title(id)}\n---\n测试简介。\n`);
    await writeFile(join(dir, 'outline.md'), '# 初始大纲\n');
    await writeFile(
      chapterFile(root, id),
      chapterText('初始正文。', chapterTitle, id === b ? sortOrders?.[0] : undefined),
    );
    if (id === b && sortOrders) {
      await writeFile(
        join(dir, 'chapters', `${nextChapter}.md`),
        chapterText('相邻章节。', nextChapterTitle, sortOrders[1]),
      );
    }
    // Keep creation of the initial history out of the measured watcher sequence.
    await initializeHistory(dir, '2024-01-01T00:00:00.000Z');
  }
  return electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
}

const chapterFile = (root: string, id: string) => join(root, 'library', id, 'chapters', `${chapter}.md`);

async function idle(page: Page) {
  // Let React effects and the deferred diagnostic enqueue run, without a wall-clock sleep.
  await page.evaluate(() => new Promise<void>((done) => requestIdleCallback(() => done())));
}

async function cursor(probe: Instrument, after = 0) {
  return (await probe.reads()).slice(after).reduce((max, read) => Math.max(max, read.cursor ?? -1), -1);
}

async function notice(probe: Instrument, bookId: string, after: number) {
  const match = async () =>
    (await probe.pushes()).find(
      (e): e is Notice =>
        e.type === 'book-change' && e.bookId === bookId && typeof e.seq === 'number' && e.seq > after,
    );
  await expect.poll(match).toBeDefined();
  return (await match())!;
}

const release = (page: Page, sessionId: string, step: 'next' | 'finish') =>
  rpc(page, 'test.release', { sessionId, step });

async function start(page: Page, bookId: string, reviewOutline?: string) {
  const { sessionId, runId } = await rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
    bookId,
    chapterId: chapter,
    addSubject: false,
    reviewOutline,
  });
  await expect
    .poll(
      async () =>
        (await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId })).sessions.find(
          ({ run }) => run?.id === runId,
        )?.run?.preview?.chapterId,
    )
    .toBe(chapter);
  return sessionId;
}

async function ready(page: Page, probe: Instrument, section: string, expected: string, review = false) {
  await button(page, title(b)).click();
  await button(page, section).click();
  await expect(editor(page)).toContainText(expected);
  await expect.poll(() => cursor(probe)).toBeGreaterThanOrEqual(0);
  await expect
    .poll(async () => (await probe.reads()).map(({ method }) => method))
    .toContain('book.diagnostics.read');
  if (review)
    await expect
      .poll(async () => (await probe.reads()).map(({ method }) => method))
      .toContain('review.detail');
  await idle(page);
  // The initial snapshot may have finished before already delivered startup
  // pushes. Replaying one as the next test event would correctly be ignored.
  await expect
    .poll(async () => {
      const pushed = (await probe.pushes()).reduce(
        (max, event) => (typeof event.seq === 'number' ? Math.max(max, event.seq) : max),
        0,
      );
      return (await cursor(probe)) >= pushed;
    })
    .toBe(true);
}

const sameJournal = (fields: Record<string, unknown>, e: Notice) =>
  fields.journalSeq === e.seq && fields.workerId === e.workerId;

async function receive(root: string, ...notices: Notice[]) {
  await expect
    .poll(async () => {
      const front = await readDiagnostics(root, 'frontend');
      return notices.every((e) =>
        front.some(
          ({ event, fields }) =>
            event === 'ui.book_change_received' &&
            sameJournal(fields, e) &&
            fields.changeId === e.changeId,
        ),
      );
    })
    .toBe(true);
}

test('managed and watcher changes in another book consume their sequence without rereading the open book', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    const probe = await instrument(app);
    const revised = '# 待审的大纲\n';
    await start(page, b, revised);
    // B's own commit and its delayed watcher notification must precede the measurement.
    await expect
      .poll(async () =>
        (await readDiagnostics(root, 'backend')).some(
          ({ event, fields }) => event === 'workspace.notified' && fields.reason === 'watcher',
        ),
      )
      .toBe(true);
    await button(page, title(a)).click();
    const sessionId = await start(page, a);
    await button(page, '返回书库').click();
    await ready(page, probe, '大纲', '待审的大纲', true);

    const before = await cursor(probe);
    const readStart = (await probe.reads()).length;
    await probe.pauseSnapshots();
    await release(page, sessionId, 'next');
    await release(page, sessionId, 'finish');
    const managed = await notice(probe, a, before);
    const watched = await notice(probe, a, managed.seq);
    const publications = async () => {
      const back = await readDiagnostics(root, 'backend');
      return [managed, watched].map(
        (e) =>
          back.find(
            ({ event, fields }) =>
              event === 'workspace.notified' && sameJournal(fields, e) && fields.changeId === e.changeId,
          )?.fields.reason,
      );
    };
    await expect.poll(publications).toEqual(['managed', 'watcher']);
    expect(
      (await readDiagnostics(root, 'backend')).some(
        ({ event, fields }) =>
          event === 'workspace.document.committed' &&
          fields.changeId === managed.changeId &&
          fields.docType === 'chapter',
      ),
    ).toBe(true);
    expect(await readFile(join(root, 'library', b, 'outline.md'), 'utf8')).toBe(revised);

    await receive(root, managed, watched);
    await probe.resumeSnapshots();
    await expect.poll(() => cursor(probe, readStart)).toBeGreaterThanOrEqual(watched.seq);
    await idle(page);

    // A standalone watcher event must also schedule a snapshot, without help from run activity.
    const aRuntime = () => rpc<RuntimeView>(page, 'runtime.snapshot', { bookId: a });
    await expect
      .poll(
        async () =>
          (await aRuntime()).sessions.find(({ session }) => session.id === sessionId)?.run?.status,
      )
      .toBe('completed');
    const afterRun = (await aRuntime()).cursor;
    await expect.poll(() => cursor(probe)).toBe(afterRun);
    await idle(page);
    const watchStart = (await probe.reads()).length;
    await writeFile(join(root, 'library', a, 'outline.md'), '# ???????\n');
    const external = await notice(probe, a, afterRun);
    expect(external.seq).toBe(afterRun + 1);
    await receive(root, external);
    await expect.poll(() => cursor(probe, watchStart)).toBe(external.seq);
    await idle(page);

    const reads = (await probe.reads()).slice(readStart).map(({ method }) => method);
    expect(reads.filter((method) => workspaceReads.includes(method))).toEqual([]);
    const frontend = await readDiagnostics(root, 'frontend');
    expect(
      frontend.filter(
        ({ event, fields }) =>
          event === 'ui.sequence_gap' &&
          fields.workerId === watched.workerId &&
          fields.journalSeq > before,
      ),
    ).toEqual([]);
  } finally {
    await app.close();
  }
});

async function expectReload(
  root: string,
  notice: Notice,
  reason: 'book_change' | 'sequence_gap' | 'snapshot_advanced',
  area = 'workspace',
) {
  await expect
    .poll(async () =>
      (await readDiagnostics(root, 'frontend')).some(
        ({ event, fields }) =>
          event === 'ui.reload.finished' &&
          fields.area === area &&
          fields.reason === reason &&
          fields.outcome === 'ok' &&
          sameJournal(fields, notice),
      ),
    )
    .toBe(true);
}

test('cross-book sequence consumption preserves same-book changes, push gaps, and snapshot recovery', async ({}, info) => {
  test.setTimeout(60_000);
  const root = info.outputPath('app');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    await manualSaves(page);
    const probe = await instrument(app);
    await ready(page, probe, chapterTitle, '初始正文。');
    await probe.holdBookChanges();
    await probe.pauseSnapshots();
    const base = await cursor(probe);
    const write = async (bookId: string, body: string, after: number) => {
      await writeFile(chapterFile(root, bookId), chapterText(body));
      const next = await notice(probe, bookId, after);
      expect(next.seq).toBe(after + 1);
      return next;
    };

    const firstA = await write(a, '另一部作品先更新。', base);
    const cleanB = await write(b, '本书干净正文的更新。', firstA.seq);
    const secondA = await write(a, '另一部作品再次更新。', cleanB.seq);
    // Deliver all three before the runtime refresh timer runs; the last A must not replace B's trigger.
    await probe.send(firstA, cleanB, secondA);
    await receive(root, firstA, cleanB, secondA);
    await expect(editor(page)).toContainText('本书干净正文的更新。');
    await expectReload(root, cleanB, 'book_change');
    await probe.resumeSnapshots();
    await expectReload(root, cleanB, 'book_change', 'runtime');
    expect(
      (await readDiagnostics(root, 'frontend')).filter(
        ({ event, fields }) => event === 'ui.sequence_gap' && fields.journalSeq > base,
      ),
    ).toEqual([]);

    await probe.pauseSnapshots();
    const missedB = await write(b, '丢失推送仍能找回的正文。', secondA.seq);
    const revealingA = await write(a, '揭示断档的另一部作品。', missedB.seq);
    await probe.send(revealingA);
    await receive(root, revealingA);
    await expectReload(root, revealingA, 'sequence_gap');
    await expect(editor(page)).toContainText('丢失推送仍能找回的正文。');
    expect(
      (await readDiagnostics(root, 'frontend')).some(
        ({ event, fields }) =>
          event === 'ui.sequence_gap' &&
          fields.via === 'push' &&
          fields.expectedSeq === missedB.seq &&
          sameJournal(fields, revealingA),
      ),
    ).toBe(true);
    await probe.resumeSnapshots();
    await expectReload(root, revealingA, 'sequence_gap', 'runtime');

    await editor(page).fill('作者的未保存草稿。');
    const unseenB = await write(b, '只有快照游标暴露的磁盘正文。', revealingA.seq);
    // A runtime-only nudge requests a real snapshot without first invalidating the workspace.
    await probe.send({ type: 'runtime-change' });
    await expectReload(root, unseenB, 'snapshot_advanced');
    await expect(page.getByText('磁盘上的文档已变化，未保存的文字仍保留。')).toBeVisible();
    await expect(editor(page)).toContainText('作者的未保存草稿。');
    await expect(button(page, '保存')).toBeDisabled();
    expect(await readFile(chapterFile(root, b), 'utf8')).toContain('只有快照游标暴露的磁盘正文。');
  } finally {
    await app.close();
  }
});

test('unconfirmed notification metadata and a fresh Worker keep the conservative refresh path', async ({}, info) => {
  test.setTimeout(60_000);
  const root = info.outputPath('app');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    const probe = await instrument(app);
    await ready(page, probe, chapterTitle, '初始正文。');
    await probe.holdBookChanges();
    const navigationCount = async () =>
      (await probe.reads()).filter(({ method }) => method === 'book.navigation.read').length;
    const cases: [string, Partial<Notice>][] = [
      ['unknown book', { bookId: undefined }],
      ['invalid book ID', { bookId: 'bad id' }],
      ['missing sequence', { seq: undefined }],
      ['missing Worker ID', { workerId: undefined }],
      ['changed Worker ID', { workerId: 'unrecognized-worker' }],
      ['case-only difference', { bookId: b.toUpperCase() }],
    ];
    let base = await cursor(probe);
    for (const [label, overrides] of cases) {
      await test.step(label, async () => {
        await probe.pauseSnapshots();
        const before = await navigationCount();
        const readStart = (await probe.reads()).length;
        await writeFile(chapterFile(root, a), chapterText(label));
        const published = await notice(probe, a, base);
        expect(published.seq).toBe(base + 1);
        // Change only delivery metadata; the worker still has the real, monotone journal.
        await probe.send({ ...published, ...overrides });
        await expect.poll(navigationCount).toBeGreaterThan(before);
        await probe.resumeSnapshots();
        await expect.poll(() => cursor(probe, readStart)).toBe(published.seq);
        await idle(page);
        base = published.seq;
      });
    }

    await probe.pauseSnapshots();
    let before = await navigationCount();
    await probe.send({ type: 'focus' });
    await expect.poll(navigationCount).toBeGreaterThan(before);
    before = await navigationCount();
    await probe.send({ type: 'profiles-change' });
    await expect.poll(navigationCount).toBeGreaterThan(before);

    // Let the new Worker start, but keep the renderer from establishing a snapshot baseline.
    before = await navigationCount();
    await expect(rpc(page, 'test.crash')).rejects.toThrow(/后台进程已退出/);
    await expect.poll(navigationCount).toBeGreaterThan(before);
    const reset = (await probe.pushes()).findLast(({ type }) => type === 'backend-reset');
    expect(reset?.workerId).toBeTruthy();
    await expect
      .poll(async () =>
        (await readDiagnostics(root, 'backend')).some(
          ({ event, fields }) => event === 'worker.ready' && fields.workerId === reset?.workerId,
        ),
      )
      .toBe(true);
    before = await navigationCount();
    await writeFile(chapterFile(root, a), chapterText('新 Worker 的第一条通知。'));
    const firstInEpoch = async () =>
      (await probe.pushes()).find(
        (push) => push.type === 'book-change' && push.workerId === reset?.workerId && push.bookId === a,
      ) as Notice | undefined;
    await expect.poll(firstInEpoch).toMatchObject({ seq: 1 });
    const first = (await firstInEpoch())!;
    await probe.send(first);
    await expect.poll(navigationCount).toBeGreaterThan(before);
    await expectReload(root, first, 'book_change');
    await probe.resumeSnapshots();
  } finally {
    await app.close();
  }
});

const chapterDraft = '这段章节草稿还没有提交。';
const externalTitle = '外部修改的章节名';
const selectedChapter = { type: 'chapter', id: chapter } as const;

async function openChapterDraft(app: ElectronApplication, root: string) {
  const page = await firstWindowInChinese(app);
  await manualSaves(page);
  const probe = await instrument(app);
  await ready(page, probe, chapterTitle, '初始正文。');
  await probe.holdBookChanges();
  await button(page, '源码').click();
  const readChapter = () => rpc<Manuscript>(page, 'book.doc.read', { bookId: b, doc: selectedChapter });
  const original = await readChapter();
  const initialView = async () => {
    const rows = await readDiagnostics(root, 'frontend');
    const section = rows.findLast(
      ({ event, fields }) => event === 'ui.section' && fields.section === 'chapter',
    );
    return rows.findLast(
      ({ event, fields }) =>
        event === 'ui.revision_applied' && fields.documentRef === section?.fields.documentRef,
    );
  };
  await expect.poll(initialView).toBeDefined();
  const baseline = (await initialView())!.fields;
  await editor(page).fill(chapterDraft);
  return { page, probe, original, baseline, readChapter };
}

async function expectChapterConflict(
  root: string,
  page: Page,
  baseline: { documentRef?: string; revision?: string },
) {
  await expect(page.getByRole('heading', { name: externalTitle, exact: true })).toBeVisible();
  await expect(editor(page)).toHaveText(chapterDraft);
  await expect(page.getByText('存在编辑冲突', { exact: true })).toBeVisible();
  await expect(button(page, '复制草稿')).toBeVisible();
  await expect(button(page, '保存')).toBeDisabled();
  await expect
    .poll(
      async () =>
        (await readDiagnostics(root, 'frontend')).findLast(
          ({ event, fields }) =>
            event === 'ui.draft_preserved' && fields.documentRef === baseline.documentRef,
        )?.fields.expectedRevision,
    )
    .toBe(baseline.revision);
}

test('a confirmed reorder lets the author save a chapter draft at the new revision', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await launch(root, [1, 2]);
  try {
    const { page, original, readChapter } = await openChapterDraft(app, root);
    await button(page, '下移章节').click();
    await expect(button(page, '上移章节')).toBeEnabled();
    const reordered = await readChapter();
    expect(reordered.fields.order).toBe(2);
    expect(reordered.body).toBe(original.body);
    expect(reordered.revision).not.toBe(original.revision);
    await expect(editor(page)).toHaveText(chapterDraft);
    await expect(page.getByText('未保存', { exact: true })).toBeVisible();
    await expect(button(page, '复制草稿')).toHaveCount(0);

    await button(page, '保存').click();
    await expect.poll(async () => (await readChapter()).body).toBe(chapterDraft);
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    expect((await readChapter()).fields.order).toBe(2);
  } finally {
    await app.close();
  }
});

for (const currentCommitted of [true, false]) {
  const outcome = currentCommitted ? 'rewrites the current chapter' : 'skips the current chapter';
  test(`reorder preserves the draft when it ${outcome} and an external edit follows`, async ({}, info) => {
    const root = info.outputPath('app');
    const app = await launch(root, currentCommitted ? [1, 2] : [2, 3]);
    try {
      const { page, original, baseline, readChapter } = await openChapterDraft(app, root);
      const write = await holdWorkspaceReply(app, { method: 'book.changes.write', bookId: b });
      await button(page, '下移章节').click();
      const report = await write.wait<DesktopChangesWriteReport>();
      expect(report).toMatchObject({ pending: [] });
      expect(report?.error).toBeUndefined();
      expect(report?.committed.map(({ id }) => id).sort()).toEqual(
        currentCommitted ? [chapter, nextChapter] : [nextChapter],
      );
      const reordered = await readChapter();
      expect(reordered.fields.order).toBe(2);
      expect(reordered.body).toBe(original.body);
      expect(report?.committedRevisions.find(({ doc }) => doc.id === chapter)?.revision).toBe(
        currentCommitted ? reordered.revision : undefined,
      );
      if (!currentCommitted) expect(reordered.revision).toBe(original.revision);

      await writeFile(chapterFile(root, b), chapterText('初始正文。', externalTitle, 2));
      const external = await readChapter();
      expect(external.revision).not.toBe(reordered.revision);
      expect(external.body).toBe(reordered.body);
      await write.release();

      await expectChapterConflict(root, page, baseline);
      expect(await readChapter()).toEqual(external);
    } finally {
      await app.close();
    }
  });
}

test('reorder preserves the draft when its planning read sees external changes', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await launch(root, [1, 2]);
  try {
    const { page, original, baseline, readChapter } = await openChapterDraft(app, root);
    const planning = await holdWorkspaceReply(app, {
      method: 'book.doc.read',
      bookId: b,
      docId: chapter,
      phase: 'before',
    });
    await button(page, '下移章节').click();
    await planning.wait();
    await writeFile(chapterFile(root, b), chapterText('初始正文。', externalTitle));
    const external = await readChapter();
    expect(external.revision).not.toBe(original.revision);
    expect(external.body).toBe(original.body);
    await planning.release();

    await expect(button(page, '上移章节')).toBeEnabled();
    await expectChapterConflict(root, page, baseline);
    const reordered = await readChapter();
    expect(reordered.fields).toMatchObject({ title: externalTitle, order: 2 });
    expect(reordered.body).toBe(external.body);
    expect(reordered.revision).not.toBe(external.revision);
  } finally {
    await app.close();
  }
});

test('snapshot recovery after an autosave confirmation keeps matching document diagnostics ready', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    const probe = await instrument(app);
    await ready(page, probe, chapterTitle, '初始正文。');
    await probe.holdBookChanges();
    await probe.pauseSnapshots();
    const before = await cursor(probe);
    const write = await holdWorkspaceReply(app, { method: 'book.doc.write', bookId: b, docId: chapter });
    await editor(page).fill(chapterDraft);
    const report = await write.wait<DesktopDocumentWriteReport>();
    expect(report?.committedRevision).toBeTruthy();
    const commit = await notice(probe, b, before);
    expect(commit.autosaveId).toBeTruthy();
    const watcher = await notice(probe, b, commit.seq);
    await writeFile(join(root, 'library', b, 'outline.md'), '[断链](chapters/missing.md)');
    const changed = await notice(probe, b, watcher.seq);

    // Focus reads the already saved revision before its independent confirmation.
    // The later snapshot covers these same events and can share that foreground read.
    await probe.send({ type: 'focus' });
    const issues = button(page, '文件读取提示 (1)');
    await expect(issues).toBeVisible();
    await write.release();
    await expect(page.locator('.editor-meta [role=status]')).toHaveText('已保存');
    const readsBeforeRecovery = (await probe.reads()).length;
    await probe.resumeSnapshots();
    await expectReload(root, changed, 'snapshot_advanced');
    await expect(issues).toBeVisible();
    await expect(editor(page)).toHaveText(chapterDraft);
    const recovery = (await probe.reads()).slice(readsBeforeRecovery);
    expect(recovery.filter((read) => read.method === 'book.doc.read')).toEqual([]);
    expect(recovery.filter((read) => read.method === 'book.diagnostics.read')).toEqual([]);
  } finally {
    await app.close();
  }
});

test('a late save readback cannot replace an accepted external revision or clear the draft', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await launch(root);
  try {
    const { page, probe, original, baseline, readChapter } = await openChapterDraft(app, root);
    await probe.pauseSnapshots();
    const write = await holdWorkspaceReply(app, {
      method: 'book.doc.write',
      bookId: b,
      docId: chapter,
    });
    await button(page, '保存').click();
    const report = await write.wait<DesktopDocumentWriteReport>();
    const committed = await readChapter();
    expect(report?.committedRevision).toBe(committed.revision);
    expect(committed.body).toBe(chapterDraft);
    expect(committed.revision).not.toBe(original.revision);

    // Start the ordinary reread first, but let the subsequent save reread fetch the file first.
    const ordinaryRead = await holdWorkspaceReply(app, {
      method: 'book.doc.read',
      bookId: b,
      docId: chapter,
      phase: 'before',
    });
    await probe.send({ type: 'focus' });
    await ordinaryRead.wait();
    const saveRead = await holdWorkspaceReply(app, {
      method: 'book.doc.read',
      bookId: b,
      docId: chapter,
    });
    await write.release();
    expect(await saveRead.wait<Manuscript>()).toEqual(committed);

    await writeFile(chapterFile(root, b), chapterText('外部写入的正文。', externalTitle));
    const external = await readChapter();
    expect(external.revision).not.toBe(committed.revision);
    await ordinaryRead.release();
    await expectChapterConflict(root, page, baseline);

    // Keep the refresh after the save from correcting a stale update before we can see it.
    const beforeRefresh = await probe.reads();
    const snapshot = beforeRefresh.findLast((read) => read.workerId && read.cursor !== undefined)!;
    const refresh = await holdWorkspaceReply(app, {
      method: 'book.doc.read',
      bookId: b,
      docId: chapter,
    });
    await saveRead.release();
    const { coverage, ...reloaded } = (await refresh.wait<Manuscript & { coverage: ReadCoverage }>())!;
    const request = (await probe.reads())
      .slice(beforeRefresh.length)
      .find((read) => read.method === 'book.doc.read')?.request;
    expect(request?.id).toBeTruthy();
    expect(coverage).toMatchObject({ id: request!.id, workerId: snapshot.workerId });
    expect(coverage.startSeq).toBeGreaterThanOrEqual(snapshot.cursor!);
    expect(reloaded).toEqual(external);
    await expectChapterConflict(root, page, baseline);
    await refresh.release();

    expect(await readChapter()).toEqual(external);
    await writeFile(chapterFile(root, b), chapterText('初始正文。'));
    expect((await readChapter()).revision).toBe(original.revision);
    await probe.send({ type: 'focus' });
    await expect(button(page, '保存')).toBeEnabled();
    await expect(editor(page)).toHaveText(chapterDraft);
    await probe.resumeSnapshots();
  } finally {
    await app.close();
  }
});
