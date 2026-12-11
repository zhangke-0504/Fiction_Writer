import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test';
import { mkdir, mkdtempDisposable, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseStoredProfiles } from '../../electron/agent/profile-records';
import { readReceipt } from '../../electron/agent/tool-receipts';
import type { BookSummary, BookView, ModelCatalog, RuntimeView, Session } from '../../shared/contracts';
import { readDiagnostics } from './diagnostic-files';
import { catalogRpc } from './model-fixtures';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const profileName = 'gemini_for_test';
const modelName = 'gemini-4-neon';
const bookMarker = 'MOSS-301';
const attachmentMarker = 'GLASS-642';

test('live GenAI novel session returns a read-only tool result through the Harness', async () => {
  test.skip(
    process.env.FW_LIVE_GENAI_ACCEPTANCE !== '1' || process.platform !== 'win32',
    'Requires explicit Windows live GenAI opt-in',
  );
  test.setTimeout(42 * 60_000);
  await using isolated = await mkdtempDisposable(join(await realpath(tmpdir()), 'fw-genai-live-'));
  const root = isolated.path;
  let app: ElectronApplication | undefined;
  let stage = 'load saved GenAI profile';
  let runId: string | undefined;
  let stop: (() => Promise<unknown>) | undefined;
  const evidence = async () =>
    (await readDiagnostics(root, 'backend')).filter(({ fields }) => runId && fields.runId === runId);

  try {
    const input = parseStoredProfiles(await readFile('data/state/profiles.json', 'utf8'));
    const connections = input.profiles.filter(({ name }) => name === profileName);
    const profile = connections[0];
    const models = profile?.models.filter(({ model }) => model === modelName);
    if (
      connections.length !== 1 ||
      profile.protocol !== 'genai' ||
      !profile.cipher ||
      models?.length !== 1
    )
      throw new Error('The specified saved GenAI model is unavailable.');

    const encryptionState = join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State');
    const { os_crypt } = JSON.parse(await readFile(encryptionState, 'utf8'));
    if (!os_crypt || typeof os_crypt !== 'object' || Array.isArray(os_crypt))
      throw new Error('The saved Electron encryption state is unavailable.');
    const state = join(root, 'state');
    const chromium = join(root, 'electron-user-data');
    const attachment = join(root, 'synthetic-reference.md');
    await Promise.all([mkdir(state), mkdir(chromium)]);
    await Promise.all([
      writeFile(
        join(state, 'profiles.json'),
        JSON.stringify({
          version: 2,
          activeProfileId: profile.id,
          profiles: [{ ...profile, models }],
        }),
        { flag: 'wx', mode: 0o600 },
      ),
      writeFile(join(chromium, 'Local State'), JSON.stringify({ os_crypt }), {
        flag: 'wx',
        mode: 0o600,
      }),
      writeFile(attachment, `# 合成参考\n观测站代号为 ${attachmentMarker}。\n`, { flag: 'wx' }),
    ]);

    stage = 'start isolated Electron';
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
    const page = await app.firstWindow();
    await page.waitForFunction(() => typeof window.fw?.request === 'function');
    const call = <T>(method: string, args?: unknown) => catalogRpc<T>(page, method, args);
    const loaded = await call<ModelCatalog>('profiles.list');
    const selected = loaded.profiles[0]?.models[0];
    if (loaded.activeProfileId !== profile.id || selected?.id !== models[0].id)
      throw new Error('The isolated GenAI model did not load.');

    stage = 'start isolated novel session';
    const book = await call<BookSummary>('book.create', {
      title: '合成工具往返验收',
      summary: `小说中的小艇代号为 ${bookMarker}。`,
    });
    const before = await call<BookView>('book.read', { bookId: book.id });
    const session = await call<Session>('session.create', { bookId: book.id });
    const snapshot = async () =>
      (await call<RuntimeView>('runtime.snapshot', { bookId: book.id })).sessions.find(
        ({ session: item }) => item.id === session.id,
      );
    const thinking = selected.thinking;
    const thinkingOption = thinking.options.includes('medium') ? 'medium' : thinking.defaultOption;
    ({ runId } = await call<{ runId: string }>('session.start', {
      id: session.id,
      model: { profileId: profile.id, modelEntryId: models[0].id },
      thinkingOption,
      attachments: [attachment],
      prompt: [
        '本轮只读，禁止创建、修改或保存任何文件。',
        `请实际调用一次 book_get_context，使用 type="book"、documentId="${book.id}" 读取当前小说简介。`,
        '对照我附上的参考资料，回答小艇和观测站的两个代号。拿到工具结果后，直接用一行回复两个代号。',
      ].join('\n'),
    }));
    stop = () => call('session.stop', { id: session.id });
    console.log(`GenAI live acceptance started. Run ${runId}, thinking ${thinkingOption}.`);

    stage = 'wait for novel run';
    await expect
      .poll(async () => (await snapshot())?.run?.status ?? 'running', {
        timeout: 40 * 60_000,
        intervals: [500, 1_000, 2_000, 5_000],
      })
      .not.toBe('running');
    const view = await snapshot();
    stop = undefined;
    await expect
      .poll(async () => (await evidence()).some(({ event }) => event === 'run.finished'), {
        timeout: 5_000,
      })
      .toBe(true);

    stage = 'verify tool receipt, reply and dispatches';
    const rows = await evidence();
    const dispatches = rows.filter(({ event }) => event === 'model.budget_dispatched');
    const completions = rows.filter(({ event }) => event === 'model.finished');
    const successfulTools = rows.filter(
      ({ event, fields }) => event === 'tool.finished' && fields.outcome === 'ok',
    );
    const bookReads = successfulTools.filter(({ fields }) => fields.tool === 'book_get_context');
    const handoffs = rows.filter(
      ({ event, fields }) =>
        event === 'tool.result_sent' &&
        successfulTools.some(({ fields: receipt }) => receipt.callId === fields.callId) &&
        dispatches.some(({ fields: attempt }) => attempt.spanId === fields.spanId),
    );
    const bookHandoffs = handoffs.filter(({ fields }) => fields.tool === 'book_get_context');
    const persisted = await readFile(join(state, 'sessions', `${session.id}.jsonl`), 'utf8');
    const receipts = persisted
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => readReceipt(JSON.parse(line).toolReceipt))
      .filter((receipt) => receipt?.runId === runId);
    const draftWrites = rows.filter(({ event }) => event === 'workspace.document.committed').length;
    const after = await call<BookView>('book.read', { bookId: book.id });
    const terminal = rows.findLast(({ event }) => event === 'run.finished')?.fields;
    const recovery = rows.filter(
      ({ event, fields }) => event === 'model.empty_stream_recovery' && fields.recovery === 'dispatched',
    );
    console.log(
      `GenAI live acceptance Run ${runId}. Dispatches ${dispatches.length}, successful book reads ${bookReads.length}, book-read handoffs ${bookHandoffs.length}, manuscript commits ${draftWrites}, observed stream replays ${recovery.length}, Run ${terminal?.outcome ?? 'unknown'}.`,
    );
    for (const { fields } of completions)
      console.log(
        `GenAI span ${fields.spanId}, turn ${fields.turn}, outcome ${fields.outcome}, reason ${fields.reason ?? '-'}, terminal ${fields.genaiTerminal ?? '-'}, end ${fields.streamEnd ?? '-'}.`,
      );

    expect(view?.run?.status).toBe('completed');
    expect(terminal?.outcome).toBe('ok');
    expect(
      view?.messages.some(({ role, attachments }) => role === 'user' && attachments?.length === 1),
    ).toBe(true);
    const reply = view?.messages.findLast(({ role }) => role === 'assistant')?.text;
    expect(reply?.includes(bookMarker) && reply.includes(attachmentMarker)).toBe(true);
    expect(bookReads.length).toBeGreaterThan(0);
    expect(bookHandoffs.length).toBeGreaterThan(0);
    stage = 'verify successful tool-result continuation';
    expect(
      completions.some(
        ({ fields }) =>
          fields.protocol === 'genai' &&
          fields.outcome === 'ok' &&
          fields.genaiTerminal === 'stop' &&
          bookHandoffs.some(({ fields: handoff }) => handoff.spanId === fields.spanId),
      ),
    ).toBe(true);
    expect(
      receipts.some((receipt) => receipt?.tool === 'book_get_context' && receipt.outcome === 'ok'),
    ).toBe(true);
    stage = 'verify zero manuscript commits';
    expect(receipts.every((receipt) => receipt?.commitCount === 0)).toBe(true);
    expect(draftWrites).toBe(0);
    expect(after.documents).toEqual(before.documents);

    stage = 'verify observed replay linkage';
    for (const { fields } of recovery) {
      const origin = completions.find(({ fields: entry }) => entry.spanId === fields.originalSpanId);
      expect(origin?.fields).toMatchObject({
        reason: 'incomplete_stream',
        genaiTerminal: 'missing',
        genaiOutput: 'none',
      });
      expect(['eof', 'done']).toContain(origin?.fields.streamEnd);
      expect(completions.some(({ fields: entry }) => entry.spanId === fields.spanId)).toBe(true);
      expect(dispatches.some(({ fields: entry }) => entry.spanId === fields.spanId)).toBe(true);
      const originalTools = handoffs
        .filter(({ fields: handoff }) => handoff.spanId === fields.originalSpanId)
        .map(({ fields: handoff }) => handoff.callId);
      const replayedTools = handoffs
        .filter(({ fields: handoff }) => handoff.spanId === fields.spanId)
        .map(({ fields: handoff }) => handoff.callId);
      expect(replayedTools).toEqual(originalTools);
      for (const callId of originalTools)
        expect(
          rows.filter(({ event, fields }) => event === 'tool.started' && fields.callId === callId),
        ).toHaveLength(1);
    }
  } catch {
    // Limit surrounding Playwright and RPC output to safe identifiers and diagnostic fields.
    throw new Error(`GenAI live acceptance failed at ${stage}. Run ${runId ?? 'not started'}.`);
  } finally {
    await stop?.().catch(() => {});
    await app?.close().catch(() => {});
  }
});
