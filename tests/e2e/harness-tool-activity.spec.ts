import { test, expect, _electron as electron } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChatLine, RunInfo, RuntimeView, Session } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

test('Harness localizes restored interface messages while preserving conversation records', async ({}, info) => {
  const root = info.outputPath('app');
  const launch = () =>
    electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });
  const prompt = '根据设定检查开篇';
  const authorMessage = `${prompt}，逐字显示 **星号**。`;
  const planIntro = '本次建议的修改范围（尚未写入作品）：';
  const planSummary = '核对开篇人物和时间线。';
  const planItem = '第一章：补充人物登场信息。';
  const plan = [planIntro, planSummary, `- ${planItem}`].join('\n');
  const replyTitle = '开篇资料';
  const reply = [
    `## ${replyTitle}`,
    '> 核对人物出场顺序。',
    '| 章节 | 资料 |\n| --- | --- |\n| 第一章 | 人物设定 |',
    '核对 `chapter-1`，保留 <kbd>待核对</kbd> 字样。',
    '[资料来源](https://example.com/source) 与 [开篇章节](chapters/chapter-1.md)。',
    '![人物关系图](https://example.com/cast.png)',
  ].join('\n\n');
  const status = '**已记录检查结果**';
  const failure = '整书未完成（已保存 1/2 章）：读取设定失败';
  const initial = await launch();
  let session: Session, defaultSession: Session, authoredSession: Session;
  try {
    const page = await initial.firstWindow();
    [session, defaultSession, authoredSession] = await page.evaluate(async () => {
      const book = await window.fw.request<{ id: string }>('book.create', {
        title: '活动折叠',
        summary: '测试小说。',
      });
      const createSession = () => window.fw.request<Session>('session.create', { bookId: book.id });
      return [await createSession(), await createSession(), await createSession()] as const;
    });
  } finally {
    await initial.close();
  }

  const firstTools = [
    '运行 book_get_context',
    'book_get_context · 已完成',
    '运行 book_get_context',
    'book_get_context · 未完成',
    '旧版工具提示 `原始字符`',
  ];
  const secondTools = ['运行 skill_load', 'tool_search · 已完成'];
  const toolLines = (entries: string[]): ChatLine[] => entries.map((text) => ({ role: 'tool', text }));
  const messages: ChatLine[] = [
    { role: 'user', text: authorMessage },
    ...toolLines(firstTools),
    { role: 'assistant', text: plan },
    ...toolLines(secondTools),
    { role: 'status', text: status },
    { role: 'assistant', text: reply },
  ];
  const run: RunInfo = {
    id: randomUUID(),
    status: 'failed',
    error: failure,
    progress: { step: '核对设定', done: 1, total: 2 },
  };
  const entries = [...messages.map((line) => ({ session, line })), { session, run }];
  const historyFile = (session: Session) => join(root, 'state', 'sessions', `${session.id}.jsonl`);
  await appendFile(
    historyFile(session),
    entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n',
    'utf8',
  );
  const interrupted: RunInfo = {
    id: randomUUID(),
    status: 'interrupted',
    error: '应用已退出或后台曾中断',
    errorFeedback: { id: 'runRecoveredInterrupted' },
  };
  await appendFile(
    historyFile(defaultSession),
    JSON.stringify({ session: defaultSession, run: interrupted }) + '\n',
    'utf8',
  );
  const authoredRun: RunInfo = { id: randomUUID(), status: 'completed', effort: 'default' };
  await appendFile(
    historyFile(authoredSession),
    [
      { session: authoredSession, line: { role: 'user', text: '新会话' } },
      { session: authoredSession, run: authoredRun },
    ]
      .map((entry) => JSON.stringify(entry))
      .join('\n') + '\n',
    'utf8',
  );
  const historyFiles = [session, defaultSession, authoredSession].map(historyFile);
  const originalHistory = await Promise.all(historyFiles.map((path) => readFile(path)));

  const app = await launch();
  try {
    const page = await firstWindowInChinese(app);
    const restored = await page.evaluate(async (sessionId) => {
      const view = await window.fw.request<RuntimeView>('runtime.snapshot');
      return view.sessions.find(({ session }) => session.id === sessionId);
    }, session.id);
    expect(restored?.run).toEqual(run);
    expect(restored?.messages).toEqual(messages);

    await page.getByRole('button', { name: '活动折叠', exact: true }).click();
    await page.getByRole('button', { name: 'AI', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    await panel.getByRole('button', { name: new RegExp(`^${prompt}`) }).click();
    const feed = panel.getByLabel('对话消息');
    const groups = feed.locator('details');
    const first = groups.nth(0);
    const second = groups.nth(1);
    const firstSummary = '工具活动 · 2 次调用 · 1 条记录 · 1 项未完成';
    const secondSummary = '工具活动 · 2 次调用 · 1 项无结果';
    await expect(groups).toHaveCount(2);
    await expect(panel.locator('.writing-progress')).toHaveCount(0);
    await expect(panel.getByText('核对设定', { exact: true })).toHaveCount(0);
    await expect(
      feed.locator(':scope > article > .chat-body, details > summary, .run-status'),
    ).toHaveText([
      authorMessage,
      firstSummary,
      new RegExp(`^${planIntro}`),
      secondSummary,
      status,
      new RegExp(`^${replyTitle}`),
      `失败：${failure}`,
    ]);
    const assistant = feed.locator(':scope > .chat-line.assistant > .chat-body');
    const planBody = assistant.nth(0);
    const planParagraph = planBody.locator('p').first();
    await expect(planParagraph).toContainText(planSummary);
    await expect(planParagraph.locator('br')).toHaveCount(1);
    await expect(planBody.getByRole('listitem')).toHaveText(planItem);
    const replyBody = assistant.nth(1);
    await expect(replyBody.getByRole('heading', { name: replyTitle, level: 2 })).toBeVisible();
    await expect(replyBody.locator('blockquote')).toHaveText('核对人物出场顺序。');
    await expect(replyBody.getByRole('table').getByRole('cell')).toHaveText(['第一章', '人物设定']);
    await expect(replyBody.locator('code')).toHaveText('chapter-1');
    await expect(replyBody.getByText('核对 chapter-1，保留 <kbd>待核对</kbd> 字样。')).toBeVisible();
    await expect(replyBody.locator('kbd')).toHaveCount(0);
    await expect(
      replyBody.getByText('资料来源 (https://example.com/source)', { exact: false }),
    ).toBeVisible();
    await expect(
      replyBody.getByText('开篇章节 (chapters/chapter-1.md)', { exact: false }),
    ).toBeVisible();
    await expect(replyBody.getByText('人物关系图', { exact: true })).toBeVisible();
    await expect(replyBody.getByRole('link')).toHaveCount(0);
    await expect(replyBody.getByRole('img')).toHaveCount(0);
    await expect(panel.getByLabel('诊断编号')).toHaveText(run.id);
    await expect(first.getByText(firstTools[0], { exact: true }).first()).toBeHidden();
    await expect(second.getByText(secondTools[0], { exact: true })).toBeHidden();

    await first.locator('summary').press('Enter');
    await expect(first.locator('article > .chat-body')).toHaveText(firstTools);
    await expect(first.getByText('book_get_context · 未完成', { exact: true })).toBeVisible();
    await expect(second.getByText(secondTools[0], { exact: true })).toBeHidden();
    await first.locator('summary').press('Space');
    await expect(first.getByText('book_get_context · 未完成', { exact: true })).toBeHidden();
    await second.locator('summary').click();
    await expect(second.locator('article > .chat-body')).toHaveText(secondTools);
    await expect(second.getByText(secondTools[0], { exact: true })).toBeVisible();

    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '语言', exact: true }).click();
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    await page.getByRole('button', { name: '活动折叠', exact: true }).click();
    await page.getByRole('button', { name: 'AI', exact: true }).click();

    const englishPanel = page.getByRole('complementary', { name: 'AI Panel' });
    await expect(englishPanel.getByRole('heading', { name: 'Session History' })).toBeVisible();
    const search = englishPanel.getByPlaceholder('Search by session name');
    const rows = englishPanel.locator('.session-row');
    const deleteByTitle = (title: string) =>
      englishPanel.getByRole('button', { name: `Delete Session ${title}`, exact: true });
    await search.fill('New Session');
    await expect(rows).toHaveCount(1);
    await expect(rows.locator('.session-link strong')).toHaveText('New Session');
    await expect(deleteByTitle('New Session')).toBeVisible();
    await rows.locator('.session-link').click();
    await expect(englishPanel.locator('.run-status')).toHaveText(
      'Interrupted: The app closed or the background process was interrupted.',
    );
    await expect(englishPanel.getByLabel('Diagnostic ID')).toHaveText(interrupted.id);
    await englishPanel.getByRole('button', { name: 'Session History', exact: true }).click();
    await search.fill('新会话');
    await expect(rows).toHaveCount(1);
    await expect(rows.locator('.session-link strong')).toHaveText('新会话');
    await expect(deleteByTitle('新会话')).toBeVisible();
    await rows.locator('.session-link').click();
    await expect(englishPanel.locator('.session-context strong')).toHaveText('新会话');
    await expect(deleteByTitle('新会话')).toBeVisible();
    await expect(englishPanel.locator('.run-status')).toHaveText(
      'Completed · Using the model’s default reasoning level',
    );
    await expect(englishPanel.getByPlaceholder('Discuss this novel with Agent…')).toBeVisible();
    await expect(
      englishPanel.getByRole('textbox', { name: 'Message to Agent' }),
    ).toHaveAccessibleDescription('Enter to send · Shift+Enter for a new line');
    await expect(englishPanel.getByText('Enter to send · Shift+Enter for a new line')).toBeHidden();

    await englishPanel.getByRole('button', { name: 'Session History', exact: true }).click();
    await search.fill('');
    await englishPanel.getByRole('button', { name: new RegExp(`^${prompt}`) }).click();
    const englishFeed = englishPanel.getByLabel('Conversation Messages');
    const englishTools = englishFeed.locator('details').first();
    const englishSummary = englishTools.locator('summary');
    await expect(englishSummary).toHaveText('Tool Activity · 2 calls · 1 record · 1 unsuccessful');
    await englishSummary.click();
    await expect(englishTools.locator('article > .chat-body')).toHaveText([
      'Running book_get_context',
      'book_get_context · Completed',
      'Running book_get_context',
      'book_get_context · Unsuccessful',
      firstTools[4],
    ]);
    await expect(englishFeed.locator('.chat-line.user > strong')).toHaveText('You');
    await expect(englishFeed.locator('.chat-line.user > .chat-body')).toHaveText(authorMessage);
    await expect(englishFeed.locator('.chat-line.status > .chat-body')).toHaveText(status);
    await expect(englishFeed.getByRole('heading', { name: replyTitle })).toBeVisible();
    await expect(englishFeed.locator('.run-status')).toHaveText(`Failed: ${failure}`);
    await expect(englishPanel.getByLabel('Diagnostic ID')).toHaveText(run.id);
    expect(await Promise.all(historyFiles.map((path) => readFile(path)))).toEqual(originalHistory);
  } finally {
    await app.close();
  }
});
