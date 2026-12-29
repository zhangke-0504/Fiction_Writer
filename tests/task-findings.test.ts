import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { runAgent } from '../electron/agent/loop.js';
import { bookApplyChangesTool } from '../electron/agent/book-write-tools.js';
import type { RunContext } from '../electron/agent/runs.js';
import { TaskFindings } from '../electron/agent/task-findings.js';
import { WorkspaceService } from '../electron/workspace.js';
import type { DiagnosticFields } from '../shared/diagnostics.js';
import { validateDiagnostic } from '../electron/diagnostics/contract.js';
import {
  finalFindingCredits,
  planningCredits,
  reviewedContributions,
  findingFileKey,
  type FindingProbeRow,
} from './e2e/delegated-finding-build.js';
import type { Log } from './e2e/diagnostic-files.js';

const url = 'https://example.test/final-source';
const lead = 'PRIVATE_FACT: the bridge is drawn across the inner bay.';
const body = lead + ' [Official page](<' + url + '>)';
const ref = { type: 'outline', id: 'outline' } as const;
const delivered = {
  summary: 'A finding and its source',
  references: [],
  unresolved: [],
  webSources: [{ kind: 'read' as const, url, citation: '[Official page](<' + url + '>)' }],
};

test('the write tool advertises optional attribution only inside the corresponding operation', () => {
  const workspace = new WorkspaceService({ libraryRoot: tmpdir() });
  const tool = bookApplyChangesTool(workspace, 'research', new TaskFindings());
  const properties = tool.schema.properties as {
    operations: { items: { properties: Record<string, unknown>; required: string[] } };
  };
  assert.ok(tool.description.includes('operations[].taskFindings'));
  assert.match(tool.description, /不要把 taskFindings 放在调用顶层/u);
  assert.ok(Object.hasOwn(properties.operations.items.properties, 'taskFindings'));
  assert.ok(!Object.hasOwn(properties, 'taskFindings'));
  assert.ok(!properties.operations.items.required.includes('taskFindings'));
  assert.ok(!bookApplyChangesTool(workspace, 'research').description.includes('taskFindings'));
});

// Exercise the declared schema as well as the post-commit observer. Calling execute alone skips Pi.
async function writeBatch(t: TestContext, change: Record<string, unknown>) {
  const libraryRoot = await mkdtemp(join(tmpdir(), 'fw-finding-batch-'));
  t.after(() => rm(libraryRoot, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot });
  const book = await workspace.createBook({ title: 'Research', summary: 'Batch fixture' });
  const before = await workspace.readDocument(book.id, ref);
  const findings = new TaskFindings();
  findings.observeSummary(knownTask, delivered);
  const tool = bookApplyChangesTool(workspace, book.id, findings);
  const card = { type: 'subject', id: 'independent' } as const;
  const operations = [
    { ...ref, action: 'update', revision: before.revision, body, ...change },
    { ...card, action: 'create', fields: { kind: 'scene', name: 'Bay' }, body: 'Independent' },
  ];
  const events: { event: string; fields?: DiagnosticFields }[] = [];
  let turns = 0;
  await runAgent(
    {
      id: randomUUID(),
      session: { id: randomUUID(), cwd: libraryRoot, bookId: book.id, label: 'Test', updated: '' },
      signal: t.signal,
      diagnostic: (event, fields) => events.push({ event, fields }),
      async line() {},
      text() {},
      preview() {},
      progress() {},
      async saveNovelTask() {},
    },
    {
      effort: 'default',
      async turn(request) {
        request.onDispatch?.(request.spanId!);
        if (turns++) return { role: 'assistant', text: 'Done', calls: [] };
        return {
          role: 'assistant',
          text: '',
          calls: [{ id: 'save', name: tool.name, args: JSON.stringify({ operations }) }],
        };
      },
    },
    'Fixture',
    [],
    'Save both materials',
    [tool],
  );
  assert.equal(turns, 2);
  const rows = (name: string) => events.filter(({ event }) => event === name);
  const outline = await workspace.readDocument(book.id, ref);
  const docs = (await workspace.readIndexed(book.id)).documents;
  return {
    started: rows('tool.started').length,
    rejected: rows('tool.rejected').map(({ fields }) => fields?.reason),
    reason: rows('tool.finished')[0]?.fields?.reason,
    commits: rows('workspace.document.committed').length,
    credits: rows('task.finding_committed').map(({ fields }) => fields?.taskId),
    saved: outline.revision !== before.revision && outline.body.includes(lead),
    cardSaved: docs.some((d) => d.type === card.type && d.id === card.id),
  };
}

const knownTask = randomUUID();
const credit = { taskId: knownTask, url, quote: lead };
const unknownCredit = { findingId: randomUUID(), quote: lead };
const badCredits = Array(9).fill(unknownCredit);

test('optional attribution cannot reject a batch before the write tool starts', async (t) => {
  for (const [label, taskFindings] of Object.entries({
    omitted: undefined,
    unknown: [unknownCredit],
    missing: [{ taskId: knownTask, url }],
    empty: [{ ...credit, quote: '' }],
    long: [{ ...credit, quote: 'x'.repeat(161) }],
    excess: badCredits,
    malformed: { quote: lead },
    mixed: [...badCredits, null, 'bad', { ...credit, quote: 42 }, credit],
  })) {
    await t.test(label, async (t) => {
      const result = await writeBatch(t, { taskFindings });
      assert.deepEqual(result.rejected, []);
      assert.equal(result.started, 1);
      assert.equal(result.commits, 2);
      assert.ok(result.saved && result.cardSaved);
      assert.deepEqual(result.credits, label === 'mixed' ? [knownTask] : []);
    });
  }
});

test('optional attribution never rescues an invalid operation or a stale revision', async (t) => {
  const taskFindings = [{ quote: '' }, credit];
  for (const change of [{ revision: '0'.repeat(64) }, { append: 'Conflicts with body' }]) {
    const partial = await writeBatch(t, { ...change, taskFindings });
    assert.equal(partial.reason, 'partial_write');
    assert.equal(partial.commits, 1);
    assert.ok(!partial.saved && partial.cardSaved);
    assert.deepEqual(partial.credits, []);
  }
  const invalid = await writeBatch(t, { action: 'invalid', taskFindings });
  assert.deepEqual(invalid.rejected, ['invalid_arguments']);
  assert.equal(invalid.started, 0);
  assert.equal(invalid.commits, 0);
  assert.deepEqual(invalid.credits, []);
});

test('only explicit adoption of a handed-off finding in a newly saved cited passage receives credit', () => {
  const findings = new TaskFindings();
  const taskId = randomUUID();
  const unwritten = randomUUID();
  const candidateOnly = randomUUID();
  const rows: DiagnosticFields[] = [];
  const diagnostic = (event: string, fields?: DiagnosticFields) => {
    if (event === 'task.finding_committed' && fields) rows.push(fields);
  };
  const attempt = (before: string, after: string, declared: unknown) =>
    findings.observeCommit(ref, 'a'.repeat(64), before, after, declared, diagnostic);
  const mark = (id = taskId, quote = lead) => ({ taskId: id, url, quote });
  attempt('', body, [mark()]); // A task ID is not a handoff.
  findings.observeSummary(taskId, delivered);
  findings.observeSummary(candidateOnly, { ...delivered, webSources: [{ kind: 'candidate', url }] });
  attempt('', body, undefined); // The same URL isn't proof of adoption.
  attempt('', body, [mark(unwritten), mark(candidateOnly)]);
  attempt('', lead + '\n\n[Official page](<' + url + '>)', [mark()]);
  attempt('', body, [mark(taskId, 'Official page')]);
  attempt(body, body + '\n\nUnrelated new plot', [mark()]);
  assert.equal(rows.length, 0);
  attempt('', body, [mark(), mark()]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].taskId, taskId);
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_FACT|example\.test|Official page/u);
  findings.clear();
  attempt('', body, [mark()]);
  assert.equal(rows.length, 1);
});

test('the cited claim must share a Markdown content block with a real link', () => {
  const link = delivered.webSources[0].citation;
  const table = '| Fact | Source |\n|---|---|\n';
  const matches = (markdown: string) => {
    const findings = new TaskFindings();
    findings.observeSummary(knownTask, delivered);
    let count = 0;
    findings.observeCommit(ref, 'a'.repeat(64), '', markdown, [credit], (event) => {
      if (event === 'task.finding_committed') count++;
    });
    return count;
  };
  for (const same of [
    body,
    lead + '\n' + link,
    '- ' + body,
    '- [x] ' + body,
    '## ' + body,
    '> ' + lead + '\n> ' + link,
    table + '| ' + lead + ' | ' + link + ' |',
    lead + ' [page](' + url + ')',
  ])
    assert.equal(matches(same), 1, same);
  for (const separate of [
    lead + '\n\n' + link,
    '- ' + lead + '\n- Other ' + link,
    '- ' + lead + '\n  - Other ' + link,
    lead + '\n### Other ' + link,
    '## ' + lead + '\nOther ' + link,
    table + '| ' + lead + ' | |\n| Other | ' + link + ' |',
    lead + '\n> Other ' + link,
    '> ' + lead + '\n>\n> Other ' + link,
    '~~~md\n' + body + '\n~~~',
    lead + ' `' + link + '`',
    '`' + lead + '` ' + link,
    '[' + lead + '](<' + url + '>)',
  ])
    assert.equal(matches(separate), 0, separate);
});

test('save results are unaffected by optional credit, and later appends retain only surviving credits', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'fw-finding-commit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot: dir });
  const book = await workspace.createBook({ title: 'Research', summary: 'Attribution fixture' });
  const findings = new TaskFindings();
  const taskId = randomUUID();
  findings.observeSummary(taskId, delivered);
  const events: { event: string; fields?: DiagnosticFields }[] = [];
  const ctx = {
    session: { bookId: book.id, id: randomUUID() },
    signal: new AbortController().signal,
    diagnostic: (event: string, fields?: DiagnosticFields) => events.push({ event, fields }),
  } as unknown as RunContext;
  const tool = bookApplyChangesTool(workspace, book.id, findings);
  const usages = () => events.filter(({ event }) => event === 'task.finding_committed');
  const current = () => workspace.readDocument(book.id, ref);
  const save = async (change: Record<string, unknown>) => {
    const { revision } = await current();
    return tool.execute({ operations: [{ ...ref, action: 'update', revision, ...change }] }, ctx);
  };
  await save({ body: 'The opening stays as drafted.', taskFindings: [{ taskId, url, quote: lead }] });
  assert.equal(usages().length, 0);
  await assert.rejects(
    save({ revision: '0'.repeat(64), body, taskFindings: [{ taskId, url, quote: lead }] }),
  );
  assert.equal(usages().length, 0);
  await save({ body, taskFindings: [{ taskId, url, quote: lead }] });
  const first = await current();
  assert.ok(first.body.includes(lead));
  assert.equal(usages().at(-1)?.fields?.revision, first.revision);
  await save({ append: 'The next volume begins at dawn.' });
  const appended = await current();
  assert.equal(usages().at(-1)?.fields?.revision, appended.revision);
  assert.equal(usages().length, 2);
  await save({ body: '- ' + lead + '\n- Different claim ' + delivered.webSources[0].citation });
  assert.equal(usages().length, 2, 'moving the link to a sibling must drop the carried credit');
  await save({ body });
  assert.equal(usages().length, 2, 'restoring text alone cannot revive an old credit');
  await save({ body: 'Only the later volume remains.' });
  assert.equal(usages().length, 2);
  assert.notEqual(usages().at(-1)?.fields?.revision, (await current()).revision);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_FACT|example\.test/u);
});

test('the final-file credit metric joins raw saved revisions and redacted diagnostics separately', () => {
  const revision = 'a'.repeat(64);
  const taskId = randomUUID(),
    runId = randomUUID(),
    callId = randomUUID(),
    bootId = randomUUID();
  const actual = { runId, callId, docType: 'outline', documentRef: 'outline/outline', revision };
  const salt = new Uint8Array(32).fill(1);
  const commit = validateDiagnostic(
    'worker',
    { event: 'workspace.document.committed', fields: { ...actual, operation: 'write' } },
    salt,
  );
  const credited = validateDiagnostic(
    'worker',
    { event: 'task.finding_committed', fields: { ...actual, taskId } },
    salt,
  );
  assert.ok(commit && credited);
  assert.notEqual(credited.fields.revision, revision);
  assert.equal(credited.fields.revision, commit.fields.revision);
  const logs: Log[] = [commit, credited].map((row, logSeq) => ({
    ...row,
    logSeq,
    bootId,
    source: 'worker',
  }));
  const probe: FindingProbeRow = {
    event: 'credit',
    time: 0,
    taskId,
    callId,
    document: findingFileKey(ref.type, ref.id),
    revision,
  };
  assert.deepEqual(finalFindingCredits([{ ...ref, revision }], logs, [probe]), [probe]);
  assert.deepEqual(finalFindingCredits([{ ...ref, revision: 'b'.repeat(64) }], logs, [probe]), []);
  assert.deepEqual(finalFindingCredits([{ ...ref, revision }], [logs[1]], [probe]), []);
  assert.deepEqual(
    finalFindingCredits([{ ...ref, revision }], logs, [{ ...probe, taskId: randomUUID() }]),
    [],
  );
});

test('retained credits distinguish target, secondary, legacy and independent review in the same batch', () => {
  const bootId = randomUUID(),
    runId = randomUUID(),
    callId = randomUUID();
  const docs = [ref, { type: 'subject' as const, id: 'fact' }].map((doc, i) => ({
    ...doc,
    revision: (i ? 'a' : 'b').repeat(64),
  }));
  const rows: Log[] = [];
  const probe: FindingProbeRow[] = [];
  const reviews = [];
  const emit = (event: string, fields: DiagnosticFields) => {
    const safe = validateDiagnostic(
      'worker',
      { event, fields: { runId, ...fields } },
      new Uint8Array(32),
    );
    assert.ok(safe, event);
    rows.push({ ...safe, logSeq: rows.length, bootId, source: 'worker' });
  };
  for (const [i, doc] of docs.entries()) {
    const taskId = randomUUID(),
      creditId = randomUUID(),
      findingId = randomUUID();
    const key = { taskId, findingId };
    const target = i === 0;
    const file = {
      callId,
      docType: doc.type,
      documentRef: doc.type + '/' + doc.id,
      revision: doc.revision,
    };
    emit('task.finding_ready', {
      ...key,
      sourceKind: target ? 'target' : 'secondary',
      applicability: 'direct',
      qualified: target,
    });
    emit('task.finding_dispatch', { ...key, spanId: randomUUID(), source: 'notice' });
    emit('workspace.document.committed', { ...file, operation: 'write' });
    emit('task.finding_committed', { ...file, ...key, creditId });
    probe.push({
      event: 'credit',
      time: 0,
      taskId,
      callId,
      creditId,
      planningFinding: true,
      document: findingFileKey(doc.type, doc.id),
      revision: doc.revision,
    });
    reviews.push({ creditId, publisher: true, edition: true, supportsClaim: true });
  }
  const retained = finalFindingCredits(docs, rows, probe);
  const credits = planningCredits(retained, rows);
  assert.equal(reviewedContributions(credits).verifiedOfficialTasks, null);
  assert.equal(
    reviewedContributions(credits, [{ ...reviews[0], edition: false }]).verifiedOfficialTasks,
    0,
  );
  assert.deepEqual(reviewedContributions(credits, reviews), {
    retainedFindings: 2,
    retainedTasks: 2,
    candidateTasks: 1,
    candidateFindings: 1,
    verifiedOfficialTasks: 1,
  });
  const removed = finalFindingCredits(docs.slice(1), rows, probe);
  assert.equal(reviewedContributions(planningCredits(removed, rows), reviews).candidateTasks, 0);
  assert.equal(
    planningCredits(
      retained,
      rows.filter((r) => r.event !== 'task.finding_dispatch'),
    ).length,
    0,
  );
  assert.equal(
    planningCredits(
      retained,
      rows.filter((r) => r.event !== 'task.finding_ready'),
    ).length,
    0,
  );
  assert.equal(
    planningCredits(
      retained.map((p) => ({ ...p, creditId: undefined })),
      rows,
    ).length,
    0,
  );
  assert.equal(planningCredits([], rows).length, 0);
});
