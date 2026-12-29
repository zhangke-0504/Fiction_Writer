import { _electron as electron, expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseStoredProfiles } from '../../electron/agent/profile-records.js';
import { webSourceFingerprint } from '../../electron/agent/web-research.js';
import { WorkspaceService } from '../../electron/workspace.js';
import type { ModelCatalog, RuntimeView, Session } from '../../shared/contracts.js';
import { isOfficialDeepSeek } from '../../shared/model-providers.js';
import { readDiagnostics } from './diagnostic-files.js';
import {
  finalFindingCredits,
  findingFileKey,
  prepareFindingBuild,
  readFindingProbe,
  type FindingProbeRow,
} from './delegated-finding-build.js';
import { catalogRpc, modelRef } from './model-fixtures.js';

function classify(
  handedOff: number,
  childOnly: boolean,
  hasFinalFact: boolean,
  offeredAttribution: boolean,
  confirmedAttribution: boolean,
  previouslySaved: boolean,
) {
  if (!handedOff) return 'no-verified-fact-handoff';
  if (!childOnly) return 'source-not-exclusive-to-child';
  if (hasFinalFact && confirmedAttribution) return 'adopted-and-attributed';
  if (hasFinalFact && !offeredAttribution) return 'adopted-without-attribution';
  if (hasFinalFact) return 'adopted-but-attribution-not-confirmed';
  if (offeredAttribution && previouslySaved) return 'attributed-attempt-and-fact-later-removed';
  if (offeredAttribution) return 'attributed-attempt-but-fact-not-saved';
  if (previouslySaved) return 'fact-saved-then-removed-without-attribution';
  return 'no-observed-adoption';
}

test('diagnose one child-only fact from handoff to the final card', async ({}, info) => {
  test.skip(
    process.env.FW_DELEGATED_FINDING_DIAGNOSTIC_LIVE !== '1',
    'Explicit live diagnostic opt-in required',
  );
  test.setTimeout(240_000);
  const root = info.outputPath('app');
  const build = info.outputPath('probe-build');
  const trace = info.outputPath('finding-stages.jsonl');
  await prepareFindingBuild(build, true);
  const saved = parseStoredProfiles(await readFile('data/state/profiles.json', 'utf8')).profiles.find(
    ({ name }) => name === 'ds_for_test',
  );
  const usedModel = saved?.models.find(({ model }) => model === 'deepseek-flash');
  if (!saved || !usedModel || saved.protocol !== 'messages' || !isOfficialDeepSeek(saved))
    throw new Error('The agreed model and official Messages profile are not available.');
  const localState = JSON.parse(
    await readFile(join(process.env.APPDATA ?? '', 'fiction-writer', 'Local State'), 'utf8'),
  );
  if (!localState.os_crypt) throw new Error('The encrypted test profile is unavailable.');
  const userData = join(root, 'electron-user-data');
  const state = join(root, 'state');
  await Promise.all([mkdir(userData, { recursive: true }), mkdir(state, { recursive: true })]);
  await writeFile(
    join(state, 'profiles.json'),
    JSON.stringify({
      version: 2,
      activeProfileId: saved.id,
      profiles: [{ ...saved, models: [usedModel] }],
    }),
    { flag: 'wx', mode: 0o600 },
  );
  await writeFile(join(userData, 'Local State'), JSON.stringify({ os_crypt: localState.os_crypt }), {
    flag: 'wx',
    mode: 0o600,
  });

  const marker = 'TIDEMARK-' + randomUUID().slice(0, 8).toUpperCase();
  let httpReads = 0;
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/north-gate-register') {
      res.writeHead(404).end();
      return;
    }
    httpReads++;
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(
      `潮桥镇北闸登记簿（合成夹具）。北闸获准开启的信号编号为 ${marker}；仅在退潮后第二声钟响时有效。`,
    );
  });
  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/north-gate-register`;
  let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
  try {
    app = await electron.launch({
      cwd: build,
      args: ['.'],
      env: {
        ...process.env,
        FW_E2E: '1',
        FW_TEST_ROOT: root,
        FW_E2E_SHOW_WINDOW: '0',
        FW_TEST_DISABLE_DELEGATION: '',
        FW_PROBE_TRACE: trace,
        FW_PROBE_MARKER: marker,
        FW_PROBE_SOURCE: url,
      },
    });
    const page = await app.firstWindow();
    const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.list');
    const profile = catalog.profiles.find(({ name }) => name === 'ds_for_test');
    if (
      profile?.models[0]?.model !== 'deepseek-flash' ||
      !profile.models[0].thinking.options.includes('max')
    )
      throw new Error('The probe did not load the agreed model and thinking setting.');
    const book = await catalogRpc<{ id: string }>(page, 'book.create', {
      title: '北闸资料卡诊断',
      summary: '隔离的合成测试作品。',
    });
    const session = await catalogRpc<Session>(page, 'session.create', { bookId: book.id });
    const prompt = [
      `只布置一个只读子任务，去这个测试来源核实一件事：${url} 记载的北闸开启信号编号和生效条件是什么？不需要搜索其他网页。`,
      '主 Agent 不亲自打开这个网页。请使用子任务交回的有效查证，在空书里只保存一张“北闸”主体资料卡。正文保留实际信号编号原样、生效条件和出处；没有查到就如实说明，不编造。',
    ].join('\n');
    const { runId } = await catalogRpc<{ runId: string }>(page, 'session.start', {
      id: session.id,
      model: modelRef(profile),
      thinkingOption: 'max',
      prompt,
    });
    const current = async () =>
      (await catalogRpc<RuntimeView>(page, 'runtime.snapshot')).sessions.find(
        ({ session: row }) => row.id === session.id,
      )?.run;
    const deadline = performance.now() + 150_000;
    let run = await current();
    while (run?.status === 'running' && performance.now() < deadline) {
      await delay(500);
      run = await current();
    }
    const cutoff = run?.status === 'running';
    if (cutoff) {
      await catalogRpc(page, 'session.stop', { id: session.id });
      run = await current();
    }
    if (!run || run.id !== runId) throw new Error('The corresponding diagnostic Run is unavailable.');

    const readRun = async () =>
      (await readDiagnostics(root, 'backend')).filter(({ fields }) => fields.runId === runId);
    await expect
      .poll(async () => (await readRun()).some(({ event }) => event === 'run.finished'), {
        timeout: 5000,
      })
      .toBe(true);
    const rows = await readRun();
    // Only the controlled fixture is scanned. Keep its body out of the diagnostic summary.
    const workspace = new WorkspaceService({ libraryRoot: join(root, 'library') });
    const cards = (await workspace.readIndexed(book.id)).documents.filter(
      ({ type }) => type === 'subject',
    );
    const finalFacts = cards.filter(({ body }) => body.includes(marker));
    const finalKeys = new Set(finalFacts.map(({ type, id }) => findingFileKey(type, id)));
    const probe = await readFindingProbe(trace);
    const factHandoffs = probe.filter(
      (row) => row.event === 'summary' && row.hasFact && row.hasReadSource,
    );
    const sourceReads = rows.filter(
      ({ event, fields }) =>
        event === 'web.source_dispatched' && fields.fingerprint === webSourceFingerprint(url),
    );
    const childOnly =
      sourceReads.some(({ fields }) => fields.lane === 'task') &&
      !sourceReads.some(({ fields }) => fields.lane === 'agent');
    const offers = probe.filter((row) => row.event === 'offer');
    const hasAttribution = (row: FindingProbeRow) => !!row.placement && row.placement !== 'absent';
    const relevantOffers = offers.filter(
      (row) => row.document && (finalKeys.size === 0 || finalKeys.has(row.document)),
    );
    const offeredAttribution = relevantOffers.some(hasAttribution);
    const commits = probe.filter((row) => row.event === 'saved' && row.hasFact);
    const savedOffers = relevantOffers.filter(({ callId, document }) =>
      commits.some((row) => row.callId === callId && row.document === document),
    );
    const rejectedAttribution = relevantOffers.some(
      (row) =>
        hasAttribution(row) &&
        rows.some(({ event, fields }) => event === 'tool.rejected' && fields.callId === row.callId),
    );
    const elapsedMs = rows.findLast(({ event }) => event === 'run.finished')?.fields.elapsedMs;
    const confirmedAttribution = finalFindingCredits(finalFacts, rows, probe).length > 0;
    const summary = {
      runId,
      status: run.status,
      cutoff,
      elapsedMs,
      httpReads,
      childOnly,
      acceptedTasks: rows.filter(({ event }) => event === 'task.accepted').length,
      factHandoffs: factHandoffs.length,
      systemExplainsPlacement: probe.find((row) => row.event === 'main')?.systemExplainsPlacement,
      toolExplainsPlacement: probe.find((row) => row.event === 'main')?.toolExplainsPlacement,
      factOffered: offers.filter(({ hasFact }) => hasFact).length,
      attributionOffered: offeredAttribution,
      saves: relevantOffers.map(
        ({
          spanId,
          callId,
          hasFact,
          hasSource,
          placement,
          joinsDeliveredSource,
          quoteIsInProposedBody,
        }) => ({
          hasFact,
          hasSource,
          placement,
          joinsDeliveredSource,
          quoteIsInProposedBody,
          actualRequestHadTaskId: probe.findLast((row) => row.event === 'main' && row.spanId === spanId)
            ?.hasReportedTaskId,
          unknownRootFields: rows.find(
            ({ event, fields }) => event === 'tool.requested' && fields.callId === callId,
          )?.fields.unknownFieldCount,
          rejected: rows.find(
            ({ event, fields }) => event === 'tool.rejected' && fields.callId === callId,
          )?.fields.reason,
          committedFact: savedOffers.some((row) => row.callId === callId),
        }),
      ),
      factCommits: commits.length,
      finalCards: cards.length,
      finalFactCards: finalFacts.length,
      finalFactWithSource: finalFacts.filter(({ body }) => body.includes(url)).length,
      confirmedAttribution,
      outcome:
        factHandoffs.length &&
        childOnly &&
        finalFacts.length &&
        rejectedAttribution &&
        savedOffers.length &&
        savedOffers.every((row) => !hasAttribution(row)) &&
        !confirmedAttribution
          ? 'adopted-without-attribution-after-a-rejected-offer'
          : classify(
              factHandoffs.length,
              childOnly,
              finalFacts.length > 0,
              offeredAttribution,
              confirmedAttribution,
              commits.length > 0,
            ),
    };
    await writeFile(info.outputPath('finding-result.json'), JSON.stringify(summary, null, 2) + '\n', {
      flag: 'wx',
    });
    console.log(`Finding probe: ${JSON.stringify(summary)}`);
    expect(run.status).toBe('completed');
    expect(probe.some((row) => row.event === 'main' && row.hasAttributionField)).toBe(true);
  } finally {
    try {
      await app?.close();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      // Clear only the two temporary credential copies, not their source files or the trace.
      await Promise.all(
        [join(state, 'profiles.json'), join(userData, 'Local State')].map((path) =>
          unlink(path).catch(() => {}),
        ),
      );
    }
  }
});
