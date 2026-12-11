import { modelFixtureRpc, readSingleModelProfiles } from './model-fixtures';
import { _electron as electron, test, type ElectronApplication, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { access, appendFile, mkdir, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readReceipt } from '../../electron/agent/tool-receipts.js';
import { WorkspaceService } from '../../electron/workspace.js';
import type { BookSummary, ModelProfile, RuntimeView } from '../../shared/contracts.js';
import { isOfficialDeepSeek, resolveThinkingCapabilities } from '../../shared/thinking-capabilities.js';
import { harnessZh } from '../../src/i18n/harness';
import { composerThinkingGroup, selectComposerThinking } from './composer-controls';
import { readDiagnostics, type Log } from './diagnostic-files.js';
import { firstWindowInChinese } from './interface-language.js';

// Never save browser traces or screenshots of the live manuscript or its attachment.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const profileName = 'ds_for_test';
const journal = resolve('design/20261208/align_provider_run_test');
const prompt = '基于此文件生成章节数为100章的一整本书。';
const title = '百章思考档位验收';
const rpc = <T>(page: Page, method: string, args?: unknown) => modelFixtureRpc<T>(page, method, args);

function runEvidence(page: Page, bookId: string) {
  return page.evaluate(async (id) => {
    const view = await window.fw.request<RuntimeView>('runtime.snapshot', { bookId: id });
    const session = view.sessions[0];
    const run = session?.run;
    return (
      run && {
        sessionId: session.session.id,
        runId: run.id,
        status: run.status,
        taskOutcome: run.taskOutcome,
        feedback: run.errorFeedback?.id,
        thinkingOption: run.thinkingOption,
      }
    );
  }, bookId);
}

function isActivelyDispatched(row: Log) {
  return row.event === 'model.budget_dispatched';
}

function chapterCommitRefs(rows: Log[]) {
  return new Set(
    rows
      .filter(
        ({ event, fields }) =>
          event === 'workspace.document.committed' &&
          fields.docType === 'chapter' &&
          fields.operation === 'write' &&
          fields.documentRef &&
          fields.revision,
      )
      .map(({ fields }) => fields.documentRef),
  );
}

function summarizePaths(rows: Log[]) {
  const dispatches = rows.filter(isActivelyDispatched);
  const finishes = new Map(
    rows.filter(({ event }) => event === 'model.finished').map((row) => [row.fields.spanId, row]),
  );
  const spansFor = (matches: (row: Log) => boolean) =>
    new Set(rows.filter(matches).map(({ fields }) => fields.spanId));
  const readbacks = spansFor(({ event }) => event === 'chapter.readback.started');
  const readbackResults = rows.filter(({ event }) => event === 'chapter.readback.finished');
  const recoveries = spansFor(
    ({ event, fields }) =>
      event === 'model.arguments_retry' ||
      ([
        'model.output_limit_recovery',
        'model.main_timeout_recovery',
        'chapter.timeout_recovery',
      ].includes(event) &&
        fields.recovery === 'dispatched'),
  );
  const reconnects = spansFor(
    ({ event, fields }) => event === 'model.connection_retry' && fields.recovery === 'dispatched',
  );
  const handoffs = spansFor(({ event }) => event === 'tool.result_sent');
  const origin = ({ fields }: Log) => fields.connectionOriginSpanId ?? fields.spanId;
  const lines = [
    ['主请求', dispatches.filter(({ fields }) => fields.lane === 'agent')],
    ['正文直写', dispatches.filter(({ fields }) => fields.requestForm === 'direct-prose')],
    ['直接工具结果', dispatches.filter(({ fields }) => fields.requestForm === 'direct-tool-result')],
    ['工具结果续接', dispatches.filter(({ fields }) => handoffs.has(fields.spanId))],
    ['章节原文读回', dispatches.filter((row) => readbacks.has(origin(row)))],
    [
      '分段节拍规划',
      dispatches.filter(
        ({ fields }) => fields.purpose === 'readback' && fields.requestForm === 'direct-tool-result',
      ),
    ],
    [
      '控制／范围核验',
      dispatches.filter(({ fields }) =>
        ['scope-verification', 'control-recovery', 'scoped-recovery'].includes(fields.purpose),
      ),
    ],
    ['同轮恢复', dispatches.filter(({ fields }) => recoveries.has(fields.spanId))],
    ['连接重试', dispatches.filter(({ fields }) => reconnects.has(fields.spanId))],
  ] as const;
  return lines.map(([label, draws]) => {
    if (!draws.length) return `- ${label}：未观测`;
    const last = draws.at(-1)!;
    const ok = draws.filter(({ fields }) => finishes.get(fields.spanId)?.fields.outcome === 'ok');
    const levels = [
      ...new Set(draws.map(({ fields }) => fields.dispatchedThinkingOption ?? 'unknown')),
    ].join('、');
    const matchedReadbacks =
      label === '章节原文读回'
        ? readbackResults.filter(({ fields }) => draws.some((row) => origin(row) === fields.spanId))
        : [];
    const detail = matchedReadbacks.length
      ? `；业务读回 ${matchedReadbacks.filter(({ fields }) => fields.outcome === 'ok').length}/${matchedReadbacks.length} 完成`
      : '';
    const latestOk = ok.at(-1)?.fields.spanId;
    return `- ${label}：派发 ${draws.length}、模型完成 ${ok.length}、档位 ${levels}${detail}；最近 span \`${last.fields.spanId}\`${latestOk ? `，最近成功 span \`${latestOk}\`` : ''}`;
  });
}

async function observeDelivery(root: string, bookId: string, sessionId: string, runId: string) {
  const saved = await new WorkspaceService({ libraryRoot: join(root, 'library') }).readAll(bookId);
  const chapters = saved.documents.filter(({ type }) => type === 'chapter');
  const byOrder = chapters.map(({ fields }) => fields.order).sort((a, b) => (a ?? 0) - (b ?? 0));
  const history = await readFile(join(root, 'state', 'sessions', `${sessionId}.jsonl`), 'utf8');
  const revisions = new Set<string>();
  for (const line of history.split('\n')) {
    if (!line) continue;
    // The caller reads after stopping or terminal status. A torn trailing line is not a receipt.
    let entry: { toolReceipt?: unknown };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const receipt = readReceipt(entry.toolReceipt);
    if (receipt?.runId === runId)
      for (const row of receipt.commits)
        if (row.type === 'chapter' && row.operation === 'write' && row.revision)
          revisions.add(`${row.id}/${row.revision}`);
  }
  return {
    chapterCount: chapters.length,
    nonempty: chapters.filter(({ body }) => !!body.trim()).length,
    receipted: chapters.filter(
      ({ id, body, revision }) => body.trim() && revisions.has(`${id}/${revision}`),
    ).length,
    ordered: byOrder.length === 100 && byOrder.every((order, i) => order === i + 1),
    distinct: new Set(chapters.map(({ id }) => id)).size,
  };
}

type AcceptanceOutcome = 'passed' | 'partial' | 'failed';

const acceptanceLabels = {
  passed: '通过',
  partial: '阶段性结束，整书未完成',
  failed: '未通过',
} satisfies Record<AcceptanceOutcome, string>;

async function recordAttempt(
  attempt: string,
  stage: string,
  result: Awaited<ReturnType<typeof runEvidence>>,
  delivery: Awaited<ReturnType<typeof observeDelivery>> | undefined,
  rows: Log[],
  outcome: AcceptanceOutcome,
) {
  await mkdir(journal, { recursive: true });
  const ended = rows.findLast(({ event }) => event === 'run.finished' || event === 'run.rejected');
  const dispatches = rows.filter(isActivelyDispatched);
  const failures = rows.filter(
    ({ event, fields }) => event === 'model.finished' && fields.outcome !== 'ok',
  );
  const commitCount = chapterCommitRefs(rows).size;
  const summary = [
    `## ${new Date().toISOString()} — ${acceptanceLabels[outcome]}`,
    '',
    `- 尝试：\`${attempt}\`；阶段：${stage}；Run：\`${result?.runId ?? '未启动'}\``,
    `- 终态：${result?.status ?? '未知'}；交付：${result?.taskOutcome ?? '未知'}；诊断分类：${ended?.fields.reason ?? '未观测'}；反馈：${result?.feedback ?? '无'}`,
    `- 章节目录：${delivery?.chapterCount ?? 0}；非空正文：${delivery?.nonempty ?? 0}；最终修订与实际回执均匹配的正文：${delivery?.receipted ?? 0}`,
    `- 独立日志证据：${commitCount} 个已记录的受管章提交；${dispatches.length} 次派发，${failures.length} 个非成功模型终态。`,
    ...summarizePaths(rows),
  ];
  if (outcome === 'failed') {
    const last = failures.slice(-4);
    const budgetBySpan = new Map(dispatches.map((row) => [row.fields.spanId, row.fields]));
    const toolOutcomes = rows.filter(({ event }) => event === 'tool.finished').slice(-12);
    const loaded = rows.filter(
      ({ event, fields }) => event === 'skill.applied' && fields.skill === 'generate-novel',
    );
    const basename = `blocker-${Date.now()}-${attempt.slice(0, 8)}.md`;
    const details = [
      '# DeepSeek 最高档位验收阻塞',
      '',
      ...summary,
      '',
      '### 复现',
      '',
      '使用已保存的 DeepSeek 配置，在隔离空白书中通过 Harness 正常添加指定参考文件、选择最高支持档位并发送一次百章请求。',
      '',
      '### 现有证据',
      '',
      ...last.map(({ fields }) => {
        const dispatch = budgetBySpan.get(fields.spanId);
        return `- span \`${fields.spanId}\`：${fields.reason ?? fields.outcome}；停止来源 ${fields.stopSource ?? '未观测'}；时限阶段 ${fields.timeoutPhase ?? '未观测'}；HTTP ${fields.httpStatus ?? '未观测'}；输出上限 ${dispatch?.maxTokens ?? '未观测'}；推理/正文/参数增量 ${fields.reasoningDeltas ?? '?'}/${fields.textDeltas ?? '?'}/${fields.argumentDeltas ?? '?'}`;
      }),
      ...toolOutcomes.map(
        ({ fields }) =>
          `- 工具 ${fields.tool}：${fields.outcome} / ${fields.reason ?? '-'}；call \`${fields.callId ?? '未观测'}\``,
      ),
      ...loaded.map(
        ({ fields }) =>
          `- generate-novel 已派发，指纹 \`${fields.fingerprint}\`；span \`${fields.spanId}\``,
      ),
      '',
      '### 根因与修复尝试',
      '',
      '待结合实际派发、读回或恢复路径和工具回执定位；尚未归因。后续追加每次尝试的改动、验证结果及剩余影响。保留作者档位，不通过新增 Harness 限制绕过。',
      '',
    ];
    await writeFile(join(journal, basename), details.join('\n'), { encoding: 'utf8', flag: 'wx' });
    summary.push(`- 阻塞：[${basename}](./${basename})`);
  }
  if (outcome === 'partial')
    summary.push(
      '- 本次单 Run 探针未验收整书。若模型提出情节问题，可由作者在同一会话补充后续写；此摘要不判定模型是否在等待作者。',
    );
  await appendFile(join(journal, 'summary.md'), `\n${summary.join('\n')}\n`, 'utf8');
  console.log(
    `DeepSeek acceptance: ${outcome} (${stage}); chapters with receipts ${delivery?.receipted ?? 0}/100; dispatches ${dispatches.length}; Run ${result?.runId ?? 'not started'}`,
  );
}

test('live DeepSeek maximum effort delivers 100 chapters through the Harness composer', async () => {
  test.skip(process.env.FW_LIVE_THINKING_ACCEPTANCE !== '1', 'Requires explicit DeepSeek live opt-in');
  test.setTimeout(12 * 60 * 60_000);
  await using isolated = await mkdtempDisposable(join(tmpdir(), 'fw-thinking-live-'));
  const root = isolated.path;
  const attempt = randomUUID();
  let stage = '准备配置';
  let app: ElectronApplication | undefined;
  let page: Page | undefined;
  let result: Awaited<ReturnType<typeof runEvidence>>;
  let bookId: string | undefined;
  let selected: string | undefined;
  let outcome: AcceptanceOutcome = 'failed';
  let delivery: Awaited<ReturnType<typeof observeDelivery>> | undefined;
  let rows: Log[] = [];
  const evidence = async () => {
    const observed = await readDiagnostics(root, 'backend');
    return observed.filter(({ event, fields }) =>
      result ? fields.runId === result.runId : event === 'run.rejected',
    );
  };
  try {
    const file = resolve('design/20261201/沈衡角色设定.md');
    await access(file);
    const candidates = readSingleModelProfiles(
      await readFile('data/state/profiles.json', 'utf8'),
    ).filter(({ name }) => name === profileName);
    const stored = candidates[0];
    if (
      candidates.length !== 1 ||
      stored.providerId !== 'deepseek' ||
      stored.protocol !== 'messages' ||
      !isOfficialDeepSeek(stored) ||
      !stored.cipher
    )
      throw new Error('The saved official DeepSeek Messages profile is not available.');
    const { os_crypt } = JSON.parse(
      await readFile(join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State'), 'utf8'),
    );
    if (!os_crypt) throw new Error('Protected credential metadata is not available.');
    const state = join(root, 'state');
    const chromium = join(root, 'electron-user-data');
    await Promise.all([mkdir(state), mkdir(chromium)]);
    await writeFile(join(state, 'profiles.json'), JSON.stringify([stored]), { flag: 'wx', mode: 0o600 });
    await writeFile(join(chromium, 'Local State'), JSON.stringify({ os_crypt }), {
      flag: 'wx',
      mode: 0o600,
    });
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
    });
    page = await firstWindowInChinese(app);
    stage = '确认选择器和附件';
    const profiles = await rpc<ModelProfile[]>(page, 'profiles.list');
    const profile = profiles[0];
    if (profiles.length !== 1 || profile.name !== profileName)
      throw new Error('The isolated profile did not load.');
    const capability = resolveThinkingCapabilities(profile);
    selected = capability.options.filter((id) => id !== 'default' && id !== 'off').at(-1);
    if (!selected) throw new Error('No supported reasoning option is available.');
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, file);
    ({ id: bookId } = await rpc<BookSummary>(page, 'book.create', { title, summary: '尚未写作。' }));
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: 'AI', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'AI 面板' });
    const group = await composerThinkingGroup(panel);
    const selector = group.getByRole('radio');
    const checked = group.getByRole('radio', { checked: true });
    const choices = await selector.evaluateAll((options) =>
      options.map((item) => (item as HTMLInputElement).value),
    );
    if (
      choices.join(',') !== capability.options.join(',') ||
      (await checked.count()) !== 1 ||
      (await checked.inputValue()) !== capability.defaultOption
    )
      throw new Error('The selection does not match the resolved capabilities.');
    await selectComposerThinking(panel, harnessZh.thinkingOptions[selected]);
    await panel.getByRole('button', { name: '添加参考文件' }).click();
    await panel.getByText('沈衡角色设定.md', { exact: true }).waitFor();
    await panel.getByLabel('给 Agent 的消息').fill(prompt);
    stage = '启动 Run';
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    const start = Date.now();
    do {
      result = await runEvidence(page, bookId);
      if (result) break;
      await delay(350);
    } while (Date.now() - start < 20_000);
    if (!result || result.thinkingOption !== selected)
      throw new Error('The Run did not start with the selected option.');
    console.log(`DeepSeek acceptance started: Run ${result.runId}; effort ${selected}`);
    stage = '整书运行';
    let last = -1;
    while (result.status === 'running') {
      await delay(5_000);
      result = (await runEvidence(page, bookId)) ?? result;
      const current = await evidence();
      const commits = chapterCommitRefs(current).size;
      if (commits !== last) {
        last = commits;
        console.log(
          `DeepSeek acceptance progress: ${commits} chapter records written (may include placeholders)`,
        );
      }
    }
    stage = '核对终态、正文和派发';
    rows = await evidence();
    for (let i = 0; i < 20 && !rows.some(({ event }) => event === 'run.finished'); i++) {
      await delay(250);
      rows = await evidence();
    }
    delivery = await observeDelivery(root, bookId, result.sessionId, result.runId);
    const dispatches = rows.filter(isActivelyDispatched);
    const normalFinish =
      result.status === 'completed' &&
      rows.some(({ event, fields }) => event === 'run.finished' && fields.outcome === 'ok');
    const selectedThroughout =
      dispatches.length > 0 &&
      dispatches.every(
        ({ fields }) =>
          fields.thinkingOption === selected &&
          fields.dispatchedThinkingOption === selected &&
          fields.thinkingMapping === 'mapped',
      );
    if (normalFinish && selectedThroughout) {
      if (
        delivery.ordered &&
        delivery.distinct === 100 &&
        delivery.receipted === 100 &&
        chapterCommitRefs(rows).size === 100
      )
        outcome = 'passed';
      else if (
        delivery.chapterCount <= 100 &&
        delivery.nonempty < 100 &&
        delivery.nonempty === delivery.receipted
      )
        outcome = 'partial';
    }
  } catch {
    // Do not print Playwright/RPC failure payloads that might contain private text or configuration.
  } finally {
    if (result?.status === 'running' && page && bookId) {
      await rpc(page, 'session.stop', { id: result.sessionId }).catch(() => {});
      result = (await runEvidence(page, bookId).catch(() => result)) ?? result;
    }
    await app?.close().catch(() => {});
    rows = await evidence().catch(() => rows);
    if (!delivery && result && bookId)
      delivery = await observeDelivery(root, bookId, result.sessionId, result.runId).catch(
        () => undefined,
      );
    await recordAttempt(attempt, stage, result, delivery, rows, outcome);
  }
  if (outcome === 'failed')
    throw new Error('DeepSeek live acceptance failed; see the local blocker journal.');
  test.skip(
    outcome === 'partial',
    'Single Run completed with partial delivery; whole book not verified.',
  );
});
