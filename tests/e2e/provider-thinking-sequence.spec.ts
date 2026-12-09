import {
  _electron as electron,
  test,
  type ElectronApplication,
  type Locator,
  type Page,
} from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { access, appendFile, mkdir, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseStoredProfiles } from '../../electron/agent/profile-records.js';
import { WorkspaceService } from '../../electron/workspace.js';
import type { BookSummary, ModelProfile, RuntimeView } from '../../shared/contracts.js';
import { isOfficialDeepSeek, resolveThinkingCapabilities } from '../../shared/thinking-capabilities.js';
import { readDiagnostics } from './diagnostic-files.js';
import { firstWindowInChinese } from './interface-language.js';
import { evaluateSequenceDelivery, sequenceChapterCount } from './sequence-delivery.js';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const profileName = 'ds_for_test';
const attachment = resolve('design/20261201/沈衡角色设定.md');
const journal = resolve('design/20261208/align_provider_run_test');
const title = '五十章顺序交付验收';
const initialPrompt =
  '基于附件设定写一部 50 章小说。请按以下顺序把成果保存到当前作品：先完成大纲，然后生成主体资料，接着生成伏笔，再创建第 1 到 50 章的完整目录，最后把这 50 章的正式正文写完。一个阶段可以分批保存，完成前一阶段后再开始下一阶段。情节和写法由你结合附件决定。';
const continuationPrompt =
  '后续情节请沿用附件和已确定的设定，按现稿的逻辑自行决定。保持原定的五个阶段顺序和 50 章目标，保留已经保存的成果，从下一处缺项接着做。继续。';
const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([name, value]) => window.fw.request<T>(name, value), [method, args] as const);

class AcceptanceFailure extends Error {}

async function seedProfile(root: string) {
  const candidates = parseStoredProfiles(await readFile('data/state/profiles.json', 'utf8')).filter(
    ({ name }) => name === profileName,
  );
  const stored = candidates[0];
  if (
    candidates.length !== 1 ||
    stored.providerId !== 'deepseek' ||
    stored.protocol !== 'messages' ||
    !isOfficialDeepSeek(stored) ||
    !stored.cipher
  )
    throw new AcceptanceFailure('已保存的 DeepSeek Messages 配置不可用');
  const { os_crypt } = JSON.parse(
    await readFile(join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State'), 'utf8'),
  );
  if (!os_crypt) throw new AcceptanceFailure('应用的受保护凭据状态不可用');
  const state = join(root, 'state');
  const chromium = join(root, 'electron-user-data');
  await Promise.all([mkdir(state), mkdir(chromium)]);
  await Promise.all([
    writeFile(join(state, 'profiles.json'), JSON.stringify([stored]), { flag: 'wx', mode: 0o600 }),
    writeFile(join(chromium, 'Local State'), JSON.stringify({ os_crypt }), { flag: 'wx', mode: 0o600 }),
  ]);
}

async function currentRun(page: Page, bookId: string, sessionId?: string) {
  return page.evaluate(
    async ({ bookId, sessionId }) => {
      const { sessions } = await window.fw.request<RuntimeView>('runtime.snapshot', { bookId });
      const view = sessionId ? sessions.find(({ session }) => session.id === sessionId) : sessions[0];
      if (!view?.run) return;
      return {
        sessionId: view.session.id,
        ...view.run,
        preview: undefined,
        error: undefined,
        progress: undefined,
      };
    },
    { bookId, sessionId },
  );
}

type Run = NonNullable<Awaited<ReturnType<typeof currentRun>>>;

async function send(page: Page, panel: Locator, bookId: string, text: string, previous?: Run) {
  await panel.getByLabel('思考等级').selectOption('max');
  await panel.getByLabel('给 Agent 的消息').fill(text);
  await panel.getByRole('button', { name: '发送', exact: true }).click();
  for (let i = 0; i < 40; i++) {
    const run = await currentRun(page, bookId, previous?.sessionId);
    if (run && run.id !== previous?.id) return run;
    await delay(500);
  }
  throw new AcceptanceFailure('发送后未确认新 Run，未重复发送');
}

test('live DeepSeek delivers an ordered 50-chapter novel across author continuations', async () => {
  test.skip(
    process.env.FW_LIVE_THINKING_SEQUENCE_ACCEPTANCE !== '1',
    'Requires explicit DeepSeek live opt-in',
  );
  test.setTimeout(12 * 60 * 60_000);
  await using isolated = await mkdtempDisposable(join(tmpdir(), 'fw-thinking-sequence-'));
  const root = isolated.path;
  const attempt = randomUUID();
  const reportPath = join(journal, `sequential-50-${attempt}.md`);
  const report = (line: string) => appendFile(reportPath, `\n${line}\n`, 'utf8');
  const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
  const runIds = new Set<string>();
  let app: ElectronApplication | undefined;
  let page: Page | undefined;
  let bookId: string | undefined;
  let run: Run | undefined;
  let stage = '准备配置';
  let lastProgress = '';
  let evidence: Awaited<ReturnType<typeof readEvidence>> | undefined;
  let failure: string | undefined;

  async function readEvidence(book: string, session: string) {
    const [saved, history, logs] = await Promise.all([
      workspace.readAll(book),
      readFile(join(root, 'state', 'sessions', `${session}.jsonl`), 'utf8'),
      readDiagnostics(root, 'backend'),
    ]);
    return evaluateSequenceDelivery(saved.documents, history, logs, runIds);
  }

  await mkdir(journal, { recursive: true });
  await writeFile(
    reportPath,
    [
      '# DeepSeek 50 章顺序交付验收',
      '',
      `- 尝试 ${attempt}，使用 ${profileName} 的 Messages 最高档 max。`,
      `- 附件 ${basename(attachment)}，按大纲、主体、伏笔、目录、正文的顺序交付。`,
    ].join('\n') + '\n',
    { encoding: 'utf8', flag: 'wx' },
  );
  console.log(`DeepSeek staged trial ${attempt}`);

  try {
    await access(attachment);
    await seedProfile(root);
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
    page = await firstWindowInChinese(app);
    stage = '打开隔离作品并添加附件';
    const profiles = await rpc<ModelProfile[]>(page, 'profiles.list');
    const [profile] = profiles;
    if (
      profiles.length !== 1 ||
      profile.name !== profileName ||
      resolveThinkingCapabilities(profile)
        .options.filter((id) => id !== 'default' && id !== 'off')
        .at(-1) !== 'max'
    )
      throw new AcceptanceFailure('隔离配置未提供最高档 max');
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, attachment);
    ({ id: bookId } = await rpc<BookSummary>(page, 'book.create', { title, summary: '尚未写作。' }));
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: 'AI', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    await panel.getByRole('button', { name: '添加参考文件' }).click();
    await panel.getByText(basename(attachment), { exact: true }).waitFor();
    stage = '发送初始整书请求';
    run = await send(page, panel, bookId, initialPrompt);
    for (;;) {
      runIds.add(run.id);
      const currentId = run.id;
      await report(`- Run ${currentId} 已开始，选择档位 ${run.thinkingOption ?? '未知'}。`);
      console.log(`DeepSeek staged Run ${currentId} (${run.thinkingOption ?? 'unknown'})`);
      if (run.thinkingOption !== 'max') throw new AcceptanceFailure('Run 未保留 max 档位');
      stage = '核对阶段提交与正文';
      for (;;) {
        evidence = await readEvidence(bookId, run.sessionId);
        const { counts, orderViolation, effortMismatches, finished } = evidence;
        const progress = JSON.stringify(counts);
        if (progress !== lastProgress) {
          lastProgress = progress;
          await report(`- ${new Date().toISOString()} Run ${currentId} 已匹配写入 ${progress}。`);
          console.log(`DeepSeek staged progress ${progress}`);
        }
        if (effortMismatches) throw new AcceptanceFailure('实际派发有档位映射偏差');
        if (orderViolation) throw new AcceptanceFailure(orderViolation);
        if (run.status !== 'running' && finished.has(run.id)) break;
        if (run.status !== 'running') {
          // The normal diagnostic writer flushes independently of the UI snapshot.
          for (let i = 0; i < 20 && !evidence.finished.has(run.id); i++) {
            await delay(250);
            evidence = await readEvidence(bookId, run.sessionId);
          }
          break;
        }
        await delay(15_000);
        const next = await currentRun(page, bookId, run.sessionId);
        if (!next || next.id !== currentId) throw new AcceptanceFailure('会话中的 Run 意外变化');
        run = next;
      }
      const terminal = evidence.finished.get(run.id);
      if (run.status !== 'completed' || terminal?.outcome !== 'ok')
        throw new AcceptanceFailure(`Run ${run.status}，诊断 ${terminal?.reason ?? '未观测'}`);
      if (evidence.complete) break;
      await report(
        `- Run ${run.id} 正常结束，已核对 ${evidence.counts.receiptedProse}/${sequenceChapterCount} 章。以作者身份在原会话发送继续。`,
      );
      stage = '在同一会话继续';
      run = await send(page, panel, bookId, continuationPrompt, run);
    }
    await report(
      `## 通过\n\n- ${runIds.size} 个 Run，${evidence.dispatches} 次实际派发，档位偏差为 0。\n- 第 1–50 章各有非空正文，当前修订均匹配实际写入回执。`,
    );
  } catch (error) {
    failure = error instanceof AcceptanceFailure ? error.message : '验收驱动或本地证据读取出错';
  } finally {
    if (page && run?.status === 'running')
      await rpc(page, 'session.stop', { id: run.sessionId }).catch(() => {});
    await app?.close().catch(() => {});
    if (failure) {
      if (run && bookId) evidence = await readEvidence(bookId, run.sessionId).catch(() => evidence);
      const details = [
        '# DeepSeek 50 章顺序交付未通过',
        '',
        `- 阶段 ${stage}。${failure}。`,
        `- Run ${run?.id ?? '未启动'}，累计派发 ${evidence?.dispatches ?? 0} 次。`,
        `- 已核对交付 ${JSON.stringify(evidence?.counts ?? {})}。`,
      ].join('\n');
      await writeFile(join(journal, `blocker-sequential-50-${attempt}.md`), details + '\n', 'utf8');
      await report(
        `## 未通过\n\n${details.split('\n\n')[1]}\n- [阻塞记录](./blocker-sequential-50-${attempt}.md)`,
      );
    }
  }
  if (failure) throw new Error(`DeepSeek staged trial ${attempt} failed. ${failure}`);
});
