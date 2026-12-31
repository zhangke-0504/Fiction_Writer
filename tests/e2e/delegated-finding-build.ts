import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Manuscript } from '../../shared/contracts.js';
import type { Log } from './diagnostic-files.js';

// The application copy is instrumented at observation points only. No live-build source is changed.
export async function prepareFindingBuild(
  build: string,
  observeFlow = false,
  source = process.cwd(),
  replay = false,
) {
  await mkdir(build, { recursive: true });
  await Promise.all(
    ['dist', 'dist-electron', 'skills', 'package.json'].map((name) =>
      cp(join(source, name), join(build, name), { recursive: true }),
    ),
  );
  const folder = join(build, 'dist-electron', 'electron', 'agent');
  await cp('tests/e2e/delegated-finding-observer.mjs', join(folder, 'delegated-finding-observer.mjs'));
  async function add(
    file: string,
    names: string,
    sites: [string, string][],
    replace?: string,
    observer = 'delegated-finding-observer',
  ) {
    const path = join(folder, file);
    let code = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
    for (const [anchor, insertion] of sites) {
      if (code.split(anchor).length !== 2) throw new Error(`Probe location changed in ${file}`);
      code = code.replace(anchor, () => (anchor === replace ? insertion : `${anchor}\n${insertion}`));
    }
    await writeFile(path, `import { ${names} } from './${observer}.mjs';\n${code}`);
  }
  const writeAnchor =
    "findings.observeCommit(ref, actualRevision, old?.body ?? '', body, op.taskFindings, ctx.diagnostic);";
  const writeHook =
    "findings.observeCommit(ref, actualRevision, old?.body ?? '', body, op.taskFindings, (event, fields) => { if (event === 'task.finding_committed') try { observeCredit(ctx.callId, ref, actualRevision, fields?.taskId, !!fields?.findingId,fields?.creditId); } catch {} ctx.diagnostic?.(event, fields); });";
  const writes: [string, string][] = [[writeAnchor, writeHook]];
  if (observeFlow)
    writes.push([
      'if (actualRevision && report.committed.some((item) => docKey(item) === key)) {',
      'try { observeCommit(ctx.callId, ref, actualRevision, body); } catch {}',
    ]);
  await add(
    'book-write-tools.js',
    observeFlow ? 'observeCredit, observeCommit' : 'observeCredit',
    writes,
    writeAnchor,
  );
  const patchFile = 'book-chapter-tools.js';
  const patchAnchor =
    'findings.observeCommit(doc, committedRevision, doc.body, body, undefined, ctx.diagnostic);';
  if ((await readFile(join(folder, patchFile), 'utf8')).includes(patchAnchor)) {
    const patchHook =
      "findings.observeCommit(doc, committedRevision, doc.body, body, undefined, (event, fields) => { if (event === 'task.finding_committed') try { observeCredit(ctx.callId, doc, committedRevision, fields?.taskId, !!fields?.findingId,fields?.creditId); } catch {} ctx.diagnostic?.(event, fields); });";
    await add(patchFile, 'observeCredit', [[patchAnchor, patchHook]], patchAnchor);
  }
  if (replay) {
    const observer = 'planning-replay-observer';
    await mkdir(join(build, '..', 'replay-private'), { mode: 0o700 });
    await cp('tests/e2e/planning-replay-observer.mjs', join(folder, 'planning-replay-observer.mjs'));
    // Older comparison builds execute tools in loop.js. Keep both observation
    // points distinct and require exactly one match in the selected module.
    const callAnchor = 'const args = params;';
    const executor = (await readFile(join(folder, 'loop.js'), 'utf8')).includes(callAnchor)
      ? 'loop.js'
      : 'tool-executor.js';
    await add(
      executor,
      'replayCall',
      [
        [
          callAnchor,
          "if (tool.name === 'task_report' && call) try { replayCall(args, call.callId); } catch {}",
        ],
      ],
      undefined,
      observer,
    );
    await add(
      'loop.js',
      'replayPage',
      [
        [
          'tool?.onResultDispatched?.(actual, sent);',
          'if (task?.researchFeedback) try { replayPage(actualSpanId, candidate.callId, tool?.name, actual); } catch {}',
        ],
      ],
      undefined,
      observer,
    );
    await add(
      'task-sources.js',
      'replayRange',
      [
        [
          'excerpt: text.slice(start, start + quote.length),',
          'replayRange: replayRange(rows, start, quote.length),',
        ],
      ],
      undefined,
      observer,
    );
    await add(
      'task-planning.js',
      'replayLocate',
      [['added.push(finding);', 'try { replayLocate(finding, source, item); } catch {}']],
      undefined,
      observer,
    );
    await add(
      'run-tasks.js',
      'replayReport',
      [
        [
          'const outcome = planning?.accept(planningArgs ?? {}, state);',
          'try { replayReport(id, outcome, planningArgs); } catch {}',
        ],
      ],
      undefined,
      observer,
    );
    const anchor = 'creditId: randomUUID()';
    await add(
      'task-findings.js',
      'replayCredit',
      [[anchor, 'creditId: replayCredit(findingId, randomUUID())']],
      anchor,
      observer,
    );
  }
  if (!observeFlow) return;
  await add('run-tasks.js', 'observeSummary', [
    [
      'this.findings?.observeSummary(update.taskId, update.report);',
      'try { observeSummary(update.taskId, update.report); } catch {}',
    ],
  ]);
  await add('loop.js', 'observeMain, observeOffer', [
    [
      'taskHandoff?.observe(handoff.updates, eventTrace);',
      'if (taskHandoff) try { observeMain(actualSpanId, handoff?.history ?? history, dispatchedTools, system); } catch {}',
    ],
    [
      'const properties = tool?.schema.properties;',
      "if (parent && call.name === 'book_apply_changes') try { observeOffer(answeredSpanId, callId, args); } catch {}",
    ],
  ]);
}

export type FindingProbeRow = {
  event: 'ready' | 'summary' | 'main' | 'offer' | 'saved' | 'credit';
  time: number;
  taskId?: string;
  spanId?: string;
  callId?: string;
  document?: string;
  revision?: string;
  hasFact?: boolean;
  planningFinding?: boolean;
  creditId?: string;
  hasReadSource?: boolean;
  hasReportedTaskId?: boolean;
  hasAttributionField?: boolean;
  systemExplainsPlacement?: boolean;
  toolExplainsPlacement?: boolean;
  hasSource?: boolean;
  placement?: 'absent' | 'operation' | 'top-level' | 'both';
  joinsDeliveredSource?: boolean;
  quoteIsInProposedBody?: boolean;
};
export const findingFileKey = (type: string, id: string) =>
  createHash('sha256')
    .update(JSON.stringify([type, id]))
    .digest('hex');

export async function readFindingProbe(path: string): Promise<FindingProbeRow[]> {
  const trace = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  return trace
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** Diagnostic revisions are per-boot pseudonyms, not raw document hashes. Use each in its own coordinate space. */
export function finalFindingCredits(
  documents: readonly Pick<Manuscript, 'type' | 'id' | 'revision'>[],
  diagnostics: readonly Log[],
  probe: readonly FindingProbeRow[],
) {
  const final = new Set(
    documents.map(({ type, id, revision }) => findingFileKey(type, id) + '/' + revision),
  );
  const commitKey = ({ bootId, fields }: Log) =>
    JSON.stringify([bootId, fields.runId, fields.callId, fields.documentRef, fields.revision]);
  const commits = new Set(
    diagnostics
      .filter(
        ({ event, fields }) =>
          event === 'workspace.document.committed' &&
          fields.operation === 'write' &&
          fields.callId &&
          fields.documentRef &&
          fields.revision,
      )
      .map(commitKey),
  );
  const recorded = new Set(
    diagnostics
      .filter((row) => row.event === 'task.finding_committed' && commits.has(commitKey(row)))
      .map(({ fields }) =>
        JSON.stringify([fields.callId, fields.taskId, !!fields.findingId, fields.creditId]),
      ),
  );
  return probe.filter(
    (row) =>
      row.event === 'credit' &&
      row.callId &&
      row.taskId &&
      final.has(row.document + '/' + row.revision) &&
      recorded.has(JSON.stringify([row.callId, row.taskId, !!row.planningFinding, row.creditId])),
  );
}

/** Use a per-commit nonce to connect the raw final-file check and the redacted
 * finding chain. A domain hit is an observation, not an independent review. */
export type EvidenceReview = {
  creditId: string;
  publisher: boolean;
  edition: boolean;
  supportsClaim: boolean;
};
export function planningCredits(adopted: readonly FindingProbeRow[], rows: readonly Log[]) {
  const result: {
    taskId: string;
    findingId: string;
    creditId: string;
    qualified: boolean;
    docType: string;
    source: string;
  }[] = [];
  const pending = new Map<string, Log>();
  const delivered = new Map<string, Log>();
  for (const row of rows) {
    const { event, fields: f } = row;
    const key = JSON.stringify([row.bootId, f.runId, f.taskId, f.findingId]);
    if (!f.findingId || !f.taskId || !f.runId) continue;
    if (event === 'task.finding_ready') pending.set(key, row);
    const ready = pending.get(key);
    if (!ready || ready.logSeq >= row.logSeq) continue;
    if (event === 'task.finding_dispatch' && f.spanId && !delivered.has(key)) delivered.set(key, row);
    const sent = delivered.get(key);
    if (event !== 'task.finding_committed' || !f.creditId || !sent || sent.logSeq >= row.logSeq)
      continue;
    if (
      !adopted.some(
        (p) =>
          p.planningFinding &&
          p.creditId === f.creditId &&
          p.taskId === f.taskId &&
          p.callId === f.callId,
      )
    )
      continue;
    result.push({
      taskId: f.taskId,
      findingId: f.findingId,
      creditId: f.creditId,
      qualified:
        ready.fields.qualified === true &&
        ready.fields.sourceKind === 'target' &&
        ready.fields.applicability === 'direct',
      docType: f.docType,
      source: sent.fields.source,
    });
  }
  return result;
}
export function reviewedContributions(
  credits: ReturnType<typeof planningCredits>,
  reviews?: readonly EvidenceReview[],
) {
  const candidates = credits.filter((c) => c.qualified);
  const verified = candidates.filter((c) => {
    const matches = reviews?.filter((r) => r.creditId === c.creditId);
    return (
      matches?.length === 1 &&
      matches[0].publisher === true &&
      matches[0].edition === true &&
      matches[0].supportsClaim === true
    );
  });
  const complete =
    reviews !== undefined &&
    candidates.every((c) => reviews.filter((r) => r.creditId === c.creditId).length === 1);
  return {
    retainedFindings: new Set(credits.map((c) => c.findingId)).size,
    retainedTasks: new Set(credits.map((c) => c.taskId)).size,
    candidateTasks: new Set(candidates.map((c) => c.taskId)).size,
    candidateFindings: new Set(candidates.map((c) => c.findingId)).size,
    verifiedOfficialTasks: complete ? new Set(verified.map((c) => c.taskId)).size : null,
  };
}
