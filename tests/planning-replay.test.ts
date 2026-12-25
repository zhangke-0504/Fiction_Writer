import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reconstruct,
  inspectExcerpt,
  prefix,
  locateExcerpt,
  replaySummary,
  type ReplayTask,
} from './e2e/planning-replay.js';
import type { Log } from './e2e/diagnostic-files.js';

const page = (turn: number, text: string, paragraph = 1, sourceId = 'web') => ({
  kind: 'page' as const,
  page: turn,
  turn,
  sequence: turn,
  atMs: turn * 100,
  callId: 'c' + turn,
  spanId: 's' + turn,
  sourceId,
  fingerprint: 'ref',
  host: 'publisher.test',
  path: '/story',
  sourceKind: 'target',
  paragraphs: [{ paragraph, text }],
});
const task: ReplayTask = {
  complete: true,
  turns: [1, 2, 3, 4, 5].map((turn) => ({ turn, atMs: turn * 100, canReport: true })),
  calls: [
    { turn: 1, tool: 'web_fetch', failed: true },
    { turn: 2, tool: 'read_task_source', failed: false },
  ],
  pages: [
    page(1, 'The door '),
    page(2, 'opens.', 3),
    page(3, 'only ', 2),
    page(4, 'The door opens.', 1, 'new-edition'),
    page(5, 'only later', 4),
  ],
  facts: [
    {
      index: 1,
      turn: 4,
      reportedMs: 450,
      key: 'key',
      sourceId: 'web',
      point: 'door',
      claim: 'Door schedule',
      excerpt: 'The door only opens.',
      version: 'v1',
      qualified: true,
      retained: true,
    },
  ],
};

test('prefix replay excludes future paragraphs, projected gaps, wrong versions and reports from other tasks', () => {
  assert.equal(prefix(task, 2).length, 2);
  assert.equal(locateExcerpt(task, task.facts[0], 2), undefined);
  assert.equal(locateExcerpt(task, task.facts[0])?.turn, 3);
  assert.equal(locateExcerpt(task, { ...task.facts[0], excerpt: 'only later' }), undefined);
  assert.equal(locateExcerpt(task, { ...task.facts[0], excerpt: 'The door opens.' }), undefined);
  assert.throws(() => replaySummary(task, [{ fact: 1, page: 5, paragraph: 4, role: 'direct' }]));
  assert.throws(() => replaySummary(task, [{ fact: 1, page: 1, paragraph: 3, role: 'direct' }]));
});

test('same excerpt is not proof of sufficiency; conditions delay it, new versions do not automatically corroborate', () => {
  const noReview = replaySummary(task);
  assert.equal(noReview.facts[0].classification, 'not_reviewed');
  const direct = { fact: 1, page: 1, paragraph: 1, role: 'direct' as const };
  const assessed = replaySummary(task, [
    direct,
    { fact: 1, page: 3, paragraph: 2, role: 'condition' },
    { fact: 1, page: 4, paragraph: 1, role: 'corroboration' },
  ]);
  assert.equal(assessed.facts[0].sufficientTurn, 3);
  assert.equal(assessed.facts[0].untilReportTurnMs, 100);
  assert.equal(assessed.facts[0].reportTurnMs, 50);
  assert.equal(assessed.batches[0].lastExcerptTurn, 3);
  assert.equal(assessed.batches[0].beforeReportRequestMs, 100);
  assert.equal(assessed.facts[0].availableDecisions, 1);
  assert.equal(assessed.facts[0].subsequentSupportingPages, 0);
  assert.equal(replaySummary({ ...task, complete: false }, [direct]).facts[0].sufficientTurn, null);
  assert.equal(
    replaySummary(task, [direct, { fact: 1, page: 2, paragraph: 3, role: 'contradiction' }]).facts[0]
      .classification,
    'conflict',
  );
  assert.doesNotMatch(JSON.stringify(assessed), /publisher|Door|schedule|only opens/u);
});

test('only actual dispatched pages from this task enter review; unmatched capture stays unknown', () => {
  const rows: Log[] = [];
  const emit = (event: string, fields: Record<string, unknown>) =>
    rows.push({
      event,
      fields: { runId: 'run', taskId: 'task', ...fields },
      bootId: 'boot',
      logSeq: rows.length,
      source: 'worker',
      time: new Date(rows.length * 10).toISOString(),
    } as Log);
  emit('task.accepted', { planningResearch: true });
  emit('model.budget_dispatched', { lane: 'task', turn: 1, spanId: 's1', toolNames: 'task_report' });
  emit('web.source_dispatched', { spanId: 's1', callId: 'c1', fingerprint: 'ref' });
  emit('task.finished', { findingCount: 0 });
  const [ok] = reconstruct(
    rows,
    [task.pages[0], task.pages[1], { kind: 'report', taskId: 'sibling', findings: task.facts }],
    new Set(),
  );
  assert.equal(ok.pages.length, 1);
  assert.equal(ok.facts.length, 0);
  assert.equal(ok.complete, true);
  assert.equal(reconstruct(rows, [], new Set())[0].complete, false);
});

test('one batch can combine early evidence, a later condition and extra external confirmation without double-counting work', () => {
  const source = page(1, 'The door opens.');
  const repeated = { ...page(2, 'The door opens.', 1, 'new'), path: '/other' };
  const later = { ...page(3, 'At sunrise.', 1, 'last'), path: '/conditions' };
  const first = { ...task.facts[0], excerpt: 'The door opens.' };
  const trial = {
    ...task,
    pages: [source, repeated, later],
    facts: [first, { ...first, index: 2, key: 'other' }],
    calls: [...task.calls, { tool: 'web_fetch', turn: 3, failed: true }],
  };
  const summary = replaySummary(trial, [
    { fact: 1, page: 1, paragraph: 1, role: 'direct' },
    { fact: 1, page: 2, paragraph: 1, role: 'corroboration' },
    { fact: 2, page: 1, paragraph: 1, role: 'direct' },
    { fact: 2, page: 3, paragraph: 1, role: 'condition' },
  ]);
  assert.deepEqual(
    summary.facts.map((f) => f.sufficientTurn),
    [1, 3],
  );
  assert.equal(summary.facts[0].subsequentSupportingPages, 1);
  assert.equal(summary.batches[0].distinctSourcePassages, 1);
  assert.deepEqual(summary.batches[0].afterLastExcerpt, { network: 2, failed: 2, local: 1 });
  assert.equal(replaySummary({ ...trial, complete: false }).batches[0].afterLastExcerpt, null);
});

test('recorded paragraph and quote coordinates are distinct from the first visible substring', () => {
  const trial = { ...task, pages: [page(1, 'Other 42', 5), page(2, '42\n', 11), page(3, '42', 12)] };
  const old = { ...task.facts[0], excerpt: '42' };
  assert.equal(inspectExcerpt(trial, old, 1).location, 'candidate');
  assert.equal(inspectExcerpt(trial, old, 2).location, 'ambiguous');
  assert.equal(locateExcerpt(trial, old), undefined);
  const exact = { ...old, locator: { kind: 'paragraph' as const, paragraph: 11 } };
  assert.equal(inspectExcerpt(trial, exact, 1).location, 'unknown');
  const measured = replaySummary({ ...trial, facts: [exact] }).facts[0];
  assert.equal(measured.firstSubstringTurn, 1);
  assert.equal(measured.excerptTurn, 2);
  assert.equal(measured.location, 'observed');
  assert.equal(measured.sufficientTurn, null);
  assert.equal(
    locateExcerpt(trial, { ...old, locator: { kind: 'paragraph', paragraph: 5 } }),
    undefined,
  );
  const locator = {
    kind: 'snapshot' as const,
    fromParagraph: 11,
    startOffset: 1,
    toParagraph: 12,
    endOffset: 1,
  };
  const quoted = { ...old, locator, excerpt: '2\n4' };
  assert.equal(locateExcerpt(trial, quoted)?.turn, 3);
  assert.equal(
    locateExcerpt(trial, { ...quoted, locator: { ...locator, fromParagraph: 5 } }),
    undefined,
  );
  assert.equal(
    locateExcerpt(trial, {
      ...old,
      locator: { kind: 'url', fromParagraph: 12, toParagraph: 12, startOffset: 0, endOffset: 2 },
    })?.turn,
    3,
  );
  assert.doesNotMatch(JSON.stringify(measured), /Other|publisher|sourceId|Door schedule|excerpt":/u);
});
