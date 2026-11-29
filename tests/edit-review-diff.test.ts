import assert from 'node:assert/strict';
import test from 'node:test';
import { bodyHunks } from '../electron/edit-review-diff.js';

test('a word replacement retains raw source line counts and exact undo positions', () => {
  const before = 'The red bell rings.\nUnchanged.\n';
  const after = 'The blue bell rings.\nUnchanged.\n';
  const hunks = bodyHunks(before, after);
  const [hunk] = hunks;

  assert.equal(hunks.length, 1);
  assert.equal(hunk.before, 'red');
  assert.equal(hunk.after, 'blue');
  assert.equal(before.slice(hunk.from, hunk.to), 'red');
  assert.equal(after.slice(hunk.fromAfter, hunk.toAfter), 'blue');
  assert.deepEqual(hunk.lineDiff, {
    before: 'The red bell rings.\n',
    from: 0,
    to: before.indexOf('Unchanged.'),
    fromAfter: 0,
    toAfter: after.indexOf('Unchanged.'),
    added: 1,
    removed: 1,
  });
});

test('added words on an existing line keep the previous complete line for review', () => {
  const before = 'The bell rings.\n';
  const [hunk] = bodyHunks(before, 'The bell rings twice.\n');

  assert.equal(hunk.before, '');
  assert.equal(hunk.after, ' twice');
  assert.deepEqual(hunk.lineDiff, {
    before,
    from: 0,
    to: before.length,
    fromAfter: 0,
    toAfter: before.length + ' twice'.length,
    added: 1,
    removed: 1,
  });
});

test('a complete deletion counts the removed line and an inserted blank CRLF line counts once', () => {
  const original = 'First\r\nOld text\r\nLast\r\n';
  const deletion = 'First\r\nLast\r\n';
  const withBlankLine = 'First\r\n\r\nLast\r\n';
  const [removed] = bodyHunks(original, deletion);
  const [added] = bodyHunks(deletion, withBlankLine);

  assert.deepEqual(removed.lineDiff, {
    before: 'Old text\r\n',
    from: 7,
    to: 17,
    fromAfter: 7,
    toAfter: 7,
    added: 0,
    removed: 1,
  });
  assert.deepEqual(added.lineDiff, {
    before: '',
    from: 7,
    to: 7,
    fromAfter: 7,
    toAfter: 9,
    added: 1,
    removed: 0,
  });
  assert.equal(added.after, '\r\n');
});

test('a bounded diff fallback keeps the edit without unverified line counts', () => {
  const before = 'Old line\n'.repeat(2_200);
  const after = 'New line\n'.repeat(2_200);
  const [hunk] = bodyHunks(before, after);

  assert.equal(hunk.lineDiff, undefined);
  assert.equal(before.slice(0, hunk.from) + hunk.after + before.slice(hunk.to), after);
});
