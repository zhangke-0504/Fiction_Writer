import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { Manuscript, RuntimeView, WriteReport } from '../../shared/contracts.js';
import { diagnosticText, readDiagnostics } from './diagnostic-files.js';
import { firstWindowInChinese } from './interface-language.js';

const initialRequest = '根据现有设定写完三章灯塔故事，使用第一人称航海日记。';
const resumeRequest = '继续';
const chapterIds = ['lantern-first', 'lantern-second', 'lantern-third'];
const finalProse = '我沿着昨日写下的航线返港，在灯塔下记下归途。';
const incompletePreview = 'TRUNCATED_WRITING_CONTROL_FIXTURE';
const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);

type ChatWire = {
  model: string;
  max_tokens: number;
  max_completion_tokens?: number;
  messages: { role: string; content?: string; tool_call_id?: string }[];
  tools?: { function: { name: string } }[];
};

for (const phase of ['scope', 'guide'] as const) {
  test(`Chat continues a saved novel after output length stops before ${phase}`, async ({}, info) => {
    const root = info.outputPath('app');
    const errors: string[] = [];
    const proseRequests: string[] = [];
    const recoveries: string[][] = [];
    let bookId = '';
    let resumed = false;
    let stopped: ChatWire | undefined;
    let releaseLimit!: () => void;
    const waitForRelease = new Promise<void>((resolve) => {
      releaseLimit = resolve;
    });
    const server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const requestText = Buffer.concat(chunks).toString('utf8');
        const wire = JSON.parse(requestText) as ChatWire;
        expect(req.url).toBe('/v1/chat/completions');
        const tools = (wire.tools ?? []).map(({ function: tool }) => tool.name);
        const last = wire.messages.at(-1)!;
        const start = () => {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          return (delta: object, finish_reason: string | null) =>
            res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
        };
        const send = (delta: object, reason: string) => {
          start()(delta, reason);
          res.end('data: [DONE]\n\n');
        };
        const text = (content: string) => send({ content }, 'stop');
        const toolCall = (id: string, name: string, args: object) => ({
          index: 0,
          id,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        });
        const use = (id: string, name: string, args: object) => {
          expect(tools).toContain(name);
          return send({ tool_calls: [toolCall(id, name, args)] }, 'tool_calls');
        };
        const scope = () =>
          use(resumed ? 'scope-resume' : 'scope-new', 'book_task_scope', {
            items: [
              {
                operation: resumed ? 'novel.resume' : 'novel.register',
                id: bookId,
                purpose: '交付原三章故事',
                ...(resumed ? {} : { count: 3 }),
              },
            ],
          });
        const load = () => use('load-guide', 'skill_load', { name: 'generate-novel' });
        const discover = () =>
          use('discover', 'tool_search', { query: 'book_get_context book_generate_chapter' });
        const hitLimit = async () => {
          stopped = wire;
          const stream = start();
          stream(
            {
              content: incompletePreview,
              tool_calls: [
                toolCall(
                  'never-execute',
                  phase === 'scope' ? 'book_task_scope' : 'skill_load',
                  phase === 'scope'
                    ? { items: [{ operation: 'novel.resume', id: bookId, purpose: '弃用候选' }] }
                    : { name: 'generate-novel' },
                ),
              ],
            },
            null,
          );
          await waitForRelease;
          stream({}, 'length');
          res.end('data: [DONE]\n\n');
        };
        const verifyRecovery = (allowed: string[]) => {
          expect(stopped).toBeDefined();
          expect(wire.model).toBe(stopped!.model);
          expect(wire.max_completion_tokens ?? wire.max_tokens).toBeLessThan(
            stopped!.max_completion_tokens ?? stopped!.max_tokens,
          );
          expect([...tools].sort()).toEqual([...allowed].sort());
          expect(wire.messages.find(({ role }) => role === 'system')?.content).toContain(
            '输出触限后的控制阶段续接',
          );
          expect(requestText).not.toContain('never-execute');
          expect(requestText).not.toContain(incompletePreview);
          recoveries.push(tools);
        };
        if (tools.length === 1 && tools[0] === 'check_book_scope') {
          const origins = JSON.parse(last.content!);
          expect(origins.currentAuthor).toBe(resumed ? resumeRequest : initialRequest);
          if (resumed)
            expect(origins.savedWholeGoal).toEqual({ originalRequest: initialRequest, chapterCount: 3 });
          return use('scope-verdict', 'check_book_scope', { allowed: true });
        }
        if (!tools.length && last.content?.includes('作品资料（数据）')) {
          expect(resumed).toBe(true);
          expect(last.content).toContain(initialRequest);
          expect(last.content).toMatch(/"target":\s*\{\s*"id":\s*"lantern-third"/);
          proseRequests.push('lantern-third');
          return text(finalProse);
        }
        if (last.role === 'user') {
          expect(last.content).toBe(resumed ? resumeRequest : initialRequest);
          if (!resumed) return discover();
          if (phase === 'scope') {
            if (!stopped) return await hitLimit();
            verifyRecovery(['book_task_scope']);
          }
          return scope();
        }
        expect(last.role).toBe('tool');
        const result = JSON.parse(last.content!);
        expect(result.ok, result.error).toBe(true);
        switch (last.tool_call_id) {
          case 'discover':
            return resumed
              ? use('resume-goal', 'book_get_context', { novelGoal: { action: 'resume' } })
              : scope();
          case 'scope-new':
            return load();
          case 'scope-resume':
            if (phase === 'guide') {
              if (!stopped) return await hitLimit();
              verifyRecovery(['skill_search', 'skill_load']);
            }
            return load();
          case 'load-guide':
            expect(result.value.name).toBe('generate-novel');
            expect(result.value.instructions.length).toBeGreaterThan(100);
            return resumed
              ? discover()
              : use('register-goal', 'book_get_context', {
                  novelGoal: { action: 'register', chapterIds },
                });
          case 'register-goal':
            expect(result.value).toMatchObject({ done: 2, total: 3, firstUnwritten: 'lantern-third' });
            return text('前两章已保存，第三章尚待完成。');
          case 'resume-goal':
            expect(result.value).toMatchObject({ done: 2, total: 3, firstUnwritten: 'lantern-third' });
            return use('draft-third', 'book_generate_chapter', {
              chapterId: 'lantern-third',
              mode: 'draft',
            });
          case 'draft-third':
            return use('check-goal', 'book_get_context', { novelGoal: { action: 'check' } });
          case 'check-goal':
            expect(result.value).toMatchObject({ done: 3, total: 3, complete: true });
            return text('第三章已保存，三章故事写完了。');
          default:
            throw new Error(`Unexpected fixture request: ${last.tool_call_id}`);
        }
      } catch (error) {
        errors.push(String(error));
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as import('node:net').AddressInfo).port;
    let app;
    try {
      app = await electron.launch({
        args: ['.'],
        env: { ...process.env, FW_E2E: '1', FW_E2E_SHOW_WINDOW: '0', FW_TEST_ROOT: root },
      });
      const page = await firstWindowInChinese(app);
      await rpc(page, 'profiles.save', {
        name: '本地写作续接夹具',
        model: 'fixture',
        apiKey: 'not-a-real-key',
        protocol: 'chat',
        baseUrl: `http://127.0.0.1:${port}/v1`,
      });
      ({ id: bookId } = await rpc<{ id: string }>(page, 'book.create', {
        title: '灯塔日志',
        summary: '航海故事',
      }));
      const read = (type: string, id: string) =>
        rpc<Manuscript>(page, 'book.doc.read', { bookId, doc: { type, id } });
      const outline = await read('outline', 'outline');
      const saved = await rpc<WriteReport>(page, 'book.changes.write', {
        bookId,
        changes: [
          { ...outline, expect: outline.revision, body: '发现灯塔，找到归路，记下航程。' },
          ...chapterIds.map((id, index) => ({
            type: 'chapter',
            id,
            expect: null,
            fields: { title: `航程 ${index + 1}`, order: index + 1 },
            body: index < 2 ? `我在灯塔下记下第 ${index + 1} 段航程。` : '',
          })),
          {
            type: 'subject',
            id: 'sailor',
            expect: null,
            fields: { name: '水手', kind: 'character' },
            body: '## 稳定设定\n水手通过灯塔分辨归路。',
          },
          {
            type: 'clue',
            id: 'signal',
            expect: null,
            fields: {
              title: '灯塔信号',
              setupChapterId: chapterIds[0],
              payoffChapterId: chapterIds[2],
              subjectIds: ['sailor'],
            },
            body: '## 可见线索\n灯塔规律闪烁。\n\n## 回收真相\n它标明归途。',
          },
        ],
      });
      expect(saved.error).toBeUndefined();
      const oldChapters = await Promise.all(chapterIds.slice(0, 2).map((id) => read('chapter', id)));
      await page.getByRole('button', { name: '灯塔日志', exact: true }).click();
      await page.getByRole('button', { name: 'AI', exact: true }).click();
      const panel = page.getByRole('complementary', { name: 'AI 面板' });
      await panel.getByRole('button', { name: '新建会话', exact: true }).click();
      const send = async (message: string) => {
        await panel.getByLabel('给 Agent 的消息').fill(message);
        await panel.getByRole('button', { name: '发送', exact: true }).click();
      };
      const sessions = async () =>
        (await rpc<RuntimeView>(page, 'runtime.snapshot')).sessions.filter(
          ({ session }) => session.bookId === bookId,
        );
      const current = async () => (await sessions())[0];
      await send(initialRequest);
      await expect.poll(async () => (await current())?.run?.status).toBe('failed');
      const previous = await current();
      expect((await read('chapter', chapterIds[2])).body).toBe('');
      expect(errors).toEqual([]);
      resumed = true;
      await send(resumeRequest);
      await expect.poll(() => !!stopped).toBe(true);
      const running = (await current()).run!;
      expect(running.id).not.toBe(previous.run!.id);
      expect(running.status).toBe('running');
      expect((await read('chapter', chapterIds[2])).body).toBe('');
      releaseLimit();
      await expect.poll(async () => (await current())?.run?.status).toBe('completed');
      const finished = await current();
      expect(await sessions()).toHaveLength(1);
      expect(finished.session.id).toBe(previous.session.id);
      expect(finished.run).toMatchObject({ id: running.id, taskOutcome: 'fulfilled' });
      expect(finished.messages.filter(({ role }) => role === 'user').map(({ text }) => text)).toEqual([
        initialRequest,
        resumeRequest,
      ]);
      expect(JSON.stringify(finished.messages)).not.toContain(incompletePreview);
      expect(proseRequests).toEqual([chapterIds[2]]);
      expect(recoveries).toHaveLength(1);
      expect((await read('chapter', chapterIds[2])).body).toBe(finalProse);
      expect(await Promise.all(chapterIds.slice(0, 2).map((id) => read('chapter', id)))).toEqual(
        oldChapters,
      );
      expect(errors).toEqual([]);
      const runLogs = async () =>
        (await readDiagnostics(root, 'backend')).filter(({ fields }) => fields.runId === running.id);
      await expect
        .poll(async () => (await runLogs()).some(({ event }) => event === 'run.finished'))
        .toBe(true);
      const logs = await runLogs();
      const stoppedRow = logs.find(
        ({ event, fields }) => event === 'model.finished' && fields.providerStop === 'output_limit',
      );
      const retry = logs.filter(
        ({ event, fields }) =>
          event === 'model.output_limit_recovery' && fields.recovery === 'dispatched',
      );
      expect(stoppedRow).toBeDefined();
      expect(retry).toHaveLength(1);
      expect(retry[0].fields.originalSpanId).toBe(stoppedRow!.fields.spanId);
      expect(retry[0].fields.spanId).not.toBe(stoppedRow!.fields.spanId);
      expect(retry[0].fields.turn).toBe(stoppedRow!.fields.turn);
      expect(retry[0].fields.recoveryStage).toBe(phase === 'scope' ? 'pre_scope' : 'before_guide');
      expect(
        logs.find(
          ({ event, fields }) =>
            event === 'model.budget_dispatched' && fields.spanId === retry[0].fields.spanId,
        )?.fields,
      ).toMatchObject({ purpose: 'control-recovery', maxTokens: retry[0].fields.maxTokens });
      const commits = logs.filter(({ event }) => event === 'workspace.document.committed');
      expect(commits.map(({ fields }) => [fields.lane, fields.chapterIndex])).toEqual([['draft', 3]]);
      const registrations = logs.filter(({ event }) => event === 'writing.task_scope');
      const guides = logs.filter(
        ({ event, fields }) => event === 'skill.applied' && fields.skill === 'generate-novel',
      );
      const guideBudgets = logs.filter(
        ({ event, fields }) =>
          event === 'model.budget_dispatched' && fields.budgetBasis === 'first-whole-skill',
      );
      expect(registrations).toHaveLength(1);
      expect(registrations[0].fields.outcome).toBe('ok');
      expect(guides).toHaveLength(1);
      expect(guideBudgets).toHaveLength(1);
      expect(guideBudgets[0].fields).toMatchObject({
        purpose: 'long-writing',
        spanId: guides[0].fields.spanId,
      });
      expect(registrations[0].logSeq).toBeLessThan(guides[0].logSeq);
      expect(guides[0].logSeq).toBeLessThan(commits[0].logSeq);
      expect(await diagnosticText(root, 'backend')).not.toContain(incompletePreview);
    } finally {
      releaseLimit();
      await app?.close().catch(() => {});
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}
