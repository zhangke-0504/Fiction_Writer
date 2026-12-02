import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { type TestContext } from 'node:test';
import { bookHumanizerTool } from '../electron/agent/book-humanizer.js';
import { readBookContext } from '../electron/agent/book-read-tools.js';
import { tokens } from '../electron/agent/context-budget.js';
import type { ModelProvider, ModelRequest } from '../electron/agent/model.js';
import { ProviderOutputLimit } from '../electron/agent/provider.js';
import { RunManager, type RunContext } from '../electron/agent/runs.js';
import { SkillCatalog } from '../electron/agent/skills.js';
import { callRef, humanizeToolName, recentReceiptLimit } from '../electron/agent/tool-receipts.js';
import { DiagnosticFailure } from '../electron/diagnostics/trace.js';
import { EditReviewStore } from '../electron/edit-review.js';
import { Journal } from '../electron/journal.js';
import { WorkspaceService } from '../electron/workspace.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const skills = new SkillCatalog(fileURLToPath(new URL('../skills', import.meta.url)));
const ref = { type: 'chapter', id: 'first-chapter' } as const;
const requestData = (req: ModelRequest) => {
  const turn = req.history[0];
  assert.equal(turn.role, 'user');
  return JSON.parse(turn.text) as {
    source: string;
    direction?: string;
    before?: string;
    after?: string;
  };
};
const model = (
  script: (req: ModelRequest) => string | Promise<string>,
  limits: Partial<Pick<ModelProvider, 'inputTokenBudget' | 'outputTokenLimit'>> = {},
): ModelProvider => ({
  effort: 'low',
  ...limits,
  async turn(req) {
    req.onDispatch?.(req.spanId ?? randomUUID());
    return { role: 'assistant', text: await script(req), calls: [] };
  },
});

async function fixture(t: TestContext, body: string) {
  const root = await mkdtemp(join(tmpdir(), 'fw-humanizer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const review = new EditReviewStore(join(root, 'state'));
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library'), review });
  await review.init();
  await workspace.init();
  const book = await workspace.createBook({ title: 'North Harbor', summary: 'A route.' });
  const runs = new RunManager(join(root, 'state'), new Journal(() => {}));
  await runs.init();
  const session = await runs.create({ cwd: workspace.bookRoot(book.id), bookId: book.id }, 'Harbor');
  const { report, rows, rejected } = collectDiagnostics();
  const write = async (next: string, expect: string | null) => {
    const result = await workspace.writeChanges(book.id, [
      { ...ref, fields: { title: 'Part One', order: 7 }, expect, body: next },
    ]);
    assert.equal(result.error, undefined);
  };
  await write(body, null);
  const read = () => workspace.readDocument(book.id, ref);
  const original = await read();
  const id = randomUUID();
  const controller = new AbortController();
  const ctx: RunContext = {
    id,
    callId: randomUUID(),
    diagnostic: report,
    session,
    signal: controller.signal,
    text() {},
    async line() {},
    progress() {},
    preview() {},
  };
  const execute = (provider: ModelProvider, args: Record<string, unknown> = {}) =>
    bookHumanizerTool(workspace, book.id, provider, skills).execute({ chapterId: ref.id, ...args }, ctx);
  const inspect = () => review.detail({ bookId: book.id, sessionId: session.id, runId: id }, workspace);
  return {
    execute,
    ctx,
    read,
    write,
    original,
    controller,
    rows,
    rejected,
    inspect,
    workspace,
    runs,
    stateRoot: join(root, 'state'),
  };
}

test('Humanizer dispatches its complete long guide with full saved prose and keeps protected Markdown', async (t) => {
  const first = 'A first draft phrase begins near the lighthouse.';
  const middle = 'A middle draft phrase stays in the manuscript.';
  const last = 'A final draft phrase closes the scene.';
  const protectedBlock = '<!-- proof: keep-this -->\n\n\x60\x60\x60txt\nverbatim\n\x60\x60\x60';
  const protectedLink = '[the map](https://example.test/harbor)';
  const body = [
    '# Harbor',
    first,
    middle,
    protectedBlock,
    'One draft phrase precedes ' + protectedLink + ' and a draft phrase follows.',
    '> A quoted notice.',
    last,
    '',
  ].join('\n\n');
  const f = await fixture(t, body);
  const instruction = await skills.load('humanizer');
  const source: string[] = [];
  const result = await f.execute(
    model((req) => {
      assert.ok(instruction.length > 20_000);
      assert.ok(req.system.includes(instruction));
      assert.deepEqual(req.tools, []);
      assert.equal(req.directProse, true);
      const data = requestData(req);
      assert.equal(data.direction, 'Keep Neri’s point of view.');
      assert.ok(!data.source.includes(protectedLink) && !data.source.includes(protectedBlock));
      source.push(data.source);
      return data.source.replaceAll('draft phrase', 'edited line');
    }),
    { direction: 'Keep Neri’s point of view.' },
  );
  const current = await f.read();
  assert.ok(source.join('\n').includes(middle));
  assert.ok(source.join('\n').includes(first));
  assert.ok(source.join('\n').includes(last));
  assert.equal(current.body, body.replaceAll('draft phrase', 'edited line'));
  assert.deepEqual(current.fields, f.original.fields);
  assert.deepEqual(result, {
    ...ref,
    revision: current.revision,
    status: 'committed',
    next: '本章润色已结算，结果即终稿；除非作者另有明确要求，不再补改，推进剩余目标。',
  });
  assert.equal(
    f.rows.filter(({ event }) => event === 'chapter.humanize.source_dispatched').length,
    source.length,
  );
  assert.equal(f.rows.filter(({ event }) => event === 'workspace.document.committed').length, 1);
  assert.deepEqual(f.rejected, []);
  assert.deepEqual(
    (await f.inspect()).documents.map(({ doc }) => doc),
    [ref],
  );
});

test('input pressure splits at natural boundaries without losing middle source or shortening guide', async (t) => {
  const originals = Array.from({ length: 8 }, (_, i) =>
    ('Harbor paragraph ' + i + '. ' + 'Neri inspects a plank. '.repeat(60)).trim(),
  );
  const f = await fixture(t, originals.join('\n\n'));
  const guide = await skills.load('humanizer');
  const received: string[] = [];
  await f.execute(
    model(
      (req) => {
        assert.ok(req.system.includes(guide));
        const { source } = requestData(req);
        received.push(source);
        return source.replaceAll('inspects a plank', 'checks the plank');
      },
      { inputTokenBudget: tokens(guide) + 3_500 },
    ),
  );
  assert.ok(received.length > 1);
  assert.deepEqual(
    received.flatMap((part) => part.split('\n\n')),
    originals,
  );
  assert.equal(
    (await f.read()).body,
    f.original.body.replaceAll('inspects a plank', 'checks the plank'),
  );
});

test('explicit output limit splits; interrupted subrequest retries once without partial commit', async (t) => {
  const f = await fixture(t, 'Harbor opens.\n\nA bell sounds.');
  const received: string[] = [];
  await assert.rejects(
    f.execute(
      model((req) => {
        const { source } = requestData(req);
        received.push(source);
        if (received.length === 1) throw new ProviderOutputLimit();
        if (received.length === 2) return 'The harbor opens.';
        req.onText('Only half');
        throw new DiagnosticFailure('incomplete_stream', 'Fixture connection interrupted');
      }),
    ),
    /interrupted/,
  );
  assert.deepEqual(received, [f.original.body, 'Harbor opens.', 'A bell sounds.', 'A bell sounds.']);
  assert.deepEqual(await f.read(), f.original);
  assert.equal((await f.inspect()).documents.length, 0);
  assert.equal(f.rows.filter(({ event }) => event === 'workspace.document.committed').length, 0);
});

test('missing budget, empty response, unchanged, cancellation, and intervening edits do not overwrite', async (t) => {
  const f = await fixture(t, 'The boat waits.');
  const never = model(() => assert.fail('request should not be dispatched'), { inputTokenBudget: 1000 });
  await assert.rejects(f.execute(never), /完整 Humanizer 指令超出/);
  await assert.rejects(f.execute(model(() => '  ')), /没有返回/);
  await assert.rejects(
    f.execute(
      model(() => {
        throw new ProviderOutputLimit();
      }),
    ),
    ProviderOutputLimit,
  );
  assert.deepEqual(await f.execute(model((req) => requestData(req).source)), {
    ...ref,
    status: 'unchanged',
    revision: f.original.revision,
    next: '本章润色已结算，结果即终稿；除非作者另有明确要求，不再补改，推进剩余目标。',
  });
  assert.deepEqual(await f.read(), f.original);
  await assert.rejects(
    f.execute(
      model(async () => {
        await f.write('Author’s new version.', f.original.revision);
        return 'The boat waited.';
      }),
    ),
    { diagnosticReason: 'conflict' },
  );
  const external = await f.read();
  assert.equal(external.body, 'Author’s new version.');
  await assert.rejects(
    f.execute(
      model(() => {
        f.controller.abort();
        return 'A late completion.';
      }),
    ),
    { name: 'AbortError' },
  );
  assert.deepEqual(await f.read(), external);
  assert.equal((await f.inspect()).documents.length, 0);
  assert.equal(f.rows.filter(({ event }) => event === 'workspace.document.committed').length, 0);
});

test('a foreign session and an empty chapter cannot cause a prose request', async (t) => {
  const f = await fixture(t, '');
  const never = model(() => assert.fail('request should not be dispatched'));
  assert.deepEqual(await f.execute(never), { ...ref, status: 'skipped', revision: f.original.revision });
  f.ctx.session = { ...f.ctx.session, bookId: 'an-unrelated-book' };
  await assert.rejects(f.execute(never), /本作品/);
  assert.deepEqual(await f.read(), f.original);
});

test('valid unchanged chapter evidence survives the recent receipt window and informs a reopened session', async (t) => {
  const f = await fixture(t, 'It rained all morning.');
  const { id, bookId } = f.ctx.session;
  assert.ok(bookId);
  const remember = (lookup: RunContext['humanization']) => lookup?.(ref.id)?.status;
  assert.ok(
    f.runs.start(id, '润色第一章后继续核对目录。', async (ctx) => {
      for (let round = 1; round <= recentReceiptLimit + 2; round++) {
        await ctx.recordTool!({
          runId: ctx.id,
          round,
          callRef: callRef(`call-${round}`),
          tool: round === 1 ? humanizeToolName : 'book_get_context',
          outcome: 'ok',
          commits: [],
          commitCount: 0,
          ...(round === 1 && { unchangedHumanization: { id: ref.id, revision: f.original.revision } }),
        });
      }
      assert.equal(remember(ctx.humanization), 'unchanged');
    }),
  );
  await f.runs.wait(id);
  assert.equal(f.runs.get(id).run?.status, 'completed');
  const reopened = new RunManager(f.stateRoot, new Journal(() => {}));
  await reopened.init((bookId) => f.workspace.bookRoot(bookId));
  const inspect = async (expected: string) => {
    assert.ok(
      reopened.start(id, '继续检查上次润色剩余项。', async (ctx) => {
        assert.equal(remember(ctx.humanization), 'unchanged');
        const page = await readBookContext(
          f.workspace,
          bookId,
          { index: 'chapters' },
          ctx.signal,
          ctx.humanization,
        );
        assert.equal(
          (page.value as { rows: { humanization?: string }[] }).rows[0].humanization,
          expected,
        );
      }),
    );
    await reopened.wait(id);
    assert.equal(reopened.get(id).run?.status, 'completed');
  };
  await inspect('unchanged');
  await f.write('The author later added a scene.', f.original.revision);
  await inspect('revision_changed');
});
