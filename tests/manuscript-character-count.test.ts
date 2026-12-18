import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState, type ChangeSpec } from '@codemirror/state';
import {
  changedCharacterCount,
  characterCount,
  editorCharacterCount,
} from '../src/manuscript-character-count';

function counter(value: string) {
  let state = EditorState.create({ doc: value });
  let count = editorCharacterCount(value, characterCount(value), state.doc);
  assert.equal(count, Array.from(state.doc.toString()).length);
  assert.equal(characterCount(value), Array.from(value).length);
  function edit(changes: ChangeSpec) {
    const next = state.update({ changes });
    const inverse = next.changes.invert(state.doc);
    count = changedCharacterCount(count, state.doc, next.newDoc, next.changes);
    state = next.state;
    assert.equal(count, Array.from(state.doc.toString()).length);
    return inverse;
  }
  return { edit, length: () => state.doc.length };
}

test('split and reunite pairs across adjacent insertions, normalize newlines, undo and redo', () => {
  const { edit, length } = counter('😀x🚀\r\n甲\r乙\n ');
  const undo = edit([
    { from: 1, insert: '字' },
    { from: 2, to: 3 },
    { from: 4, insert: '💫\r\nabc' },
  ]);
  edit(edit(undo));
  edit({ from: 0, to: length(), insert: '\ud83dA\ude80' });
  edit({ from: 1, to: 2 });
  edit({ from: 0, to: 2 });
  edit({ from: 0, insert: 'a\n😀\r\n' });
});

test('seeded mixed multi-range edits match the full code point count after every change', () => {
  const { edit, length } = counter('长章\r\nabc\n😀\u0301👩‍💻'.repeat(500));
  let seed = 20261217;
  function random(limit: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  }
  const pieces = ['\ud83d', '\ude80', '\r', '\r\n', 'abc', '', '👨‍👩‍👦', '字\n\n段', '\u0301'];
  for (let step = 0; step < 2000; step++) {
    const changes = [];
    let from = random(length() + 1);
    for (let i = 0; i < 4 && from <= length(); i++) {
      const to = Math.min(from + random(5), length());
      changes.push({ from, to, insert: pieces[random(pieces.length)] });
      from = to + random(4);
    }
    const reverse = edit(changes);
    if (step % 9 === 0) edit(edit(reverse));
  }
});
