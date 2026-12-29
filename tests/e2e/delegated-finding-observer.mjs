// Imported only by the diagnostic's isolated build. Store booleans and opaque identities, never payloads.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const { FW_PROBE_TRACE: trace, FW_PROBE_MARKER: marker, FW_PROBE_SOURCE: source } = process.env;
const has = (text, term) => typeof text === 'string' && typeof term === 'string' && text.includes(term);
const ref = ({ type, id }) =>
  createHash('sha256')
    .update(JSON.stringify([type, id]))
    .digest('hex');
const reported = new Set();

function record(event, fields) {
  if (trace) appendFileSync(trace, JSON.stringify({ event, time: Date.now(), ...fields }) + '\n');
}

try {
  record('ready', {});
} catch {}

export function observeSummary(taskId, report) {
  const hasFact = has(report.summary, marker) || has(report.candidate, marker);
  const hasReadSource = (report.webSources ?? []).some(
    ({ kind, url }) => kind === 'read' && url === source,
  );
  if (hasFact && hasReadSource) reported.add(taskId);
  record('summary', { taskId, hasFact, hasReadSource });
}

export function observeMain(spanId, history, tools, system) {
  const text = JSON.stringify(history);
  record('main', {
    spanId,
    hasFact: has(text, marker),
    hasReportedTaskId: [...reported].some((taskId) => text.includes(taskId)),
    systemExplainsPlacement: has(system, 'operations[].taskFindings'),
    toolExplainsPlacement: tools.some(
      ({ name, description }) =>
        name === 'book_apply_changes' && has(description, 'operations[].taskFindings'),
    ),
    hasAttributionField: tools.some(
      ({ name, schema }) =>
        name === 'book_apply_changes' &&
        !!schema.properties?.operations?.items?.properties?.taskFindings,
    ),
  });
}

export function observeOffer(spanId, callId, args) {
  for (const op of Array.isArray(args.operations) ? args.operations : []) {
    if (!op || typeof op !== 'object') continue;
    const text = [op.body, op.append].filter((value) => typeof value === 'string').join('\n');
    const topLevel = Object.hasOwn(args, 'taskFindings');
    const perOperation = Object.hasOwn(op, 'taskFindings');
    const marks = Array.isArray(op.taskFindings) ? op.taskFindings : [];
    const placement = topLevel
      ? perOperation
        ? 'both'
        : 'top-level'
      : perOperation
        ? 'operation'
        : 'absent';
    record('offer', {
      spanId,
      callId,
      document: ref(op),
      hasFact: has(text, marker),
      hasSource: has(text, source),
      placement,
      joinsDeliveredSource: marks.some((m) => reported.has(m?.taskId) && m?.url === source),
      quoteIsInProposedBody: marks.some(
        (m) => typeof m?.quote === 'string' && !!m.quote.trim() && text.includes(m.quote.trim()),
      ),
    });
  }
}

export function observeCommit(callId, document, revision, body) {
  record('saved', {
    callId,
    document: ref(document),
    revision,
    hasFact: has(body, marker),
    hasSource: has(body, source),
  });
}

export function observeCredit(callId, document, revision, taskId, planningFinding, creditId) {
  record('credit', { callId, document: ref(document), revision, taskId, planningFinding, creditId });
}
