import { _electron as electron, expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  Manuscript,
  Session,
  ModelProfile,
  TransferSnapshot,
  RuntimeView,
  TransferTask,
} from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';
import { modelFixtureRpc as rpc } from './model-fixtures';
import { readDiagnostics } from './diagnostic-files';
import { readArchive, readEntry } from '../../electron/zip-archive';
import { directories } from '../../electron/zip-layout';

async function seed(root: string) {
  const book = join(root, 'library', 'atlas');
  await mkdir(join(book, 'chapters'), { recursive: true });
  await mkdir(join(book, 'subjects'));
  await mkdir(join(book, 'foreshadowing'));
  await writeFile(join(book, 'book.md'), '---\ntitle: 海图\n---\n简介');
  await writeFile(join(book, 'outline.md'), '大纲');
  for (let i = 0; i < 3000; i += 20) {
    await Promise.all(
      Array.from({ length: 20 }, (_, j) => {
        const n = i + j + 1;
        const body =
          n <= 5
            ? '海面亮了' + n
            : Array.from(
                { length: 1500 },
                (_, k) =>
                  '第' +
                  n +
                  '章海上风起，船只驶离港口。' +
                  k +
                  ' 航向' +
                  ((n * 73183 + k * 1973) % 714137),
              ).join('\n');
        return writeFile(
          join(book, 'chapters', n + '.md'),
          '---\ntitle: 章节' + n + '\norder: ' + n + '\n---\n' + body,
        );
      }),
    );
  }
  return book;
}

test('actual ZIP codecs overlap editor saves and paired Harness search and write receipts', async ({}, info) => {
  test.skip(process.env.FW_E2E_RUNTIME_LOAD !== '1', 'Opt-in 3000 chapter archive load');
  test.setTimeout(240000);
  const root = info.outputPath('app');
  const book = await seed(root);
  const source = info.outputPath('source.zip'),
    output = info.outputPath('export.zip');
  const replies = new Map<string, string>();
  const sent = new Set<string>();
  let fixtureError: unknown;
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const wire = JSON.parse(raw);
      const messages = wire.messages as { role: string; content: string; tool_call_id?: string }[];
      const prompt = messages.findLast((r) => r.role === 'user')?.content ?? '';
      const key = prompt.includes('ZIP-LOAD') ? 'load' : 'idle';
      const delta: { content?: string; tool_calls?: object[] } = {};
      if (!wire.tools?.length) delta.content = '[]';
      else if (!sent.has(key)) {
        sent.add(key);
        delta.tool_calls = [
          ['book_search_text', { queries: ['海面亮了'], type: 'chapter', documentId: '3' }],
          [
            'book_apply_changes',
            {
              operations: [
                {
                  type: 'subject',
                  id: key,
                  action: 'create',
                  fields: { kind: 'item', name: key },
                  body: '工具提交-' + key,
                },
              ],
            },
          ],
        ].map(([name, args], index) => ({
          index,
          id: key + '-' + index,
          function: { name, arguments: JSON.stringify(args) },
        }));
      } else {
        for (const m of messages)
          if (m.role === 'tool' && m.tool_call_id) replies.set(m.tool_call_id, m.content);
        delta.content = '已保存。';
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        'data: ' +
          JSON.stringify({
            choices: [{ index: 0, delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }],
          }) +
          '\n\ndata: [DONE]\n\n',
      );
    } catch (e) {
      fixtureError = e;
      res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const app = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      FW_E2E: '1',
      FW_E2E_READ_PROBE: '1',
      FW_TEST_ROOT: root,
      FW_E2E_SHOW_WINDOW: '0',
      FW_E2E_UNTHROTTLED: '1',
    },
  });
  try {
    const page = await firstWindowInChinese(app);
    await app.evaluate(
      ({ dialog }, paths) => {
        let saves = 0;
        dialog.showSaveDialog = async () => ({ filePath: paths[Math.min(saves++, 1)], canceled: false });
        dialog.showOpenDialog = async () => ({ filePaths: [paths[0]], canceled: false });
      },
      [source, output],
    );
    const profile = await rpc<ModelProfile>(page, 'profiles.save', {
      name: 'local',
      model: 'fixture',
      apiKey: 'synthetic',
      protocol: 'chat',
      baseUrl: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1',
    });
    const bookId = 'atlas';
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const editor = page.getByLabel('Markdown 编辑器', { exact: true });
    await button('海图').click();
    await button('章节1').click();
    await expect(editor).toHaveText('海面亮了1');
    const start = async (direction: 'import' | 'export') => {
      const result = await rpc<{ taskId: string }>(page, 'book.transfer.start', {
        direction,
        requestKey: randomUUID(),
        format: 'zip',
        ...(direction === 'import' ? { target: 'personal' } : { bookId }),
      });
      expect(result.taskId).toBeTruthy();
      return result.taskId;
    };
    const tasks = async () => (await rpc<TransferSnapshot>(page, 'book.transfer.list')).tasks;
    const current = async (id: string) => (await tasks()).find((t) => t.taskId === id)!;
    const polling = { intervals: [25, 50], timeout: 75000 };
    const awaitComplete = async (id: string) => {
      await expect
        .poll(async () => {
          const t = await current(id);
          return ['completed', 'failed', 'cancelled'].includes(t.phase);
        }, polling)
        .toBe(true);
      const task = await current(id);
      console.log('ZIP transfer', task.direction, task.phase, task.problem);
      expect(task.phase, task.problem).toBe('completed');
    };
    const memory = () =>
      app.evaluate(({ app }) =>
        app
          .getAppMetrics()
          .filter((p) => p.name === 'Fiction Writer Background' || p.type === 'Tab')
          .map((p) => [p.name ?? p.type, p.memory.workingSetSize, p.memory.peakWorkingSetSize]),
      );
    const session = async () => rpc<Session>(page, 'session.create', { bookId });
    const read = (id: string, type = 'chapter') =>
      rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: { type, id } });
    async function exercise(key: 'idle' | 'load', id: string) {
      const begin = performance.now();
      const run = await rpc<{ runId: string }>(page, 'session.start', {
        id,
        profileId: profile.id,
        prompt: key === 'load' ? 'ZIP-LOAD 搜索第三章并创建物品。' : 'ZIP-IDLE 搜索第三章并创建物品。',
      });
      const toolTime = (async () => {
        await expect
          .poll(() => replies.has(key + '-1'), { intervals: [15, 30], timeout: 20000 })
          .toBe(true);
        expect(replies.get(key + '-0')).toContain('海面亮了');
        expect(replies.get(key + '-1')).toContain(key);
        const doc = await read(key, 'subject');
        expect(doc.body).toBe('工具提交-' + key);
        expect(await readFile(join(book, 'subjects', key + '.md'), 'utf8')).toContain(doc.body);
        return Math.round(performance.now() - begin);
      })();
      const input = await editor.evaluateHandle((node) => {
        const target = node as HTMLElement;
        const times: number[] = [];
        let start = 0;
        const before = () => {
          start = performance.now();
        };
        const end = () => {
          if (start) times.push(performance.now() - start);
          start = 0;
        };
        target.addEventListener('beforeinput', before);
        target.addEventListener('input', end);
        return () => {
          target.removeEventListener('beforeinput', before);
          target.removeEventListener('input', end);
          return times;
        };
      });
      const typing = performance.now();
      await editor.fill('自动-' + key);
      const inputMs = Math.round(performance.now() - typing);
      const eventMs = await input.evaluate((read) => read());
      await input.dispose();
      const saving = performance.now();
      await button('章节2').click();
      await expect(editor).toContainText(key === 'idle' ? '海面亮了2' : '手动-idle');
      await editor.fill('手动-' + key);
      await editor.press('Control+s');
      await expect
        .poll(async () => Promise.all(['1', '2'].map(async (n) => (await read(n)).body)), {
          intervals: [15, 30],
        })
        .toEqual(['自动-' + key, '手动-' + key]);
      for (const n of ['1', '2'])
        expect(await readFile(join(book, 'chapters', n + '.md'), 'utf8')).toContain(
          (n === '1' ? '自动-' : '手动-') + key,
        );
      const savesMs = Math.round(performance.now() - saving);
      await page.locator('.chapter-search').fill('章节3000');
      await expect(page.locator('.chapter-row')).toHaveCount(1);
      await page.locator('.chapter-search').fill('');
      await button('章节1').click();
      await expect(editor).toHaveText('自动-' + key);
      const toolsMs = await toolTime;
      expect(fixtureError).toBeUndefined();
      return { runId: run.runId, inputMs, eventMs, savesMs, toolsMs, memory: await memory() };
    }
    const idle = await exercise('idle', (await session()).id);
    console.log('ZIP baseline', JSON.stringify(idle));
    const sid = (await session()).id;
    const other = await rpc<{ id: string }>(page, 'book.create', { title: '另一部', summary: '简介' });
    await rpc(page, 'book.changes.write', {
      bookId: other.id,
      changes: [
        { type: 'chapter', id: 'only', expect: null, fields: { title: '单章', order: 1 }, body: '原文' },
      ],
    });
    const stopped = await rpc<{ sessionId: string }>(page, 'test.start', {
      bookId: other.id,
      chapterId: 'only',
      addSubject: false,
    });
    const runState = async () =>
      (await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId: other.id })).sessions.find(
        (s) => s.session.id === stopped.sessionId,
      )?.run;
    await expect.poll(async () => !!(await runState())?.preview, polling).toBe(true);
    await awaitComplete(await start('export'));
    const saving = await start('export');
    await expect.poll(async () => (await current(saving)).phase, polling).toBe('compressing');
    const loading = await start('import');
    const progress = async () => {
      const all = await tasks();
      return [saving, loading].map((id) => all.find((t) => t.taskId === id)!);
    };
    const busy = (t: TransferTask) =>
      t.done! > 0 &&
      t.done! < t.total! &&
      t.phase === (t.direction === 'export' ? 'compressing' : 'extracting');
    await expect.poll(async () => (await progress()).every(busy), polling).toBe(true);
    const before = await progress();
    const stats = () => rpc<Record<string, number>>(page, 'test.readProbe');
    const prior = await stats();
    await expect
      .poll(async () => (await progress()).every((t, i) => busy(t) && t.done! > before[i].done!), {
        intervals: [30],
        timeout: 3000,
      })
      .toBe(true);
    const during = await stats();
    for (const key of ['library', 'ipc:runtime.snapshot', 'ipc:runtime.project'])
      expect(during[key]).toBe(prior[key]);
    const cancel = rpc(page, 'session.stop', { id: stopped.sessionId });
    const measured = await exercise('load', sid);
    await cancel;
    await expect.poll(async () => (await runState())?.status, polling).toBe('cancelled');
    const after = await progress();
    console.log(
      'ZIP active',
      JSON.stringify({
        ...measured,
        before: before.map((t) => [t.phase, t.done]),
        after: after.map((t) => [t.phase, t.done]),
      }),
    );
    expect(after.every(busy)).toBe(true);
    await expect
      .poll(async () => (await progress()).every((t, i) => busy(t) && t.done! > after[i].done!), {
        intervals: [30],
        timeout: 3000,
      })
      .toBe(true);
    await Promise.all([awaitComplete(saving), awaitComplete(loading)]);
    const logs = await readDiagnostics(root, 'backend');
    for (const { runId } of [idle, measured]) {
      const events = logs.filter((row) => row.fields.runId === runId);
      const calls = events.filter((row) => row.event === 'tool.finished' && row.fields.outcome === 'ok');
      expect(calls.map((c) => c.fields.tool).sort()).toEqual(['book_apply_changes', 'book_search_text']);
      const write = calls.find((c) => c.fields.tool === 'book_apply_changes')!;
      expect(
        events.some(
          (row) =>
            row.event === 'workspace.document.committed' && row.fields.callId === write.fields.callId,
        ),
      ).toBe(true);
    }
    await readArchive(output, directories, async (entries) => {
      expect(entries.some((e) => e.filename === '主体/物品/load.md')).toBe(false);
      const first = entries.find((e) => e.filename.startsWith('正文/0001_'))!;
      expect(Buffer.from(await readEntry(first)).toString()).toContain('自动-idle');
    });
    const next = await start('import');
    await expect.poll(async () => busy(await current(next)), polling).toBe(true);
    expect(await rpc(page, 'book.transfer.cancel', { taskId: next })).toBe(true);
    await expect.poll(async () => (await current(next)).phase, polling).toBe('cancelled');
    await expect(access(join(root, 'library', (await current(next)).bookId))).rejects.toThrow();
    console.log('ZIP final memory KiB', JSON.stringify(await memory()));
  } finally {
    server.closeAllConnections();
    server.close();
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy())
      .catch(() => {});
    await app.close().catch(() => {});
  }
});
