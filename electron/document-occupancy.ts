import type { DocRef, DocumentBusy } from '../shared/contracts.js';
import type { EditReviewRun } from '../shared/edit-review.js';
import { DiagnosticFailure } from './diagnostics/trace.js';
import { docKey } from './documents.js';

const keyFor = (bookId: string, ref: DocRef) => {
  const key = bookId + '/' + docKey(ref);
  return process.platform === 'win32' ? key.toLowerCase() : key;
};
type Operation = { sessionId: string; stage: 'writing' | 'decision' };
const messages = {
  writing: ['documentBusyWriting', '正在修改'],
  pending: ['documentBusyPending', '还有待审改动'],
  decision: ['documentBusyDecision', '正在处理保留或撤回'],
} as const;

export class DocumentBusyError extends DiagnosticFailure {
  constructor(readonly busy: DocumentBusy) {
    const document = busy.title || docKey(busy.document);
    const session = busy.owners.map(({ label, sessionId }) => label || sessionId).join('、');
    const [id, phase] = messages[busy.stage];
    super(
      'document_busy',
      '「' + document + '」在会话「' + session + '」中' + phase + '，本次未修改。',
      { feedback: { id, params: { document, session } } },
    );
  }
}

export class DocumentOccupancy {
  private readonly operations = new Map<string, Set<Operation>>();
  private readonly pending = new Map<string, Map<string, string>>();
  private readonly runKeys = new Map<string, Set<string>>();

  constructor(private readonly sessionLabel: (id: string) => string | undefined = () => undefined) {}

  reserve(
    bookId: string,
    sessionId: string,
    documents: DocRef[],
    stage: Operation['stage'] = 'writing',
  ) {
    const keys = new Map(documents.map(({ type, id }) => [keyFor(bookId, { type, id }), { type, id }]));
    if (stage === 'writing') {
      for (const [key, document] of keys) {
        const active = [...(this.operations.get(key) ?? [])].filter((op) => op.sessionId !== sessionId);
        const pending = [...(this.pending.get(key)?.values() ?? [])];
        const owners = new Set([
          ...active.map((op) => op.sessionId),
          ...pending.filter((id) => id !== sessionId),
        ]);
        if (owners.size) {
          if (new Set(pending).size > 1) for (const id of pending) owners.add(id);
          throw new DocumentBusyError({
            document,
            owners: [...owners].map((id) => ({ sessionId: id, label: this.sessionLabel(id) })),
            stage: active.some((op) => op.stage === 'decision')
              ? 'decision'
              : active.length
                ? 'writing'
                : 'pending',
          });
        }
      }
    }
    const op = { sessionId, stage };
    for (const key of keys.keys()) {
      const operations = this.operations.get(key) ?? new Set<Operation>();
      operations.add(op);
      this.operations.set(key, operations);
    }
    return () => {
      for (const key of keys.keys()) {
        const operations = this.operations.get(key);
        operations?.delete(op);
        if (!operations?.size) this.operations.delete(key);
      }
    };
  }

  setPending({ bookId, sessionId, runId }: EditReviewRun, documents: DocRef[]) {
    const keys = new Set(documents.map((ref) => keyFor(bookId, ref)));
    for (const key of this.runKeys.get(runId) ?? []) {
      if (keys.has(key)) continue;
      const owners = this.pending.get(key)!;
      owners.delete(runId);
      if (!owners.size) this.pending.delete(key);
    }
    for (const key of keys) {
      const owners = this.pending.get(key) ?? new Map<string, string>();
      owners.set(runId, sessionId);
      this.pending.set(key, owners);
    }
    if (keys.size) this.runKeys.set(runId, keys);
    else this.runKeys.delete(runId);
  }
}
