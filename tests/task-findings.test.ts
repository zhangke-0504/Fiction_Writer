import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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
