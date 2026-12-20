import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { StoredCatalog } from '../electron/agent/profile-records.js';
import { digest } from '../electron/documents.js';
import type { GuideLibrary } from '../shared/guide-rpc.js';
import type { ModelCatalog } from '../shared/contracts.js';
import { guideIds, outlineTemplateId, proseGuideIds } from '../shared/writing-guides.js';
import {
  auditRequests,
  auditPlanCoverage,
  isolatedCatalog,
  verifyCatalog,
  verifyGuides,
  type Check,
  type Trial,
} from '../scripts/outline-trial.js';
import type { Log } from './e2e/diagnostic-files.js';

test('retries, selected-only plans and later chapters cannot cover a missing dispatch', () => {
  const rows = Array.from({ length: 10 }, () => ({
    plans: { 'dispatched/beat': 1 } as Record<string, number>,
  }));
  rows[1].plans['dispatched/visible'] = 1;
  rows[4].plans['dispatched/progress'] = 1;
  rows[7].plans['dispatched/payoff'] = 1;
  assert.deepEqual(auditPlanCoverage(rows), {
    chaptersWithPlan: 10,
    plansOk: true,
    setupSent: true,
    progressSent: true,
    payoffSent: true,
  });
  rows[7].plans = { 'selected/beat': 1, 'budget/beat': 1 };
  rows[8].plans = { 'dispatched/beat': 2, 'dispatched/payoff': 2 };
  assert.deepEqual(auditPlanCoverage(rows), {
    chaptersWithPlan: 9,
    plansOk: false,
    setupSent: true,
    progressSent: true,
    payoffSent: false,
  });
});

const profile = {
  name: 'ds_for_test',
  id: 'profile',
  protocol: 'messages' as const,
  baseUrl: 'https://example.invalid',
  cipher: 'fixture',
  models: [
    { id: 'wrong', model: 'deepseek-v4-flash' },
    { id: 'chosen', model: 'deepseek-flash' },
  ],
};
const original: StoredCatalog = {
  activeProfileId: 'other',
  version: 2,
  profiles: [{ ...profile, id: 'other', name: 'not selected' }, profile],
};

test('live outline selection is exact, retains both IDs and never changes the active source profile', () => {
  const before = structuredClone(original);
  const isolated = isolatedCatalog(original);
  assert.deepEqual(original, before);
  assert.deepEqual(isolated, {
    activeProfileId: 'profile',
    version: 2,
    profiles: [{ ...profile, models: [profile.models[1]] }],
  });
  const catalog = structuredClone(isolated) as unknown as ModelCatalog;
  catalog.profiles[0].models[0].thinking = {
    options: ['high'],
    defaultOption: 'high',
    mode: 'effort',
    source: 'provider',
  };
  assert.deepEqual(verifyCatalog(catalog, isolated).model, {
    profileId: 'profile',
    modelEntryId: 'chosen',
  });
  catalog.profiles[0].models[0].id = 'wrong';
  assert.throws(() => verifyCatalog(catalog, isolated));
  for (const profiles of [
    [],
    [profile, profile],
    [{ ...profile, cipher: '' }],
    [{ ...profile, models: [profile.models[0]] }],
    [{ ...profile, models: [profile.models[1], profile.models[1]] }],
  ]) {
    assert.throws(() => isolatedCatalog({ ...original, profiles }));
  }
});

test('trial monitor rejects substitutions and emits no raw text, model settings, endpoint or headers', () => {
  const { inspect } = createRequire(import.meta.url)('../scripts/outline-live-monitor.cjs');
  const url = 'https://example.invalid/messages';
  const expected = { endpoint: digest(url), thinking: { output_config: { effort: 'high' } } };
  const payload = {
    stream: true,
    system: 'Synthetic guide body, then narrative text',
    model: 'deepseek-flash',
    ...expected.thinking,
  };
  const inspectBody = (params: unknown) =>
    inspect(url, JSON.stringify(params), expected, [['ref', 'Synthetic guide body']]);
  assert.deepEqual(inspectBody(payload), {
    validRoute: true,
    thinkingMatches: true,
    counts: { ref: 1 },
  });
  assert.equal(inspectBody({ ...payload, model: 'deepseek-v4-flash' }).validRoute, false);
  assert.equal(inspect(url + '/other', JSON.stringify(payload), expected, []).validRoute, false);
  assert.equal(inspectBody({ ...payload, output_config: { effort: 'low' } }).thinkingMatches, false);
});

for (const enabled of [false, true])
  test('trial auditing requires trace and wire evidence in the same request, enabled=' + enabled, () => {
    const library: GuideLibrary = {
      settings: {
        enabled,
        selected: Object.fromEntries(
          guideIds.map((id) => [id, true]),
        ) as GuideLibrary['settings']['selected'],
      },
      documents: guideIds.map((id) => ({ id, text: 'sample-' + id, custom: false })),
    };
    const trial: Trial = {
      bookId: 'book',
      sessionId: 'session',
      runId: 'run',
      enabled,
      thinking: 'high',
      build: 'fixture',
      conditions: 'fixed',
      fingerprints: verifyGuides(library, enabled),
    };
    library.documents[0].custom = true;
    assert.throws(() => verifyGuides(library, enabled));
    const logs: Log[] = [];
    const wires: Check[] = [];
    for (const planning of [true, false]) {
      const spanId = planning ? 'plan' : 'prose';
      const report = (event: string, fields = {}) =>
        logs.push({
          event,
          fields: { spanId, callId: 'tool', ...fields },
          source: 'worker',
          bootId: 'boot',
          logSeq: logs.length,
        });
      const planned = planning ? ([outlineTemplateId] as const) : proseGuideIds;
      const counts = Object.fromEntries(
        guideIds.map((id) => [id, Number(enabled && planned.some((i) => i === id))]),
      ) as NonNullable<Check['counts']>;
      counts.outlinePreface = Number(enabled && planning);
      counts.prosePreface = Number(enabled && !planning);
      wires.push({ event: 'wire', spanId, validRoute: true, thinkingMatches: true, counts });
      report('model.budget_dispatched', {
        lane: planning ? 'agent' : 'draft',
        thinkingOption: 'high',
        dispatchedThinkingOption: 'high',
      });
      report('model.finished');
      if (planning) report('tool.result_sent', { tool: 'skill_load' });
      else report('writing.context.dispatched', { writingTask: 'chapter' });
      for (const guide of planned)
        report('writing.guide', {
          guide,
          source: 'default',
          fingerprint: trial.fingerprints[guide],
          status: enabled ? 'dispatched' : 'global_disabled',
        });
    }
    assert.equal(auditRequests(logs, wires, trial).guidesOk, true);
    assert.equal(auditRequests(logs, wires.slice(1), trial).guidesOk, false);
    assert.equal(auditRequests(logs.slice(1), wires, trial).guidesOk, false);
    const changed = structuredClone(wires);
    changed[1].counts![outlineTemplateId] = 1;
    assert.equal(auditRequests(logs, changed, trial).guidesOk, false);
    if (enabled) {
      wires[1].counts![proseGuideIds[0]] = 0;
      logs.find((row) => row.fields.guide === proseGuideIds[0])!.fields.status = 'budget';
      const partial = auditRequests(logs, wires, trial);
      assert.equal(partial.guidesOk, false);
      assert.equal(partial.skipped[proseGuideIds[0]], 1);
      assert.equal(partial.requests[1].guidesOk, true);
    }
  });
