import { readReceipt } from '../../electron/agent/tool-receipts.js';
import type { Manuscript } from '../../shared/contracts.js';
import type { Log } from './diagnostic-files.js';

export const sequenceChapterCount = 50;

export function evaluateSequenceDelivery(
  documents: Manuscript[],
  history: string,
  logs: Log[],
  runIds: ReadonlySet<string>,
) {
  const revisions = new Set<string>();
  for (const line of history.split('\n')) {
    let row: { toolReceipt?: unknown };
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const receipt = readReceipt(row.toolReceipt);
    if (!receipt || !runIds.has(receipt.runId)) continue;
    for (const commit of receipt.commits) {
      if (commit.operation === 'write' && commit.revision)
        revisions.add(`${commit.type}/${commit.id}/${commit.revision}`);
    }
  }
  const hasReceipt = ({ type, id, revision }: Manuscript) => revisions.has(`${type}/${id}/${revision}`);
  const countSaved = (type: Manuscript['type']) =>
    documents.filter((doc) => doc.type === type && doc.body.trim() && hasReceipt(doc)).length;
  const chapters = documents.filter(({ type }) => type === 'chapter');
  const orders = chapters.map(({ fields }) => fields.order ?? 0).sort((a, b) => a - b);
  const counts = {
    outlines: countSaved('outline'),
    subjects: documents.filter(({ type, body }) => type === 'subject' && body.trim()).length,
    clues: documents.filter(({ type, body }) => type === 'clue' && body.trim()).length,
    catalog: chapters.length,
    prose: chapters.filter(({ body }) => body.trim()).length,
    receiptedProse: countSaved('chapter'),
  };
  const rows = logs.filter(({ fields }) => runIds.has(fields.runId));
  const dispatches = rows.filter(({ event }) => event === 'model.budget_dispatched');
  const effortMismatches = dispatches.filter(
    ({ fields }) =>
      fields.thinkingOption !== 'max' ||
      fields.dispatchedThinkingOption !== 'max' ||
      fields.thinkingMapping !== 'mapped',
  ).length;
  const finished = new Map(
    rows
      .filter(({ event }) => event === 'run.finished')
      .map(({ fields }) => [fields.runId, { outcome: fields.outcome, reason: fields.reason }]),
  );

  // A long catalog batch can exceed the number of commits retained in one receipt.
  // Diagnostic document IDs and revisions can be paired within the same boot.
  const generationCall = (row: Log) => `${row.bootId}/${row.fields.runId}/${row.fields.callId}`;
  const generationCalls = new Set(
    rows
      .filter(({ event, fields }) => event === 'chapter.generation.started' && fields.callId)
      .map(generationCall),
  );
  const catalog = new Set<string>();
  const milestones = new Set<string>();
  let orderViolation: string | undefined;
  for (const row of rows) {
    const { event, fields } = row;
    if (
      event !== 'workspace.document.committed' ||
      fields.operation !== 'write' ||
      !fields.documentRef ||
      !fields.revision
    )
      continue;
    const type = fields.docType;
    if (type === 'outline') milestones.add('outline');
    if (type === 'subject') {
      if (!milestones.has('outline')) orderViolation ??= '主体在大纲之前写入';
      milestones.add('subject');
    }
    if (type === 'clue') {
      if (!milestones.has('subject')) orderViolation ??= '伏笔在主体之前写入';
      milestones.add('clue');
    }
    if (type !== 'chapter') continue;
    if (!milestones.has('clue')) orderViolation ??= '目录在伏笔之前写入';
    if (generationCalls.has(generationCall(row))) {
      if (catalog.size < sequenceChapterCount) orderViolation ??= '50 章目录尚未写齐时已经写入正文';
      milestones.add('prose');
      continue;
    }
    catalog.add(`${row.bootId}/${fields.documentRef}`);
  }
  const complete =
    !orderViolation &&
    !effortMismatches &&
    dispatches.length > 0 &&
    milestones.has('outline') &&
    milestones.has('subject') &&
    milestones.has('clue') &&
    milestones.has('prose') &&
    catalog.size === sequenceChapterCount &&
    counts.outlines > 0 &&
    counts.subjects > 0 &&
    counts.clues > 0 &&
    orders.length === sequenceChapterCount &&
    orders.every((order, index) => order === index + 1) &&
    new Set(chapters.map(({ id }) => id)).size === sequenceChapterCount &&
    counts.receiptedProse === sequenceChapterCount;
  return { counts, orderViolation, dispatches: dispatches.length, effortMismatches, finished, complete };
}
