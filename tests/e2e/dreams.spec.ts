import { modelFixtureRpc } from './model-fixtures';
import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { appendFile, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { BookSummary, ModelProfile, RuntimeView, Session } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

type Wire = {
  model: string;
  messages: { role: string; content: string }[];
  tools?: { function: { name: string } }[];
};
const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
const title = '雾松下的灯';
const oldHabit = '这里让她扶住窗框，不用旁白把她的慌张讲出来。我喜欢让举动说明情绪。';
const nextHabit = '你帮我审稿时先指出问题和原因，别直接重写整段。';
const unrelated = '没有书级模型偏好的会话。';
const firstNote = '写情绪时，优先用角色的举动表现，不让旁白直接解释。';
const nextNote = '审稿时先说明问题和原因，不主动重写整段。';
const recallPrompt = '我之前对叙述和审稿有什么偏好？请查一下本书的写作习惯。';

test('Dreams catches up at startup and updates an open app on the next interval', async ({}, info) => {
  test.setTimeout(60_000);
  const dreams: Wire[] = [];
  const foreground: Wire[] = [];
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions')
      return void res.writeHead(404).end();
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const wire = JSON.parse(raw) as Wire;
    const send = (delta: object, finish_reason: string) =>
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\ndata: [DONE]\n\n`,
      );
    const use = (name: string, args: object) =>
      send(
        {
          tool_calls: [
            { index: 0, id: `fixture-${name}`, function: { name, arguments: JSON.stringify(args) } },
          ],
        },
        'tool_calls',
      );
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const current = wire.messages.at(-1)!;
    if (
      !wire.tools?.length &&
      wire.messages.some((m) => m.role === 'system' && m.content.includes('你在整理同一本书'))
    ) {
      dreams.push(wire);
      const notes = current.content.includes(nextHabit)
        ? [firstNote, nextNote]
        : current.content.includes(oldHabit)
          ? [firstNote]
          : null;
      return send({ content: JSON.stringify(notes) }, 'stop');
    }
    foreground.push(wire);
    if (current.content === recallPrompt && current.role === 'user')
      return use('tool_search', { query: '查写作习惯' });
    if (current.role === 'tool' && JSON.parse(current.content).value?.candidates)
      return use('book_memory_recall', { query: '' });
    return send({ content: '收到。' }, 'stop');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const root = info.outputPath('app');
  const interval = 1200;
  const launch = (intervalMs?: number) =>
    electron.launch({
      args: ['.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_TEST_ROOT: root,
        FW_TEST_DREAMS_INTERVAL_MS: intervalMs === undefined ? '' : String(intervalMs),
      },
    });
  const settled = (page: Page, bookId: string, sessionId?: string) =>
    expect
      .poll(async () => {
        const { sessions } = await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId });
        return sessions.find(({ session }) => !sessionId || session.id === sessionId)?.run?.status;
      })
      .toBe('completed');
  const memoryPath = (id: string) => join(root, 'library', id, '.fiction-writer', 'memory.json');
  const readNotes = async (id: string) => {
    try {
      return JSON.parse(await readFile(memoryPath(id), 'utf8')).dreams?.notes;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  };
  let app: ElectronApplication | undefined;
  try {
    app = await launch();
    let page = await firstWindowInChinese(app);
    const { id: a } = await rpc<BookSummary>(page, 'book.create', { title, summary: '一部小说。' });
    const { id: b } = await rpc<BookSummary>(page, 'book.create', {
      title: '独立作品',
      summary: '另一本。',
    });
    const profile = (model: string) =>
      rpc<ModelProfile>(page, 'profiles.save', {
        name: model,
        model,
        baseUrl: `http://127.0.0.1:${port}/v1`,
        protocol: 'chat',
        apiKey: 'fixture-key',
      });
    await profile('default-fixture');
    const selected = await profile('chosen-dreams-fixture');
    const other = await rpc<Session>(page, 'session.create', { bookId: b });
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: 'AI', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    await rpc(page, 'profiles.activate', { id: selected.id });
    await expect(panel.getByLabel('模型', { exact: true }).locator('option:checked')).toHaveText(
      selected.model,
    );
    await panel.getByRole('textbox', { name: '给 Agent 的消息' }).fill(oldHabit);
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    await settled(page, a);
    const { sessions } = await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId: a });
    const source = sessions[0].session.id;
    expect(dreams).toHaveLength(0);
    await app.close();
    app = undefined;
    // Simulate imported history without authorizing a model for the other book.
    await appendFile(
      join(root, 'state', 'sessions', `${other.id}.jsonl`),
      [
        { session: other, line: { role: 'user', text: unrelated } },
        { session: other, line: { role: 'assistant', text: '收到。' } },
      ]
        .map((record) => JSON.stringify(record) + '\n')
        .join(''),
    );

    app = await launch(interval);
    page = await firstWindowInChinese(app);
    await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
    await expect.poll(() => readNotes(a)).toEqual([firstNote]);
    expect(dreams.map((wire) => wire.model)).toEqual([selected.model]);
    expect(dreams[0].messages.at(-1)?.content).toContain(oldHabit);
    expect(await readNotes(b)).toBeUndefined();

    await rpc(page, 'session.start', { id: source, profileId: selected.id, prompt: nextHabit });
    await settled(page, a, source);
    await expect.poll(() => readNotes(a)).toEqual([firstNote, nextNote]);
    expect(dreams.map((wire) => wire.model)).toEqual([selected.model, selected.model]);
    const increment = dreams[1].messages.at(-1)?.content;
    expect(increment).toContain(firstNote);
    expect(increment).toContain(nextHabit);
    expect(increment).not.toContain(oldHabit);
    expect(JSON.stringify(dreams)).not.toContain(unrelated);

    const beforeIdle = (await stat(memoryPath(a), { bigint: true })).mtimeNs;
    await delay(interval * 2);
    expect(dreams).toHaveLength(2);
    expect((await stat(memoryPath(a), { bigint: true })).mtimeNs).toBe(beforeIdle);

    const reader = await rpc<Session>(page, 'session.create', { bookId: a });
    const beforeRecall = foreground.length;
    await rpc(page, 'session.start', { id: reader.id, profileId: selected.id, prompt: recallPrompt });
    await settled(page, a, reader.id);
    const wires = foreground.slice(beforeRecall);
    expect(JSON.stringify(wires[0])).not.toContain(firstNote);
    expect(JSON.parse(wires.at(-1)!.messages.at(-1)!.content).value).toMatchObject({
      dreamNotes: [firstNote, nextNote],
      conventions: [],
      earlierStory: [],
    });
  } finally {
    try {
      await app?.close();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
});
