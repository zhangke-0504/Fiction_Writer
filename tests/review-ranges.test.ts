import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState, Transaction } from '@codemirror/state';
import { history, redo, undo } from '@codemirror/commands';
import { bindReviewRange, editorText, mapReviewRanges, reviewOffsets } from '../shared/review-ranges.js';
import { bindRanges, reviewHistory, trackedRanges, external } from '../src/review-tracking.js';

const base = { source: 'h', from: 3, to: 7, tail: true, deletion: false };
const change = (from: number, to: number, insert: string) => ({ from, to, insert });

test('line bindings invert just the AI word, keeping earlier independent changes and raw offsets', () => {
  const body = '\uFEFF甲😀\r\n\r\n随后，他推开铁门。\r\n尾';
  const offsets = reviewOffsets(body);
  const word = body.indexOf('铁');
  const { range, restore } = bindReviewRange('h', body, offsets, { from: word, to: word + 1 }, '木');
  assert.equal(restore, '随后，他推开木门。\r\n');
  assert.equal(editorText(body).slice(range.from, range.to), '随后，他推开铁门。\n');
  assert.equal(offsets.file(range.from), body.indexOf('随'));
  assert.equal(offsets.file(range.to), body.indexOf('尾'));
  assert.equal(
    bindReviewRange('h', body, offsets, { from: body.length - 1, to: body.length }, '旧').range.tail,
    false,
  );
});

test('outer Enter stays outside; text at both edges and inner paragraph splits belong to one block', () => {
  const changes = [
    change(0, 0, '前'),
    change(3, 3, '始'),
    change(5, 5, '\n'),
    change(6, 6, '末'),
    change(8, 9, ''),
  ];
  const [edited] = mapReviewRanges([base], changes);
  assert.equal(edited.from, 4);
  assert.equal(edited.to, 11);
  const [separate] = mapReviewRanges([base], [change(3, 3, '\n'), change(6, 6, '\n')]);
  assert.equal(separate.from, 4);
  assert.equal(separate.to, 8);
  assert.equal(mapReviewRanges([base], [change(3, 6, '')])[0].empty, true);
  assert.equal(mapReviewRanges([base], [change(3, 7, '')])[0].to, 3);
});

test('red anchors stay left and ambiguous replacements only block intersecting members', () => {
  const anchor = { ...base, to: 3, tail: false, deletion: true };
  assert.deepEqual(mapReviewRanges([anchor], [change(3, 3, '外')]), [anchor]);
  const [blocked, moved] = mapReviewRanges([base, { ...base, from: 10, to: 14 }], [change(1, 5, '换')]);
  assert.equal(blocked.blocked, true);
  assert.equal(moved.from, 7);
  assert.ok(!moved.blocked);
});

test('CodeMirror undo restores range ownership after an ambiguous edit and redo reapplies it', () => {
  let state = EditorState.create({
    doc: '甲乙\n一二三\n尾',
    extensions: [history(), trackedRanges, reviewHistory],
  });
  const dispatch = (tr: ReturnType<typeof state.update>) => {
    state = tr.state;
  };
  dispatch(state.update({ effects: bindRanges.of([base]) }));
  dispatch(state.update({ changes: change(1, 5, '换') }));
  assert.equal(state.field(trackedRanges)[0].blocked, true);
  assert.ok(undo({ state, dispatch }));
  assert.deepEqual(state.field(trackedRanges), [base]);
  assert.ok(redo({ state, dispatch }));
  assert.equal(state.field(trackedRanges)[0].blocked, true);
});

test('non-history review rollback after clearing a later line cannot map pre-deletion offsets into the shorter file', () => {
  let state = EditorState.create({
    doc: '中间行\n新结尾',
    extensions: [history(), trackedRanges, reviewHistory],
  });
  const tail = { ...base, from: 4, to: 7, tail: false };
  state = state.update({ effects: bindRanges.of([tail]) }).state;
  state = state.update({ changes: { from: 4, to: 7, insert: '' }, userEvent: 'delete.backward' }).state;
  state = state.update({
    changes: { from: 0, insert: '删除行\n' },
    annotations: [external.of(true), Transaction.addToHistory.of(false)],
  }).state;
  assert.equal(state.doc.toString(), '删除行\n中间行\n');
});
