import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DocMetadata } from '../shared/contracts';
import { ReadCoordinator } from '../src/read-coordinator';
import { Drafts } from '../src/workspace-drafts';
import { chapterRows, navigationIndex } from '../src/workspace-navigation';

const one: DocMetadata = {
  type: 'chapter',
  id: 'one',
  fields: { title: '甲', order: 1, subjectIds: ['a', 'b'], beatIds: ['beginning'] },
};
const two: DocMetadata = { type: 'chapter', id: 'two', fields: { title: '乙', order: 2 } };

test('equivalent navigation reuses lookups and isolates metadata with the same id by type', () => {
  const subject: DocMetadata = { type: 'subject', id: 'one', fields: { kind: 'character' } };
  const clue: DocMetadata = { type: 'clue', id: 'one', fields: { subjectIds: ['one'] } };
  const docs = [subject, one, two, clue];
  const index = navigationIndex(docs);
  assert.equal(navigationIndex(structuredClone(docs), index), index);
  assert.equal(index.byRef.get('subject/one'), subject);
  assert.equal(index.byRef.get('clue/one'), clue);
  assert.equal(index.byRef.get('chapter/one'), one);
  assert.deepEqual(index.subjectGroups.character, [subject]);
  const updated = navigationIndex([{ ...subject, fields: { kind: 'item' } }, one, two, clue], index);
  assert.equal(updated.chapterIndex, index.chapterIndex);
  assert.equal(updated.subjectGroups.item[0].id, 'one');
  assert.equal(updated.subjectGroups.character.length, 0);
  const reordered = navigationIndex([two, one], updated);
  assert.equal(reordered.chapterIndex.get('one'), 1);
  assert.equal(reordered.byRef.has('clue/one'), false);
});

test('equivalent chapter rows survive a fresh directory with different non-chapter metadata', () => {
  const rows = chapterRows([one, two]);
  const next = structuredClone([one, two]);
  next[0].fields = { beatIds: ['beginning'], subjectIds: ['a', 'b'], title: '甲', order: 1 };
  next.unshift({ type: 'subject', id: 'one', fields: { name: '主角' } });
  assert.equal(chapterRows(next, rows), rows);
  assert.deepEqual(
    next.map(({ type }) => type),
    ['subject', 'chapter', 'chapter'],
  );
});

test('chapter order, identities and additions or removals all invalidate a previous list', () => {
  const rows = chapterRows([one, two]);
  const renamed = { ...one, id: 'another' };
  for (const documents of [[two, one], [renamed, two], [one], [one, two, renamed], []]) {
    const next = chapterRows(structuredClone(documents), rows);
    assert.notEqual(next, rows);
    assert.deepEqual(next, documents);
  }
});

test('compare scalar fields, references in order and removed fields without replacing other rows', () => {
  const rows = chapterRows([one, two]);
  for (const fields of [
    { ...one.fields, title: '甲改' },
    { ...one.fields, order: 0 },
    { ...one.fields, subjectIds: ['b', 'a'] },
    { ...one.fields, beatIds: ['beginning', 'end'] },
    { title: '甲', order: 1 },
  ]) {
    const updated = { ...one, fields };
    const next = chapterRows([updated, structuredClone(two)], rows);
    assert.equal(next[0], updated);
    assert.equal(next[1], rows[1]);
  }
});

test('a shared foreground reply retains its order behind a verified, independent save', async () => {
  const drafts = new Drafts();
  const key = 'story/chapter/one';
  let dispatches = 0;
  const reads = new ReadCoordinator({
    async start(_method, _args, read) {
      dispatches++;
      return { revision: 'previous', coverage: { ...read, workerId: 'w', startSeq: 42 } };
    },
    async extend() {
      return false;
    },
    async cancel() {},
    metric() {},
  });
  const open = (journalSeq?: number) =>
    reads.read<{ revision: string }, ReturnType<Drafts['trackRead']>>(
      'book.doc.read',
      { bookId: 'story', doc: { type: 'chapter', id: 'one' }, foreground: true },
      { workerId: 'w', journalSeq },
      { key, onStart: () => drafts.trackRead(key) },
    );
  const first = open();
  const opened = await first.result;
  assert.equal(first.guard(opened.revision), 'accepted');
  const confirmation = drafts.trackRead(key, 'readback');
  assert.equal(confirmation('saved'), 'accepted');
  const recovery = open(42);
  first.release();
  const { revision } = await recovery.result;
  assert.equal(dispatches, 1);
  assert.equal(recovery.guard(revision), 'superseded');
  recovery.release();
});
