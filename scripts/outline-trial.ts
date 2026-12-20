import { digest, docKey } from '../electron/documents.js';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readReceipt } from '../electron/agent/tool-receipts.js';
import { clueAnchors, clueSections } from '../electron/agent/story-notes.js';
import type { StoredCatalog } from '../electron/agent/profile-records.js';
import type { Manuscript, ModelCatalog, RunInfo, ThinkingOptionId } from '../shared/contracts.js';
import type { GuideLibrary } from '../shared/guide-rpc.js';
import { guideIds, outlineTemplateId, proseGuideIds, type GuideId } from '../shared/writing-guides.js';
import type { Log } from '../tests/e2e/diagnostic-files.js';

export const prompt =
  '请从空白作品开始，写完并保存一部恰好 10 章的中文悬疑小说，至少有三名主要人物。请保存全书大纲、人物资料、伏笔、章节目录和每章完整正文。故事围绕一张来历不明的旧车票展开。第 2 章埋下关键线索，第 5 章增加一层线索，到第 8 章才首次揭示车票的真实用途。第 10 章结束主线。';
export const book = { title: '失物招领处', summary: '旧车票引发的悬疑故事。' };
export const connectionName = 'ds_for_test';
export const modelName = 'deepseek-flash';

// Read the exact instructions shipped in the build that is being exercised.
export async function builtPlanningPreface() {
  const file = pathToFileURL(resolve('dist-electron/electron/agent/guide-context.js'));
  const { fitOutlineTemplate } = (await import(
    file.href
  )) as typeof import('../electron/agent/guide-context.js');
  const ref = fitOutlineTemplate(
    { preface: '', items: [{ id: outlineTemplateId, source: 'default', text: 'sample' }] },
    { system: '', history: [], tools: [] },
    100000,
  ).reference;
  const preface = ref?.split('\n\n---\n\n')[0];
  requireTrial(preface, 'Missing planning preface');
  return preface;
}

export class TrialError extends Error {}
export function requireTrial(value: unknown, reason: string): asserts value {
  if (!value) throw new TrialError(reason);
}

export function isolatedCatalog(source: StoredCatalog): StoredCatalog {
  const matches = source.profiles.filter((p) => p.name === connectionName);
  requireTrial(matches.length === 1, 'Expected one ds_for_test connection');
  const { models, notes: _notes, website: _website, ...profile } = matches[0];
  const rows = models.filter((row) => row.model === modelName);
  requireTrial(rows.length === 1, 'Expected one deepseek-flash model');
  requireTrial(profile.cipher, 'Saved credential unavailable');
  return { version: 2, activeProfileId: profile.id, profiles: [{ ...profile, models: rows }] };
}

export function verifyCatalog(catalog: ModelCatalog, expected: StoredCatalog) {
  const profile = expected.profiles[0],
    row = profile.models[0];
  const active = catalog.profiles[0],
    entry = active?.models[0];
  requireTrial(
    catalog.profiles.length === 1 &&
      catalog.activeProfileId === profile.id &&
      active?.id === profile.id &&
      active.name === connectionName &&
      active.baseUrl === profile.baseUrl &&
      active.models.length === 1 &&
      entry?.id === row.id &&
      entry.model === modelName,
    'Trial model route mismatch',
  );
  const thinkingOption = entry.thinking.defaultOption;
  requireTrial(
    entry.thinking.options.includes(thinkingOption) && thinkingOption !== 'off',
    'Thinking option unavailable',
  );
  return { model: { profileId: active.id, modelEntryId: entry.id }, thinkingOption, entry, active };
}

export function verifyGuides(library: GuideLibrary, enabled: boolean) {
  requireTrial(
    !library.settingsError &&
      library.settings.enabled === enabled &&
      library.documents.length === guideIds.length,
    'Unexpected guide settings',
  );
  return Object.fromEntries(
    guideIds.map((id) => {
      const doc = library.documents.find((item) => item.id === id);
      requireTrial(
        doc && !doc.error && !doc.custom && doc.text.trim() && library.settings.selected[id],
        'Expected six enabled, built-in references',
      );
      return [id, digest(doc.text.trim()).slice(0, 16)];
    }),
  ) as Record<GuideId, string>;
}

export interface Trial {
  runId: string;
  bookId: string;
  sessionId: string;
  enabled: boolean;
  thinking: ThinkingOptionId;
  fingerprints: Record<GuideId, string>;
  build: string;
  conditions: string;
}
export interface Check {
  event: 'write' | 'wire' | 'ready' | 'blocked';
  spanId?: string;
  validRoute?: boolean;
  thinkingMatches?: boolean;
  counts?: Record<GuideId | 'outlinePreface' | 'prosePreface', number>;
  callId?: string;
  runId?: string;
  stamp?: string;
  changeId?: string;
  hooked?: boolean;
  guideCount?: number;
}

export function auditRequests(rows: Log[], checks: Check[], trial: Trial) {
  const { enabled, thinking, fingerprints } = trial;
  const wires = checks.filter((c) => c.event === 'wire');
  const dispatches = rows.filter((row) => row.event === 'model.budget_dispatched');
  const spans = new Set(dispatches.map((r) => r.fields.spanId));
  const coverage = Object.fromEntries(guideIds.map((id) => [id, 0]));
  const skipped = Object.fromEntries(guideIds.map((id) => [id, 0]));
  const requests = dispatches.map(({ fields }) => {
    const { spanId, lane, callId } = fields;
    const matching = wires.filter((check) => check.spanId === spanId);
    const wire = matching[0];
    const same = rows.filter((r) => r.fields.spanId === spanId);
    const notes = same.filter((r) => r.event === 'writing.guide').map((r) => r.fields);
    const writing = same.some(
      (r) => r.event === 'writing.context.dispatched' && r.fields.writingTask === 'chapter',
    );
    const planningTool = same.find(
      (r) =>
        r.event === 'tool.result_sent' &&
        ['skill_load', 'book_get_context'].includes(r.fields.tool) &&
        notes.some((note) => note.guide === outlineTemplateId && note.callId === r.fields.callId),
    );
    const planning = lane === 'agent' && !!planningTool;
    const wanted: readonly GuideId[] = writing ? proseGuideIds : planning ? [outlineTemplateId] : [];
    const sent: GuideId[] = [];
    const budget: GuideId[] = [];
    let guidesOk = !!wire?.counts && notes.length === wanted.length;
    for (const id of guideIds) {
      const subset = notes.filter((note) => note.guide === id);
      const note = subset[0];
      const sentCount = wire?.counts?.[id];
      if (!wanted.includes(id)) {
        if (subset.length || sentCount !== 0) guidesOk = false;
        continue;
      }
      if (subset.length !== 1) {
        guidesOk = false;
        continue;
      }
      if (!enabled) {
        if (note.status !== 'global_disabled' || sentCount !== 0) guidesOk = false;
        else coverage[id]++;
      } else if (note.status === 'budget' && note.source === 'default' && sentCount === 0) {
        skipped[id]++;
        budget.push(id);
      } else if (
        note.status === 'dispatched' &&
        note.source === 'default' &&
        note.fingerprint === fingerprints[id] &&
        sentCount === 1
      ) {
        coverage[id]++;
        sent.push(id);
      } else guidesOk = false;
    }
    if (
      wire?.counts?.outlinePreface !== Number(sent.includes(outlineTemplateId)) ||
      wire?.counts?.prosePreface !== Number(sent.some((id) => id !== outlineTemplateId))
    )
      guidesOk = false;
    const routeOk =
      matching.length === 1 &&
      !!wire?.validRoute &&
      !!wire.thinkingMatches &&
      fields.thinkingOption === thinking &&
      fields.dispatchedThinkingOption === thinking;
    const finished = same.filter((r) => r.event === 'model.finished');
    return {
      spanId,
      callId: planningTool?.fields.callId ?? callId,
      sourceTool: planningTool?.fields.tool,
      lane,
      routeOk,
      guidesOk,
      planning,
      writing,
      sent,
      budget,
      finished: finished.length === 1,
      outcome: finished[0]?.fields.outcome,
      reason: finished[0]?.fields.reason,
      inputEstimate: fields.estimatedInput,
      outputLimit: fields.maxTokens,
      phases: same
        .filter((r) => r.event === 'writing.context.plan')
        .map(({ fields: { stage, kind, count } }) => ({ stage, kind, count })),
      http: same.find((r) => r.event === 'model.http')?.fields.httpStatus,
    };
  });
  const dispatchOk =
    requests.length > 0 &&
    spans.size === requests.length &&
    wires.length === requests.length &&
    !checks.some((c) => c.event === 'blocked') &&
    requests.every((r) => r.routeOk && r.finished) &&
    !rows.some((r) => r.event === 'writing.guide' && !spans.has(r.fields.spanId));
  const guidesOk =
    dispatchOk && requests.every((r) => r.guidesOk) && guideIds.every((id) => coverage[id] > 0);
  return { dispatchOk, guidesOk, coverage, skipped, requests };
}

/** Count once per delivered chapter. Narrative timing still needs a reading of the final text. */
export function auditPlanCoverage(chapters: { plans: Record<string, number> }[]) {
  const matched = chapters.map(({ plans }) =>
    ['chapter', 'link', 'beat', 'legacy'].some((kind) => plans['dispatched/' + kind] > 0),
  );
  const chaptersWithPlan = matched.filter(Boolean).length;
  const hasPhase = (ordinal: number, kind: string) =>
    (chapters[ordinal - 1]?.plans['dispatched/' + kind] ?? 0) > 0;
  return {
    chaptersWithPlan,
    plansOk: chapters.length === 10 && chaptersWithPlan === 10,
    setupSent: hasPhase(2, 'visible'),
    progressSent: hasPhase(5, 'progress'),
    payoffSent: hasPhase(8, 'payoff'),
  };
}

export function auditTrial(
  documents: Manuscript[],
  history: string,
  logs: Log[],
  checks: Check[],
  trial: Trial,
) {
  const rows = logs.filter((r) => r.fields.runId === trial.runId);
  const records = history
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const authors = records.filter((r) => r.line?.role === 'user');
  const runs = records.flatMap((r) => (r.run ? [r.run as RunInfo] : []));
  const last = runs.at(-1);
  const singleRun =
    authors.length === 1 &&
    authors[0].line.text === prompt &&
    runs.every((run) => run.id === trial.runId) &&
    logs.filter((r) => r.event === 'run.started').length === 1 &&
    last?.status === 'completed' &&
    rows.some((r) => r.event === 'run.finished' && r.fields.outcome === 'ok');
  const receipts = records.flatMap((row) => {
    const receipt = readReceipt(row.toolReceipt);
    return receipt?.runId === trial.runId ? receipt.commits : [];
  });
  const committed = (doc: Manuscript) => {
    const stamp = digest([trial.runId, docKey(doc), doc.revision].join('/'));
    const check = checks.findLast(
      (c) => c.event === 'write' && c.stamp === stamp && c.runId === trial.runId,
    );
    // A single change can contain several documents of the same type. Match their
    // ordered write events within the same call. Missing events invalidate the batch.
    const batch = checks.filter(
      (c) =>
        c.event === 'write' &&
        c.runId === trial.runId &&
        c.changeId === check?.changeId &&
        c.callId === check?.callId,
    );
    const posted = rows.filter(
      (r) =>
        r.event === 'workspace.document.committed' &&
        r.fields.callId === check?.callId &&
        r.fields.changeId === check?.changeId &&
        r.fields.operation === 'write',
    );
    const item = check && batch.length === posted.length ? posted[batch.indexOf(check)] : undefined;
    const commit =
      item?.fields.docType === doc.type && item.fields.revision && item.fields.documentRef
        ? item
        : undefined;
    const receipt = receipts.some(
      (c) => c.operation === 'write' && docKey(c) === docKey(doc) && c.revision === doc.revision,
    );
    return { commit, receipt };
  };
  const requests = auditRequests(rows, checks, trial);
  const chapters = documents
    .filter((d) => d.type === 'chapter')
    .sort((a, b) => (a.fields.order ?? 0) - (b.fields.order ?? 0));
  const perChapter = chapters.map((doc) => {
    const { commit, receipt } = committed(doc);
    const tag = commit?.fields.documentRef;
    const generation = rows.filter(
      (r) => tag && r.event === 'chapter.generation.started' && r.fields.documentRef === tag,
    );
    const calls = new Set(generation.map((row) => row.fields.callId));
    const spans = requests.requests.filter((r) => r.writing && calls.has(r.callId)).map((r) => r.spanId);
    const plans: Record<string, number> = {};
    for (const { event, fields } of rows) {
      if (event !== 'writing.context.plan' || !calls.has(fields.callId)) continue;
      if (fields.stage === 'dispatched' && !spans.includes(fields.spanId)) continue;
      const key = fields.stage + '/' + fields.kind;
      plans[key] = (plans[key] ?? 0) + fields.count;
    }
    return {
      order: doc.fields.order,
      characters: doc.body.trim().length,
      receipt,
      commit: !!commit,
      spans,
      plans,
    };
  });
  const saved = documents.filter(
    (d) =>
      d.type !== 'book' &&
      d.type !== 'chapter' &&
      d.body.trim() &&
      committed(d).receipt &&
      committed(d).commit,
  );
  const clues = saved
    .filter((d) => d.type === 'clue')
    .map((doc) => {
      const { setup, payoff } = clueAnchors(doc, chapters);
      const { visible, reveal } = clueSections(doc.body);
      return {
        setup: setup && chapters.indexOf(setup) + 1,
        payoff: payoff && chapters.indexOf(payoff) + 1,
        visible: !!visible,
        reveal: !!reveal,
      };
    });
  const characters = saved.filter((d) => d.type === 'subject' && d.fields.kind === 'character').length;
  const outlines = saved.filter((d) => d.type === 'outline').length;
  const chaptersOk =
    chapters.length === 10 &&
    new Set(chapters.map((d) => d.id)).size === 10 &&
    perChapter.every(
      (c, i) =>
        !!c.order &&
        c.order > (perChapter[i - 1]?.order ?? 0) &&
        c.characters > 0 &&
        c.receipt &&
        c.commit &&
        c.spans.length,
    );
  const materialsOk =
    characters >= 3 &&
    outlines === 1 &&
    clues.some((c) => c.visible && c.reveal && c.setup === 2 && c.payoff === 8);
  return {
    runId: trial.runId,
    conditions: trial.conditions,
    build: trial.build,
    enabled: trial.enabled,
    singleRun,
    status: last?.status,
    reason: rows.findLast((r) => r.event === 'run.finished')?.fields.reason,
    taskOutcome: last?.taskOutcome,
    chaptersOk,
    materialsOk,
    characters,
    outlines,
    clues,
    perChapter,
    ...auditPlanCoverage(perChapter),
    ...requests,
  };
}
