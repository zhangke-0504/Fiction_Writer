import type {
  RunInfo,
  RuntimeChange,
  RuntimeProjection,
  RuntimeRow,
  RuntimeScope,
  RuntimeView,
  SessionView,
} from './contracts.js';

export const runtimeProtocol = 1;
export interface ProjectedRuntime extends RuntimeScope, RuntimeView {
  version: number;
  sessions: RuntimeRow[];
}

export function summaryRun(run: RunInfo): RunInfo {
  const { id, status, taskOutcome } = run;
  return { id, status, ...(status === 'completed' && taskOutcome && { taskOutcome }) };
}

export function conversationRun(run: RunInfo): RunInfo {
  const { preview: _, ...rest } = run;
  return rest;
}

/** Select before the transport copies anything. The full snapshot adapter uses the same shape. */
export function scopedSession(
  view: SessionView,
  scope: RuntimeScope,
  hasAuthorMessage?: boolean,
): SessionView | undefined {
  const { session, run } = view;
  if (!scope.bookId || scope.bookId !== session.bookId) return;
  const selected = scope.scope === 'panel' && session.id === scope.sessionId;
  if (scope.scope === 'book' && (run?.status !== 'running' || session.missing)) return;
  const visible = run && (selected ? conversationRun(run) : summaryRun(run));
  if (
    scope.scope === 'book' &&
    visible &&
    run?.preview?.bookId === scope.bookId &&
    run.preview.chapterId === scope.chapterId
  )
    visible.preview = run.preview;
  return {
    session,
    hasAuthorMessage:
      hasAuthorMessage ?? view.messages.some((m) => m.role === 'user' && !!m.text.trim()),
    messages: selected ? view.messages : [],
    streaming: selected ? view.streaming : '',
    run: visible,
  };
}

export function projectSnapshot(snapshot: RuntimeView, scope: RuntimeScope): RuntimeView {
  const sessions: SessionView[] = [];
  for (const view of snapshot.sessions) {
    const row = scopedSession(view, scope);
    if (row) sessions.push(row);
  }
  return { workerId: snapshot.workerId, cursor: snapshot.cursor, sessions };
}

function sameScope(a: RuntimeScope, b: RuntimeScope) {
  return (
    a.scope === b.scope &&
    a.bookId === b.bookId &&
    a.sessionId === b.sessionId &&
    a.chapterId === b.chapterId
  );
}

function applyChange(rows: RuntimeRow[], scope: RuntimeScope, change: RuntimeChange): boolean {
  const { sessionId, generation, runId, operation: op } = change;
  const i = rows.findIndex((r) => r.session.id === sessionId);
  const row = rows[i];
  if (row && row.generation !== generation) return false;
  if (op.kind === 'remove') {
    if (row) rows.splice(i, 1);
    return true;
  }
  if (op.kind === 'create' || op.kind === 'run') {
    if (op.session.bookId !== scope.bookId || op.session.id !== sessionId) return false;
    if (op.kind === 'create') {
      if (row || scope.scope !== 'panel') return false;
      rows.push({
        session: op.session,
        generation,
        hasAuthorMessage: false,
        messages: [],
        streaming: '',
        run: undefined,
      });
    } else {
      if (op.run.id !== runId) return false;
      const { session, run, hasAuthorMessage, final } = op;
      if (scope.scope === 'book') {
        if (run.status === 'running') {
          if (row) return false;
          // Active runs may start in a different order from their sessions.
          const index = rows.findIndex((entry) => entry.generation > generation);
          rows.splice(index < 0 ? rows.length : index, 0, {
            session,
            generation,
            hasAuthorMessage,
            messages: [],
            streaming: '',
            run,
          });
        } else {
          if (!row || row.run?.id !== runId) return false;
          rows.splice(i, 1);
        }
      } else {
        if (!row || (run.status !== 'running' && row.run?.id !== runId)) return false;
        if (final && (scope.sessionId !== sessionId || row.messages.length !== final.index))
          return false;
        rows[i] = {
          ...row,
          session,
          hasAuthorMessage,
          run,
          streaming: '',
          messages: final ? [...row.messages, final.line] : row.messages,
        };
      }
    }
    return true;
  }
  if (!row || row.run?.id !== runId || row.run?.status !== 'running') return false;
  const run = row.run;
  const selected = scope.scope === 'panel' && sessionId === scope.sessionId;
  switch (op.kind) {
    case 'title':
      rows[i] = { ...row, session: { ...row.session, label: op.title }, hasAuthorMessage: true };
      break;
    case 'activity':
      if (!selected || op.run.id !== runId || op.run.status !== 'running') return false;
      rows[i] = { ...row, run: op.run };
      break;
    case 'line': {
      const { index, line } = op.message;
      if (!selected || index !== row.messages.length) return false;
      rows[i] = {
        ...row,
        ...(op.title && { session: { ...row.session, label: op.title }, hasAuthorMessage: true }),
        messages: [...row.messages, line],
        streaming: line.role === 'assistant' ? '' : row.streaming,
      };
      break;
    }
    case 'stream':
      if (!selected || op.offset !== row.streaming.length) return false;
      rows[i] = { ...row, streaming: op.text === null ? '' : row.streaming + op.text };
      break;
    case 'preview': {
      const value = op.value;
      if (
        scope.scope !== 'book' ||
        (value && (value.bookId !== scope.bookId || value.chapterId !== scope.chapterId))
      )
        return false;
      const next = { ...run };
      if (value) next.preview = value;
      else delete next.preview;
      rows[i] = { ...row, run: next };
      break;
    }
    case 'splice': {
      const preview = run.preview;
      if (
        !preview ||
        scope.scope !== 'book' ||
        op.chapterId !== scope.chapterId ||
        op.base !== preview.base ||
        op.length !== preview.content.length ||
        op.from < 0 ||
        op.to < op.from ||
        op.to > op.length
      )
        return false;
      const content = preview.content.slice(0, op.from) + op.text + preview.content.slice(op.to);
      rows[i] = { ...row, run: { ...run, preview: { ...preview, content } } };
      break;
    }
    default:
      return false;
  }
  return true;
}

/** An invalid batch is discarded as a whole. No mutation is visible until the last change validates. */
export function mergeRuntime(
  previous: ProjectedRuntime | undefined,
  projection: RuntimeProjection,
): ProjectedRuntime | undefined {
  const { workerId, cursor, scope, bookId, sessionId, chapterId, protocol, base, version, changes } =
    projection;
  if (protocol !== runtimeProtocol || !Number.isSafeInteger(version) || version < 0) return;
  if (previous && (!sameScope(previous, projection) || previous.workerId !== workerId)) return;
  if (previous && (version < previous.version || cursor < previous.cursor)) {
    if (version <= previous.version && cursor <= previous.cursor) return previous;
    return;
  }
  const next = { workerId, cursor, scope, bookId, sessionId, chapterId, version };
  if (base === undefined) {
    if (!Array.isArray(projection.sessions) || changes) return;
    if (projection.sessions.some((row) => row.session.bookId !== bookId)) return;
    return { ...next, sessions: projection.sessions };
  }
  if (!previous || !Array.isArray(changes) || projection.sessions || changes.length !== projection.count)
    return;
  if (version === previous.version) return { ...next, sessions: previous.sessions };
  if (base !== previous.version) return;
  const sessions = changes.length ? previous.sessions.slice() : previous.sessions;
  let seen = base;
  for (const change of changes) {
    if (
      !Number.isSafeInteger(change.version) ||
      change.version <= seen ||
      change.version > version ||
      !applyChange(sessions, projection, change)
    )
      return;
    seen = change.version;
  }
  return { ...next, sessions };
}
