import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  BookView,
  DocRef,
  Manuscript,
  ModelProfile,
  RuntimeView,
  Session,
} from '../../shared/contracts.js';
import { readDiagnostics } from './diagnostic-files.js';

const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([method, args]) => window.fw.request<T>(method, args), [method, args] as const);

test('preparation writes without registration, then a restarted session writes only missing prose', async ({}, info) => {
  const prepare = 'Prepare a very long book. Save catalog and materials, but no prose.';
  const follow = 'Now write the missing chapter from the prepared book.';
  const outline = { type: 'outline', id: 'outline' } as const;
  const first = { type: 'chapter', id: 'c001' } as const;
  const events: { names: string[]; author: string }[] = [];
  const issues: unknown[] = [];
  let preparation = 0;
  let outerWrite = 0;
  let prose = 0;
  let outlineRevision = '';
  const server = createServer(async (req, res) => {
    try {
      const buffers: Buffer[] = [];
      for await (const chunk of req) buffers.push(chunk);
      const wire = JSON.parse(Buffer.concat(buffers).toString()) as {
        tools?: { function: { name: string } }[];
        messages: { role: string; content: string }[];
      };
      const names = wire.tools?.map(({ function: t }) => t.name) ?? [];
      const author = wire.messages.findLast(({ role }) => role === 'user')?.content ?? '';
      events.push({ names, author });
      const send = (delta: object, reason: string) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`,
        );
      };
      const use = (name: string, args: object) => {
        expect(names).toContain(name);
        return send(
          {
            tool_calls: [
              {
                index: 0,
                id: `call-${events.length}`,
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          'tool_calls',
        );
      };
      if (!names.length) {
        prose++;
        return send({ content: 'At the harbor Neri refolded the map and opened the gate.' }, 'stop');
      }
      expect(names).toContain('web_fetch');
      expect(names).not.toContain('book_task_scope');
      expect(names).not.toContain('book_generate_assets');
      if (author.includes(prepare) && ++preparation === 1)
        return use('book_apply_changes', {
          operations: [
            {
              type: 'subject',
              id: 'neri',
              action: 'create',
              fields: { name: 'Neri', kind: 'character' },
              body: 'Neri holds the tide map.',
            },
            {
              type: 'clue',
              id: 'map',
              action: 'create',
              fields: { title: 'Tide map' },
              body: 'Track the torn edge.',
            },
            {
              ...outline,
              action: 'update',
              revision: outlineRevision,
              body: '# Harbor\n\nNeri finds the tide map.',
            },
            { ...first, action: 'create', fields: { title: 'Harbor', order: 1 } },
          ],
        });
      if (author.includes(follow) && ++outerWrite === 1)
        return send({ content: 'In-progress text, not a result.' }, 'length');
      if (author.includes(follow) && outerWrite === 2)
        return use('book_generate_chapter', {
          chapterId: first.id,
          mode: 'draft',
          direction: 'Neri opens the gate.',
        });
      return send({ content: 'Saved.' }, 'stop');
    } catch (error) {
      issues.push(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = info.outputPath('app');
  const launch = () =>
    electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });
  let app = await launch();
  let page = await app.firstWindow();
  const read = (bookId: string, doc: DocRef) => rpc<Manuscript>(page, 'book.doc.read', { bookId, doc });
  try {
    const profile = await rpc<ModelProfile>(page, 'profiles.save', {
      name: 'local',
      model: 'fixture',
      apiKey: 'fixture',
      protocol: 'chat',
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    });
    const { id: bookId } = await rpc<{ id: string }>(page, 'book.create', {
      title: 'Harbor',
      summary: 'A tide map.',
    });
    const { id: sessionId } = await rpc<Session>(page, 'session.create', { bookId });
    outlineRevision = (await read(bookId, outline)).revision;
    const run = async (prompt: string) => {
      const { runId } = await rpc<{ runId: string }>(page, 'session.start', {
        id: sessionId,
        profileId: profile.id,
        prompt,
      });
      const status = () =>
        rpc<RuntimeView>(page, 'runtime.snapshot').then(
          (view) => view.sessions.find(({ session }) => session.id === sessionId)?.run,
        );
      await expect.poll(async () => (await status())?.status, { timeout: 20_000 }).not.toBe('running');
      expect(await status()).toMatchObject({ id: runId, status: 'completed' });
      return runId;
    };
    const prep = await run(prepare);
    expect(prose).toBe(0);
    expect((await read(bookId, first)).body).toBe('');
    const assets = (await rpc<BookView>(page, 'book.read', { bookId })).documents;
    expect(assets.filter(({ type }) => type === 'subject' || type === 'clue')).toHaveLength(2);
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    const continued = await run(follow);
    expect(prose).toBe(1);
    expect((await read(bookId, first)).body).toContain('opened the gate');
    expect((await read(bookId, first)).fields.order).toBe(1);
    const log = await readDiagnostics(root, 'backend');
    expect(
      log.filter(
        ({ event, fields }) => event === 'workspace.document.committed' && fields.runId === prep,
      ),
    ).toHaveLength(4);
    expect(
      log.filter(
        ({ event, fields }) => event === 'workspace.document.committed' && fields.runId === continued,
      ),
    ).toHaveLength(1);
    expect(
      log.some(
        ({ event, fields }) =>
          event === 'model.output_limit_recovery' &&
          fields.runId === continued &&
          fields.recovery === 'dispatched',
      ),
    ).toBe(true);
    expect(issues).toEqual([]);
  } finally {
    await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
