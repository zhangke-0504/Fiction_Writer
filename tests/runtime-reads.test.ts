import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RuntimeReads } from '../src/runtime-reads';
import type { RuntimeProjection, RuntimeQuery, RuntimeScope, RuntimeView } from '../shared/contracts';
import { runtimeProtocol } from '../shared/runtime-projection';

const book: RuntimeScope = { bookId: 'atlas', scope: 'book', chapterId: 'one' };
const panel: RuntimeScope = { bookId: 'atlas', scope: 'panel', sessionId: 'first' };
const patch = (query: RuntimeQuery, n: number, workerId = 'worker'): RuntimeProjection => ({
  ...query,
  workerId,
  cursor: n,
  version: n,
  ...(query.base === undefined ? { sessions: [] } : { count: 0, changes: [] }),
});
const unexpected = async (): Promise<never> => {
  throw new Error('unplanned fallback');
};
const textEvent = { type: 'runtime-change', sessionId: 'first', bookId: 'atlas', kind: 'stream' };

test(
  'a held panel baseline cannot block the book or replay after a terminal wake',
  { timeout: 3000 },
  async () => {
    const gate = Promise.withResolvers<void>();
    const applied = Promise.withResolvers<void>();
    const active = Promise.withResolvers<void>();
    const queries: RuntimeQuery[] = [];
    const reads = new RuntimeReads({
      async project(q) {
        queries.push(q);
        if (q.scope === 'panel' && q.base === undefined) {
          await gate.promise;
          return patch(q, 1);
        }
        return patch(q, 2);
      },
      snapshot: unexpected,
    });
    const seen: number[] = [];
    const off = reads.subscribe(panel, (v) => {
      seen.push(v?.cursor ?? -1);
      applied.resolve();
    });
    const close = reads.subscribe(book, () => active.resolve());
    await active.promise;
    close();
    for (let i = 0; i < 12; i++) reads.wake(false, textEvent);
    reads.wake(false, { ...textEvent, kind: 'run', seq: 2 });
    gate.resolve();
    await applied.promise;
    off();
    assert.deepEqual(seen, [2]);
    assert.deepEqual(
      queries.map((q) => [q.scope, q.base]),
      [
        ['panel', undefined],
        ['book', undefined],
        ['panel', 1],
      ],
    );
  },
);

test(
  'ignored scopes consume no chat and a lost last push can be reconciled across views',
  { timeout: 3000 },
  async () => {
    const events: string[] = [];
    const first = Promise.withResolvers<void>();
    const caughtUp = Promise.withResolvers<void>();
    const reads = new RuntimeReads({
      project: async (q) => patch(q, q.base === undefined ? 1 : 2),
      snapshot: unexpected,
    });
    reads.started = (scope) => (_, view) => {
      if (scope === panel && view?.cursor === 2) reads.wake(false, undefined, scope);
    };
    const on = (name: string) => (v?: RuntimeView) => {
      events.push(name + v?.cursor);
      if (events.length === 2) first.resolve();
      if (name === 'book' && v?.cursor === 2) caughtUp.resolve();
    };
    const end = reads.subscribe(book, on('book'));
    const stop = reads.subscribe(panel, on('panel'));
    await first.promise;
    reads.wake(false, { ...textEvent, bookId: 'other' });
    reads.wake(false, { ...textEvent, sessionId: 'second' });
    reads.wake(false, textEvent);
    await caughtUp.promise;
    stop();
    end();
    assert.deepEqual(events, ['book1', 'panel1', 'panel2', 'book2']);
  },
);

test(
  'reject a missing delta and fall back to scoped snapshots when the protocol is incompatible',
  { timeout: 3000 },
  async () => {
    const requests: (number | undefined)[] = [];
    const first = Promise.withResolvers<void>();
    const last = Promise.withResolvers<RuntimeView>();
    const reads = new RuntimeReads({
      project: async (q) => {
        requests.push(q.base);
        if (requests.length === 1) return patch(q, 1);
        if (q.base !== undefined) return { ...patch(q, 3), count: 1 };
        return { ...patch(q, 3), protocol: runtimeProtocol + 1 };
      },
      snapshot: async (bookId) => ({
        workerId: 'worker',
        cursor: 3,
        sessions: ['first', 'second'].map((id) => ({
          session: { id, bookId: bookId!, cwd: '.', label: id, updated: '' },
          messages: [{ role: 'user' as const, text: 'synthetic' }],
          streaming: '',
        })),
      }),
    });
    const stop = reads.subscribe(panel, (v) => {
      if (v?.cursor === 1) first.resolve();
      else if (v) last.resolve(v);
    });
    await first.promise;
    reads.wake(false, textEvent);
    const result = await last.promise;
    stop();
    assert.deepEqual(requests, [undefined, 1, undefined]);
    assert.deepEqual(
      result.sessions.map((v) => v.messages.length),
      [1, 0],
    );
  },
);

test(
  'reset discards held old responses and a detached session cannot publish late',
  { timeout: 3000 },
  async () => {
    const gate = Promise.withResolvers<void>();
    const active = Promise.withResolvers<void>();
    const old = Promise.withResolvers<void>();
    const updates: string[] = [];
    let count = 0;
    const reads = new RuntimeReads({
      async project(q) {
        if (q.sessionId === 'detached') {
          await old.promise;
          return patch(q, 400, 'detached');
        }
        if (count++ === 0) {
          await gate.promise;
          return patch(q, 500, 'old');
        }
        return patch(q, 1, 'new');
      },
      snapshot: unexpected,
    });
    const record = (view?: RuntimeView) => {
      if (!view) return;
      updates.push(view.workerId!);
      active.resolve();
    };
    const detach = reads.subscribe({ ...panel, sessionId: 'detached' }, record);
    detach();
    const off = reads.subscribe(panel, record);
    reads.wake(true);
    old.resolve();
    gate.resolve();
    await active.promise;
    off();
    assert.deepEqual(updates, ['new']);
  },
);
