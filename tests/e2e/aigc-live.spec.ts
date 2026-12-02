import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { aigcScoreFingerprint } from '../../electron/agent/aigc-tool.js';
import { parseStoredProfiles } from '../../electron/agent/profile-records.js';
import { digest, renderDocument } from '../../electron/documents.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { aigcSettingsMethods, type AigcSettingsView } from '../../shared/aigc.js';
import type { ModelProfile, RuntimeView, Session } from '../../shared/contracts.js';
import { readDiagnostics } from './diagnostic-files.js';
import { rpc } from './writer-live-a2.js';

async function manifest(root: string) {
  const files = (await readdir(root, { recursive: true, withFileTypes: true })).filter((row) =>
    row.isFile(),
  );
  return new Map(
    await Promise.all(
      files.map(async ({ name, parentPath }) => {
        const path = join(parentPath, name);
        return [relative(root, path), digest(await readFile(path))] as const;
      }),
    ),
  );
}

function scoreRows(text: string): [number, number][] {
  const row = /^\|\s*(?:\*\*)?(?:第\s*)?(\d+)\s*章?(?:\*\*)?\s*\|\s*(?:\*\*)?(\d+(?:\.\d+)?)\s*[%％]/gm;
  return [...text.matchAll(row)].map(([, order, percent]) => [Number(order), Number(percent)]);
}

async function activateLocal(page: Page) {
  await rpc(page, aigcSettingsMethods.choose, { mode: 'local' });
  await expect
    .poll(
      async () => {
        const view = await rpc<AigcSettingsView>(page, aigcSettingsMethods.get);
        return view.error ?? view.mode;
      },
      { timeout: 60_000 },
    )
    .toBe('local');
}

test('live Star acceptance scores one, selected, and all saved chapters', async ({}, info) => {
  test.skip(process.env.FW_LIVE_AIGC_ACCEPTANCE !== '1', 'Explicit live-provider opt-in required');
  test.setTimeout(60 * 60_000);
  const state = join('data', 'state');
  const weights = join('models', 'aigc_text_detector', 'model.safetensors');
  const profile = parseStoredProfiles(await readFile(join(state, 'profiles.json'), 'utf8')).filter(
    ({ name }) => name.toLowerCase() === 'aukeys_deepseek',
  );
  expect(profile.length).toBe(1);

  const library = join('data', 'library');
  const workspace = new WorkspaceService({ libraryRoot: library });
  const { books } = await workspace.listBooks();
  const original = books.filter(({ title }) => title === '星烁');
  expect(original.length).toBe(1);
  const { id } = original[0];
  const { documents } = await workspace.readIndexed(id);
  const book = documents.find(({ type }) => type === 'book')!;
  const chapters = documents.filter(({ type }) => type === 'chapter');
  const withBody = chapters.filter(({ body }) => body.trim()).map(({ fields }) => fields.order!);
  expect(withBody.slice(0, 5)).toEqual([1, 2, 3, 4, 5]);
  const source = join(library, id);
  const baseline = await manifest(source);
  const resume = process.env.FW_LIVE_AIGC_RESUME_ROOT;
  const root = resume ? resolve(resume) : await mkdtemp(join(tmpdir(), 'fw-aigc-live-'));
  expect(dirname(root)).toBe(resolve(tmpdir()));
  expect(basename(root)).toMatch(/^fw-aigc-live-/);
  await Promise.all(
    ['state', 'library', 'electron-user-data', join('models', 'aigc_text_detector')].map((folder) =>
      mkdir(join(root, folder), { recursive: true }),
    ),
  );
  if (!resume) await copyFile(join('data', weights), join(root, weights));
  const copies = new WorkspaceService({ libraryRoot: join(root, 'library') });
  const existing = resume ? (await copies.listBooks()).books : [];

  const usedTitles = new Set(books.map(({ title }) => title));
  const copyCases = [
    { prompt: '帮我查看一下第1章的AI率是多少。', orders: [1], empty: 0 },
    { prompt: '帮我查看一下第2章到第5章的AI率。', orders: [2, 3, 4, 5], empty: 0 },
    {
      prompt: '帮我查看一下整本书每一章的AI率。请把所有已有正文的章节逐章列出来，并说明空章数量。',
      orders: withBody,
      empty: chapters.length - withBody.length,
    },
  ];
  const copy = [];
  let sequence = 1;
  for (const scenario of copyCases) {
    while (usedTitles.has(`星烁_detector_${sequence}`)) sequence++;
    const title = `星烁_detector_${sequence++}`;
    const bookId = resume ? existing.find((row) => row.title === title)?.id : randomUUID();
    if (!bookId) throw new Error(`Missing acceptance copy ${title}`);
    const directory = join(root, 'library', bookId);
    if (!resume) {
      await cp(source, directory, { recursive: true, errorOnExist: true, force: false });
      await writeFile(
        join(directory, 'book.md'),
        renderDocument({ type: 'book', id: bookId }, { ...book.fields, title, id: bookId }, book.body),
      );
    }
    const fingerprint = await manifest(directory);
    expect(new Map([...fingerprint].filter(([file]) => file !== 'book.md'))).toEqual(
      new Map([...baseline].filter(([file]) => file !== 'book.md')),
    );
    copy.push({ ...scenario, directory, title, bookId, fingerprint, sessionId: '' });
  }

  const profilePath = join(root, 'state', 'profiles.json');
  const keyStatePath = join(root, 'electron-user-data', 'Local State');
  const os_crypt = JSON.parse(
    await readFile(join(process.env.APPDATA!, 'fiction-writer', 'Local State'), 'utf8'),
  ).os_crypt;
  expect(Boolean(os_crypt)).toBe(true);
  await writeFile(profilePath, JSON.stringify(profile), { flag: 'wx', mode: 0o600 });
  await writeFile(keyStatePath, JSON.stringify({ os_crypt }), { flag: 'wx', mode: 0o600 });
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  const report: string[] = [];
  try {
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
    const page = await app.firstWindow();
    const profiles = await rpc<ModelProfile[]>(page, 'profiles.list');
    expect(profiles.map(({ id }) => id)).toEqual([profile[0].id]);
    await activateLocal(page);

    for (const scenario of copy) {
      const { bookId, orders, empty, title } = scenario;
      const getSessions = async () =>
        (await rpc<RuntimeView>(page, 'runtime.snapshot', { bookId })).sessions;
      const previous = resume
        ? (await getSessions()).find(({ run }) => run?.status === 'completed')
        : undefined;
      const session = previous?.session ?? (await rpc<Session>(page, 'session.create', { bookId }));
      scenario.sessionId = session.id;
      const runId =
        previous?.run?.id ??
        (
          await rpc<{ runId: string }>(page, 'session.start', {
            id: session.id,
            profileId: profile[0].id,
            effort: 'medium',
            prompt: scenario.prompt + ' 最终回复请用两列表格「章号 | AI率」展示百分比。',
          })
        ).runId;
      console.log(`${title} · ${orders.length} expected scores · ${runId}`);
      const snapshot = async () =>
        (await getSessions()).find(({ session: row }) => row.id === session.id);
      await expect
        .poll(async () => (await snapshot())?.run?.status, { timeout: 45 * 60_000 })
        .not.toBe('running');
      const view = await snapshot();
      expect(view?.run?.status, `Run ${runId}`).toBe('completed');
      const final = view?.messages.findLast(({ role }) => role === 'assistant')?.text ?? '';
      const rows = scoreRows(final);
      expect(rows.map(([order]) => order)).toEqual(orders);
      if (empty) {
        expect(final).toContain(String(empty));
        expect(final).toMatch(/无正文|空章/);
      }
      const dispatched = async () =>
        (await readDiagnostics(root, 'backend')).findLast(
          ({ event, fields }) => event === 'aigc.result_dispatched' && fields.runId === runId,
        );
      await expect.poll(async () => (await dispatched())?.fields.scoreCount).toBe(rows.length);
      expect((await dispatched())?.fields).toMatchObject({
        mode: 'local',
        fingerprint: aigcScoreFingerprint(rows),
        emptyChapters: empty,
      });
      expect(await manifest(scenario.directory)).toEqual(scenario.fingerprint);
      report.push(`## ${title}\n\n${final}\n`);
      console.log(`${title} · ${rows.length} verified scores · ${empty} empty`);
    }
  } finally {
    await app?.close();
    await Promise.all([rm(profilePath, { force: true }), rm(keyStatePath, { force: true })]);
  }
  expect(await manifest(source)).toEqual(baseline);
  const currentTitles = (await workspace.listBooks()).books.map(({ title }) => title);
  await mkdir(join(state, 'sessions'), { recursive: true });
  for (const { bookId, directory, sessionId, title } of copy) {
    expect(currentTitles).not.toContain(title);
    await cp(directory, join(library, bookId), { recursive: true, errorOnExist: true, force: false });
    await copyFile(
      join(root, 'state', 'sessions', `${sessionId}.jsonl`),
      join(state, 'sessions', `${sessionId}.jsonl`),
      constants.COPYFILE_EXCL,
    );
  }
  const reportFile = info.outputPath('scores.md');
  await writeFile(reportFile, report.join('\n'), 'utf8');
  await info.attach('星烁检测验收', { path: reportFile, contentType: 'text/markdown; charset=utf-8' });
  console.log(
    `整书 · ${withBody.length}/${chapters.length} 章有正文 · ${withBody.length >= 100 ? '百章门槛已满足' : '百章门槛待满足'}`,
  );
});
