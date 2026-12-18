import { holdWorkspaceReply, manualSaves } from './workspace-ipc';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import type { BookSummary, DocRef, Manuscript, RuntimeView, WriteReport } from '../../shared/contracts';
import type {
  EditReviewDecisionResult,
  EditReviewDetail,
  EditReviewSnapshot,
} from '../../shared/edit-review';
import { contrast, dragSelection, sampleBackgrounds, spaceRows } from './selection-paint';
import { firstWindowInChinese } from './interface-language';

const outline = { type: 'outline', id: 'outline' } as const;
const chapter = { type: 'chapter', id: 'first-chapter' } as const;
const subject = { type: 'subject', id: 'review-subject' } as const;
const clue = { type: 'clue', id: 'review-clue' } as const;
const title = '海图审阅夹具';
const chapterBody = '船停在桅杆投下的影子里。';
const middle = Array.from(
  { length: 55 },
  (_, index) => `第 ${index + 1} 段，港口的人开始收拾仓房。`,
).join('\n\n');
const outlineBody = `北面的灯塔仍旧熄灭。\n\n${middle}\n\n结尾，守夜人守着码头。`;
const revisedOutline = outlineBody
  .replace('灯塔仍旧熄灭', '灯塔重新点亮')
  .replace('守夜人守着码头', '守夜人驶过港湾');

const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const panel = (page: Page) => page.getByRole('region', { name: '已写入 · 待审' });
const row = (page: Page, { type, id }: DocRef) =>
  panel(page).locator(`[data-review-document="${type}/${id}"]`);
const editor = (page: Page) => page.getByLabel('Markdown 编辑器', { exact: true });
const preview = (page: Page) => page.getByRole('region', { name: 'Markdown 预览', exact: true });
const mode = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Markdown 显示模式' }).getByRole('button', { name, exact: true });
const navigation = (page: Page) => page.locator('.edit-review-navigation');
const viewportActions = (page: Page) => page.locator('.edit-review-current-actions');

async function launch(root: string, probe = false) {
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_E2E: '1',
      FW_TEST_ROOT: root,
      FW_E2E_SHOW_WINDOW: '0',
      ...(probe && { FW_E2E_READ_PROBE: '1' }),
    },
  });
  const page = await firstWindowInChinese(app);
  await (await app.browserWindow(page)).evaluate((window) => window.setSize(1450, 850));
  return { app, page };
}

async function seed(page: Page, body = outlineBody) {
  const { id: bookId } = await rpc<BookSummary>(page, 'book.create', { title, summary: '海港的故事。' });
  const initial = await rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline });
  const created = await rpc<WriteReport>(page, 'book.changes.write', {
    bookId,
    changes: [
      { ...initial, expect: initial.revision, body },
      { ...chapter, expect: null, fields: { title: '港湾', order: 1 }, body: chapterBody },
    ],
  });
  expect(created.error).toBeUndefined();
  return bookId;
}

async function openSession(page: Page, historyLabel?: string) {
  await button(page, title).click();
  await button(page, 'AI').click();
  await selectSession(page, historyLabel);
}

async function selectSession(page: Page, historyLabel = 'Session 历史') {
  const history = button(page, historyLabel);
  await expect(history).toBeEnabled();
  if ((await history.getAttribute('aria-pressed')) !== 'true') await history.click();
  await page.locator('.session-link').filter({ hasText: '测试章节续写' }).click();
}

test('review committed changes by hunk across files, preserve Keep on restart, and undo remaining edits', async ({}, info) => {
  test.setTimeout(90_000);
  const root = info.outputPath('app');
  let { app, page } = await launch(root);
  try {
    const bookId = await seed(page);
    const read = (doc: DocRef) => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc });
    const baseline = await read(chapter);
    const { sessionId, runId } = await rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: revisedOutline,
    });
    const scope = { bookId, sessionId, runId };
    const snapshot = () => rpc<EditReviewSnapshot>(page, 'review.snapshot', scope);
    const detail = () => rpc<EditReviewDetail>(page, 'review.detail', scope);
    await expect
      .poll(async () => (await snapshot()).runs[0])
      .toMatchObject({ pending: 2, running: true });
    await openSession(page);
    await expect(row(page, outline)).toBeVisible();
    await expect(row(page, chapter)).toHaveCount(0);
    await button(page, '大纲').click();
    await expect(editor(page)).toContainText('灯塔重新点亮');
    await expect(page.getByRole('region', { name: 'Markdown 预览', exact: true })).toBeVisible();
    const topUndo = () => viewportActions(page).getByRole('button', { name: '撤回', exact: true });
    const lowerKeep = () => navigation(page).getByRole('button', { name: '保留导航选中的改动' });
    await expect(topUndo()).toBeEnabled();
    await expect(lowerKeep()).toBeEnabled();
    await expect(panel(page).getByRole('button', { name: '全部保留' })).toBeEnabled();
    await expect(panel(page).getByRole('button', { name: '全部撤回' })).toBeEnabled();
    await mode(page, '预览').click();
    await rpc(page, 'test.release', { sessionId, step: 'next' });
    await rpc(page, 'test.release', { sessionId, step: 'finish' });
    await expect
      .poll(async () => (await snapshot()).runs[0])
      .toMatchObject({ pending: 3, running: false });
    await expect(row(page, chapter)).toBeVisible();
    const complete = await detail();
    expect(complete.documents).toHaveLength(2);
    const firstFile = complete.documents[0]!;
    await row(page, firstFile.doc).click();
    await expect(navigation(page)).toContainText('1 / 3');
    for (let step = 0; step < firstFile.hunks.length; step++)
      await navigation(page).getByRole('button', { name: '下一处 AI 改动' }).press('Enter');
    const secondFile = complete.documents[1]!;
    await expect(editor(page)).toContainText(
      secondFile.doc.type === 'chapter' ? '潮水开始退却' : '灯塔重新点亮',
    );
    await expect(navigation(page)).toContainText(`${firstFile.hunks.length + 1} / 3`);

    await row(page, outline).click();
    const [first, last] = complete.documents.find(({ doc }) => doc.type === 'outline')!.hunks;
    const navigationPosition = `${complete.documents[0]!.doc.type === 'outline' ? 1 : 2} / 3`;
    await expect(navigation(page)).toHaveAttribute('data-review-hunk-id', first.id);
    await expect(viewportActions(page)).toHaveAttribute('data-review-hunk-id', first.id);
    const scroller = page.locator('.writing-area .cm-scroller');
    const seek = (fraction: number) =>
      scroller.evaluate(async (element, position) => {
        // Let CodeMirror settle the preceding file reveal before moving its scroll thumb.
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        element.scrollTop = (element.scrollHeight - element.clientHeight) * position;
      }, fraction);
    await seek(0.5);
    await expect(topUndo()).toHaveCount(0);
    await expect(navigation(page)).toContainText(navigationPosition);
    await seek(1);
    await expect(editor(page)).toContainText('守夜人驶过港湾');
    await expect(viewportActions(page)).toHaveAttribute('data-review-hunk-id', last.id);
    await expect(navigation(page)).toHaveAttribute('data-review-hunk-id', first.id);
    const beforeKeep = await read(outline);
    await lowerKeep().click();
    await expect.poll(async () => (await snapshot()).runs[0]?.pending).toBe(2);
    expect((await detail()).documents.find(({ doc }) => doc.type === 'outline')?.hunks[0]?.id).toBe(
      last.id,
    );
    expect((await read(outline)).revision).toBe(beforeKeep.revision);
    await (await app.browserWindow(page)).evaluate((window) => window.setSize(1000, 720));
    const narrowNavigation = navigation(page).getByRole('button', { name: '上一处 AI 改动' });
    await expect(narrowNavigation).toBeVisible();
    await expect(narrowNavigation).toBeEnabled();
    await narrowNavigation.press('Enter');
    await expect(editor(page)).toContainText('潮水开始退却');
    await app.close();
    ({ app, page } = await launch(root, true));
    await openSession(page);
    expect((await snapshot()).runs[0]?.pending).toBe(2);
    const detailReads = async () =>
      (await rpc<Record<string, number>>(page, 'test.readProbe'))['ipc:review.detail'];
    await expect(row(page, outline)).toBeVisible();
    const beforeSwitch = await detailReads();
    expect(beforeSwitch).toBeGreaterThan(0);
    await button(page, '大纲').click();
    await expect(mode(page, '源码')).toHaveAttribute('aria-pressed', 'true');
    await expect(navigation(page)).toBeVisible();
    await button(page, 'Session 历史').click();
    await expect(panel(page)).toHaveCount(0);
    await expect(navigation(page)).toBeVisible();
    await selectSession(page);
    await expect(row(page, outline)).toBeVisible();
    expect(await detailReads()).toBe(beforeSwitch);
    await panel(page).getByRole('button', { name: '全部撤回', exact: true }).click();
    await expect.poll(async () => (await snapshot()).runs).toEqual([]);
    await expect(panel(page)).toHaveCount(0);
    await expect(navigation(page)).toHaveCount(0);
    await expect(viewportActions(page)).toHaveCount(0);
    expect((await read(outline)).body).toBe(outlineBody.replace('灯塔仍旧熄灭', '灯塔重新点亮'));
    expect((await read(chapter)).body).toBe(baseline.body);

    const stored = await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId });
    expect(stored.sessions.find((row) => row.session.id === sessionId)?.run?.status).toBe('completed');
  } finally {
    await app.close();
  }
});

test('preview pending Markdown and return to the selected hunk without deciding it', async ({}, info) => {
  test.setTimeout(90_000);
  const { app, page } = await launch(info.outputPath('app'));
  try {
    const bookId = await seed(page);
    const reviewOutline = `# 港湾新大纲\n\n| 章节 | 事件 |\n| --- | --- |\n| 001 | 灯塔点亮 |\n\n${outlineBody}`;
    const { sessionId, runId } = await rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline,
    });
    const read = () => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline });
    const detail = () => rpc<EditReviewDetail>(page, 'review.detail', { bookId, sessionId, runId });
    await openSession(page);
    await expect(row(page, outline)).toBeVisible();
    await mode(page, '预览').click();
    await row(page, outline).click();
    const before = await detail();
    const hunk = before.documents[0]!.hunks[0]!;
    const committed = await read();
    expect(committed.body).toBe(reviewOutline);
    await expect(navigation(page)).toHaveAttribute('data-review-hunk-id', hunk.id);
    await expect(page.locator('[data-review-sign="add"]').first()).toBeVisible();
    await expect(preview(page)).toBeHidden();

    await mode(page, '预览').click();
    await expect(preview(page).getByRole('heading', { name: '港湾新大纲' })).toBeVisible();
    await expect(preview(page).getByRole('table')).toContainText('灯塔点亮');
    await expect(editor(page)).toBeHidden();
    await expect(navigation(page)).toHaveCount(0);
    await expect(viewportActions(page)).toHaveCount(0);
    await expect(row(page, outline)).toBeVisible();

    for (const name of ['分屏', '源码']) {
      await mode(page, name).click();
      await expect(editor(page)).toBeVisible();
      await expect(page.locator('[data-review-sign="add"]').first()).toBeVisible();
      await expect(navigation(page)).toHaveAttribute('data-review-hunk-id', hunk.id);
      await expect(navigation(page).getByRole('button', { name: '保留导航选中的改动' })).toBeEnabled();
      await expect(navigation(page).getByRole('button', { name: '撤回导航选中的改动' })).toBeEnabled();
      if (name === '分屏') await expect(preview(page).getByRole('table')).toBeVisible();
      else await expect(preview(page)).toBeHidden();
    }
    expect(await detail()).toMatchObject({
      pending: before.pending,
      reviewVersion: before.reviewVersion,
    });
    expect((await read()).revision).toBe(committed.revision);
  } finally {
    await app.close();
  }
});

test('a stale outline location and a live review update do not take over an explicit preview', async ({}, info) => {
  test.setTimeout(90_000);
  const { app, page } = await launch(info.outputPath('app'));
  try {
    const bookId = await seed(page);
    const { sessionId } = await rpc<{ sessionId: string }>(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: revisedOutline,
      reviewOutlineNext: `# 新发布的大纲\n\n${revisedOutline}`,
      holdNextReviewDetail: true,
    });
    const release = (step: string) => rpc(page, 'test.release', { sessionId, step });
    const keepAll = panel(page).getByRole('button', { name: '全部保留' });
    await openSession(page);
    await expect(keepAll).toBeEnabled();
    await row(page, outline).click();
    await expect(navigation(page)).toBeVisible();
    await mode(page, '预览').click();
    await expect(preview(page)).toBeVisible();

    await release('next');
    await expect(preview(page).getByRole('heading', { name: '新发布的大纲' })).toBeVisible();
    await expect(keepAll).toBeDisabled();
    await expect(navigation(page)).toHaveCount(0);

    // Opening from the workspace sees the old detail and queues a location for
    // the fresh detail. Choose Preview again before that request can complete.
    await button(page, '大纲').click();
    await expect(editor(page)).toBeVisible();
    await expect(preview(page)).toBeHidden();
    await mode(page, '预览').click();
    await expect(preview(page)).toBeVisible();
    await release('review-detail');
    await expect(keepAll).toBeEnabled();
    await expect(preview(page).getByRole('heading', { name: '新发布的大纲' })).toBeVisible();
    await expect(navigation(page)).toHaveCount(0);

    // Each deliberate request returns to the normal editable source mode.
    for (let attempt = 0; attempt < 2; attempt++) {
      await row(page, outline).click();
      await expect(navigation(page)).toBeVisible();
      await expect(mode(page, '源码')).toHaveAttribute('aria-pressed', 'true');
      await expect(editor(page)).toBeEditable();
      await expect(preview(page)).toBeHidden();
      await mode(page, '预览').click();
      await expect(preview(page)).toBeVisible();
    }
  } finally {
    await app.close();
  }
});

test('preview the same unsaved draft and return to its editable review', async ({}, info) => {
  test.setTimeout(90_000);
  const { app, page } = await launch(info.outputPath('app'));
  const activeEditor = editor(page).filter({ visible: true });
  const lastLine = activeEditor.locator('.cm-line').filter({ hasText: '结尾，守夜人驶过港湾。' });
  try {
    await manualSaves(page);
    const bookId = await seed(page);
    const { sessionId, runId } = await rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: revisedOutline,
    });
    const read = () => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline });
    const detail = () => rpc<EditReviewDetail>(page, 'review.detail', { bookId, sessionId, runId });
    await openSession(page);
    await mode(page, '源码').click();
    await row(page, outline).click();
    await expect(activeEditor).toContainText('灯塔重新点亮');
    const committed = await read();
    const before = await detail();
    await activeEditor.press('Control+Home');
    await page.keyboard.insertText('港口暂时没有客船。');
    await activeEditor.press('Control+Home');
    await activeEditor.press('Enter');
    await activeEditor.press('Control+Home');
    await page.keyboard.insertText('# 作者的未保存草稿');
    await expect(button(page, '审阅已保存的正文')).toHaveCount(0);
    await expect(activeEditor).toBeEditable();
    await expect(activeEditor.locator('.edit-review-added-line').first()).toContainText(
      '港口暂时没有客船。',
    );
    await expect(navigation(page).getByRole('button', { name: '撤回导航选中的改动' })).toBeEnabled();
    await page.locator('.markdown-editor:visible .cm-scroller').evaluate(async (scroller) => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      scroller.scrollTop = scroller.scrollHeight;
    });
    await expect(lastLine).toBeInViewport();

    await mode(page, '预览').click();
    await expect(preview(page).getByRole('heading', { name: '作者的未保存草稿' })).toBeVisible();
    await expect(preview(page)).toContainText('灯塔重新点亮');
    await expect(preview(page)).not.toContainText('灯塔仍旧熄灭');
    await expect(navigation(page)).toHaveCount(0);
    await preview(page).press('Control+s');
    expect((await read()).revision).toBe(committed.revision);
    expect(await detail()).toMatchObject({
      pending: before.pending,
      reviewVersion: before.reviewVersion,
    });

    await mode(page, '源码').click();
    await expect(lastLine).toBeInViewport();
    await expect(navigation(page).getByRole('button', { name: '撤回导航选中的改动' })).toBeEnabled();
    // CodeMirror virtualizes distant rows; bring the edited paragraph back into the viewport.
    await row(page, outline).click();
    await expect(activeEditor.locator('.edit-review-added-line').first()).toContainText(
      '港口暂时没有客船。',
    );
    await button(page, '关闭改动审阅').click();
    await expect(activeEditor).toBeEditable();
    await expect(activeEditor).toContainText('作者的未保存草稿');
    await expect(activeEditor).toContainText('港口暂时没有客船。');
  } finally {
    await app.close();
  }
});

test('first card descriptions appear while the run is live and can be undone after a stop', async ({}, info) => {
  test.setTimeout(90_000);
  const { app, page } = await launch(info.outputPath('app'));
  try {
    const bookId = await seed(page);
    const read = (doc: DocRef) => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc });
    const start = (options: object) =>
      rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
        bookId,
        chapterId: chapter.id,
        addSubject: false,
        ...options,
      });
    const older = await start({ reviewOutline: outlineBody.replace('仍旧熄灭', '重新点亮') });
    const snapshot = () =>
      rpc<EditReviewSnapshot>(page, 'review.snapshot', { bookId, sessionId: older.sessionId });
    await expect
      .poll(async () => (await snapshot()).runs[0])
      .toMatchObject({ runId: older.runId, pending: 1 });
    await rpc(page, 'session.stop', { id: older.sessionId });

    const current = await start({ sessionId: older.sessionId, reviewAssets: true });
    await expect
      .poll(async () => (await snapshot()).runs[0])
      .toMatchObject({ runId: current.runId, pending: 2, running: true });
    await openSession(page);
    await expect(row(page, subject)).toBeVisible();
    await expect(row(page, clue)).toBeVisible();
    await expect(row(page, chapter)).toHaveCount(0);
    await button(page, '港湾').click();
    await expect(editor(page)).toContainText('海面亮了。');
    expect((await read(chapter)).body).toBe(chapterBody);
    await row(page, subject).click();
    await expect(editor(page)).toContainText('总在天黑之前点灯。');
    const displayed = await rpc<EditReviewDetail>(page, 'review.detail', { bookId, ...current });
    const subjectUnit = displayed.documents.find(({ doc }) => doc.type === 'subject')!.hunks[0]!.unitId;
    await editor(page).focus();
    await rpc(page, 'test.release', { sessionId: current.sessionId, step: 'next' });
    await expect(editor(page)).toContainText('总在听到第二声钟后点灯。');
    await expect(editor(page)).toBeFocused();
    const active = await rpc<EditReviewDetail>(page, 'review.detail', { bookId, ...current });
    expect(active.documents.find(({ doc }) => doc.type === 'subject')?.hunks).toEqual([
      expect.objectContaining({ before: '', after: '总在听到第二声钟后点灯。' }),
    ]);
    await expect(
      rpc<EditReviewDecisionResult>(page, 'review.decide', {
        bookId,
        ...current,
        action: 'keep',
        reviewVersion: displayed.reviewVersion,
        unitId: subjectUnit,
      }),
    ).resolves.toMatchObject({ stale: true, outcomes: [] });
    const picker = () => panel(page).getByRole('combobox', { name: '选择审阅轮次' });
    await picker().selectOption(older.runId);
    await expect(row(page, outline)).toBeVisible();
    await button(page, 'Session 历史').click();
    await button(page, '大纲').click();
    await expect(viewportActions(page).getByRole('button', { name: '保留', exact: true })).toBeEnabled();
    await expect(navigation(page)).toContainText('1 / 1');
    await selectSession(page);
    await expect(picker()).toHaveValue(older.runId);
    await picker().selectOption(current.runId);
    await rpc(page, 'session.stop', { id: current.sessionId });
    await expect
      .poll(async () => (await snapshot()).runs[0])
      .toMatchObject({ runId: current.runId, pending: 2, running: false });
    await expect(row(page, chapter)).toHaveCount(0);

    const saved = await read(subject);
    const author = '作者补充了另一处观察。';
    const written = await rpc<WriteReport>(page, 'book.doc.write', {
      bookId,
      doc: { ...saved, body: `${saved.body}\n\n${author}` },
    });
    expect(written.error).toBeUndefined();
    await row(page, clue).click();
    const top = viewportActions(page).getByRole('button', { name: '撤回', exact: true });
    await expect(top).toBeEnabled();
    await top.click();
    await expect.poll(async () => (await read(clue)).body).toBe('');
    await panel(page).getByRole('button', { name: '全部撤回', exact: true }).click();
    await expect(row(page, outline)).toBeVisible();
    await expect(row(page, subject)).toHaveCount(0);
    expect((await read(subject)).body.trim()).toBe(author);
    expect((await read(subject)).fields.name).toBe('守塔人');
    expect((await read(clue)).fields).toMatchObject({
      subjectIds: [subject.id],
      setupChapterId: chapter.id,
    });
    expect((await read(chapter)).body).toBe(chapterBody);

    await panel(page).getByRole('button', { name: '全部保留', exact: true }).click();
    await expect(panel(page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test('review a running novel with the conversation closed and show pending line changes in both themes', async ({}, info) => {
  test.setTimeout(90_000);
  const { app, page } = await launch(info.outputPath('app'));
  try {
    const bookId = await seed(page);
    await rpc(page, 'session.create', { bookId });
    const active = await rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: revisedOutline,
      reviewAssets: true,
    });
    const { sessionId } = active;
    const scope = { bookId, ...active };
    const pending = async () => (await rpc<EditReviewSnapshot>(page, 'review.snapshot', scope)).runs[0];
    const history = button(page, 'Session 历史');
    const topKeep = () => viewportActions(page).getByRole('button', { name: '保留', exact: true });
    const topUndo = () => viewportActions(page).getByRole('button', { name: '撤回', exact: true });
    const keepAll = () => panel(page).getByRole('button', { name: '全部保留', exact: true });
    const readSubject = () => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: subject });

    await expect.poll(pending).toMatchObject({ ...active, pending: 4, running: true });
    await button(page, title).click();
    await button(page, '大纲').click();
    await expect(panel(page)).toHaveCount(0);
    await expect(topKeep()).toBeEnabled();
    await expect(navigation(page)).toContainText('/ 4');
    await button(page, 'AI').click();
    await expect(history).toHaveAttribute('aria-pressed', 'true');
    await expect(topUndo()).toBeEnabled();
    await page.locator('.session-link').filter({ hasText: '新会话' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(topKeep()).toBeEnabled();
    await selectSession(page);

    async function expectReviewTheme(primary: string) {
      await expect(row(page, outline).locator('.edit-review-line-counts')).toContainText(/\+2\s*−2/);
      await expect(row(page, subject).locator('.edit-review-line-counts')).toContainText(/\+1\s*−0/);
      await expect(row(page, clue).locator('.edit-review-line-counts')).toContainText(/\+1\s*−0/);
      await page.mouse.move(0, 0);
      await expect(keepAll()).toHaveCSS('background-color', primary);
      await expect(topKeep()).toHaveCSS('background-color', primary);
      await expect(page.locator('[data-review-sign="add"]').first()).toHaveText('+');
      await expect(page.locator('[data-review-sign="remove"]').first()).toHaveText('−');
      await expect(page.locator('.edit-review-deleted').first()).toContainText('灯塔仍旧熄灭');
      await expect(page.locator('.edit-review-current').first()).toBeVisible();
    }

    async function expectPendingWithoutHint(name: string, runningText: string, hint: string) {
      await expect.poll(pending).toMatchObject({ ...active, pending: 4, running: true });
      const status = page.locator('.chat-feed').getByRole('status');
      await expect(status).toBeVisible();
      await expect(status).toContainText(runningText);
      const review = page.getByRole('region', { name, exact: true });
      await expect(review).not.toContainText(hint);
      await expect(review.locator('.edit-review-panel-heading + .edit-review-files')).toBeVisible();
      return review;
    }

    await expectReviewTheme('rgb(17, 17, 17)');
    await expectPendingWithoutHint('已写入 · 待审', '运行中', '写作进行中，可以审阅已发布的改动');

    await button(page, '设置').click();
    await button(page, '语言').click();
    await button(page, 'English').click();
    await button(page, 'Library').click();
    await openSession(page, 'Session History');
    const englishReview = await expectPendingWithoutHint(
      'Written · Pending review',
      'Running',
      'Writing in progress. You can review published changes as they arrive.',
    );
    const englishOutline = englishReview.locator('[data-review-document="outline/outline"]');
    await englishOutline.click();
    await expect(englishOutline).toHaveAttribute('aria-current', 'true');
    await expect(page.getByLabel('Markdown editor', { exact: true })).toContainText('灯塔重新点亮');
    await expect(englishReview.getByRole('button', { name: 'Keep all', exact: true })).toBeEnabled();
    await expect(englishReview.getByRole('button', { name: 'Undo all', exact: true })).toBeEnabled();

    await button(page, 'Settings').click();
    await button(page, 'Language').click();
    await button(page, '简体中文').click();
    await page
      .getByRole('navigation', { name: '设置分类' })
      .getByRole('button', { name: '主题' })
      .click();
    await button(page, '夜间').click();
    await button(page, '书库').click();
    await openSession(page);
    await button(page, '大纲').click();
    await expectReviewTheme('rgb(210, 182, 118)');
    await keepAll().press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(keepAll()).toBeFocused();
    await expect(keepAll()).toHaveCSS('outline-style', 'solid');

    await history.click();
    await expect(history).toHaveAttribute('aria-pressed', 'true');
    await button(page, '主体').click();
    await button(page, '守塔人').click();
    await expect(topKeep()).toBeEnabled();
    await topKeep().click();
    await expect.poll(pending).toMatchObject({ pending: 3, running: true });
    await expect(topKeep()).toHaveCount(0);
    expect((await readSubject()).body).toBe('总在天黑之前点灯。');

    await selectSession(page);
    await expect(row(page, subject)).toHaveCount(0);
    await keepAll().click();
    await expect.poll(pending).toBeUndefined();
    await expect(panel(page)).toHaveCount(0);
    await expect(navigation(page)).toHaveCount(0);
    await button(page, '关闭 AI 侧栏').click();

    // Select the subject explicitly: a settled decision may have advanced the
    // prior review to another document before the panel cleared.
    await button(page, '主体').click();
    await button(page, '守塔人').click();
    await expect(editor(page)).toContainText('总在天黑之前点灯。');
    await rpc(page, 'test.release', { sessionId, step: 'next' });
    await expect.poll(pending).toMatchObject({ ...active, pending: 1, running: true });
    await expect(editor(page)).toContainText('总在听到第二声钟后点灯。');
    await expect(page.locator('.edit-review-deleted')).toContainText('总在天黑之前点灯。');
    await expect(topUndo()).toBeEnabled();
    await topUndo().click();
    await expect.poll(async () => (await readSubject()).body).toBe('总在天黑之前点灯。');
    await expect(navigation(page)).toHaveCount(0);

    await rpc(page, 'test.release', { sessionId, step: 'finish' });
    await expect.poll(pending).toMatchObject({ ...active, pending: 1, running: false });
    await button(page, '港湾').click();
    await expect(editor(page)).toContainText('潮水开始退却');
    await expect(topKeep()).toBeEnabled();
  } finally {
    await app.close();
  }
});

for (const change of ['none', 'external', 'draft']) {
  test(`a click during a file recheck waits for the displayed revisions (change: ${change})`, async ({}, info) => {
    const root = info.outputPath('app');
    const { app, page } = await launch(root, true);
    try {
      const counters = () =>
        rpc<Record<string, number>>(page, 'test.readProbe', { suppressWatch: true });
      await counters();
      const bookId = await seed(page);
      await rpc(page, 'test.start', {
        bookId,
        chapterId: chapter.id,
        addSubject: false,
        reviewOutline: revisedOutline,
      });
      await openSession(page);
      await row(page, outline).click();
      const undo = viewportActions(page).getByRole('button', { name: '撤回', exact: true });
      await expect(undo).toBeEnabled();
      const held = await holdWorkspaceReply(app, { method: 'review.detail', bookId, phase: 'before' });
      await app.evaluate(({ BrowserWindow }, bookId) => {
        BrowserWindow.getAllWindows()[0].webContents.send('fw:push', { type: 'book-change', bookId });
      }, bookId);
      try {
        await held.wait();
        await expect(undo).toBeEnabled();
        await undo.click();
        await expect(undo).toBeDisabled();
        expect((await counters())['ipc:review.decide'] ?? 0).toBe(0);
        if (change === 'external')
          await writeFile(join(root, 'library', bookId, 'outline.md'), '外部修改。\n' + revisedOutline);
        if (change === 'draft') {
          await editor(page).press('Control+Home');
          await page.keyboard.insertText('复核期间的草稿。');
        }
      } finally {
        await held.release();
      }
      const read = async () =>
        (await rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline })).body;
      if (change !== 'none') {
        await expect(panel(page)).toContainText('待审改动已更新，未执行本次操作。');
        expect(await read()).toBe(
          change === 'external' ? '外部修改。\n' + revisedOutline : revisedOutline,
        );
        if (change === 'draft') {
          await expect(editor(page)).toContainText('复核期间的草稿。');
          await button(page, '保存').click();
          await expect.poll(read).toContain('复核期间的草稿。');
        }
        expect((await counters())['ipc:review.decide'] ?? 0).toBe(0);
      } else {
        await expect.poll(read).toContain('灯塔仍旧熄灭');
        expect((await counters())['ipc:review.decide']).toBe(1);
      }
    } finally {
      await app.close();
    }
  });
}

test('live changes on both sides of an unchanged paragraph preserve the reading position', async ({}, info) => {
  test.setTimeout(90_000);
  const { app, page } = await launch(info.outputPath('app'));
  try {
    const bookId = await seed(page);
    const nextOutline = revisedOutline
      .replace('灯塔重新点亮。', '灯塔重新点亮。\n三艘船循光进港。')
      .replace('守夜人驶过港湾', '守夜人拿起旧海图');
    const { sessionId } = await rpc<{ sessionId: string }>(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: revisedOutline,
      reviewOutlineNext: nextOutline,
    });
    await openSession(page);
    await row(page, outline).click();
    await expect(row(page, outline).locator('.edit-review-line-counts')).toContainText(/\+2\s*−2/);
    await expect(viewportActions(page).getByRole('button', { name: '保留', exact: true })).toBeEnabled();
    await editor(page).focus();
    const scroller = page.locator('.writing-area .cm-scroller');
    await scroller.evaluate(async (element) => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
    });
    const paragraph = scroller
      .locator('.cm-line')
      .filter({ hasText: '第 28 段，港口的人开始收拾仓房。' });
    await expect(paragraph).toBeInViewport();
    const relativeTop = () =>
      paragraph.evaluate(
        (line) =>
          line.getBoundingClientRect().top - line.closest('.cm-scroller')!.getBoundingClientRect().top,
      );
    const anchor = await relativeTop();
    const lineHeight = await paragraph.evaluate((line) => parseFloat(getComputedStyle(line).lineHeight));
    await rpc(page, 'test.release', { sessionId, step: 'next' });
    await expect(row(page, outline).locator('.edit-review-line-counts')).toContainText(/\+3\s*−2/);
    await expect(page.locator('.edit-review-inspection')).toHaveCount(0);
    await expect(editor(page)).toBeFocused();
    await expect(paragraph).toBeInViewport();
    await expect.poll(async () => Math.abs((await relativeTop()) - anchor)).toBeLessThan(lineHeight + 2);
  } finally {
    await app.close();
  }
});

test('green lines show the selected text in both themes and source layouts', async ({}, info) => {
  test.setTimeout(90_000);
  const { app, page } = await launch(info.outputPath('app'));
  try {
    const paragraph = Array.from(
      { length: 12 },
      (_, i) => `第${i + 1}段 风 从 海 上 来 潮 水 又 涨 了`,
    ).join(' ');
    const bookId = await seed(page, '灯塔尚未点亮。');
    await rpc(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: paragraph,
    });
    await openSession(page);
    await button(page, '大纲').click();
    const source = editor(page);
    const green = source.locator('.edit-review-added-line.edit-review-current');
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') {
        await button(page, '设置').click();
        await button(page, '主题').click();
        await button(page, '夜间').click();
        await button(page, '返回小说').click();
      }
      for (const layout of ['源码', '分屏']) {
        await mode(page, layout).click();
        await expect(green).toContainText(paragraph);
        await source.press('Control+Home');
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const [first, middle, last] = await spaceRows(green);
        const points = [first[2], first[4], middle[3], last[2], last[4]];
        const before = await sampleBackgrounds(page, points);
        await dragSelection(page, first[3], last[3]);
        await expect
          .poll(() => page.evaluate(() => document.getSelection()?.toString()))
          .toBe(paragraph.slice(first[3].offset, last[3].offset));
        const selected = await sampleBackgrounds(
          page,
          points,
          info.outputPath(`selection-${theme}-${layout}.png`),
        );
        const ink = await green
          .locator('.edit-review-inserted')
          .first()
          .evaluate((el) => getComputedStyle(el, '::selection').color.match(/\d+/g)!.map(Number));
        for (const index of [1, 2, 3]) {
          expect(contrast(selected[index], before[index])).toBeGreaterThanOrEqual(2.5);
          expect(contrast(ink, selected[index])).toBeGreaterThanOrEqual(4.5);
        }
        expect(selected[0]).toEqual(before[0]);
        expect(selected[4]).toEqual(before[4]);
        await source.press('Control+Home');
        expect(await sampleBackgrounds(page, points)).toEqual(before);
      }
    }
  } finally {
    await app.close();
  }
});

function copyText(page: Page) {
  return editor(page).evaluate((element) => {
    const data = new DataTransfer();
    element.dispatchEvent(
      new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }),
    );
    return data.getData('text/plain');
  });
}

test('selection crosses inline edits and ordinary text without changing the review target', async ({}, info) => {
  const { app, page } = await launch(info.outputPath('app'));
  try {
    const plain = 'The water is still here.';
    const line = 'We see the **new blue** light by the pier.';
    const bookId = await seed(
      page,
      ['灯塔未亮。', plain, line.replace('new blue', 'old red')].join('\n'),
    );
    await rpc(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: ['灯塔已亮。', plain, line].join('\n'),
    });
    await openSession(page);
    await button(page, '大纲').click();
    await mode(page, '源码').click();
    const source = editor(page);
    const first = source.locator('.edit-review-added-line.edit-review-current');
    const second = source.locator('.edit-review-added-line:not(.edit-review-current)');
    await expect(first).toContainText('灯塔已亮');
    await expect(second).toContainText(line);
    await expect(source.locator('.edit-review-deleted').last()).toHaveJSProperty(
      'isContentEditable',
      false,
    );
    const target = await first.getAttribute('data-review-hunk');
    await source.press('Control+End');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const [spaces] = await spaceRows(second);
    const points = [spaces[1], spaces[3], spaces[5]];
    const before = await sampleBackgrounds(page, points);
    await source.press('Shift+Home');
    expect(await copyText(page)).toBe(line);
    const selected = await sampleBackgrounds(page, points);
    for (const [i, color] of selected.entries()) {
      expect(color).toEqual(selected[0]);
      expect(contrast(color, before[i])).toBeGreaterThanOrEqual(2.5);
    }
    await source.press('Control+End');
    expect(await sampleBackgrounds(page, points)).toEqual(before);

    const [ordinary] = await spaceRows(source.locator('.cm-line').filter({ hasText: plain }));
    await dragSelection(page, ordinary[0], ordinary[3]);
    const [normalColor] = await sampleBackgrounds(page, [ordinary[1]]);
    expect(normalColor).not.toEqual(selected[0]);
    const from = ordinary[0],
      to = spaces[6];
    for (const [start, end] of [
      [from, to],
      [to, from],
    ]) {
      await source.press('Control+End');
      await dragSelection(page, start, end);
      expect(await copyText(page)).toBe(plain.slice(from.offset) + '\n' + line.slice(0, to.offset));
      const [outside, inside] = await sampleBackgrounds(page, [ordinary[1], spaces[3]]);
      // The ordinary line also has a faint active-line tint when the drag ends on it.
      expect(contrast(outside, normalColor)).toBeLessThan(1.1);
      expect(inside).toEqual(selected[0]);
      await expect(viewportActions(page)).toHaveAttribute('data-review-hunk-id', target!);
      await expect(navigation(page)).toContainText('1 / 2');
    }
  } finally {
    await app.close();
  }
});

test('edit a green line through composition, paste, undo and edge Enter without dismissing review', async ({}, info) => {
  const { app, page } = await launch(info.outputPath('app'));
  try {
    await manualSaves(page);
    const bookId = await seed(page);
    await rpc(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: revisedOutline,
    });
    await openSession(page);
    await mode(page, '预览').click();
    await row(page, outline).click();
    const source = editor(page),
      green = source.locator('.edit-review-added-line');
    const red = source.locator('.edit-review-deleted').first();
    const undo = viewportActions(page).getByRole('button', { name: '撤回', exact: true });
    await expect(undo).toBeEnabled();
    await expect(source).toBeEditable();
    await source.press('Control+Home');
    await source.dispatchEvent('compositionstart');
    await page.keyboard.insertText('晨光');
    await source.dispatchEvent('compositionend', { data: '晨光' });
    await expect(green.first()).toContainText('晨光北面');
    await source.press('End');
    await page.keyboard.insertText('甲');
    await expect(green.first()).toContainText('重新点亮。甲');
    await source.press('Backspace');
    await source.press('Control+Home');
    await source.press('ArrowRight');
    await source.press('Enter');
    await expect(green).toHaveCount(2);
    await source.press('Control+z');
    await expect(green).toHaveCount(1);
    await source.press('Control+y');
    await expect(green).toHaveCount(2);
    await source.evaluate((element) => {
      const data = new DataTransfer();
      data.setData('text/plain', '风起\n船来');
      element.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
      );
    });
    await expect(green).toHaveCount(3);
    await expect(green.nth(2)).toContainText('船来');
    await source.press('End');
    await source.press('Enter');
    await page.keyboard.insertText('框外草稿');
    await expect(
      source.locator('.cm-line:not(.edit-review-added-line)').filter({ hasText: '框外草稿' }),
    ).toBeVisible();
    await expect(red).toContainText('北面的灯塔仍旧熄灭。');
    await expect(undo).toBeEnabled();
    await expect(navigation(page)).toContainText('1 / 2');
    await expect(navigation(page).getByRole('button', { name: '保留导航选中的改动' })).toBeEnabled();
    await expect(row(page, outline).locator('.edit-review-line-counts')).toContainText(/\+2\s*−2/);
    await expect(source).toBeFocused();
    await source.press('Control+a');
    const copy = await copyText(page);
    expect(copy).toContain('风起\n船来');
    expect(copy).not.toContain('灯塔仍旧熄灭');
    expect(copy).not.toContain('+');
    await source.press('Control+Home');
    await undo.click();
    await expect(navigation(page)).toContainText('1 / 1');
    await expect(button(page, '保存')).toBeEnabled();
    const read = async () =>
      (await rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline })).body;
    expect(await read()).not.toContain('框外草稿');
    await source.press('Control+Home');
    await expect(source).toContainText('框外草稿');
    await expect(source).not.toContainText('风起');
    await button(page, '保存').click();
    await expect.poll(read).toContain('北面的灯塔仍旧熄灭。\n框外草稿\n');
  } finally {
    await app.close();
  }
});

for (const auto of [false, true])
  test(`save twice without losing review, reopen, then undo the saved and unsaved polish (auto: ${auto})`, async ({}, info) => {
    test.setTimeout(90_000);
    const root = info.outputPath('app');
    let { app, page } = await launch(root);
    try {
      if (!auto) await manualSaves(page);
      const bookId = await seed(page);
      const { sessionId } = await rpc<{ sessionId: string }>(page, 'test.start', {
        bookId,
        chapterId: chapter.id,
        addSubject: false,
        reviewOutline: outlineBody.replace('仍旧熄灭', '重新点亮'),
      });
      await openSession(page);
      await mode(page, '预览').click();
      await row(page, outline).click();
      const id = await navigation(page).getAttribute('data-review-hunk-id');
      const read = async () =>
        (await rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline })).body;
      const check = async () => {
        await expect(navigation(page)).toHaveAttribute('data-review-hunk-id', id!);
        await expect(
          viewportActions(page).getByRole('button', { name: '撤回', exact: true }),
        ).toBeEnabled();
        await expect(editor(page).locator('.edit-review-deleted')).toContainText('灯塔仍旧熄灭');
        await expect(editor(page).locator('.edit-review-added-line')).toContainText('天空渐亮');
      };
      await editor(page).press('Control+Home');
      await editor(page).press('Shift+End');
      await page.keyboard.insertText('天空渐亮');
      await check();
      if (!auto) await editor(page).press('Control+s');
      await expect(page.getByText('已保存', { exact: true })).toBeVisible();
      await check();
      await expect(editor(page)).toBeFocused();
      await page.keyboard.insertText('。');
      if (!auto) await button(page, '保存').click();
      await expect.poll(read).toContain('天空渐亮。');
      await check();
      await rpc(page, 'session.stop', { id: sessionId });
      await app.close();
      ({ app, page } = await launch(root));
      await openSession(page);
      await row(page, outline).click();
      await check();
      await editor(page).press('Control+Home');
      await page.keyboard.insertText('又改');
      const undo = navigation(page).getByRole('button', { name: '撤回导航选中的改动' });
      if (auto) {
        await expect(page.getByText('已保存', { exact: true })).toBeVisible();
        await expect.poll(read).toContain('又改');
        await expect(undo).toBeEnabled();
      }
      await undo.click();
      await expect(navigation(page)).toHaveCount(0);
      await expect.poll(read).toBe(outlineBody);
      await expect(page.getByText('已保存', { exact: true })).toBeVisible();
      await expect(editor(page)).toContainText('北面的灯塔仍旧熄灭。');
      await editor(page).press('Control+z');
      await expect(editor(page)).not.toContainText('天空渐亮');
      await expect(navigation(page)).toHaveCount(0);
    } finally {
      await app.close();
    }
  });

test('red-only anchor keeps new text outside and a cleared replacement stays reviewable', async ({}, info) => {
  test.setTimeout(90000);
  const { app, page } = await launch(info.outputPath('app'));
  try {
    await manualSaves(page);
    const bookId = await seed(page);
    const read = async () => await rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: outline });
    const initial = await read();
    await rpc(page, 'book.doc.write', { bookId, doc: { ...initial, body: '删除行\n中间行\n原结尾' } });
    await rpc(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: '中间行\n新结尾',
    });
    await openSession(page);
    await row(page, outline).click();
    const source = editor(page);
    const red = source.locator('.edit-review-deleted');
    const green = source.locator('.edit-review-added-line');
    await expect(red).toHaveCount(2);
    await source.press('Control+Home');
    await page.keyboard.insertText('作者');
    await expect(red.first()).toContainText('删除行');
    await expect(green).toHaveCount(1);
    await expect(green).toContainText('新结尾');
    await source.press('Control+End');
    await source.press('Shift+Home');
    await source.press('Backspace');
    await expect(green).toHaveCount(0);
    await expect(red.last()).toContainText('原结尾');
    await viewportActions(page).getByRole('button', { name: '撤回', exact: true }).click();
    await expect(navigation(page)).toContainText('1 / 1');
    await expect(source).toContainText('作者中间行');
    await expect(red).toHaveCount(1);
    await panel(page).getByRole('button', { name: '全部保留' }).click();
    await expect(navigation(page)).toHaveCount(0);
    await expect(button(page, '保存')).toBeEnabled();
    expect((await read()).body).toBe('删除行\n中间行\n新结尾');
    await button(page, '保存').click();
    await expect.poll(async () => (await read()).body).toBe('删除行\n作者中间行\n');
  } finally {
    await app.close();
  }
});
