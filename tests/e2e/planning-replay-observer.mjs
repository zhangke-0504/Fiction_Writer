// Loaded only in a throwaway Electron test build. This private offline-review input
// is neither a diagnostic stream nor conversation history. No prompts, queries,
// headers, model traces, manuscript, attachment, or unprojected result objects.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

const scratch =
  process.env.FW_E2E === '1' &&
  process.env.FW_TEST_ROOT &&
  process.env.FW_DELEGATED_EVIDENCE_REPLAY === '1'
    ? join(process.env.FW_TEST_ROOT, 'replay-private', 'observations.ndjson')
    : undefined;
const located = new WeakMap();
const calls = new WeakMap();
const key = (id) => createHash('sha256').update(id).digest('hex');
function store(row) {
  if (scratch) appendFileSync(scratch, JSON.stringify(row) + '\n', { mode: 0o600 });
}

export function replayPage(spanId, callId, tool, result) {
  if (tool !== 'web_fetch' || !result.ok) return;
  const page = result.value;
  if (page?.kind !== 'planning-source' || !page.paragraphs.length) return;
  const url = new URL(page.url);
  url.hash = '';
  const fingerprint = key(url.href);
  // Separate URLs differing only in tracking parameters are not independent corroboration.
  store({
    kind: 'page',
    spanId,
    callId,
    sourceId: page.sourceId,
    fingerprint,
    host: url.hostname,
    path: url.pathname,
    sourceKind: page.sourceKind,
    paragraphs: page.paragraphs.map(({ paragraph, text }) => ({ paragraph, text })),
  });
}
export function replayCall(args, callId) {
  calls.set(args, callId);
}
// Offsets are UTF-16 code units within the first and last fragments (end exclusive).
export function replayRange(rows, start, length) {
  let fromParagraph, startOffset;
  for (const { paragraph, text } of rows) {
    if (fromParagraph === undefined && start < text.length) {
      fromParagraph = paragraph;
      startOffset = start;
    }
    if (start + length <= text.length)
      return { fromParagraph, startOffset, toParagraph: paragraph, endOffset: start + length };
    start -= text.length;
  }
}
export function replayLocate(finding, source, item) {
  const locator =
    item.paragraph !== undefined
      ? { kind: 'paragraph', paragraph: item.paragraph }
      : { kind: item.sourceId ? 'snapshot' : 'url', ...source.replayRange };
  located.set(finding, { sourceId: source.sourceId, locator });
}
export function replayReport(taskId, outcome, args) {
  if (!outcome) return;
  store({
    kind: 'report',
    taskId,
    callId: calls.get(args),
    findings: outcome.added.map((item) => ({
      key: key(item.findingId),
      ...located.get(item),
      point: item.point,
      claim: item.claim,
      excerpt: item.excerpt,
      version: item.version,
      qualified: item.qualified,
    })),
  });
}
export function replayCredit(id, creditId) {
  try {
    store({ kind: 'credit', key: key(id), creditId });
  } catch {}
  return creditId;
}
