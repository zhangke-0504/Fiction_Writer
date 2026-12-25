import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readDiagnostics, type Log } from './diagnostic-files.js';

type Page = {
  kind: 'page';
  spanId: string;
  callId: string;
  sourceId: string;
  fingerprint: string;
  host: string;
  path: string;
  sourceKind: string;
  paragraphs: { paragraph: number; text: string }[];
};
type Locator =
  | { kind: 'paragraph'; paragraph: number }
  | {
      kind: 'snapshot' | 'url';
      fromParagraph: number;
      startOffset: number;
      toParagraph: number;
      endOffset: number;
    };
type Finding = {
  locator?: Locator;
  key: string;
  sourceId: string;
  point: string;
  claim: string;
  excerpt: string;
  version: string;
  qualified: boolean;
};
type Observation =
  | Page
  | { kind: 'report'; taskId: string; callId?: string; findings: Finding[] }
  | { kind: 'credit'; creditId: string; key: string };
export type ReplayPage = Page & { page: number; turn: number; atMs: number; sequence: number };
export type ReplayFact = Finding & {
  index: number;
  turn: number;
  reportedMs: number;
  retained: boolean;
};
export type ReplayTask = {
  pages: ReplayPage[];
  facts: ReplayFact[];
  turns: { turn: number; atMs: number; canReport: boolean }[];
  calls: { turn: number; tool: string; failed: boolean }[];
  complete: boolean;
};

// Only a dispatched text event from the same Run, task, model request and tool
// can admit a snapshot. Report ordering is checked before using it as a clock.
export function reconstruct(rows: Log[], samples: Observation[], retainedIds: ReadonlySet<string>) {
  const accepted = rows.filter((r) => r.event === 'task.accepted' && r.fields.planningResearch);
  const credited = new Set(
    samples.flatMap((s) => (s.kind === 'credit' && retainedIds.has(s.creditId) ? [s.key] : [])),
  );
  return accepted.map((start): ReplayTask => {
    const job = rows
      .filter(
        (r) =>
          r.bootId === start.bootId &&
          r.fields.runId === start.fields.runId &&
          r.fields.taskId === start.fields.taskId &&
          r.logSeq >= start.logSeq,
      )
      .sort((a, b) => a.logSeq - b.logSeq);
    const by = (event: string) => job.filter((r) => r.event === event);
    const time = (row: Log) => Date.parse((row as Log & { time: string }).time);
    const since = (row: Log) => time(row) - time(start);
    const spans = by('model.budget_dispatched').filter((r) => r.fields.lane === 'task');
    const turns = spans.map((r) => ({
      turn: r.fields.turn as number,
      atMs: since(r),
      canReport: String(r.fields.toolNames).split(',').includes('task_report'),
    }));
    const pages: ReplayPage[] = [];
    const reads = by('web.source_dispatched');
    for (const r of reads) {
      const hits = samples.filter(
        (s): s is Page =>
          s.kind === 'page' &&
          s.callId === r.fields.callId &&
          s.spanId === r.fields.spanId &&
          s.fingerprint === r.fields.fingerprint,
      );
      const request = spans.find((e) => e.fields.spanId === r.fields.spanId);
      if (hits.length !== 1 || !request || hits[0].paragraphs.length === 0) continue;
      pages.push({
        ...hits[0],
        page: pages.length + 1,
        turn: request.fields.turn,
        atMs: since(request),
        sequence: r.logSeq,
      });
    }
    const reports = by('task.research_report');
    const submitted = samples.filter(
      (s): s is Extract<Observation, { kind: 'report' }> =>
        s.kind === 'report' && s.taskId === start.fields.taskId,
    );
    const facts: ReplayFact[] = [];
    let consistent = reports.length === submitted.length;
    for (const [i, r] of reports.entries()) {
      const sample = submitted[i];
      const items = sample?.findings;
      const actual = by('task.finding_ready').filter(
        (f) => f.fields.callId === r.fields.callId && f.fields.spanId === r.fields.spanId,
      );
      if (
        !items ||
        (sample.callId !== undefined && sample.callId !== r.fields.callId) ||
        items.length !== r.fields.newFindingCount ||
        actual.length !== items.length ||
        items.some((f, k) => !f.sourceId || f.qualified !== actual[k].fields.qualified)
      ) {
        consistent = false;
        continue;
      }
      for (const f of items)
        facts.push({
          ...f,
          index: facts.length + 1,
          turn: r.fields.turn,
          reportedMs: since(r),
          retained: credited.has(f.key),
        });
    }
    const finished = by('tool.finished');
    const calls = by('tool.started')
      .filter((r) => ['web_fetch', 'web_search', 'read_task_source'].includes(r.fields.tool))
      .map((r) => ({
        turn: r.fields.turn as number,
        tool: String(r.fields.tool),
        failed: finished.some(
          (e) => e.fields.callId === r.fields.callId && e.fields.outcome === 'failed',
        ),
      }));
    return {
      pages,
      facts,
      turns,
      calls,
      complete:
        consistent &&
        new Set(facts.map((f) => f.key)).size === facts.length &&
        reports.every((r) =>
          spans.some(
            (s) =>
              s.fields.spanId === r.fields.spanId &&
              s.fields.turn === r.fields.turn &&
              s.logSeq < r.logSeq,
          ),
        ) &&
        pages.length === reads.length &&
        by('task.finished')[0]?.fields.findingCount === facts.length &&
        turns.every((t) => Number.isFinite(t.atMs) && t.turn > 0),
    };
  });
}

/** Future sources, other tasks, unpublished findings and later versions are not
 * inputs to a prefix review. Only join adjacent, actually seen fragments. */
export function prefix(task: ReplayTask, cutoff: number) {
  return task.pages.filter((p) => p.turn <= cutoff);
}
// A historical substring match is only a candidate, not a recorded locator.
export function inspectExcerpt(task: ReplayTask, fact: ReplayFact, cutoff = fact.turn) {
  const seen = new Map<number, string>();
  const { excerpt, locator } = fact;
  let firstSubstringTurn: number | null = null;
  let page: ReplayPage | undefined;
  let ambiguous = false;
  for (const current of prefix(task, Math.min(cutoff, fact.turn))) {
    if (current.sourceId !== fact.sourceId || !excerpt.trim()) continue;
    for (const { paragraph, text } of current.paragraphs) seen.set(paragraph, text);
    const ranges: string[] = [];
    let prev = -1;
    for (const [n, text] of [...seen].sort(([a], [b]) => a - b)) {
      if (prev + 1 !== n) ranges.push('');
      ranges[ranges.length - 1] += text;
      prev = n;
    }
    const hits = ranges.filter((text) => text.includes(excerpt));
    if (!hits.length) continue;
    firstSubstringTurn ??= current.turn;
    if (!locator) {
      ambiguous = hits.length > 1 || hits[0].indexOf(excerpt) !== hits[0].lastIndexOf(excerpt);
      page ??= current;
      continue;
    }
    if (locator.kind === 'paragraph') {
      if (seen.get(locator.paragraph)?.trim() !== excerpt) continue;
    } else {
      const { fromParagraph: from, toParagraph: to, startOffset, endOffset } = locator;
      const first = seen.get(from),
        last = seen.get(to);
      if (
        !first ||
        !last ||
        to < from ||
        to - from >= seen.size ||
        !Number.isSafeInteger(startOffset) ||
        startOffset < 0 ||
        startOffset >= first.length ||
        !Number.isSafeInteger(endOffset) ||
        endOffset < 1 ||
        endOffset > last.length
      )
        continue;
      const fragments = Array.from({ length: to - from + 1 }, (_, i) => seen.get(from + i));
      if (fragments.includes(undefined)) continue;
      const text = fragments.join('');
      if (text.slice(startOffset, text.length - last.length + endOffset) !== excerpt) continue;
    }
    page = current;
    break;
  }
  const location = ambiguous ? 'ambiguous' : !page ? 'unknown' : locator ? 'observed' : 'candidate';
  return { page: ambiguous ? undefined : page, firstSubstringTurn, location };
}

export function locateExcerpt(task: ReplayTask, fact: ReplayFact, cutoff = fact.turn) {
  return inspectExcerpt(task, fact, cutoff).page;
}

export async function readReplay(root: string) {
  const { runId } = JSON.parse(await readFile(join(root, 'run.json'), 'utf8'));
  const result = JSON.parse(await readFile(join(root, 'result.json'), 'utf8'));
  if (result.runId !== runId) throw new Error('Different Runs');
  const rows = (await readDiagnostics(root, 'backend')).filter((r) => r.fields.runId === runId);
  const samples = await readFile(join(root, 'replay-private', 'observations.ndjson'), 'utf8').catch(
    (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return '';
      throw e;
    },
  );
  const credits: { creditId: string }[] = result.output.planningCredits ?? [];
  return reconstruct(
    rows,
    samples
      .split('\n')
      .filter(Boolean)
      .map((s) => JSON.parse(s)),
    new Set(credits.map((c) => c.creditId)),
  );
}

// A reviewer provides the first direct support for the narrow claim, or a
// partial / contrary / corroborating passage. Never infer sufficiency from URLs.
export type EvidenceNote = {
  fact: number;
  page: number;
  paragraph: number;
  role: 'direct' | 'condition' | 'partial' | 'corroboration' | 'contradiction' | 'unrelated';
};
export function replaySummary(task: ReplayTask, notes: readonly EvidenceNote[] = []) {
  const facts = task.facts.map((f) => {
    const submitted = task.turns.find((r) => r.turn === f.turn);
    const { page: located, firstSubstringTurn, location } = inspectExcerpt(task, f);
    const checked = notes
      .filter((n) => n.fact === f.index)
      .map((n) => {
        const page = prefix(task, f.turn).find((p) => p.page === n.page);
        if (!page || !page.paragraphs.some((p) => p.paragraph === n.paragraph))
          throw new Error('Review points outside the visible prefix');
        return { role: n.role, page };
      })
      .sort((a, b) => a.page.sequence - b.page.sequence);
    const direct = checked.find((n) => n.role === 'direct');
    const conditions = checked.filter((n) => n.role === 'condition');
    const supports = direct ? [direct, ...conditions] : [];
    const last = supports.sort((a, b) => a.page.sequence - b.page.sequence).at(-1);
    const contrary = checked.some((n) => n.role === 'contradiction');
    const enough =
      task.complete &&
      located &&
      f.qualified &&
      !contrary &&
      supports.every((n) => n.page.sourceKind === 'target')
        ? last?.page
        : undefined;
    const at = enough?.turn;
    const between = task.calls.filter((c) => at !== undefined && c.turn >= at && c.turn < f.turn);
    const independent = new Set(
      checked
        .filter(
          (n) =>
            enough &&
            n.role === 'corroboration' &&
            n.page.sourceKind === 'target' &&
            n.page.sequence > enough.sequence &&
            !supports.some((s) => s.page.host === n.page.host && s.page.path === n.page.path),
        )
        .map((n) => n.page.host + n.page.path),
    );
    return {
      index: f.index,
      retained: f.retained,
      qualified: f.qualified,
      reportTurn: f.turn,
      reportedMs: f.reportedMs,
      firstSubstringTurn,
      location,
      excerptTurn: located?.turn ?? null,
      excerptPage: located?.page ?? null,
      sufficientTurn: at ?? null,
      classification:
        !task.complete || !located
          ? 'unknown'
          : contrary
            ? 'conflict'
            : enough
              ? 'supported'
              : checked.length
                ? 'partial'
                : 'not_reviewed',
      subsequentSupportingPages: independent.size,
      availableDecisions: enough
        ? new Set(
            task.turns
              .filter((s) => s.atMs >= enough.atMs && s.turn < f.turn && s.canReport)
              .map((s) => s.turn),
          ).size
        : null,
      untilSubmissionMs: enough ? f.reportedMs - enough.atMs : null,
      untilReportTurnMs: enough && submitted ? submitted.atMs - enough.atMs : null,
      reportTurnMs: submitted ? f.reportedMs - submitted.atMs : null,
      workBeforeSubmission: enough
        ? {
            network: between.filter((c) => c.tool !== 'read_task_source').length,
            local: between.filter((c) => c.tool === 'read_task_source').length,
            failed: between.filter((c) => c.failed).length,
          }
        : null,
    };
  });
  // Count intervening actions once per report batch, not once for each member.
  // A previously unseen paragraph or a required condition may be later than the excerpt.
  const batches = [...new Set(facts.map((f) => f.reportTurn))].map((reportTurn) => {
    const batch = facts.filter((f) => f.reportTurn === reportTurn);
    const excerptTurns = batch.flatMap((f) => (f.excerptTurn === null ? [] : [f.excerptTurn]));
    const lastExcerptTurn =
      task.complete && excerptTurns.length === batch.length ? Math.max(...excerptTurns) : null;
    const report = task.turns.find((t) => t.turn === reportTurn);
    const last = task.turns.find((t) => t.turn === lastExcerptTurn);
    const work = task.calls.filter(
      (c) => lastExcerptTurn !== null && c.turn >= lastExcerptTurn && c.turn < reportTurn,
    );
    const web = work.filter((c) => c.tool !== 'read_task_source');
    return {
      reportTurn,
      size: batch.length,
      lastExcerptTurn,
      distinctSourcePassages: new Set(
        task.facts
          .filter((f) => f.turn === reportTurn)
          .map((f) => JSON.stringify([f.sourceId, f.excerpt])),
      ).size,
      beforeReportRequestMs: report && last ? report.atMs - last.atMs : null,
      reportRequestMs: batch[0].reportTurnMs,
      afterLastExcerpt: last
        ? {
            network: web.length,
            failed: web.filter((c) => c.failed).length,
            local: work.length - web.length,
          }
        : null,
    };
  });
  const last = task.turns.at(-1)?.turn ?? 0;
  const cuts = new Set([
    last,
    ...task.facts.map((f) => f.turn),
    ...Array.from({ length: Math.floor(last / 5) }, (_, i) => (i + 1) * 5),
  ]);
  const checkpoints = [...cuts]
    .filter((t) => t > 0)
    .sort((a, b) => a - b)
    .map((turn) => ({
      turn,
      pages: prefix(task, turn).length,
      exact: facts.filter((f) => f.excerptTurn !== null && f.excerptTurn <= turn).length,
      supported: facts.filter((f) => f.sufficientTurn !== null && f.sufficientTurn <= turn).length,
      submitted: facts.filter((f) => f.reportTurn <= turn).length,
    }));
  return { complete: task.complete, pages: task.pages.length, facts, checkpoints, batches };
}
