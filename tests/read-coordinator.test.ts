import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { ReadCoordinator, isReadCancelled } from '../src/read-coordinator';
import type { ViewRead, ReadCoverage, ViewReadMethod } from '../shared/rpc';

function setup() {
  const starts: {
    method: string;
    demand: ViewRead;
    coverage?: ReadCoverage;
    reply: ReturnType<typeof Promise.withResolvers<{ coverage: ReadCoverage; value: string }>>;
  }[] = [];
  const cancelled: string[] = [];
  const calls: string[] = [];
  const reads = new ReadCoordinator({
    start(method: ViewReadMethod, _args, read) {
      const reply = Promise.withResolvers<{ coverage: ReadCoverage; value: string }>();
      starts.push({ method, demand: { ...read }, reply });
      return reply.promise;
    },
    async extend(read) {
      const scan = starts.find(({ demand }) => demand.id === read.id);
      if (!scan) return false;
      if (scan.coverage) return scan.coverage;
      scan.demand.generation = Math.max(scan.demand.generation, read.generation);
      scan.demand.reconcile ||= read.reconcile;
      return true;
    },
    async cancel({ id }) {
      cancelled.push(id);
    },
    metric(name) {
      calls.push(name);
    },
  });
  const begin = (index: number, startSeq = 0, workerId = 'worker') => {
    const scan = starts[index];
    scan.coverage = { ...scan.demand, startSeq, workerId };
  };
  const finish = (index: number) => {
    const scan = starts[index];
    assert.ok(scan.coverage);
    scan.reply.resolve({ coverage: scan.coverage, value: 'result' + index });
  };
  const navigation = (journalSeq?: number, generation = 0) =>
    reads.read(
      'book.navigation.read',
      { bookId: 'book' },
      { generation, workerId: 'worker', journalSeq },
    );
  return { reads, navigation, starts, cancelled, calls, begin, finish };
}

test('load, focus and a weaker trigger share initialization and keep the time check', async () => {
  const { reads, starts, begin, finish } = setup();
  const load = reads.read('library.list', {}, { generation: 0 });
  const focus = reads.read('library.list', {}, { generation: 1, reconcile: true });
  const ordinary = reads.read('library.list', {}, { generation: 1 });
  assert.equal(starts.length, 1);
  begin(0);
  assert.equal(starts[0].coverage?.reconcile, true);
  finish(0);
  const responses = await Promise.all([load.result, focus.result, ordinary.result]);
  assert.deepEqual(responses, Array(3).fill({ value: 'result0' }));
  assert.equal(starts.length, 1);
});

test('a later snapshot can be covered by the start cursor but not a subsequent focus', async () => {
  const { navigation, begin, finish, starts, cancelled, calls } = setup();
  const load = navigation();
  begin(0, 42);
  const overtook = navigation(42);
  load.release();
  await assert.rejects(load.result, isReadCancelled);
  await setImmediate();
  assert.equal(starts.length, 1);
  assert.deepEqual(cancelled, []);
  finish(0);
  assert.deepEqual(await overtook.result, { value: 'result0' });
  assert.equal(calls.filter((name) => name === 'shared').length, 1);
  const focus = navigation(undefined, 1);
  assert.equal(starts.length, 2);
  begin(1, 42);
  finish(1);
  assert.deepEqual(await focus.result, { value: 'result1' });
});

test('two changes after enumeration keep a live reader and get one follow-up', async () => {
  const { navigation, begin, finish, starts, cancelled, calls } = setup();
  const before = navigation();
  begin(0, 42);
  const added = navigation(43);
  const removed = navigation(44);
  await setImmediate();
  assert.equal(starts.length, 1);
  assert.deepEqual(cancelled, []);
  finish(0);
  assert.deepEqual(await before.result, { value: 'result0' });
  assert.equal(starts.length, 2);
  begin(1, 44);
  finish(1);
  assert.deepEqual(await added.result, { value: 'result1' });
  assert.deepEqual(await removed.result, { value: 'result1' });
  assert.equal(calls.filter((name) => name === 'followUp').length, 1);
});

test('releasing the last obsolete consumer interrupts work before a late reply', async () => {
  const { navigation, begin, finish, starts, cancelled } = setup();
  const one = navigation();
  const two = navigation();
  begin(0, 42);
  one.release();
  await assert.rejects(one.result, isReadCancelled);
  assert.deepEqual(cancelled, []);
  const latest = navigation(43);
  two.release();
  await assert.rejects(two.result, isReadCancelled);
  await setImmediate();
  assert.deepEqual(cancelled, [starts[0].demand.id]);
  assert.equal(starts.length, 2);
  begin(1, 43);
  finish(1);
  finish(0);
  assert.deepEqual(await latest.result, { value: 'result1' });
  one.release();
  latest.release();
  await setImmediate();
  assert.deepEqual(cancelled, [starts[0].demand.id]);
});

test('keep the physical draft guard, run document targets in parallel and release retained results', async () => {
  const { reads, begin, finish, starts } = setup();
  let order = 0;
  const document = (key: string) =>
    reads.read('book.doc.read', { doc: { id: key } }, {}, { key, onStart: () => ++order });
  const a = document('A');
  const same = document('A');
  const b = document('B');
  assert.equal(starts.length, 2);
  begin(1);
  finish(1);
  await b.result;
  assert.equal(b.guard, 2);
  begin(0);
  finish(0);
  await Promise.all([a.result, same.result]);
  assert.equal(a.guard, 1);
  assert.equal(same.guard, 1);
  const other = document('A');
  await other.result;
  assert.equal(other.guard, 1);
  for (const ticket of [a, same, b, other]) ticket.release();
  await setImmediate();
  const again = document('A');
  assert.equal(starts.length, 3);
  begin(2);
  finish(2);
  await again.result;
  assert.equal(again.guard, 3);
});

test('diagnostic scans wait for readiness but can reuse a covered version during handover', async () => {
  const { reads, starts, begin, finish, cancelled } = setup();
  const scan = (journalSeq: number) =>
    reads.read(
      'book.diagnostics.read',
      { bookId: 'book' },
      {
        workerId: 'worker',
        journalSeq,
      },
      { deferred: true },
    );
  const first = scan(7);
  assert.equal(starts.length, 0);
  first.resume();
  begin(0, 8);
  first.release();
  const covered = scan(8);
  await assert.rejects(first.result, isReadCancelled);
  await setImmediate();
  assert.deepEqual(cancelled, []);
  finish(0);
  assert.deepEqual(await covered.result, { value: 'result0' });
  covered.release();
  const next = scan(9);
  await setImmediate();
  assert.equal(starts.length, 1);
  next.resume();
  next.resume();
  assert.equal(starts.length, 2);
  begin(1, 9);
  next.release();
  const newer = scan(10);
  await assert.rejects(next.result, isReadCancelled);
  await setImmediate();
  assert.deepEqual(cancelled, [starts[1].demand.id]);
  assert.equal(starts.length, 2);
  newer.resume();
  begin(2, 10);
  finish(2);
  assert.deepEqual(await newer.result, { value: 'result2' });
});

test('a later focus can progress while an obsolete RPC reply is in transit', async () => {
  const { reads, navigation, starts, begin, finish } = setup();
  const first = navigation();
  begin(0, 40);
  const old = starts[0];
  // The main process no longer tracks the old call when its reply is already in transit.
  starts.splice(0, 1);
  const next = reads.read('book.navigation.read', {}, { generation: 1 });
  first.release();
  await assert.rejects(first.result, isReadCancelled);
  await setImmediate();
  assert.equal(starts.length, 1);
  begin(0, 40);
  finish(0);
  assert.deepEqual(await next.result, { value: 'result0' });
  old.reply.resolve({ coverage: old.coverage!, value: 'obsolete' });
});

test('stale failure is ignored and the active failure can be retried', async () => {
  const { navigation, begin, finish, starts } = setup();
  const prev = navigation();
  prev.release();
  await assert.rejects(prev.result, isReadCancelled);
  const next = navigation();
  starts[0].reply.reject(new Error('old'));
  starts[1].reply.reject(new Error('current'));
  await assert.rejects(next.result, /current/);
  const retry = navigation();
  begin(2);
  finish(2);
  assert.deepEqual(await retry.result, { value: 'result2' });
});

test('a cursor from another worker cannot satisfy a recovery and local edits bypass equal cursors', async () => {
  const { reads, navigation, begin, finish, starts } = setup();
  const load = navigation();
  begin(0, 221, 'old');
  finish(0);
  await load.result;
  const recover = navigation(1);
  assert.equal(starts.length, 2);
  begin(1, 1);
  finish(1);
  await recover.result;
  const local = reads.read(
    'book.navigation.read',
    {},
    { generation: 0, workerId: 'worker', journalSeq: 1 },
    { cause: 1 },
  );
  assert.equal(starts.length, 3);
  begin(2, 1);
  finish(2);
  await local.result;
});
