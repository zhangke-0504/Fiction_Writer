import { catalogRpc, modelFixtureRpc } from './model-fixtures';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { access, readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type {
  BookSummary,
  Change,
  DocRef,
  Manuscript,
  ModelCatalog,
  ModelCatalogConnection,
  ModelEntry,
  RuntimeView,
  Session,
  WriteReport,
} from '../../shared/contracts';
import type { ReportableUiEvents } from '../../shared/diagnostics';
import { readDiagnostics } from './diagnostic-files';
import { composerModelTrigger, expectComposerSelection, selectComposerModel } from './composer-controls';
import { firstWindowInChinese } from './interface-language';
import { holdWorkspaceReply } from './workspace-ipc';

const bookTitle = 'Markdown 稿件';
const chapter = { type: 'chapter', id: 'chapter-one' } as const;
const nextChapter = { type: 'chapter', id: 'chapter-two' } as const;
const outline = { type: 'outline', id: 'outline' } as const;
const subject = { type: 'subject', id: 'subject-one' } as const;
const clue = { type: 'clue', id: 'clue-one' } as const;
const chapterTitle = '返航';
const nextChapterTitle = '退潮';
const subjectName = '潮声石';
const clueName = '灯下暗号';
const chapterBody = '# 原稿标题\n\n海雾尚未散去。';
const subjectBody = '# 主体原说明\n\n石面留有盐渍。';
const clueBody = '# 伏笔原说明\n\n岸边留下三盏灯。';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const mode = (page: Page, name: '源码' | '分屏' | '预览') =>
  page.getByRole('group', { name: 'Markdown 显示模式' }).getByRole('button', { name, exact: true });
const source = (page: Page) => page.getByLabel('Markdown 编辑器', { exact: true });
const preview = (page: Page) => page.getByRole('region', { name: 'Markdown 预览', exact: true });
const previewHeading = (page: Page, name: string) =>
  preview(page).getByRole('heading', { name, exact: true });
const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
const readDoc = (page: Page, bookId: string, doc: DocRef) =>
  rpc<Manuscript>(page, 'book.doc.read', { bookId, doc });

async function launchWide(root: string, language: 'zh-CN' | 'en' = 'zh-CN') {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  const page = language === 'zh-CN' ? await firstWindowInChinese(app) : await app.firstWindow();
  const win = await app.browserWindow(page);
  await win.evaluate((window) => window.setSize(1320, 900));
  return { app, page };
}

async function seedBook(page: Page, outlineBody = '# 原始大纲', title = bookTitle) {
  const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
    title,
    summary: '测试稿件的简介。',
  });
  const savedOutline = await readDoc(page, bookId, outline);
  const changes: Change[] = [
    { ...outline, expect: savedOutline.revision, fields: savedOutline.fields, body: outlineBody },
    { ...chapter, expect: null, fields: { title: chapterTitle, order: 1 }, body: chapterBody },
    { ...nextChapter, expect: null, fields: { title: nextChapterTitle, order: 2 }, body: '' },
    { ...subject, expect: null, fields: { name: subjectName, kind: 'item' }, body: subjectBody },
    {
      ...clue,
      expect: null,
      fields: {
        title: clueName,
        subjectIds: [subject.id],
        setupChapterId: chapter.id,
        payoffChapterId: nextChapter.id,
      },
      body: clueBody,
    },
  ];
  const report = await rpc<WriteReport>(page, 'book.changes.write', { bookId, changes });
  expect(report.error).toBeUndefined();
  expect(report.committed).toHaveLength(changes.length);
  await button(page, title).click();
  return bookId;
}

async function openDocument(page: Page, doc: DocRef) {
  if (doc.type === 'book') await button(page, '基本信息').click();
  if (doc.type === 'subject' || doc.type === 'clue') {
    await button(page, doc.type === 'subject' ? '主体' : '伏笔').click();
  }
  if (doc.type === 'chapter') await button(page, chapterTitle).click();
  if (doc.type === 'outline') await button(page, '大纲').click();
  if (doc.type === 'subject') await button(page, subjectName).click();
  if (doc.type === 'clue') await page.getByRole('button', { name: new RegExp(`^${clueName}`) }).click();
  await expect(mode(page, '源码')).toBeVisible();
}

const suggestedText = '她悄悄推开了门。';
const heldText = '测试迟到回复';

async function completionFixture() {
  const requests: {
    context: { before: string; after: string };
    wire: {
      model?: string;
      tools?: unknown;
      max_tokens?: number;
      messages: { role: string; content: string }[];
    };
  }[] = [];
  let cancelled = 0;
  let release = () => {};
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    let json = '';
    for await (const bytes of request) json += bytes;
    const wire = JSON.parse(json);
    const text = wire.messages.at(-1).content;
    if (text === '确认测试模型' || JSON.stringify(wire).includes('你在整理同一本书')) {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(
        'data: {"choices":[{"index":0,"delta":{"content":"null"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
      return;
    }
    const context = JSON.parse(text);
    requests.push({ context, wire });
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const complete = () => {
      if (response.destroyed) return;
      const event = {
        choices: [{ index: 0, delta: { content: suggestedText }, finish_reason: 'stop' }],
      };
      response.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
    };
    if (context.before.endsWith(heldText)) {
      response.flushHeaders();
      response.on('close', () => {
        if (!response.writableEnded) cancelled++;
      });
      release = complete;
    } else complete();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    requests,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    cancelled: () => cancelled,
    release: () => release(),
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function saveCompletionProfile(page: Page, baseUrl: string, ...names: string[]) {
  const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.save', {
    name: 'Completion fixture',
    models: (names.length ? names : ['inline-fixture']).map((model) => ({ model })),
    baseUrl,
    protocol: 'chat',
    providerId: 'custom',
    apiKey: 'synthetic-completion-key',
  });
  const profile = catalog.profiles.at(-1)!;
  await catalogRpc(page, 'profiles.activate', { id: profile.id });
  return profile;
}

const completionToggle = (page: Page) => page.getByRole('checkbox', { name: '自动续写' });
const harnessModel = (page: Page) =>
  composerModelTrigger(page.getByRole('complementary', { name: 'AI 面板' }));
const ghost = (page: Page) => source(page).locator('.cm-inline-writing-suggestion');

async function checkCompletionDefault(page: Page) {
  await button(page, '设置').click();
  await button(page, '常规').click();
  await expect(completionToggle(page)).toBeChecked();
  await expect(page.getByRole('combobox', { name: '续写模型' })).toHaveCount(0);
  await button(page, '书库').click();
}

async function openCompletionSession(page: Page, bookId: string, sessionId: string) {
  const panel = page.getByRole('complementary', { name: 'AI 面板' });
  if (!(await panel.isVisible())) await button(page, 'AI').click();
  const history = panel.getByRole('region', { name: '会话列表' });
  await expect(history.or(harnessModel(page))).toBeVisible();
  if (!(await history.isVisible())) await button(page, 'Session 历史').click();
  const { sessions } = await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId });
  const position = sessions
    .sort((a, b) => b.session.updated.localeCompare(a.session.updated))
    .findIndex(({ session }) => session.id === sessionId);
  expect(position).toBeGreaterThanOrEqual(0);
  await history.locator('.session-link').nth(position).click();
  await expect(harnessModel(page)).toBeVisible();
}

async function initializeCompletion(page: Page, bookId: string, model: ModelEntry) {
  const session = await rpc<Session>(page, 'session.create', { bookId });
  await openCompletionSession(page, bookId, session.id);
  const panel = page.getByRole('complementary', { name: 'AI 面板' });
  if (!(await harnessModel(page).getByText(model.model, { exact: true }).count())) {
    await selectComposerModel(panel, model.model);
  } else {
    await panel.getByLabel('给 Agent 的消息').fill('确认测试模型');
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText(/^已完成/);
  }
  await button(page, '关闭 AI 侧栏').click();
  return session;
}

test('inline writing stays transient until accepted in each of the four document editors', async ({}, info) => {
  test.setTimeout(60_000);
  const { app, page } = await launchWide(info.outputPath('app'));
  const fixture = await completionFixture();
  try {
    const profile = await saveCompletionProfile(page, fixture.url);
    await checkCompletionDefault(page);
    const outlineBody = '# 原始大纲\n\n最后一幕发生在夜里。';
    const bookId = await seedBook(page, outlineBody);
    await initializeCompletion(page, bookId, profile.models[0]);
    const documents = [
      { ref: chapter, body: chapterBody },
      { ref: outline, body: outlineBody },
      { ref: subject, body: subjectBody },
      { ref: clue, body: clueBody },
    ];
    const editor = source(page);
    const suggestion = editor.locator('.cm-inline-writing-suggestion');
    for (const [index, { ref, body }] of documents.entries()) {
      await openDocument(page, ref);
      await mode(page, '分屏').click();
      await expect(preview(page)).toBeVisible();
      await editor.focus();
      await editor.press('Control+End');
      await editor.press('Home');
      const marker = `作者尚未保存${index}。`;
      await page.keyboard.insertText(marker);
      await expect(suggestion).toHaveText(suggestedText);
      const lineStart = body.lastIndexOf('\n') + 1;
      const before = body.slice(0, lineStart) + marker;
      const after = body.slice(lineStart);
      const request = fixture.requests[index];
      expect(request.context).toEqual({ before, after });
      expect(request.wire.model).toBe('inline-fixture');
      expect(request.wire.tools).toBeUndefined();
      expect(request.wire.max_tokens).toBe(256);
      expect(request.wire.messages.map(({ role }) => role)).toEqual(['system', 'user']);
      await expect(preview(page)).toContainText(marker + after);
      await expect(preview(page)).not.toContainText(suggestedText);
      expect((await readDoc(page, bookId, ref)).body).toBe(body);

      await editor.press('Tab');
      await expect(suggestion).toHaveCount(0);
      await expect(preview(page)).toContainText(marker + suggestedText + after);
      expect((await readDoc(page, bookId, ref)).body).toBe(body);
      await editor.press('Control+z');
      await expect(preview(page)).toContainText(marker + after);
      await expect(preview(page)).not.toContainText(suggestedText);
      await editor.press('Control+y');
      await expect(preview(page)).toContainText(marker + suggestedText + after);
      await editor.press('Control+s');
      await expect
        .poll(async () => (await readDoc(page, bookId, ref)).body)
        .toBe(before + suggestedText + after);
    }
    expect(fixture.requests).toHaveLength(4);
  } finally {
    await app.close();
    await fixture.close();
  }
});

test('inline writing cancels stale requests and yields to composition and focus navigation', async ({}, info) => {
  test.setTimeout(60_000);
  const { app, page } = await launchWide(info.outputPath('app'));
  const fixture = await completionFixture();
  try {
    const profile = await saveCompletionProfile(page, fixture.url);
    await checkCompletionDefault(page);
    const bookId = await seedBook(page);
    await initializeCompletion(page, bookId, profile.models[0]);
    await openDocument(page, chapter);
    const editor = source(page);
    const suggestion = editor.locator('.cm-inline-writing-suggestion');
    await editor.focus();
    await editor.press('Control+End');
    await page.keyboard.insertText(heldText);
    await expect.poll(() => fixture.requests.length).toBe(1);
    await editor.press('ArrowLeft');
    await expect.poll(() => fixture.cancelled()).toBe(1);
    fixture.release();
    await expect(suggestion).toHaveCount(0);

    await editor.press('Control+End');
    const ime = await page.context().newCDPSession(page);
    await ime.send('Input.imeSetComposition', { text: 'jin', selectionStart: 3, selectionEnd: 3 });
    await expect(editor).toContainText('jin');
    // Keep the input method open longer than the writing suggestion debounce.
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(fixture.requests).toHaveLength(1);
    await expect(suggestion).toHaveCount(0);
    await ime.send('Input.insertText', { text: '确认输入。' });
    await expect(suggestion).toHaveText(suggestedText);
    expect(fixture.requests[1].context.before).toBe(chapterBody + heldText + '确认输入。');
    await ime.detach();

    await editor.press('Escape');
    await expect(suggestion).toHaveCount(0);
    await page.keyboard.insertText('随后');
    await expect(suggestion).toHaveText(suggestedText);
    await editor.press('Control+m');
    await page.keyboard.press('Tab');
    await expect(editor).not.toBeFocused();
    await expect(suggestion).toHaveCount(0);
    await expect(editor).not.toContainText(suggestedText);
  } finally {
    await app.close();
    await fixture.close();
  }
});

test('inline writing restores each book’s confirmed model independently of its open session or draft', async ({}, info) => {
  test.setTimeout(240_000);
  const root = info.outputPath('app');
  let { app, page } = await launchWide(root);
  const fixture = await completionFixture();
  const otherTitle = '另一部 Markdown 稿件';
  const write = async (text: string) => {
    await openDocument(page, outline);
    await source(page).focus();
    await source(page).press('Control+End');
    await page.keyboard.insertText(text);
  };
  const checkSuggestion = async (model: string, marker: string) => {
    const prior = fixture.requests.length;
    await write(marker);
    await expect(ghost(page)).toHaveText(suggestedText);
    expect(fixture.requests).toHaveLength(prior + 1);
    expect(fixture.requests.at(-1)?.wire.model).toBe(model);
    expect(fixture.requests.at(-1)?.context.before).toMatch(new RegExp(`${marker}$`));
    await source(page).press('Escape');
  };
  const checkUnavailable = async (marker: string) => {
    const prior = fixture.requests.length;
    await write(marker);
    // Observe a pause longer than the suggestion debounce.
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(fixture.requests).toHaveLength(prior);
    await expect(ghost(page)).toHaveCount(0);
  };
  try {
    const connection: ModelCatalogConnection = await saveCompletionProfile(
      page,
      fixture.url,
      'fixture-model-one',
      'fixture-model-two',
    );
    const [a, b] = connection.models;
    await page.evaluate((profileId) => {
      localStorage.setItem(
        'fiction-writer.inline-completion',
        JSON.stringify({ enabled: true, profileId }),
      );
    }, b.id);
    await page.reload();
    await button(page, '设置').click();
    await button(page, '常规').click();
    await expect(completionToggle(page)).toBeChecked();
    await expect(page.getByRole('combobox', { name: '续写模型' })).toHaveCount(0);
    await button(page, '书库').click();

    const bookId = await seedBook(page);
    await checkUnavailable('第一次尚无会话。');
    const sessionA = await initializeCompletion(page, bookId, a);
    await checkSuggestion(a.model, '首次确认甲后可续写。');
    const sessionB = await initializeCompletion(page, bookId, b);
    await checkSuggestion(a.model, '第一次仍用原模型。');

    // Opening an older session must not replace the shared or the confirmed book choice.
    await openCompletionSession(page, bookId, sessionA.id);
    await expectComposerSelection(page.getByRole('complementary', { name: 'AI 面板' }), b.model);
    await button(page, '关闭 AI 侧栏').click();
    await button(page, '书库').click();
    await button(page, bookTitle).click();
    await checkSuggestion(b.model, '下一次访问改用乙。');
    await button(page, '书库').click();

    const otherId = await seedBook(page, '# 第二部原稿', otherTitle);
    await checkUnavailable('新书不继承其他书。');
    await initializeCompletion(page, otherId, a);
    await button(page, 'AI').click();
    await button(page, '新建会话').click();
    await selectComposerModel(page.getByRole('complementary', { name: 'AI 面板' }), b.model);
    await app.close();

    ({ app, page } = await launchWide(root));
    await button(page, otherTitle).click();
    await checkSuggestion(a.model, '重启后第二部仍用甲。');
    await button(page, '书库').click();
    await button(page, bookTitle).click();
    await checkSuggestion(b.model, '重启后第一部仍用乙。');

    await saveCompletionProfile(page, fixture.url, b.model);
    await openCompletionSession(page, bookId, sessionB.id);
    await expectComposerSelection(page.getByRole('complementary', { name: 'AI 面板' }), b.model);
    await button(page, '关闭 AI 侧栏').click();
    await checkUnavailable('另一个接入的同名模型不能续写。');
    await catalogRpc(page, 'profiles.activate', { id: connection.id });
    await checkSuggestion(b.model, '恢复原接入后继续用乙。');

    await button(page, '设置').click();
    await button(page, '模型配置').click();
    const editOriginal = page
      .getByRole('listitem')
      .filter({ hasText: '使用中' })
      .getByRole('button', { name: '编辑配置 Completion fixture', exact: true });
    await editOriginal.click();
    const row = page.getByRole('group', { name: b.model, exact: true });
    await row.getByRole('button', { name: '移除模型' }).click();
    await button(page, '保存').click();
    await expect(editOriginal).toBeVisible();
    await button(page, '书库').click();
    await button(page, bookTitle).click();
    await checkUnavailable('乙已删除，不能擅自换用甲。');
    await openCompletionSession(page, bookId, sessionB.id);
    await expectComposerSelection(page.getByRole('complementary', { name: 'AI 面板' }), a.model);
    await button(page, '关闭 AI 侧栏').click();
    await checkUnavailable('仅打开已失效的会话也不擅自换模型。');
    await initializeCompletion(page, bookId, a);
    await checkSuggestion(a.model, '明确确认后再用实际模型。');
  } finally {
    await app.close();
    await fixture.close();
  }
});

test('the writing interface changes language while manuscript and linked names stay intact', async ({}, info) => {
  const root = info.outputPath('app');
  const { app, page } = await launchWide(root, 'en');
  try {
    const bookId = await seedBook(page);
    const directory = join(root, 'library', bookId);
    const files = [
      'book.md',
      'outline.md',
      join('chapters', `${chapter.id}.md`),
      join('subjects', `${subject.id}.md`),
      join('foreshadowing', `${clue.id}.md`),
    ];
    const manuscriptFiles = () => Promise.all(files.map((file) => readFile(join(directory, file))));
    const before = await manuscriptFiles();

    await expect(page.getByText('Synopsis', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Markdown editor', { exact: true })).toHaveText('测试稿件的简介。');
    await expect(page.getByLabel('Search chapters')).toBeVisible();
    await button(page, 'Edit Basic Information').click();
    const properties = page.getByRole('dialog', { name: 'Edit Basic Information' });
    const novelTitle = properties.getByLabel('Novel title');
    await expect(novelTitle).toHaveValue(bookTitle);
    await expect(properties.getByLabel('Synopsis')).toHaveCount(0);
    await novelTitle.fill(' ');
    await properties.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(properties.getByRole('alert')).toHaveText('Enter a novel title.');
    await properties.getByRole('button', { name: 'Cancel', exact: true }).click();

    await button(page, 'Subjects').click();
    await expect(page.getByRole('heading', { name: 'Items', exact: true })).toBeVisible();
    await expect(button(page, subjectName)).toBeVisible();
    await button(page, 'New Subject').click();
    const form = page.getByRole('dialog', { name: 'New Subject' });
    await expect(form.getByLabel('Subject type')).toBeVisible();
    await expect(form.getByRole('option', { name: 'Item', exact: true })).toBeAttached();
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();

    await button(page, 'Clues').click();
    const clueCard = page.getByRole('button', { name: new RegExp(`^${clueName}\\s*Payoff set$`) });
    await clueCard.click();
    const relations = page.getByRole('region', { name: 'Clue relationships' });
    await expect(relations).toContainText('Related subjects');
    await expect(relations).toContainText(subjectName);
    await expect(relations).toContainText(chapterTitle);
    await expect(relations).toContainText(nextChapterTitle);

    await button(page, chapterTitle).click();
    const editor = page.getByLabel('Markdown editor', { exact: true });
    const rendered = page.getByRole('region', { name: 'Markdown preview' });
    await expect(rendered.getByRole('heading', { name: '原稿标题' })).toBeVisible();
    await expect(editor).toContainText('海雾尚未散去。');
    await expect(page.getByText(`${Array.from(chapterBody).length} characters`)).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(page.locator('.cm-foldGutter span[title="Fold line"]').first()).toBeVisible();
    await editor.focus();
    await editor.press('Control+f');
    await expect(page.getByRole('textbox', { name: 'Find', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'next', exact: true })).toBeVisible();

    await button(page, 'Settings').click();
    await button(page, 'Language').click();
    await button(page, '简体中文').click();
    await button(page, '书库').click();
    await button(page, bookTitle).click();
    await openDocument(page, chapter);
    await expect(previewHeading(page, '原稿标题')).toBeVisible();
    await expect(page.locator('.cm-foldGutter span[title="折叠行"]').first()).toBeVisible();
    await source(page).focus();
    await source(page).press('Control+f');
    await expect(page.getByRole('textbox', { name: '查找', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '下一个', exact: true })).toBeVisible();
    expect(await manuscriptFiles()).toEqual(before);
  } finally {
    await app.close();
  }
});

test('all five documents share modes and live drafts while restart restores the last location and mode without drafts', async ({}, info) => {
  test.setTimeout(90_000);
  const root = info.outputPath('app');
  const { app, page } = await launchWide(root);
  const editor = source(page);
  const references = page.getByRole('region', { name: '伏笔关系' });
  try {
    const bookId = await seedBook(page);
    const documents: { ref: DocRef; heading: string; saved: string }[] = [
      { ref: { type: 'book', id: bookId }, heading: '简介草稿', saved: '测试稿件的简介。' },
      { ref: chapter, heading: '章回草稿', saved: chapterBody },
      { ref: outline, heading: '大纲草稿', saved: '# 原始大纲' },
      { ref: subject, heading: '主体草稿', saved: subjectBody },
      { ref: clue, heading: '伏笔草稿', saved: clueBody },
    ];
    for (const { ref, heading, saved } of documents) {
      await openDocument(page, ref);
      await expect(editor).toBeEditable();
      await expect(preview(page)).toBeVisible();
      const body = `# ${heading}\n\n有一段新稿。`;
      await editor.fill(body);
      await expect(previewHeading(page, heading)).toBeVisible();
      if (ref.type === 'chapter' || ref.type === 'book') {
        await editor.press('Control+End');
        await editor.press('Shift+ArrowLeft');
        await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('。');
      }
      if (ref.type === 'clue') await expect(references).toContainText(subjectName);

      await mode(page, '预览').click();
      await expect(editor).toBeHidden();
      await expect(previewHeading(page, heading)).toBeVisible();
      await expect(button(page, '保存').and(page.locator(':enabled'))).toHaveCount(0);
      if (ref.type === 'clue') await expect(references).toContainText(chapterTitle);
      await page.keyboard.press('Control+s');
      expect((await readDoc(page, bookId, ref)).body).toBe(saved);

      await mode(page, '源码').click();
      await expect(preview(page)).toBeHidden();
      await expect(editor).toContainText(heading);
      if (ref.type === 'chapter' || ref.type === 'book') {
        await editor.focus();
        await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('。');
        await editor.press('Control+z');
        await expect(editor).toContainText(ref.type === 'book' ? saved : '原稿标题');
        await editor.press('Control+y');
        await expect(editor).toContainText(heading);
      }
      if (ref.type === 'clue') await expect(references).toContainText(nextChapterTitle);
      await mode(page, '分屏').click();
      await expect(previewHeading(page, heading)).toBeVisible();
    }

    await mode(page, '预览').click();
    await button(page, '返回书库').click();
    await button(page, `${bookTitle}`).click();
    for (const { ref, heading } of documents) {
      await openDocument(page, ref);
      await expect(previewHeading(page, heading)).toBeVisible();
      await expect(editor).toBeHidden();
    }
  } finally {
    await app.close();
  }

  const reopened = await launchWide(root);
  try {
    await button(reopened.page, `${bookTitle}`).click();
    await expect(previewHeading(reopened.page, '伏笔原说明')).toBeVisible();
    await expect(source(reopened.page)).toBeHidden();
    await button(reopened.page, '基本信息').click();
    await expect(preview(reopened.page)).toHaveText('测试稿件的简介。');
    await expect(source(reopened.page)).toBeHidden();
    await openDocument(reopened.page, chapter);
    await expect(source(reopened.page)).toBeHidden();
    await expect(previewHeading(reopened.page, '原稿标题')).toBeVisible();
  } finally {
    await reopened.app.close();
  }
});

function contrast(a: number[], b: number[]) {
  const luminance = (rgb: number[]) =>
    rgb.slice(0, 3).reduce((sum, channel, i) => {
      const srgb = channel / 255;
      const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][i];
    }, 0);
  const values = [luminance(a), luminance(b)];
  return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05);
}

test('night selection is visible on a wrapped source line in both editor modes', async ({}, info) => {
  test.setTimeout(60_000);
  const { app, page } = await launchWide(info.outputPath('app'));
  try {
    await button(page, '设置').click();
    await button(page, '主题').click();
    await button(page, '夜间').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await button(page, '书库').click();
    const paragraph = 'The calm tide covered the old road before sunrise. '.repeat(9).trim();
    await seedBook(page, paragraph);
    await openDocument(page, outline);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    for (const editorMode of ['源码', '分屏'] as const) {
      await mode(page, editorMode).click();
      await source(page).press('Control+Home');
      const line = source(page).locator('.cm-line');
      await expect(line).toHaveText(paragraph);
      const { start, end, samples, ink } = await line.evaluate((element) => {
        const text = element.firstChild!;
        const range = document.createRange();
        type Point = { offset: number; x: number; y: number; caretX: number };
        const rows = new Map<number, Point[]>();
        // A pixel at the center of a space measures the painted background, not glyph antialiasing.
        for (const match of text.textContent!.matchAll(/ /g)) {
          range.setStart(text, match.index);
          range.setEnd(text, match.index + 1);
          const box = range.getBoundingClientRect();
          if (box.width < 2) continue;
          const row = rows.get(box.top) ?? [];
          row.push({
            offset: match.index,
            x: Math.floor(box.left + box.width / 2),
            y: Math.floor(box.top + box.height / 2),
            caretX: box.left + 0.5,
          });
          rows.set(box.top, row);
        }
        const [first, , last] = rows.values();
        return {
          start: first[3],
          end: last[3],
          samples: [first[2], first[4], last[2], last[4]],
          ink: getComputedStyle(element).color.match(/\d+/g)!.map(Number),
        };
      });
      await page.mouse.move(start.caretX, start.y);
      await page.mouse.down();
      await page.mouse.move(end.caretX, end.y, { steps: 3 });
      await page.mouse.up();
      await expect
        .poll(() => page.evaluate(() => document.getSelection()?.toString()))
        .toBe(paragraph.slice(start.offset, end.offset));
      await expect(page.locator('.cm-selectionBackground').first()).toBeVisible();

      const png = (await page.screenshot({ scale: 'css' })).toString('base64');
      const [outsideStart, insideStart, insideEnd, outsideEnd] = await page.evaluate(
        async ({ png, samples }) => {
          const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(bitmap, 0, 0);
          return samples.map(({ x, y }) => Array.from(ctx.getImageData(x, y, 1, 1).data));
        },
        { png, samples },
      );
      for (const [inside, outside] of [
        [insideStart, outsideStart],
        [insideEnd, outsideEnd],
      ]) {
        expect(inside[3]).toBe(255);
        expect(contrast(inside, outside)).toBeGreaterThan(2.5);
        expect(contrast(ink, inside)).toBeGreaterThanOrEqual(4.5);
      }
    }
  } finally {
    await app.close();
  }
});

const top = (item: Locator) => item.evaluate((el) => el.getBoundingClientRect().top);

async function scrollByBlock(page: Page, region: Locator, item: Locator, inset = 24) {
  const offset = (await top(item)) - (await top(region)) - inset;
  await region.hover();
  await page.mouse.wheel(0, offset);
  await expectNearTop(region, item);
}

async function expectNearTop(region: Locator, item: Locator) {
  await expect.poll(async () => Math.abs((await top(item)) - (await top(region)))).toBeLessThan(95);
}

test('outline renders Markdown structure and aligns split scrolling in both directions', async ({}, info) => {
  const { app, page } = await launchWide(info.outputPath('app'));
  const markup = [
    '# 海图',
    '这里是**关键线索**，使用 `方位` 标记。',
    '- 北岸\n- 南岸',
    '> 密封的信件。',
    '```text\n灯号：三短一长\n```',
    '| 时辰 | 方位 |\n| --- | --- |\n| 黎明 | 北岸 |',
    '<!-- beat:harbor -->',
    '<details open><summary>原生 HTML</summary></details>',
  ].join('\n\n');
  const sections = Array.from({ length: 18 }, (_, index) => {
    const paragraph = '海岸线从无灯的浅滩一直伸向礁石，长段落会在源码与预览中以不同宽度折行。';
    return `## 对齐段落 ${index + 1}\n\n${paragraph.repeat((index % 4) + 3)}`;
  });
  try {
    const outlineBody = [markup, ...sections].join('\n\n');
    const bookId = await seedBook(page, outlineBody);
    await openDocument(page, outline);
    const rendered = preview(page);
    await expect(previewHeading(page, '海图')).toBeVisible();
    await expect(rendered.locator('strong')).toHaveText('关键线索');
    await expect(rendered.getByRole('listitem')).toHaveCount(2);
    await expect(rendered.locator('blockquote')).toContainText('密封的信件。');
    await expect(rendered.locator('pre')).toContainText('灯号：三短一长');
    await expect(rendered.getByRole('table')).toContainText('黎明');
    await expect(rendered).not.toContainText('beat:harbor');
    await expect(rendered.locator('details, summary')).toHaveCount(0);

    const scroller = page.locator('.cm-scroller');
    const sourceHeading = (number: number) =>
      scroller.locator('.cm-line').filter({ hasText: new RegExp(`^## 对齐段落 ${number}$`) });
    const renderedHeading = (number: number) => previewHeading(page, `对齐段落 ${number}`);
    await scrollByBlock(page, scroller, sourceHeading(1));
    await expectNearTop(rendered, renderedHeading(1));
    const previewInset = 35;
    await scrollByBlock(page, rendered, renderedHeading(10), previewInset);
    await expectNearTop(scroller, sourceHeading(10));
    await expect
      .poll(async () =>
        Math.abs((await top(renderedHeading(10))) - (await top(rendered)) - previewInset),
      )
      .toBeLessThan(6);
    await mode(page, '预览').click();
    await expectNearTop(rendered, renderedHeading(10));
    await mode(page, '分屏').click();
    await expectNearTop(scroller, sourceHeading(10));

    await source(page).press('Control+End');
    await source(page).press('Enter');
    await source(page).press('Enter');
    await page.keyboard.insertText('校阅完成。');
    await source(page).press('Control+s');
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    expect((await readDoc(page, bookId, outline)).body).toBe(`${outlineBody}\n\n校阅完成。`);
  } finally {
    await app.close();
  }
});

test('outline preview restores marked synopsis lists without changing the source', async ({}, info) => {
  test.setTimeout(60_000);
  const root = info.outputPath('app');
  const { app, page } = await launchWide(root);
  const literal = '- <!-- chapter:ch-example --> 代码示例';
  const prefix = [
    '## 大纲样例',
    '<!-- chapter:ch-standalone -->',
    '独立小节正文。',
    '```md\n' + literal + '\n```',
    '<details>\n- <!-- chapter:ch-raw --> 不显示的 HTML 内容\n</details>',
  ].join('\n\n');
  const rows = Array.from({ length: 34 }, (_, i) => {
    const number = 221 + i;
    const synopsis = '一艘小船沿北岸驶向灯塔，在潮水回落前寻找避风处。'.repeat((i % 3) + 2);
    return `- <!-- chapter:ch-${number} --> ${number} **第${number}章概要**：${synopsis}`;
  });
  const outlineText = `${prefix}\n\n${rows.join('\n')}`;
  try {
    const bookId = await seedBook(page, outlineText);
    const file = join(root, 'library', bookId, 'outline.md');
    const savedBytes = await readFile(file);
    await openDocument(page, outline);
    const rendered = preview(page);
    const item = (number: number) =>
      rendered.getByRole('listitem').filter({ hasText: `第${number}章概要` });
    const scroller = page.locator('.cm-scroller');
    const sourceItem = (number: number) =>
      scroller.locator('.cm-line').filter({ hasText: `第${number}章概要` });
    const checkPreview = async () => {
      await expect(rendered.getByRole('listitem')).toHaveCount(rows.length);
      await expect(item(221)).toContainText('221 第221章概要：一艘小船');
      await expect(item(222).locator('strong')).toHaveText('第222章概要');
      await expect(rendered.locator('pre code')).toHaveText(literal);
      await expect(rendered).toContainText('独立小节正文。');
      await expect(rendered).not.toContainText('chapter:ch-standalone');
      await expect(rendered).not.toContainText('不显示的 HTML 内容');
      await expect(rendered.locator('details')).toHaveCount(0);
      const visibleBody = await rendered.innerText();
      expect(visibleBody).not.toContain('chapter:ch-221');
    };
    await expect(mode(page, '分屏')).toHaveAttribute('aria-pressed', 'true');
    await checkPreview();

    const expectedLine = outlineText.split('\n').indexOf(rows[7]) + 1;
    await expect(item(228)).toHaveAttribute('data-source-start', String(expectedLine));
    await expect(item(228)).toHaveAttribute('data-source-end', String(expectedLine));
    await scrollByBlock(page, scroller, sourceItem(225));
    await expectNearTop(rendered, item(225));
    await scrollByBlock(page, rendered, item(239), 12);
    await expectNearTop(scroller, sourceItem(239));

    await mode(page, '预览').click();
    await expect(source(page)).toBeHidden();
    await checkPreview();
    await mode(page, '分屏').click();
    await expectNearTop(scroller, sourceItem(239));
    await expect(sourceItem(239)).toHaveText(rows[239 - 221]);
    await mode(page, '源码').click();
    await source(page).press('Control+Home');
    await expect(sourceItem(221)).toHaveText(rows[0]);
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    expect(await readFile(file)).toEqual(savedBytes);
  } finally {
    await app.close();
  }
});

test('asset attributes and Markdown descriptions commit independently', async ({}, info) => {
  const { app, page } = await launchWide(info.outputPath('app'));
  const editor = source(page);
  const dialog = page.getByRole('dialog');
  try {
    const bookId = await seedBook(page);
    await openDocument(page, subject);
    await editor.fill('# 主体新说明');
    await mode(page, '预览').click();
    await button(page, '编辑资料').click();
    await expect(dialog.getByLabel('说明')).toHaveCount(0);
    await dialog.getByLabel('名称').fill('雾纹石');
    await dialog.getByLabel('主体类型').selectOption('character');
    await dialog.getByLabel('名称').press('Control+s');
    await expect(dialog).toBeHidden();
    expect(await readDoc(page, bookId, subject)).toMatchObject({
      fields: { name: '雾纹石', kind: 'character' },
      body: subjectBody,
    });
    await expect(previewHeading(page, '主体新说明')).toBeVisible();
    await mode(page, '源码').click();
    await editor.press('Control+s');
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    expect(await readDoc(page, bookId, subject)).toMatchObject({
      fields: { name: '雾纹石', kind: 'character' },
      body: '# 主体新说明',
    });

    await openDocument(page, clue);
    await editor.fill('# 伏笔新说明');
    await button(page, '编辑资料').click();
    await expect(dialog.getByLabel('说明')).toHaveCount(0);
    await dialog.getByLabel('名称').fill('雾警');
    await dialog.getByLabel('雾纹石', { exact: true }).uncheck();
    await dialog.getByLabel('埋设章节').selectOption(nextChapter.id);
    await dialog.getByLabel('回收章节').selectOption('');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).toBeHidden();
    const updated = await readDoc(page, bookId, clue);
    expect(updated).toMatchObject({
      fields: { title: '雾警', subjectIds: [], setupChapterId: nextChapter.id },
      body: clueBody,
    });
    expect(updated.fields.payoffChapterId).toBeUndefined();
    await expect(editor).toContainText('伏笔新说明');
    await expect(button(page, '保存')).toBeEnabled();
    await button(page, '保存').click();
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    expect(await readDoc(page, bookId, clue)).toMatchObject({
      fields: updated.fields,
      body: '# 伏笔新说明',
    });
  } finally {
    await app.close();
  }
});

type DraftPreservation = ReportableUiEvents['ui.draft_preserved'];
type ConflictRevisions = Pick<DraftPreservation, 'expectedRevision' | 'revision'>;
type MainWithDraftConflict = typeof globalThis & { saveReadbackConflict?: ConflictRevisions };

async function isolateSaveReadback(app: ElectronApplication, bookId: string, doc: DocRef) {
  // Leave the save's explicit readback as the first opportunity to observe the external edit.
  await app.evaluate(
    ({ BrowserWindow, ipcMain }, { bookId, documentRef }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const send = contents.send.bind(contents);
      contents.send = (channel, ...args) => {
        if (channel === 'fw:push' && ['book-change', 'focus'].includes(args[0]?.type)) return;
        send(channel, ...args);
      };
      // Capture the synthetic fixture's revisions before the log writer redacts them.
      ipcMain.on(
        'fw:diagnostic',
        (_, { event, fields }: { event: string; fields?: DraftPreservation }) => {
          if (
            event === 'ui.draft_preserved' &&
            fields?.workspaceRef === bookId &&
            fields.documentRef === documentRef &&
            fields.reason === 'conflict'
          )
            (globalThis as MainWithDraftConflict).saveReadbackConflict = {
              expectedRevision: fields.expectedRevision,
              revision: fields.revision,
            };
        },
      );
    },
    { bookId, documentRef: `${doc.type}/${doc.id}` },
  );
  return () => app.evaluate(() => (globalThis as MainWithDraftConflict).saveReadbackConflict);
}

async function expectRecoverableDraft(
  page: Page,
  bookId: string,
  original: Manuscript,
  external: Manuscript,
  draft: string,
  conflict: () => Promise<ConflictRevisions | undefined>,
) {
  await expect(page.getByText('存在编辑冲突', { exact: true })).toBeVisible();
  await expect(source(page)).toHaveText(draft);
  await expect(button(page, '保存')).toBeDisabled();
  await expect.poll(conflict).toEqual({
    expectedRevision: original.revision,
    revision: external.revision,
  });

  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async (text: string) => {
        document.body.dataset.testClipboard = text;
      },
    });
  });
  await button(page, '复制草稿').click();
  await expect(page.locator('body')).toHaveAttribute('data-test-clipboard', draft);
  expect(await readDoc(page, bookId, original)).toEqual(external);
}

test('a description draft keeps its original base when external metadata changes before readback', async ({}, info) => {
  const root = info.outputPath('app');
  const { app, page } = await launchWide(root);
  try {
    const bookId = await seedBook(page);
    await openDocument(page, subject);
    const original = await readDoc(page, bookId, subject);
    const draft = '尚未保存的主体说明';
    const writerName = '雾纹石';
    const externalName = '外部编辑器的名称';
    await source(page).fill(draft);
    await button(page, '编辑资料').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('名称').fill(writerName);
    const conflict = await isolateSaveReadback(app, bookId, subject);
    const write = await holdWorkspaceReply(app, { method: 'book.doc.write', bookId, docId: subject.id });
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    const report = await write.wait<WriteReport>();
    expect(report?.committed).toContainEqual(subject);
    const committed = await readDoc(page, bookId, subject);
    expect(committed.fields.name).toBe(writerName);
    expect(committed.body).toBe(original.body);
    expect(committed.revision).not.toBe(original.revision);

    const file = join(root, 'library', bookId, 'subjects', `${subject.id}.md`);
    const bytes = (await readFile(file, 'utf8')).replace(`name: ${writerName}`, `name: ${externalName}`);
    await writeFile(file, bytes, 'utf8');
    const external = await readDoc(page, bookId, subject);
    expect(external.fields.name).toBe(externalName);
    expect(external.body).toBe(committed.body);
    expect(external.revision).not.toBe(committed.revision);

    await write.release();
    await expect(dialog).toBeHidden();
    await expectRecoverableDraft(page, bookId, original, external, draft, conflict);
    expect(await readFile(file, 'utf8')).toBe(bytes);
  } finally {
    await app.close();
  }
});

for (const { name, continued, externalEdit } of [
  {
    name: 'keeps the submitted draft after external body replacement',
    continued: false,
    externalEdit: 'body',
  },
  {
    name: 'keeps continued typing on its original base after external metadata',
    continued: true,
    externalEdit: 'metadata',
  },
  {
    name: 'keeps continued typing on the confirmed commit base',
    continued: true,
    externalEdit: undefined,
  },
] as const) {
  test(`chapter body save ${name}`, async ({}, info) => {
    const root = info.outputPath('app');
    const { app, page } = await launchWide(root);
    try {
      const bookId = await seedBook(page);
      await openDocument(page, chapter);
      const editor = source(page);
      const save = button(page, '保存');
      const original = await readDoc(page, bookId, chapter);
      const submitted = '作者提交的正文';
      const draft = continued ? '作者在保存期间继续输入的正文' : submitted;
      await editor.fill(submitted);
      const conflict = externalEdit ? await isolateSaveReadback(app, bookId, chapter) : undefined;
      const write = await holdWorkspaceReply(app, {
        method: 'book.doc.write',
        bookId,
        docId: chapter.id,
      });
      await save.click();
      const report = await write.wait<WriteReport>();
      expect(report?.committed).toContainEqual(chapter);
      const committed = await readDoc(page, bookId, chapter);
      expect(committed.body).toBe(submitted);
      expect(committed.revision).not.toBe(original.revision);
      if (continued) await editor.fill(draft);

      if (externalEdit) {
        const file = join(root, 'library', bookId, 'chapters', `${chapter.id}.md`);
        const sourceBytes = await readFile(file, 'utf8');
        const externalBody = '外部编辑器替换的正文';
        const externalTitle = '外部编辑器的章节标题';
        const bytes =
          externalEdit === 'body'
            ? sourceBytes.replace(submitted, externalBody)
            : sourceBytes.replace(`title: ${chapterTitle}`, `title: ${externalTitle}`);
        await writeFile(file, bytes, 'utf8');
        const external = await readDoc(page, bookId, chapter);
        expect(external).toMatchObject({
          fields: { title: externalEdit === 'metadata' ? externalTitle : chapterTitle },
          body: externalEdit === 'body' ? externalBody : submitted,
        });
        expect(external.revision).not.toBe(committed.revision);

        await write.release();
        await expectRecoverableDraft(page, bookId, original, external, draft, conflict!);
        expect(await readFile(file, 'utf8')).toBe(bytes);
      } else {
        await write.release();
        await expect(editor).toHaveText(draft);
        await expect(page.getByText('未保存', { exact: true })).toBeVisible();
        await expect(save).toBeEnabled();
        expect(await readDoc(page, bookId, chapter)).toEqual(committed);

        await save.click();
        await expect(page.getByText('已保存', { exact: true })).toBeVisible();
        expect((await readDoc(page, bookId, chapter)).body).toBe(draft);
      }
    } finally {
      await app.close();
    }
  });
}

test('external writes and deletion preserve a recoverable description draft', async ({}, info) => {
  const root = info.outputPath('app');
  const { app, page } = await launchWide(root);
  try {
    const bookId = await seedBook(page);
    await openDocument(page, subject);
    const draft = '# 尚未保存的说明';
    await source(page).fill(draft);
    await button(page, '编辑资料').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('名称').fill('过期的主体名称');
    const file = join(root, 'library', bookId, 'subjects', `${subject.id}.md`);
    const external = '\n\n外部编辑器已更新。';
    await writeFile(file, (await readFile(file, 'utf8')) + external, 'utf8');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText(/变化|冲突/);
    await expect(dialog.getByLabel('名称')).toHaveValue('过期的主体名称');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(source(page)).toHaveText(draft);
    await expect(button(page, '保存')).toBeDisabled();
    expect(await readDoc(page, bookId, subject)).toMatchObject({
      fields: { name: subjectName },
      body: subjectBody + external,
    });

    // Observe the clipboard payload without changing the OS clipboard from the test.
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', {
        value: async (text: string) => {
          document.body.dataset.testClipboard = text;
        },
      });
    });
    await unlink(file);
    const copy = button(page, '复制未保存文字');
    await expect(copy).toBeVisible();
    await copy.click();
    await expect(page.locator('body')).toHaveAttribute('data-test-clipboard', draft);
    await page.keyboard.press('Control+s');
    await expect(access(file)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await app.close();
  }
});

test('chapter generation follows every Markdown mode through commit and cancellation', async ({}, info) => {
  const root = info.outputPath('app');
  const { app, page } = await launchWide(root);
  const editor = source(page);
  const rendered = preview(page);
  try {
    const bookId = await seedBook(page);
    await openDocument(page, chapter);
    const start = () =>
      rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
        bookId,
        chapterId: chapter.id,
        addSubject: false,
      });
    const { sessionId, runId } = await start();
    await expect(rendered).toContainText('海面亮了。');
    await expect(editor).toContainText('海面亮了。');
    await expect(editor).not.toBeEditable();
    await expect(button(page, '保存')).toBeDisabled();

    await mode(page, '源码').click();
    await expect(rendered).toBeHidden();
    await expect(editor).toContainText('海面亮了。');
    await expect(editor).not.toBeEditable();
    await page.keyboard.press('Control+s');
    expect((await readDoc(page, bookId, chapter)).body).toBe(chapterBody);

    await mode(page, '预览').click();
    await expect(editor).toBeHidden();
    await expect(page.getByText('生成中 · 未保存', { exact: true })).toBeVisible();
    await rpc(page, 'test.release', { sessionId, step: 'next' });
    await expect(rendered).toContainText('潮水开始退却。');
    expect((await readDoc(page, bookId, chapter)).body).toBe(chapterBody);
    await rpc(page, 'test.release', { sessionId, step: 'finish' });
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    await expect(rendered).toContainText('海面亮了。潮水开始退却。');
    const committedBody = `${chapterBody}\n\n海面亮了。潮水开始退却。`;
    expect((await readDoc(page, bookId, chapter)).body).toBe(committedBody);
    await expect
      .poll(async () => {
        const commits = await readDiagnostics(root, 'backend');
        const commit = commits.find(
          (event) => event.event === 'workspace.document.committed' && event.fields.runId === runId,
        );
        const frontend = await readDiagnostics(root, 'frontend');
        return frontend.some(
          (event) =>
            commit &&
            event.event === 'ui.revision_applied' &&
            event.fields.documentRef === commit.fields.documentRef &&
            event.fields.revision === commit.fields.revision,
        );
      })
      .toBe(true);

    const cancelled = await start();
    await expect(page.getByText('生成中 · 未保存', { exact: true })).toBeVisible();
    await rpc(page, 'session.stop', { id: cancelled.sessionId });
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    await expect(rendered.getByText('海面亮了。潮水开始退却。', { exact: true })).toHaveCount(1);
    expect((await readDoc(page, bookId, chapter)).body).toBe(committedBody);
  } finally {
    await app.close();
  }
});

test('left navigation opens a known review in the regular source editor and preserves split when chosen', async ({}, info) => {
  const { app, page } = await launchWide(info.outputPath('app'));
  try {
    const bookId = await seedBook(page);
    const { sessionId } = await rpc<{ sessionId: string }>(page, 'test.start', {
      bookId,
      chapterId: chapter.id,
      addSubject: false,
      reviewOutline: '# 修订大纲',
    });
    await expect.poll(async () => (await readDoc(page, bookId, outline)).body).toBe('# 修订大纲');
    await mode(page, '预览').click();
    await openDocument(page, outline);
    await expect(mode(page, '源码')).toHaveAttribute('aria-pressed', 'true');
    await expect(source(page)).toBeEditable();
    await source(page).press('Control+End');
    await page.keyboard.insertText('续');
    await mode(page, '分屏').click();
    await openDocument(page, subject);
    await openDocument(page, outline);
    await expect(mode(page, '分屏')).toHaveAttribute('aria-pressed', 'true');
    await expect(source(page).locator('.edit-review-added-line')).toContainText('修订大纲续');
    await expect(previewHeading(page, '修订大纲续')).toBeVisible();
    await expect(preview(page)).not.toContainText('原始大纲');
    await expect(button(page, '保存')).toBeEnabled();
    await rpc(page, 'session.stop', { id: sessionId });
  } finally {
    await app.close();
  }
});
