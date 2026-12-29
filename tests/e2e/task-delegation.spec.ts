import { prepareFindingBuild } from './delegated-finding-build.js';
import { modelFixtureRpc } from './model-fixtures';
import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelProfile, Protocol, RuntimeView, Session } from '../../shared/contracts.js';
import type { TaskWaitResult } from '../../electron/agent/task-result.js';
import { diagnosticText, readDiagnostics } from './diagnostic-files.js';
import { planningEvidenceObservations } from './planning-evidence-observations.js';

const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);
const call = (id: string, name: string, args: object) => ({ id, name, args });
type Call = ReturnType<typeof call>;
const sse = (res: ServerResponse, events: object[]) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
};

function reply(res: ServerResponse, protocol: Protocol, calls: Call[], text = '', limit = false) {
  if (protocol === 'messages') {
    const blocks = calls.map(({ id, name, args }) => ({ type: 'tool_use', id, name, input: args }));
    sse(res, [
      ...[...blocks, ...(text ? [{ type: 'text', text }] : [])].flatMap((content_block, index) => [
        { type: 'content_block_start', index, content_block },
        { type: 'content_block_stop', index },
      ]),
      {
        type: 'message_delta',
        delta: { stop_reason: limit ? 'max_tokens' : calls.length ? 'tool_use' : 'end_turn' },
      },
      { type: 'message_stop' },
    ]);
  } else if (protocol === 'chat') {
    sse(res, [
      {
        choices: [
          {
            index: 0,
            delta: {
              content: text,
              tool_calls: calls.map(({ id, name, args }, index) => ({
                index,
                id,
                function: { name, arguments: JSON.stringify(args) },
              })),
            },
            finish_reason: calls.length ? 'tool_calls' : 'stop',
          },
        ],
      },
    ]);
  } else
    sse(res, [
      {
        type: 'response.completed',
        response: {
          output: [
            ...calls.map(({ id, name, args }) => ({
              type: 'function_call',
              call_id: id,
              name,
              arguments: JSON.stringify(args),
            })),
            ...(text
              ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }]
              : []),
          ],
        },
      },
    ]);
}

function decode(protocol: Protocol, raw: string) {
  const body = JSON.parse(raw);
  const messages = body.messages ?? [];
  const blocks: any[] =
    protocol === 'responses'
      ? body.input
      : protocol === 'messages'
        ? messages.flatMap(({ content }: { content: unknown[] }) => content)
        : messages;
  const names: string[] = (body.tools ?? []).map((tool: any) => tool.function?.name ?? tool.name);
  const pending = new Set<string>();
  const results = new Map<string, any>();
  for (const row of blocks) {
    if (row.type === 'function_call' || row.type === 'tool_use') pending.add(row.call_id ?? row.id);
    for (const item of row.tool_calls ?? []) pending.add(item.id);
    if (row.type === 'tool_result' || row.type === 'function_call_output' || row.role === 'tool') {
      const id = row.call_id ?? row.tool_call_id ?? row.tool_use_id;
      expect(pending.delete(id), `paired ${protocol} result ${id}`).toBe(true);
      results.set(id, JSON.parse(row.output ?? row.content));
    }
  }
  expect(pending.size).toBe(0);
  const system = body.system ?? body.instructions ?? messages[0].content;
  const initial =
    protocol === 'responses'
      ? (blocks[0].text ?? blocks[0].content)
      : protocol === 'messages'
        ? blocks[0].text
        : messages[1].content;
  return {
    names,
    results,
    step: [...results.keys()].at(-1),
    child: system.includes('你是当前 Fiction Writer Run 的只读子任务'),
    system,
    initial,
  };
}

const cases = [
  ['messages', 'parallel'],
  ['chat', 'parallel'],
  ['responses', 'parallel'],
  ['messages', 'long-runtime'],
  ['messages', 'stop'],
  ['messages', 'delete-session'],
  ['messages', 'delete-book'],
  ['messages', 'exit'],
  ['messages', 'truncated-parent'],
  ['messages', 'book-no-call'],
  ['messages', 'book-planning-no-call'],
  ['messages', 'book-disabled'],
  ['messages', 'normal-end'],
  ['messages', 'parent-error'],
] as const;

for (const [protocol, mode] of cases) {
  test(`${protocol}: Run-local delegation (${mode})`, async ({}, info) => {
    const root = info.outputPath('app');
    const noCall =
      mode === 'book-no-call' || mode === 'book-planning-no-call' || mode === 'book-disabled';
    const bookSession = mode === 'delete-book' || mode === 'truncated-parent' || noCall;
    const errors: string[] = [];
    const started = new Set<string>();
    const active = new Set<string>();
    const cancelled = new Set<string>();
    let peak = 0;
    let independent = false;
    let waiting = false;
    let runId = '';
    const publish = new Map<string, () => void>();
    const server = createServer(async (req, res) => {
      try {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const wire = decode(protocol, raw);
        if (wire.child || !bookSession) {
          expect(wire.names).not.toContain('skill_search');
          expect(wire.names).not.toContain('skill_load');
        }
        const send = (...calls: Call[]) => {
          for (const { name } of calls) expect(wire.names).toContain(name);
          reply(res, protocol, calls);
        };
        const text = (value: string) => reply(res, protocol, [], value);
        const report = (label: string) =>
          call('child-report', 'task_report', {
            summary: `PRIVATE_REPORT_${label}`,
            unresolved: [],
            status: 'completed',
            references: [{ path: 'notes.txt', line: 1 }],
            content: `PRIVATE_DETAIL_${label}:` + 'x'.repeat(10_000),
          });
        if (wire.child) {
          expect(raw).not.toContain('PRIVATE_PARENT');
          expect(wire.names).not.toContain('start_task');
          expect(wire.system).not.toContain('优先并行取材');
          expect(wire.names).not.toContain('write_file');
          expect(wire.system).toContain('task_report');
          if (bookSession) {
            expect(wire.names).toContain('book_search_text');
            expect(wire.names).toContain('book_get_context');
            expect(wire.names).toContain('web_search');
            expect(wire.names).toContain('web_fetch');
            expect(wire.names).toContain('task_report');
          }
          const label = JSON.parse(wire.initial).brief;
          expect(raw).not.toContain(label === 'PRIVATE_TASK_A' ? 'PRIVATE_TASK_B' : 'PRIVATE_TASK_A');
          if (!wire.step) {
            started.add(label);
            if (mode !== 'parallel') {
              active.add(label);
              res.on('close', () => {
                active.delete(label);
                if (!res.writableEnded) cancelled.add(label);
              });
              return;
            }
            return send(call('child-discover', 'tool_search', { query: 'read_file' }));
          }
          if (wire.step === 'child-discover')
            return send(call('child-read', 'read_file', { path: 'notes.txt' }));
          expect(raw).toContain('PRIVATE_CHILD_SOURCE');
          active.add(label);
          peak = Math.max(peak, active.size);
          res.on('close', () => {
            active.delete(label);
            if (!res.writableEnded) cancelled.add(label);
          });
          publish.set(label, () => send(report(label)));
          return;
        }
        const generalDelegationGuide = '较大的独立只读调查可用 tool_search 发现 start_task、wait_tasks';
        if (bookSession) expect(wire.system).not.toContain(generalDelegationGuide);
        else expect(wire.system).toContain(generalDelegationGuide);
        expect(raw).not.toContain('PRIVATE_CHILD_SOURCE');
        const start = (id: string, brief: string) =>
          call(id, 'start_task', { brief, deliverable: 'a finding' });
        if (!wire.step) {
          const enabled = bookSession && mode !== 'book-disabled';
          expect(wire.names.includes('start_task')).toBe(enabled);
          expect(wire.system.includes('优先并行取材')).toBe(enabled);
          expect(wire.system.includes('planningResearch.officialHosts')).toBe(enabled);
          if (enabled) {
            expect(wire.system).toMatch(
              /大纲、主体或伏笔.*相互独立的官方设定.*批量搜索前.*start_task.*planningResearch.*自己同时查/u,
            );
            expect(raw).toContain('其它任务不传 planningResearch');
            expect(wire.system).toMatch(
              /本批终态.*新入口.*定向补派.*全部规划调查终态.*settled.*最后相关写入回执.*再决定起草/u,
            );
          }
          expect(wire.names).not.toContain('wait_tasks');
          expect(wire.names).not.toContain('read_task_report');
          if (mode === 'book-planning-no-call')
            return send(call('planning-skill', 'skill_load', { name: 'generate-novel' }));
          if (noCall) return text('这次可以直接回答。');
          if (mode === 'truncated-parent')
            return reply(res, protocol, [start('launch-a', 'PRIVATE_TASK_A')], '', true);
          return send(
            call('discover', 'tool_search', {
              query: 'start_task wait_tasks read_task_report list_files',
            }),
          );
        }
        if (wire.step === 'planning-skill') {
          const instructions = wire.results.get('planning-skill').value.instructions;
          expect(instructions).toMatch(/优先分工.*自己查主线.*start_task/u);
          expect(instructions).toContain('单一问题的多个关键词、多个网址不是多个任务');
          expect(instructions).toMatch(/planningResearch.*sourceScope.*required/u);
          expect(instructions).toMatch(/是否委派、何时等待、一次保存多少，由你.*决定/u);
          expect(instructions).toMatch(/先交能独立使用的事实.*可直接答完/u);
          expect(instructions).toMatch(/相邻片段.*支撑结论的段落/u);
          expect(instructions).toContain('不要在启动的同一批里等待');
          expect(instructions).toMatch(/qualified=true.*二手、未知或错版/u);
          expect(instructions).toMatch(/小批保存.*证据齐备后可合批/u);
          return text('已了解本次要求。');
        }
        if (wire.step === 'discover') {
          return send(
            start('launch-a', 'PRIVATE_TASK_A'),
            ...(mode === 'parallel' ? [start('launch-b', 'PRIVATE_TASK_B')] : []),
          );
        }
        const taskIds = ['launch-a', 'launch-b', 'too-many'].flatMap(
          (id) => wire.results.get(id)?.value.taskId ?? [],
        );
        const wait = (id: string, waitMs = 10_000) => call(id, 'wait_tasks', { taskIds, waitMs });
        if (wire.step === 'launch-b')
          return send(start('too-many', 'PRIVATE_TASK_C'), call('independent', 'list_files', {}));
        if (wire.step === 'independent') {
          expect(wire.results.get('too-many').value.taskId).toBeTruthy();
          expect(wire.results.get('independent').value.files).toContain('notes.txt');
          await expect.poll(() => publish.size).toBe(3);
          expect(active.size).toBe(3);
          independent = true;
          return send(wait('poll', 10));
        }
        if (wire.step === 'launch-a') {
          if (mode === 'normal-end' || mode === 'parent-error') {
            await expect.poll(() => active.size).toBe(1);
            if (mode === 'parent-error') return reply(res, protocol, [], '', true);
            return text('本任务不用等待子结果。');
          }
          waiting = true;
          return send(wait('wait', mode === 'long-runtime' ? 25 : 10_000));
        }
        if (wire.step === 'poll') {
          expect(wire.results.get('poll').value.waitTimedOut).toBe(true);
          publish.get('PRIVATE_TASK_A')!();
          return send(wait('a'));
        }
        const readPage = (label: string, taskId: string, offset: number, page: number) =>
          call(`page-${label}-${page}`, 'read_task_report', { taskId, offset, limit: 4096 });
        if (wire.step === 'a') {
          const value: TaskWaitResult = wire.results.get('a').value;
          expect(value.runningIds).toEqual([taskIds[1], taskIds[2]]);
          const task = value.tasks.find(({ taskId }) => taskId === taskIds[0]);
          expect(task?.report?.summary).toBe('PRIVATE_REPORT_PRIVATE_TASK_A');
          expect(task?.reportRef?.length).toBeGreaterThan(4096);
          return send(readPage('PRIVATE_TASK_A', taskIds[0], 0, 0));
        }
        if (wire.step.startsWith('page-')) {
          const [, label, pageNumber] = wire.step.split('-');
          const value = wire.results.get(wire.step).value;
          if (Number(pageNumber) === 0) expect(value.text).toContain(`PRIVATE_DETAIL_${label}:`);
          expect(value.text.length).toBeGreaterThan(0);
          const index = label === 'PRIVATE_TASK_A' ? 0 : label === 'PRIVATE_TASK_B' ? 1 : 2;
          if (value.nextOffset !== null)
            return send(readPage(label, taskIds[index], value.nextOffset, Number(pageNumber) + 1));
          if (index === 0) {
            publish.get('PRIVATE_TASK_B')!();
            return send(wait('b'));
          }
          if (index === 1) {
            publish.get('PRIVATE_TASK_C')!();
            return send(wait('c'));
          }
          return text('All report pages were read.');
        }
        if (wire.step === 'b') {
          const value: TaskWaitResult = wire.results.get('b').value;
          expect(value.runningIds).toEqual([taskIds[2]]);
          expect(value.tasks.find(({ taskId }) => taskId === taskIds[1])?.report?.summary).toBe(
            'PRIVATE_REPORT_PRIVATE_TASK_B',
          );
          return send(readPage('PRIVATE_TASK_B', taskIds[1], 0, 0));
        }
        if (wire.step === 'c') {
          const value: TaskWaitResult = wire.results.get('c').value;
          expect(value.runningIds).toEqual([]);
          expect(value.tasks.find(({ taskId }) => taskId === taskIds[2])?.report?.summary).toBe(
            'PRIVATE_REPORT_PRIVATE_TASK_C',
          );
          return send(readPage('PRIVATE_TASK_C', taskIds[2], 0, 0));
        }
        if (wire.step === 'wait' && mode === 'long-runtime') {
          await new Promise((resolve) => setTimeout(resolve, 1800));
          const value: TaskWaitResult = wire.results.get('wait').value;
          expect(value.waitTimedOut).toBe(true);
          expect(value.tasks[0].status).toBe('running');
          return text('Task remained active after the former short timeout.');
        }
        throw new Error(`Unexpected fixture step: ${wire.step}`);
      } catch (error) {
        errors.push(String(error));
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const cwd = join(root, 'ordinary');
    await mkdir(cwd, { recursive: true });
    await writeFile(join(cwd, 'notes.txt'), 'PRIVATE_CHILD_SOURCE', 'utf8');
    const app = await electron.launch({
      args: ['.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_TEST_ROOT: root,
        FW_E2E_SHOW_WINDOW: '0',
        FW_TEST_DISABLE_DELEGATION: mode === 'book-disabled' ? '1' : '',
      },
    });
    let exited = false;
    try {
      const page = await app.firstWindow();
      const profile = await rpc<ModelProfile>(page, 'profiles.save', {
        name: 'delegation fixture',
        model: 'fixture',
        apiKey: 'fixture-key',
        protocol,
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      });
      const bookId = bookSession
        ? (
            await rpc<{ id: string }>(page, 'book.create', {
              title: '委派夹具',
              summary: '仅供测试。',
            })
          ).id
        : undefined;
      const session = await rpc<Session>(page, 'session.create', bookId ? { bookId } : { cwd });
      ({ runId } = await rpc<{ runId: string }>(page, 'session.start', {
        id: session.id,
        profileId: profile.id,
        prompt:
          mode === 'book-planning-no-call'
            ? '查阅多项官方资料，生成大纲、主体和伏笔。'
            : 'PRIVATE_PARENT',
      }));
      if (['stop', 'delete-session', 'delete-book', 'exit'].includes(mode)) {
        await expect.poll(() => waiting && active.size === 1).toBe(true);
        if (mode === 'exit') {
          await app.close();
          exited = true;
        } else if (mode === 'delete-book') {
          await rpc(page, 'book.delete', { bookId });
          await rpc(page, 'book.purge', { bookId });
        } else await rpc(page, mode === 'stop' ? 'session.stop' : 'session.delete', { id: session.id });
      }
      const trace = async () =>
        (await readDiagnostics(root, 'backend')).filter(({ fields }) => fields.runId === runId);
      await expect
        .poll(async () => (await trace()).some(({ event }) => event === 'run.finished'))
        .toBe(true);
      const rows = await trace();
      expect(errors).toEqual([]);
      const finished = rows.find(({ event }) => event === 'run.finished')!;
      const attempts = rows.filter(({ event }) => event === 'task.accepted');
      const ends = rows.filter(({ event }) => event === 'task.finished');
      if (mode === 'parallel') {
        expect(independent).toBe(true);
        expect(peak).toBe(3);
        expect(attempts).toHaveLength(3);
        expect(ends.map(({ fields }) => fields.taskStatus)).toEqual([
          'completed',
          'completed',
          'completed',
        ]);
        expect(
          rows.filter(
            ({ event, fields }) => event === 'model.budget_dispatched' && fields.lane === 'task',
          ),
        ).toHaveLength(9);
        const dispatch = rows.filter(
          ({ event, fields }) => event === 'task.report_dispatch' && fields.delivery === 'full',
        );
        expect(new Set(dispatch.map(({ fields }) => fields.taskId)).size).toBe(3);
        for (const { fields } of dispatch)
          expect(
            rows.some(
              (row) =>
                row.event === 'model.budget_dispatched' &&
                row.fields.lane === 'agent' &&
                row.fields.spanId === fields.spanId,
            ),
          ).toBe(true);
        const snapshot = await rpc<RuntimeView>(page, 'runtime.snapshot');
        expect(snapshot.sessions).toHaveLength(1);
        const saved = await readFile(join(root, 'state', 'sessions', `${session.id}.jsonl`), 'utf8');
        expect(saved).not.toMatch(/PRIVATE_(?:TASK|CHILD|REPORT|DETAIL)_/u);
        expect(saved).toContain('start_task');
        expect(saved).toContain('wait_tasks');
        expect(saved).toContain('read_task_report');
        expect(saved).toContain('read_task_report');
        expect(saved).toContain('read_task_report');
      } else if (mode === 'truncated-parent' || noCall) {
        expect(attempts).toHaveLength(0);
        if (mode === 'book-planning-no-call') {
          expect(
            rows.some(
              ({ event, fields }) => event === 'skill.applied' && fields.skill === 'generate-novel',
            ),
          ).toBe(true);
          expect(
            rows.some(({ event, fields }) => event === 'tool.requested' && fields.tool === 'start_task'),
          ).toBe(false);
        }
        expect(started.size).toBe(0);
        expect(
          rows.some(
            ({ event, fields }) => event === 'model.budget_dispatched' && fields.lane === 'task',
          ),
        ).toBe(false);
        expect(finished.fields.outcome).toBe(noCall ? 'ok' : 'failed');
      } else {
        await expect.poll(() => cancelled.size).toBe(1);
        expect(attempts).toHaveLength(1);
        expect(ends).toHaveLength(1);
        expect(ends[0].fields.taskStatus).toBe('cancelled');
        expect(ends[0].logSeq).toBeLessThan(finished.logSeq);
        if (mode === 'normal-end' || mode === 'parent-error')
          expect(finished.fields.outcome).toBe(mode === 'normal-end' ? 'ok' : 'failed');
        if (mode === 'delete-book') {
          const snapshot = await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId });
          expect(snapshot.sessions).toEqual([]);
          await expect(
            readFile(join(root, 'state', 'sessions', `${session.id}.jsonl`)),
          ).rejects.toMatchObject({
            code: 'ENOENT',
          });
        }
      }
      const log = await diagnosticText(root, 'backend');
      expect(log).not.toMatch(/PRIVATE_(?:TASK|CHILD|REPORT)|notes\.txt/u);
    } finally {
      if (!exited) await app.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}

for (const [protocol, planning, replay = false] of [
  ['messages', true, true],
  ['chat', true, true],
  ['messages', false],
  ['chat', false],
  ['responses', false],
  ['messages', true],
  ['chat', true],
  ['responses', true],
] as const) {
  const quoted = replay && protocol === 'chat';
  const scenario = replay
    ? 'isolated evidence replay preserves the scripted handoff'
    : planning
      ? 'a single open point delivers a cited fact before closure'
      : "book research pushes new summaries without blocking the parent's independent query";
  test(`${protocol}: ${scenario}`, async ({}, info) => {
    const root = info.outputPath('research-app');
    const build = join(root, 'probe-build');
    if (replay) await prepareFindingBuild(build, false, process.cwd(), true);
    const failures: string[] = [];
    const watching = new Set<string>();
    const started = new Set<string>();
    const trigger = Promise.withResolvers<void>();
    const aReported = Promise.withResolvers<void>();
    const successor = Promise.withResolvers<void>();
    let parentSawProgress = false;
    const server = createServer(async (req, res) => {
      try {
        const address = server.address() as AddressInfo;
        const origin = `http://127.0.0.1:${address.port}`;
        const url = (name: string) => `${origin}/research/${name}`;
        if (req.method === 'GET' && req.url?.startsWith('/research/')) {
          const which = req.url.slice('/research/'.length);
          watching.add(which);
          if (watching.size === 3) trigger.resolve();
          if (which === 'a') await trigger.promise;
          if (which === 'b') await successor.promise;
          if (which === 'parent') await aReported.promise;
          res.writeHead(200, { 'content-type': 'text/plain' });
          const prefix = planning && which === 'a' ? 'PUBLIC_CITABLE_PASSAGE.\n' + 'x'.repeat(460) : '';
          res.end(
            `${prefix}A readable fixture page for research ${which}. PRIVATE_RESEARCH_PAGE_${which}.`,
          );
          return;
        }
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const wire = decode(protocol, raw);
        const send = (...calls: Call[]) => {
          for (const { name } of calls) expect(wire.names).toContain(name);
          reply(res, protocol, calls);
        };
        if (wire.child) {
          expect(wire.names).not.toContain('start_task');
          const label: string = JSON.parse(wire.initial).brief;
          if (!wire.step) started.add(label);
          const summary = {
            summary: label === 'a' ? 'PRIVATE_PROGRESS_SUMMARY' : 'Another finding',
            references: [],
            unresolved: [],
            webSources: label === 'c' ? [] : [url(label)],
          };
          if (label === 'c') {
            successor.resolve();
            return send(call('c-done', 'task_report', { ...summary, status: 'completed' }));
          }
          if (!wire.step) return send(call(`lookup-${label}`, 'web_fetch', { url: url(label) }));
          if (wire.step === 'lookup-a') {
            expect(raw).toContain('PRIVATE_RESEARCH_PAGE_a');
            if (planning) {
              expect(wire.results.get('lookup-a').investigation).toMatchObject({
                distinctSources: 1,
                savedFindings: 0,
                pending: ['rule'],
              });
              const page = wire.results.get('lookup-a').value;
              expect(page.paragraphs[0].text).toContain('PUBLIC_CITABLE_PASSAGE');
              return send(
                call('accept-progress', 'task_report', {
                  status: 'progress',
                  gap: 'PRIVATE_GAP',
                  evidence: [
                    {
                      point: 'rule',
                      claim: 'PRIVATE_PROGRESS_SUMMARY',
                      version: 'fixture',
                      applicability: 'direct',
                      sourceId: page.sourceId,
                      ...(quoted ? { excerpt: 'PUBLIC_CITABLE_PASSAGE.\nxxx' } : { paragraph: 1 }),
                    },
                  ],
                }),
              );
            }
            return send(call('accept-progress', 'task_report', { ...summary, status: 'progress' }));
          }
          if (wire.step === 'accept-progress') {
            aReported.resolve();
            await successor.promise;
            if (planning) {
              const accepted = wire.results.get('accept-progress').value;
              expect(accepted.pending).toEqual(['rule']);
              expect(wire.results.get('accept-progress').investigation).toMatchObject({
                savedFindings: 1,
                gap: 'PRIVATE_GAP',
                recentFindings: accepted.recorded,
              });
              return send(
                call('resolve', 'task_report', { status: 'progress', answers: accepted.recorded }),
              );
            }
          }
          return send(
            call(`done-${label}`, 'task_report', { ...summary, summary: 'Done', status: 'completed' }),
          );
        }
        const start = (label: string) =>
          call(`start-${label}`, 'start_task', {
            brief: label,
            deliverable: 'one source',
            ...(planning &&
              label === 'a' && {
                planningResearch: {
                  question: 'How does the rule apply?',
                  use: 'subject fixture',
                  sourceScope: 'fixture',
                  officialHosts: [new URL(url('a')).hostname],
                  required: [{ key: 'rule', need: 'rule and conditions' }],
                },
              }),
          });
        expect(raw).not.toMatch(/PRIVATE_RESEARCH_PAGE_[ab]/u);
        if (!wire.step) {
          expect(wire.names).toContain('start_task');
          expect(wire.names).not.toContain('wait_tasks');
          return send(start('a'), start('b'), call('own-lookup', 'web_fetch', { url: url('parent') }));
        }
        if (wire.step === 'own-lookup') {
          expect([...watching].sort()).toEqual(['a', 'b', 'parent']);
          expect(raw).toContain('PRIVATE_PROGRESS_SUMMARY');
          expect(raw).toContain('PRIVATE_RESEARCH_PAGE_parent');
          expect(raw).toContain(url('a'));
          expect(raw).not.toContain('PRIVATE_PROGRESS_SUMMARYPRIVATE_PROGRESS_SUMMARY');
          const finding = planning
            ? JSON.parse(wire.initial.split('\n').at(-1)).report.findings[0]
            : undefined;
          if (planning) {
            expect(finding.excerpt).toContain('PUBLIC_CITABLE_PASSAGE');
            expect(finding.qualified).toBe(true);
            expect(raw).toContain('PRIVATE_GAP');
            expect(raw).not.toContain('"investigation":');
          }
          parentSawProgress = true;
          const quote = 'PRIVATE_MATERIAL_FACT is drawn from the checked page.';
          return send(
            start('c'),
            call('save-finding', 'book_apply_changes', {
              operations: [
                {
                  type: 'subject',
                  id: 'fixture-fact',
                  action: 'create',
                  fields: { name: 'Checked fact', kind: 'scene' },
                  body: quote + ' [Source](<' + url('a') + '>)',
                  taskFindings: [
                    { quote: '' }, // Malformed optional metadata cannot discard the usable sibling.
                    finding
                      ? { findingId: finding.findingId, quote }
                      : { taskId: wire.results.get('start-a').value.taskId, url: url('a'), quote },
                  ],
                },
              ],
            }),
          );
        }
        expect(raw).not.toContain('PRIVATE_PROGRESS_SUMMARY');
        await successor.promise;
        if (planning)
          await expect
            .poll(async () =>
              (await readDiagnostics(root, 'backend')).some(
                ({ event, fields }) =>
                  event === 'task.research_report' && fields.taskStatus === 'completed',
              ),
            )
            .toBe(true);
        reply(res, protocol, [], 'Research complete.');
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
        successor.resolve();
        aReported.resolve();
        trigger.resolve();
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
    try {
      app = await electron.launch({
        ...(replay && { cwd: build }),
        args: ['.'],
        env: {
          ...process.env,
          FW_E2E: '1',
          FW_TEST_ROOT: root,
          FW_E2E_SHOW_WINDOW: '0',
          FW_TEST_DISABLE_DELEGATION: '',
          ...(replay && {
            FW_DELEGATED_EVIDENCE_REPLAY: '1',
            FW_PROBE_TRACE: join(root, 'credits.ndjson'),
          }),
        },
      });
      const page = await app.firstWindow();
      const profile = await rpc<ModelProfile>(page, 'profiles.save', {
        name: 'delegated research fixture',
        model: 'fixture',
        apiKey: 'fixture-key',
        protocol,
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      });
      const book = await rpc<{ id: string }>(page, 'book.create', {
        title: '并行取材夹具',
        summary: 'Fixture',
      });
      const session = await rpc<Session>(page, 'session.create', { bookId: book.id });
      const { runId } = await rpc<{ runId: string }>(page, 'session.start', {
        id: session.id,
        profileId: profile.id,
        prompt: '请核对这些资料，并把可用发现保存到资料卡。',
      });
      const trace = async () =>
        (await readDiagnostics(root, 'backend')).filter(({ fields }) => fields.runId === runId);
      await expect
        .poll(
          async () => (await trace()).find(({ event }) => event === 'run.finished')?.fields.outcome,
          { timeout: 15_000 },
        )
        .toBe('ok');
      const rows = await trace();
      expect(failures).toEqual([]);
      expect(parentSawProgress).toBe(true);
      expect([...started].sort()).toEqual(['a', 'b', 'c']);
      const notices = rows.filter(
        ({ event, fields }) => event === 'task.summary_dispatch' && fields.delivery === 'progress',
      );
      expect(notices).toHaveLength(1);
      expect(notices[0].fields.source).toBe('notice');
      expect(
        rows.some(
          ({ event, fields }) =>
            event === 'model.budget_dispatched' &&
            fields.spanId === notices[0].fields.spanId &&
            fields.lane === 'agent',
        ),
      ).toBe(true);
      expect(await diagnosticText(root, 'backend')).not.toMatch(
        /PRIVATE_RESEARCH_PAGE|PRIVATE_PROGRESS_SUMMARY|\/research\//u,
      );
      if (replay) {
        const scratch = await readFile(join(root, 'replay-private', 'observations.ndjson'), 'utf8');
        expect(scratch).not.toMatch(
          /PRIVATE_GAP|PRIVATE_MATERIAL_FACT|PRIVATE_RESEARCH_PAGE_(b|parent)|fixture-key/u,
        );
        const snapshots = scratch
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        // Credit on the parent and the child's final confirmation can race.
        expect(snapshots.map((s) => s.kind).sort()).toEqual(['credit', 'page', 'report', 'report']);
        const evidence = snapshots[1].findings[0];
        expect(evidence.sourceId).toBe(snapshots[0].sourceId);
        expect(evidence.locator).toEqual(
          quoted
            ? {
                kind: 'snapshot',
                fromParagraph: 1,
                startOffset: 0,
                toParagraph: 2,
                endOffset: 3,
              }
            : { kind: 'paragraph', paragraph: 1 },
        );
        expect(snapshots[1].callId).toBe(
          rows.find((r) => r.event === 'task.finding_ready')?.fields.callId,
        );
        expect(evidence.excerpt).toContain('PUBLIC_CITABLE_PASSAGE');
        expect(evidence.key).toBe(snapshots.find((s) => s.kind === 'credit').key);
        expect(snapshots.filter((s) => s.kind === 'report')[1].findings).toEqual([]);
      }
      const usages = rows.filter(({ event }) => event === 'task.finding_committed');
      expect(usages).toHaveLength(1);
      expect(usages[0].fields.taskId).toBe(notices[0].fields.taskId);
      if (planning) {
        const [summary] = planningEvidenceObservations(rows);
        expect(summary).toMatchObject({
          outcome: 'dispatched',
          firstDispatchedWhileRunning: true,
          saved: 1,
          dispatched: 1,
          terminal: 'completed',
          beforeFirstFinding: { fetches: 1 },
        });
        const ready = rows.find((r) => r.event === 'task.finding_ready')!;
        expect(ready.fields.findingId).toBe(usages[0].fields.findingId);
        expect(ready.fields.callId).toBeTruthy();
        expect(
          rows.some(
            (r) =>
              r.event === 'tool.requested' &&
              r.fields.callId === ready.fields.callId &&
              r.fields.tool === 'task_report',
          ),
        ).toBe(true);
        expect(await diagnosticText(root, 'backend')).not.toMatch(
          /PRIVATE_GAP|PUBLIC_CITABLE_PASSAGE|investigation/u,
        );
      }
      expect(
        rows.some(
          ({ event, fields }) =>
            event === 'workspace.document.committed' && fields.revision === usages[0].fields.revision,
        ),
      ).toBe(true);
      expect(await diagnosticText(root, 'backend')).not.toMatch(/PRIVATE_MATERIAL_FACT/u);
      const saved = await readFile(join(root, 'state', 'sessions', `${session.id}.jsonl`), 'utf8');
      expect(saved).not.toMatch(
        /PRIVATE_RESEARCH_PAGE|PRIVATE_PROGRESS_SUMMARY|PRIVATE_MATERIAL_FACT|PRIVATE_GAP|PUBLIC_CITABLE_PASSAGE/u,
      );
    } finally {
      trigger.resolve();
      aReported.resolve();
      successor.resolve();
      await app?.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
}

test('stop during settled planning and draft, then resume only on explicit request', async ({}, info) => {
  const root = info.outputPath('settled');
  const errors: string[] = [];
  const protocol = 'responses';
  let stage: 'planning' | 'interrupt' | 'resume' = 'planning';
  let originalId = '';
  let parentTurns = 0,
    childCalls = 0,
    drafts = 0;
  const chapter = { type: 'chapter', id: 'c1' };
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const wire = decode(protocol, raw);
      const send = (...calls: Call[]) => reply(res, protocol, calls);
      if (wire.child) {
        childCalls++;
        // Keep the child in-flight until the user stops the parent.
        return;
      }
      if (!wire.names.length) {
        drafts++;
        if (stage === 'interrupt') {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('data: {"type":"response.output_text.delta","delta":"PRIVATE_PREVIEW"}\n\n');
          return;
        }
        return reply(res, protocol, [], '灯塔的门开了。');
      }
      if (raw.includes('INDEPENDENT_CHECK')) return reply(res, protocol, [], 'independent');
      if (stage === 'planning') {
        if (++parentTurns === 1)
          return send(
            call('create', 'book_apply_changes', {
              operations: [{ ...chapter, action: 'create', fields: { title: '灯塔', order: 1 } }],
            }),
            call('launch', 'start_task', {
              brief: 'PRIVATE_TASK_HOLD',
              deliverable: 'evidence',
              planningResearch: {
                question: 'station',
                sourceScope: 'edition',
                use: 'outline',
                required: [{ key: 'fact', need: 'signal' }],
              },
            }),
            call('discover', 'tool_search', { query: 'wait_tasks' }),
          );
        expect(parentTurns).toBe(2);
        originalId = wire.results.get('launch').value.taskId;
        expect(raw).toContain('settled');
        expect(wire.initial).toContain('本 Run 全部规划调查');
        return send(
          call('wait', 'wait_tasks', { taskIds: [originalId], until: 'settled', waitMs: 30000 }),
        );
      }
      expect(raw).not.toContain('PRIVATE_TASK_HOLD');
      expect(raw).not.toContain('本 Run 全部规划调查');
      if (++parentTurns === 1)
        return send(call('draft', 'book_generate_chapter', { chapterId: chapter.id, mode: 'draft' }));
      return reply(res, protocol, [], '完成');
    } catch (e) {
      errors.push(String(e));
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
  try {
    const page = await app.firstWindow();
    const profile = await rpc<ModelProfile>(page, 'profiles.save', {
      name: 'fixture',
      apiKey: 'fixture-key',
      model: 'fixture',
      protocol,
      baseUrl: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
    });
    const { id: bookId } = await rpc<{ id: string }>(page, 'book.create', {
      title: '测试书',
      summary: '受控',
    });
    const { id } = await rpc<Session>(page, 'session.create', { bookId });
    const other = await rpc<Session>(page, 'session.create', { bookId });
    const run = async (prompt: string, target = id) =>
      (
        await rpc<{ runId: string }>(page, 'session.start', {
          id: target,
          profileId: profile.id,
          prompt,
        })
      ).runId;
    const log = async (runId: string) =>
      (await readDiagnostics(root, 'backend')).filter((e) => e.fields.runId === runId);
    const terminal = async (runId: string, status: string) =>
      expect
        .poll(async () => (await log(runId)).find((e) => e.event === 'run.finished')?.fields.outcome)
        .toBe(status);
    const read = () =>
      rpc<{ body: string; revision: string }>(page, 'book.doc.read', { bookId, doc: chapter });
    const initial = await run('请查资料规划全书。');
    await expect
      .poll(async () =>
        (await log(initial)).some((e) => e.event === 'tool.started' && e.fields.tool === 'wait_tasks'),
      )
      .toBe(true);
    await expect.poll(() => childCalls).toBe(1);
    const second = await run('INDEPENDENT_CHECK', other.id);
    await terminal(second, 'ok');
    await rpc(page, 'session.stop', { id });
    await terminal(initial, 'cancelled');
    const startRows = await log(initial);
    expect(startRows.find((e) => e.event === 'task.finished')?.fields.taskStatus).toBe('cancelled');
    expect(startRows.filter((e) => e.event === 'task.accepted')).toHaveLength(1);
    expect(startRows.some((e) => e.event === 'chapter.generation.started')).toBe(false);
    const saved = await read();
    expect(saved.body).toBe('');
    stage = 'interrupt';
    parentTurns = 0;
    const interrupted = await run('只写第一章。');
    await expect
      .poll(async () =>
        (await log(interrupted)).some(
          (e) => e.event === 'chapter.preview' && e.fields.outcome === 'started',
        ),
      )
      .toBe(true);
    await rpc(page, 'session.stop', { id });
    await terminal(interrupted, 'cancelled');
    expect(await read()).toEqual(saved);
    stage = 'resume';
    parentTurns = 0;
    const resumed = await run('继续完成第一章。');
    await terminal(resumed, 'ok');
    expect((await read()).body).toContain('灯塔的门开了');
    for (const rid of [second, interrupted, resumed])
      expect(
        (await log(rid)).filter((e) => e.event === 'task.accepted' || e.fields.tool === 'wait_tasks'),
      ).toHaveLength(0);
    expect((await log(resumed)).filter((e) => e.event === 'workspace.document.committed')).toHaveLength(
      1,
    );
    expect(drafts).toBe(2);
    expect(childCalls).toBe(1);
    expect(errors).toEqual([]);
    expect(await diagnosticText(root, 'backend')).not.toMatch(/PRIVATE_TASK_HOLD|PRIVATE_PREVIEW/);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
