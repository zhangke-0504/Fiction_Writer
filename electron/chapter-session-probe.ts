import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChapterDeadlineTrial } from './agent/provider.js';
import type { RunContext } from './agent/runs.js';
import type { WorkspaceService } from './workspace.js';

// Only installed by a non-packaged FW_E2E worker in a dedicated trial root.
export type SessionTarget = 1 | 10;
export const sessionSendLimit = 48;
export const sendLimitFor = (target: SessionTarget) => (target === 10 ? 64 : sessionSendLimit);
export const sessionProbeFile = 'chapter-session.jsonl';
export function chapterSessionProbe(
  arm: string,
  stateRoot: string,
  stop: () => Promise<void>,
  target: SessionTarget = 1,
) {
  if (arm !== 'A' && arm !== 'B') throw new Error('Unknown header trial arm');
  const file = join(stateRoot, sessionProbeFile);
  const record = (entry: object) => appendFileSync(file, JSON.stringify(entry) + '\n');
  let sends = 0,
    stopped = false;
  const totals = new Map<string, number>();
  const finish = (reason: 'limit' | 'chapter' | 'unexpected' | 'io') => {
    if (stopped) return;
    stopped = true;
    // stop() synchronously signals cancellation, but waits for this very Run to finish.
    void stop().catch(() => {});
    record({ reason, sends });
  };
  const provider: ChapterDeadlineTrial = {
    policy: arm === 'A' ? 'baseline' : 'headers',
    send(url, init, spanId, policy) {
      init.signal?.throwIfAborted();
      if (stopped || sends >= sendLimitFor(target)) {
        finish('limit');
        throw new Error('Trial stopped');
      }
      const pending = fetch(url, init);
      sends++;
      try {
        record({ spanId, policy: policy ?? null });
      } catch {
        finish('io');
      }
      return pending;
    },
    onUsage(spanId, usage) {
      totals.set(spanId, usage);
    },
  };
  function attach(ctx: RunContext, workspace: WorkspaceService) {
    const persist = ctx.recordTool;
    const bookId = ctx.session.bookId;
    if (!persist || !bookId) throw new Error('Expected a novel session');
    const byOrder = new Map<number, string>();
    // The diagnostic call UUID and the persisted receipt reference are different identifiers.
    // Tie them via the committed revision in memory, before the logger salts document IDs.
    const commits = new Map<string, { callId: string; revision: string }>();
    const report = ctx.diagnostic;
    ctx.diagnostic = (event, fields) => {
      report?.(event, fields);
      if (
        event === 'workspace.document.committed' &&
        fields?.lane === 'draft' &&
        fields.docType === 'chapter' &&
        typeof fields.callId === 'string' &&
        typeof fields.documentRef === 'string' &&
        typeof fields.revision === 'string'
      ) {
        commits.set(fields.documentRef, { callId: fields.callId, revision: fields.revision });
      }
    };
    ctx.recordTool = async (receipt) => {
      await persist(receipt);
      if (receipt.tool !== 'book_generate_chapter') return;
      const chapter = receipt.commits.find((c) => c.type === 'chapter' && c.operation === 'write');
      if (!chapter) return;
      try {
        const saved = await workspace.readSavedDocument(bookId, chapter);
        const order = saved.fields.order;
        if (
          receipt.outcome !== 'ok' ||
          receipt.commitCount !== 1 ||
          !order ||
          !Number.isSafeInteger(order) ||
          order < 1 ||
          order > target ||
          saved.revision !== chapter.revision ||
          !saved.body.trim() ||
          (byOrder.has(order) && byOrder.get(order) !== chapter.id) ||
          (!byOrder.has(order) && [...byOrder.values()].includes(chapter.id))
        )
          return finish('unexpected');
        const commit = commits.get('chapter/' + chapter.id);
        if (commit?.revision === saved.revision)
          record({ order, callId: commit.callId, callRef: receipt.callRef });
        byOrder.set(order, chapter.id);
        if (byOrder.size === target) finish('chapter');
      } catch {
        finish('io');
      }
    };
  }
  function flush() {
    for (const [spanId, usage] of totals) record({ spanId, usage });
    totals.clear();
  }
  return { provider, attach, flush };
}
