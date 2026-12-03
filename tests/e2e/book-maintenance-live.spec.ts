import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseStoredProfiles } from '../../electron/agent/profile-records.js';
import { parseDocument, renderDocument } from '../../electron/documents.js';
import { WorkspaceService } from '../../electron/workspace.js';
import type { LibraryView, ModelProfile, RuntimeView, Session } from '../../shared/contracts.js';
import type { MaintenancePlan, MaintenanceRow } from '../../electron/agent/book-maintenance.js';
import { completedHumanization, readReceipt } from '../../electron/agent/tool-receipts.js';
import { readDiagnostics } from './diagnostic-files.js';

const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);

async function fingerprints(directory: string, prefix = ''): Promise<[string, string][]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const result: [string, string][] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name);
    const relative = prefix + entry.name;
    if (entry.isDirectory()) result.push(...(await fingerprints(path, relative + '/')));
    else if (entry.isFile())
      result.push([
        relative,
        createHash('sha256')
          .update(await readFile(path))
          .digest('hex'),
      ]);
  }
  return result;
}

type Ledger = { plan: MaintenancePlan; rows: Map<string, MaintenanceRow> };
async function ledger(root: string, sessionId: string): Promise<Ledger | undefined> {
  const path = join(root, 'state', 'book-maintenance', sessionId);
  const files = await readdir(path).catch(() => []);
  if (!files.length) return;
  const records = await Promise.all(
    files.map(async (name) => {
      const lines = (await readFile(join(path, name), 'utf8')).split('\n');
      return { plan: JSON.parse(lines[0]) as MaintenancePlan, entries: lines.slice(1) };
    }),
  );
  const { plan, entries } = records.find(({ plan }) => plan.mode === 'repair') ?? records[0];
  const rows: Ledger['rows'] = new Map();
  for (const line of entries) {
    if (!line) continue;
    let entry: { rows?: MaintenanceRow[] };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    for (const row of entry.rows ?? []) rows.set([row.type, row.id, row.part].join('/'), row);
  }
  return { plan, rows };
}

const cases = [
  {
    name: 'consistency at 100 chapters',
    feature: 1,
    size: 100,
    prompt:
      '逐章审查整本小说的设定一致性，并实际修订冲突。校对主体、伏笔、大纲、章节目录及已有正文，以已发生的正文为依据，处理跨章关联。请一次运行持续完成整书。',
  },
  {
    name: 'humanization at 100 chapters',
    feature: 2,
    size: 100,
    sample: 'chapter',
    prompt:
      '参考第一章《纽约的第一夜》的当前正文文风，逐章对整本书所有已有正文做人性化润色并保存，保持故事、视角、人物和目录。请一次运行持续完成整书。',
  },
  {
    name: 'consistency scoped to a subject',
    feature: 1,
    size: 0,
    prompt:
      '只核验并修订主要人物沈衡的主体设定。可以读取相关剧情作为依据，修改只限他的主体；如果原设定正确，原样保留。',
  },
  {
    name: 'consistency scoped to clues',
    feature: 1,
    size: 0,
    prompt: '校验并修正本书全部伏笔的埋设和回收一致性，以正文和相关资料作依据。写入范围只限伏笔。',
  },
  {
    name: 'humanization with the long attachment',
    feature: 2,
    size: 2,
    sample: 'attachment',
    prompt:
      '使用本条消息附带的 TXT 文件作为文风样文，对本书第 2、3 章正文做人性化润色并保存。保持原故事与人物。',
  },
  {
    name: 'humanization with pasted prose',
    feature: 2,
    size: 1,
    sample: 'message',
    prompt: '请按下面的样文文风对本书第 2 章正文做人性化润色并保存。保持原故事与人物。',
  },
] as const;

for (const [index, scenario] of cases.entries())
  test('aukeys_DeepSeek ' + scenario.name, async () => {
    test.skip(process.env.FW_BOOK_MAINTENANCE_LIVE !== '1', 'Real gateway acceptance is opt-in');
    test.setTimeout(0);
    const source = new WorkspaceService({ libraryRoot: resolve('data/library') });
    const entries = (await source.listBooks()).books.filter(({ title }) => title === '星烁');
    expect(entries).toHaveLength(1);
    const original = entries[0];
    const sourceRoot = source.bookRoot(original.id);
    const originalFiles = await fingerprints(sourceRoot);
    const profiles = parseStoredProfiles(await readFile('data/state/profiles.json', 'utf8')).filter(
      ({ name }) => name === 'aukeys_DeepSeek',
    );
    expect(profiles.map(({ name }) => name)).toEqual(['aukeys_DeepSeek']);
    const root = await mkdtemp(join(tmpdir(), 'fw-maintenance-live-'));
    const state = join(root, 'state');
    const isolated = join(state, 'profiles.json');
    const userData = join(root, 'electron-user-data');
    const localState = join(userData, 'Local State');
    const library = join(root, 'library');
    const bookId = randomUUID();
    const destination = join(library, bookId);
    const sequence = Number(process.env.FW_BOOK_MAINTENANCE_SEQUENCE ?? 0) + index + 1;
    const title = '星烁_function' + scenario.feature + '_test_' + sequence;
    const attachments: string[] = [];
    let prompt: string = scenario.prompt;
    if ('sample' in scenario && scenario.sample === 'attachment')
      attachments.push(resolve('design/20261203/捞尸人-作者：纯洁滴小龙.txt'));
    if ('sample' in scenario && scenario.sample === 'message') {
      const provided = process.env.FW_BOOK_MAINTENANCE_PASTED_SAMPLE;
      if (!provided)
        throw new Error('Set FW_BOOK_MAINTENANCE_PASTED_SAMPLE to the locally supplied sample file.');
      const text = await readFile(provided, 'utf8');
      prompt += '\n\n文风样文：\n' + text.trim();
    }
    let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
    let page: Page | undefined;
    let sessionId: string | undefined;
    console.log(title + ' isolated data ' + root);
    try {
      await Promise.all([
        mkdir(state, { recursive: true }),
        mkdir(library, { recursive: true }),
        mkdir(userData, { recursive: true }),
      ]);
      await cp(sourceRoot, destination, { recursive: true, errorOnExist: true, force: false });
      const originalMeta = parseDocument(
        { type: 'book', id: original.id },
        await readFile(join(destination, 'book.md')),
      );
      await writeFile(
        join(destination, 'book.md'),
        renderDocument(
          { type: 'book', id: bookId },
          { ...originalMeta.fields, id: bookId, title },
          originalMeta.body,
        ),
        'utf8',
      );
      const copy = (await fingerprints(destination)).filter(([path]) => path !== 'book.md');
      expect(copy).toEqual(originalFiles.filter(([path]) => path !== 'book.md'));
      const memoryFile = join(destination, '.fiction-writer', 'memory.json');
      const memoryText = await readFile(memoryFile, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (memoryText) {
        const memory = JSON.parse(memoryText);
        expect(memory.bookId).toBe(original.id);
        await writeFile(memoryFile, JSON.stringify({ ...memory, bookId }), 'utf8');
      }
      const baselineCopy = await fingerprints(destination);
      await writeFile(isolated, JSON.stringify(profiles), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      const configuredEncryption = process.env.FW_BOOK_MAINTENANCE_ENCRYPTION_STATE;
      const originalState =
        configuredEncryption ?? join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State');
      const { os_crypt } = JSON.parse(await readFile(originalState, 'utf8'));
      if (!os_crypt) throw new Error('Saved encryption state is unavailable.');
      await writeFile(localState, JSON.stringify({ os_crypt }), { flag: 'wx', mode: 0o600 });
      app = await electron.launch({
        args: ['.'],
        env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
      });
      page = await app.firstWindow();
      const profile = (await rpc<ModelProfile[]>(page, 'profiles.list')).find(
        ({ name }) => name === 'aukeys_DeepSeek',
      );
      expect(profile?.name).toBe('aukeys_DeepSeek');
      expect((await rpc<LibraryView>(page, 'library.list')).books.map(({ id }) => id)).toEqual([bookId]);
      const session = await rpc<Session>(page, 'session.create', { bookId });
      sessionId = session.id;
      const { runId } = await rpc<{ runId: string }>(page, 'session.start', {
        id: sessionId,
        profileId: profile?.id,
        prompt,
        attachments,
        effort: 'medium',
      });
      console.log(title + ' Run ' + runId + ' Session ' + sessionId);
      let prior = 0;
      let stoppedAtThreshold = false;
      let waitedWithoutProgress = 0;
      let stateOfRun;
      for (;;) {
        const current = await ledger(root, session.id);
        if (
          current &&
          scenario.name === 'consistency scoped to clues' &&
          current.plan.targets.some(({ type }) => type !== 'clue')
        ) {
          await rpc(page, 'session.stop', { id: session.id });
          throw new Error('The selected tool scope exceeded all clues. Run ' + runId);
        }
        if (
          current &&
          scenario.name === 'consistency scoped to a subject' &&
          (current.plan.targets.length !== 1 || current.plan.targets[0].type !== 'subject')
        ) {
          await rpc(page, 'session.stop', { id: session.id });
          throw new Error('The selected tool scope exceeded the named subject. Run ' + runId);
        }
        const rows = [...(current?.rows.values() ?? [])];
        const valid = rows.filter(
          (row) => row.part === 'body' && ['checked', 'unchanged', 'committed'].includes(row.status),
        );
        const view = (await rpc<RuntimeView>(page, 'runtime.snapshot')).sessions.find(
          ({ session: { id } }) => id === session.id,
        );
        stateOfRun = view?.run;
        if (!stateOfRun || stateOfRun.id !== runId) throw new Error('The expected Run is unavailable.');
        if (
          rows.length !== prior &&
          (prior === 0 || rows.length - prior >= 10 || stateOfRun.status !== 'running')
        ) {
          prior = rows.length;
          waitedWithoutProgress = 0;
          console.log(title + ' accounted ' + rows.length + ' / chapter bodies ' + valid.length);
        }
        if (stateOfRun.status !== 'running') break;
        if (scenario.size === 100 && valid.length >= scenario.size) {
          stoppedAtThreshold = true;
          await rpc(page, 'session.stop', { id: sessionId });
        }
        if (waitedWithoutProgress++ > 240)
          throw new Error('No additional verified results for 20 minutes. Run ' + runId);
        await delay(5_000);
      }
      expect(['completed', ...(stoppedAtThreshold ? ['cancelled'] : [])]).toContain(stateOfRun.status);
      const current = await ledger(root, session.id);
      const allEvents = (await readDiagnostics(root, 'backend')).filter(
        ({ fields }) => fields.runId === runId,
      );
      const rows = [...(current?.rows.values() ?? [])];
      const saved = await new WorkspaceService({ libraryRoot: library }).readAll(bookId);
      if (!current && 'sample' in scenario && scenario.sample === 'message') {
        const finishes = allEvents.filter(
          ({ event, fields }) =>
            event === 'chapter.humanize.finished' && ['committed', 'unchanged'].includes(fields.status),
        );
        expect(finishes).toHaveLength(1);
        const written = await readFile(join(root, 'state', 'sessions', session.id + '.jsonl'), 'utf8');
        const receipts = written
          .split('\n')
          .filter(Boolean)
          .map((line) => readReceipt(JSON.parse(line).toolReceipt))
          .filter((receipt) => receipt?.runId === runId);
        const stamp = receipts.flatMap((receipt) =>
          receipt ? (completedHumanization(receipt) ?? []) : [],
        )[0];
        const target = saved.documents.find((doc) => doc.type === 'chapter' && doc.fields.order === 2);
        expect(target?.id).toBe(stamp?.id);
        expect(target?.revision).toBe(stamp?.revision);
        if (target && stamp) rows.push({ ...target, part: 'body', status: stamp.status });
      } else expect(current?.plan.kind).toBe(scenario.feature === 1 ? 'consistency' : 'humanization');
      const failures = rows.filter((row) => row.status === 'failed');
      const failureReasons = failures.map(({ type, id, part, reason }) => ({ type, id, part, reason }));
      // The scale run excludes unresolved items from the count. Independent unresolved references
      // can remain in a work that keeps making verified progress through its requested scope.
      if (failures.length)
        console.log(title + ' failed items: ' + JSON.stringify(failureReasons.slice(0, 12)));
      const blockingReasons = [
        'provider_auth',
        'provider_config',
        'unsupported_protocol',
        'io_failure',
        'context_limit',
      ];
      expect(failureReasons.filter(({ reason }) => reason && blockingReasons.includes(reason))).toEqual(
        [],
      );
      const completed = rows.filter(
        (row) => row.part === 'body' && ['checked', 'unchanged', 'committed'].includes(row.status),
      );
      expect(new Set(completed.map(({ id }) => id)).size).toBeGreaterThanOrEqual(scenario.size);
      for (const row of completed)
        expect(saved.documents.find((doc) => doc.type === row.type && doc.id === row.id)?.revision).toBe(
          row.revision,
        );
      const transcript = (await rpc<RuntimeView>(page, 'runtime.snapshot')).sessions.find(
        ({ session: { id } }) => id === session.id,
      );
      expect(transcript?.messages.filter(({ role }) => role === 'user')).toHaveLength(1);
      if ('sample' in scenario) {
        const dispatch = allEvents.filter(({ event }) => event === 'chapter.humanize.source_dispatched');
        expect(new Set(dispatch.map(({ fields }) => fields.sampleSource))).toEqual(
          new Set([scenario.sample]),
        );
        expect(new Set(dispatch.map(({ fields }) => fields.sampleRef)).size).toBe(1);
        expect(dispatch.length).toBeGreaterThanOrEqual(completed.length);
        expect(
          (await fingerprints(destination)).filter(
            ([path]) => !path.startsWith('chapters/') && path !== 'book.md',
          ),
        ).toEqual(baselineCopy.filter(([path]) => !path.startsWith('chapters/') && path !== 'book.md'));
        const sourceDocs = await source.readAll(original.id);
        expect(
          saved.documents.filter((doc) => doc.type === 'chapter').map(({ fields }) => fields),
        ).toEqual(
          sourceDocs.documents.filter((doc) => doc.type === 'chapter').map(({ fields }) => fields),
        );
        if (scenario.sample === 'attachment')
          expect(transcript?.messages.find(({ role }) => role === 'user')?.attachments).toHaveLength(1);
      }
      if (scenario.feature === 1 && scenario.size === 0) {
        expect(current?.plan.mode).toBe('repair');
        const expectedType = scenario.name === 'consistency scoped to clues' ? 'clue' : 'subject';
        const targets = current?.plan.targets ?? [];
        expect(targets.length).toBeGreaterThan(0);
        expect(targets.every(({ type }) => type === expectedType)).toBe(true);
        if (expectedType === 'clue')
          expect(targets.length).toBe(saved.documents.filter((d) => d.type === 'clue').length);
        const targetFiles = new Set(
          targets.map(
            ({ id }) => (expectedType === 'clue' ? 'foreshadowing/' : 'subjects/') + id + '.md',
          ),
        );
        expect(
          (await fingerprints(destination)).filter(
            ([file]) => file !== 'book.md' && !targetFiles.has(file),
          ),
        ).toEqual(baselineCopy.filter(([file]) => file !== 'book.md' && !targetFiles.has(file)));
      }
      console.log(
        title +
          ' verified ' +
          completed.length +
          ' chapters, ' +
          rows.filter((row) => row.status === 'committed').length +
          ' changes, ' +
          rows.filter((row) => row.status === 'pending').length +
          ' pending, ' +
          (stoppedAtThreshold ? 'stopped at the acceptance threshold' : stateOfRun.status),
      );
    } finally {
      if (sessionId && page) await rpc(page, 'session.stop', { id: sessionId }).catch(() => {});
      await app?.close();
      await unlink(isolated).catch(() => {});
      await unlink(localState).catch(() => {});
      expect(await fingerprints(sourceRoot)).toEqual(originalFiles);
    }
  });
