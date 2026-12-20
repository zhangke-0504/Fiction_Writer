import { _electron as electron, expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { digest } from '../../electron/documents.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { guideIds } from '../../shared/writing-guides.js';
import { guideMethods, type GuideLibrary } from '../../shared/guide-rpc.js';
import type { RuntimeView, Session } from '../../shared/contracts.js';
import {
  auditTrial,
  book,
  builtPlanningPreface,
  modelName,
  prompt,
  verifyGuides,
  type Check,
  type Trial,
} from '../../scripts/outline-trial.js';
import { catalogRpc, modelRef, saveModelFixture } from './model-fixtures.js';
import { readDiagnostics } from './diagnostic-files.js';

for (const enabled of [false, true])
  test('outline acceptance monitor verifies one local chapter, guides=' + enabled, async ({}, info) => {
    const root = info.outputPath('app');
    await mkdir(root, { recursive: true });
    const steps = [
      { name: 'skill_load', args: { name: 'generate-novel' } },
      {
        name: 'book_apply_changes',
        args: {
          operations: [
            { type: 'chapter', id: 'ticket', action: 'create', fields: { title: 'First', order: 1 } },
          ],
        },
      },
      {
        name: 'book_generate_chapter',
        args: { chapterId: 'ticket', mode: 'draft', direction: 'Step onto the train.' },
      },
    ];
    let index = 0;
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const prose = !JSON.parse(raw).tools?.length;
      const step = prose ? undefined : steps[index++];
      const delta = step
        ? {
            tool_calls: [
              {
                index: 0,
                id: 'call-' + index,
                function: { name: step.name, arguments: JSON.stringify(step.args) },
              },
            ],
          }
        : { content: prose ? 'The old ticket lay on the seat.' : 'Finished.' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        'data: ' +
          JSON.stringify({
            choices: [{ index: 0, delta, finish_reason: step ? 'tool_calls' : 'stop' }],
          }) +
          '\n\ndata: [DONE]\n\n',
      );
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
    try {
      const baseUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/v1';
      await writeFile(
        join(root, 'check.json'),
        JSON.stringify({
          ids: guideIds,
          live: true,
          thinking: {},
          endpoint: digest(baseUrl + '/chat/completions'),
          outlinePreface: await builtPlanningPreface(),
        }),
      );
      app = await electron.launch({
        args: ['-r', resolve('scripts/outline-live-monitor.cjs'), '.'],
        env: {
          ...process.env,
          FW_E2E: '1',
          FW_TEST_ROOT: root,
          FW_E2E_SHOW_WINDOW: '0',
          FW_OUTLINE_TRIAL: '1',
        },
      });
      const page = await app.firstWindow();
      const profile = await saveModelFixture(page, {
        name: 'local-fixture',
        model: modelName,
        protocol: 'chat',
        baseUrl,
        apiKey: 'local-fixture',
        manualLimits: { contextWindow: 131072, maxOutputTokens: 8192 },
      });
      await catalogRpc(page, guideMethods.toggle, { enabled });
      const fingerprints = verifyGuides(
        await catalogRpc<GuideLibrary>(page, guideMethods.list),
        enabled,
      );
      const { id: bookId } = await catalogRpc<{ id: string }>(page, 'book.create', book);
      const { id: sessionId } = await catalogRpc<Session>(page, 'session.create', { bookId });
      const thinking = profile.models[0].thinking.defaultOption;
      const { runId } = await catalogRpc<{ runId: string }>(page, 'session.start', {
        id: sessionId,
        model: modelRef(profile),
        thinkingOption: thinking,
        prompt,
      });
      const trial: Trial = {
        bookId,
        sessionId,
        runId,
        enabled,
        thinking,
        build: 'fixture',
        conditions: 'fixture',
        fingerprints,
      };
      await expect
        .poll(
          async () =>
            (await catalogRpc<RuntimeView>(page, 'runtime.snapshot', { bookId })).sessions[0]?.run
              ?.status,
          { timeout: 15000 },
        )
        .toBe('completed');
      await app.close();
      app = undefined;
      const log = await readDiagnostics(root, 'backend');
      const history = await readFile(join(root, 'state', 'sessions', sessionId + '.jsonl'), 'utf8');
      const checks: Check[] = (await readFile(join(root, 'checks.jsonl'), 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      const { documents } = await new WorkspaceService({ libraryRoot: join(root, 'library') }).readAll(
        bookId,
      );
      const report = auditTrial(documents, history, log, checks, trial);
      expect(report).toMatchObject({
        dispatchOk: true,
        guidesOk: true,
        singleRun: true,
        chaptersOk: false,
        perChapter: [{ order: 1, receipt: true, commit: true }],
      });
      expect(report.perChapter[0].spans).toHaveLength(1);
      expect(report.requests.filter((r) => r.planning)).toHaveLength(1);
      expect(report.requests.filter((r) => r.writing)).toHaveLength(1);
      const chapter = documents.find((d) => d.type === 'chapter')!;
      chapter.revision = digest('changed');
      expect(auditTrial(documents, history, log, checks, trial).perChapter[0]).toMatchObject({
        receipt: false,
        commit: false,
      });
    } finally {
      await app?.close();
      server.close();
    }
  });
