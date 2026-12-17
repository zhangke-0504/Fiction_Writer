import { ManuscriptSaves, documentKey } from '../src/manuscript-saves';
import { Drafts } from '../src/workspace-drafts';
import type { DesktopDocumentWrite, Manuscript } from '../shared/contracts';
import { test } from 'node:test';
import assert from 'node:assert/strict';

function clock() {
  let now = 0,
    serial = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    set(run: () => void, delay: number) {
      timers.set(++serial, { at: now + delay, run });
      return serial;
    },
    clear: (id: number) => timers.delete(id),
    tick(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      now = end;
    },
  };
}

function fixture() {
  const time = clock(),
    drafts = new Drafts();
  const doc: Manuscript = {
    id: 'one',
    type: 'chapter',
    fields: { title: '第一章', order: 1 },
    revision: 'r0',
    body: 'base',
  };
  let disk = doc;
  const writes: DesktopDocumentWrite[] = [];
  const gate = Promise.withResolvers<void>();
  const api = {
    async request<T>(method: string, args: unknown): Promise<T> {
      if (method === 'book.doc.read') return disk as T;
      const item = args as DesktopDocumentWrite;
      writes.push(item);
      await gate.promise;
      if (item.doc.revision !== disk.revision)
        return { error: 'Conflict', reason: 'conflict', committed: [], pending: [doc] } as T;
      disk = { ...item.doc, revision: 'r' + writes.length };
      return { committed: [doc], pending: [], committedRevision: disk.revision } as T;
    },
  };
  const saves = new ManuscriptSaves(drafts, api, true, time),
    key = documentKey('book', doc);
  return {
    saves,
    key,
    drafts,
    time,
    writes,
    gate,
    edit: (text: string) => saves.edit('book', 'title', doc, text),
    disk: () => disk,
    replace: (value: Manuscript) => {
      disk = value;
    },
    external: () => {
      disk = { ...disk, revision: 'external' };
    },
  };
}
test('idle delay, net-zero, continuous deadline and composition', async () => {
  const { time, saves, key, writes, edit, gate } = fixture();
  edit('x');
  time.tick(1999);
  edit('base');
  time.tick(2000);
  assert.equal(writes.length, 0);
  saves.composition(key, true);
  edit('ni');
  time.tick(16000);
  saves.leave(key);
  assert.equal(writes.length, 0);
  edit('你');
  saves.composition(key, false);
  assert.equal(writes[0].doc.body, '你');
  gate.resolve();
  await saves.flush();
  const b = fixture();
  for (let i = 0; i < 15; i++) {
    b.edit(String(i));
    b.time.tick(999);
    b.time.tick(1);
  }
  assert.equal(b.writes.length, 1);
  assert.equal(b.writes[0].doc.body, '14');
  b.gate.resolve();
  await b.saves.flush();
});
test('manual, idle and leave coalesce; 100 edits including undo to original survive a delayed write', async () => {
  const { time, saves, key, writes, edit, disk, gate } = fixture();
  edit('v1');
  time.tick(1999);
  assert.equal(writes.length, 0);
  time.tick(1);
  assert.equal(writes.length, 1);
  for (let i = 0; i < 100; i++) edit(String(i));
  edit('base');
  saves.manual(key);
  saves.leave(key);
  time.tick(30_000);
  assert.equal(writes.length, 1);
  gate.resolve();
  assert.equal(await saves.flush(), true);
  assert.deepEqual(
    writes.map((w) => [w.doc.body, w.doc.revision]),
    [
      ['v1', 'r0'],
      ['base', 'r1'],
    ],
  );
  assert.equal(disk().body, 'base');
});
test('disabling keeps the second draft manual without stopping the confirmed first save', async () => {
  const { saves, key, edit, time, writes, gate, drafts } = fixture();
  edit('v1');
  saves.leave(key);
  edit('v2');
  saves.leave(key);
  saves.setEnabled(false);
  gate.resolve();
  await saves.flush();
  saves.setEnabled(true);
  time.tick(20_000);
  saves.leave(key);
  assert.equal(writes.length, 1);
  assert.equal(drafts.get(key)?.base, 'r1');
  assert.equal(drafts.get(key)?.text, 'v2');
});

test('each edit binds its count and tracked ranges to the same draft, without sending UI markers', async () => {
  const { saves, drafts, disk, key, gate, writes } = fixture();
  const a = { characters: 1 };
  const b = { characters: 2 };
  const first = [{ from: 0, to: 1, source: 'old', tail: false, deletion: false }];
  const last = [{ ...first[0], from: 2, to: 3 }];
  const doc = disk();
  saves.edit('book', 'title', doc, '甲', first, a);
  const firstGeneration = drafts.get(key)!.generation;
  saves.manual(key);
  saves.edit('book', 'title', doc, '😀甲', last, b);
  const latest = drafts.get(key)!;
  assert.equal(latest.edit, b);
  assert.notEqual(latest.generation, firstGeneration);
  assert.deepEqual(writes[0].review, { base: 'r0', generation: firstGeneration, ranges: first });
  assert.equal(writes[0].doc.body, '甲');
  assert.equal('edit' in drafts.snapshot('book')[0], false);
  saves.leave(key);
  gate.resolve();
  assert.equal(await saves.flush(), true);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].doc.body, '😀甲');
  assert.equal(writes[1].review?.base, 'r1');
  assert.deepEqual(writes[1].review?.ranges, last);
  assert.equal(drafts.has(key), false);
});
for (const reason of ['conflict', 'worker', 'readback'] as const)
  test('stop on ' + reason + ' without replaying newer text', async () => {
    const { saves, key, edit, gate, drafts, time, writes, external } = fixture();
    edit('sent');
    saves.leave(key);
    edit('new');
    if (reason === 'worker') saves.backendReset();
    else if (reason === 'conflict') external();
    else {
      gate.resolve();
      await Promise.resolve();
      external();
    }
    gate.resolve();
    assert.equal(await saves.flush(), false);
    saves.leave(key);
    time.tick(60000);
    assert.equal(writes.length, 1);
    assert.equal(drafts.get(key)?.text, 'new');
    assert.equal(drafts.get(key)?.base, 'r0');
    assert.ok(saves.state(key)?.problem);
  });
test('protected blanks and pending property edits never flush automatically', async () => {
  const { saves, key, edit, gate, time, writes } = fixture();
  edit(' ');
  time.tick(2000);
  assert.equal(saves.state(key)?.problem, 'manual');
  edit('ordinary');
  const pause = saves.pause([key]);
  time.tick(16000);
  saves.leave(key);
  assert.equal(writes.length, 0);
  pause.resume();
  time.tick(2000);
  gate.resolve();
  await saves.flush();
  assert.equal(writes.length, 1);
});

test('review pause discards pre-undo text and schedules only the remaining confirmed draft', async () => {
  const { saves, drafts, edit, time, writes, key, disk, gate, replace } = fixture();
  edit('old target + independent sentence');
  const lock = saves.pause([key, key]);
  await lock.ready;
  saves.leave(key);
  time.tick(3000);
  assert.equal(writes.length, 0);
  const latest = { ...disk(), revision: 'after-undo', body: 'restored' };
  const gen = drafts.get(key)!.generation!;
  const text = 'restored + independent sentence';
  assert.ok(
    await drafts.reconcileReview(
      'book',
      { doc: latest, generation: gen, before: 'r0', after: latest.revision, body: latest.body, text },
      async () => latest,
    ),
  );
  replace(latest);
  saves.reviewCommitted('book', latest);
  lock.resume();
  time.tick(1999);
  assert.equal(writes.length, 0);
  time.tick(1);
  assert.equal(writes[0].doc.body, text);
  assert.equal(writes[0].doc.revision, 'after-undo');
  gate.resolve();
  assert.ok(await saves.flush());
  assert.equal(disk().body, text);
});

test('a failed review stays paused across blur, and removal cannot resurrect old content', async () => {
  const { saves, edit, time, writes, key } = fixture();
  edit('recoverable');
  const lock = saves.pause([key]);
  lock.resume([key]);
  time.tick(3000);
  saves.leave(key);
  assert.equal(await saves.flush(), false);
  assert.equal(writes.length, 0);
  saves.invalidate('book');
  saves.manual(key);
  assert.equal(writes.length, 0);
  assert.equal(saves.drafts.get(key)?.text, 'recoverable');
});

test('a close attempt that timed out cannot flush edits made after cancellation', async () => {
  const { saves, key, edit, gate, writes, time } = fixture();
  const controller = new AbortController();
  edit('first');
  const closing = saves.flush(controller.signal);
  controller.abort();
  edit('second');
  gate.resolve();
  assert.equal(await closing, false);
  time.tick(1999);
  assert.equal(writes.length, 1);
  time.tick(1);
  assert.equal(writes[1].doc.body, 'second');
  await saves.flush();
  assert.equal(saves.state(key), undefined);
});
