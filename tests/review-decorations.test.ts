import assert from 'node:assert/strict';
import test from 'node:test';
import { history, undo, redo } from '@codemirror/commands';
import { EditorState, StateEffect, Transaction } from '@codemirror/state';
import type { EditReviewHunk, ReviewRange } from '../shared/edit-review.js';
import { bindRanges, external, reviewHistory, trackedRanges } from '../src/review-tracking.js';
import { reviewDecorations, setReviewDisplay } from '../src/review-decorations.js';

function createReview(count: number) {
  const hunks: EditReviewHunk[] = [];
  const ranges: ReviewRange[] = [];
  let doc = '开头\n';
  for (let i = 0; i < count; ++i) {
    const deletion = i % 5 === 2;
    const after = deletion ? '' : '新正文\n';
    const tracking = {
      source: 'source-' + i,
      from: doc.length,
      to: doc.length + after.length,
      deletion,
      tail: !deletion,
    };
    doc += after + '正文\n';
    ranges.push(tracking);
    hunks.push({ id: 'hunk-' + i, unitId: 'unit-' + i, after, before: '旧文' + i, tracking });
  }
  const state = EditorState.create({ doc, extensions: [history(), trackedRanges, reviewHistory] });
  return state.update({
    effects: [
      StateEffect.appendConfig.of([reviewDecorations]),
      bindRanges.of(ranges),
      setReviewDisplay.of({ hunks, label: '原文' }),
    ],
  }).state;
}

function content(state: EditorState) {
  const result = [];
  const cursor = state.field(reviewDecorations).decorations.iter();
  while (cursor.value) {
    result.push({ from: cursor.from, to: cursor.to, spec: cursor.value.spec });
    cursor.next();
  }
  return result;
}

function compareFullRefresh(state: EditorState) {
  const display = state.field(reviewDecorations).display!;
  const reference = state.update({
    effects: setReviewDisplay.of({ ...display, hunks: [...display.hunks] }),
  }).state;
  assert.deepEqual(content(state), content(reference));
}

test('local typing reuses distant block widgets while shifting their mapped positions', () => {
  const state = createReview(500);
  const blocks = (editor: EditorState) => content(editor).filter(({ spec }) => spec.block);
  const before = blocks(state);
  const edit = state.update({ changes: { from: 4, insert: '改\n字' } }).state;
  const after = blocks(edit);
  assert.equal(after.length, 500);
  assert.notEqual(before[0].spec.widget, after[0].spec.widget);
  for (let i = 1; i < after.length; ++i) {
    assert.equal(before[i].spec.widget, after[i].spec.widget);
    assert.equal(before[i].from + 3, after[i].from);
  }
  const display = edit.field(reviewDecorations).display!;
  const selected = edit.update({
    effects: setReviewDisplay.of({ ...display, activeId: 'hunk-2' }),
  }).state;
  const active = blocks(selected);
  assert.equal(active[2].spec.widget.current, true);
  assert.equal(active[499].spec.widget, after[499].spec.widget);
  compareFullRefresh(selected);
});

test('boundaries, deletion anchors, undo and restoration match complete decoration reconstruction', () => {
  let state = createReview(12);
  const dispatch = (tr: Transaction) => {
    state = tr.state;
    compareFullRefresh(state);
  };
  const [first, second, anchor] = state.field(trackedRanges);
  dispatch(
    state.update({
      changes: [
        { from: first.from, insert: '\n' },
        { from: second.from, to: second.to - 1 },
        { from: anchor.from, insert: '保留\n' },
      ],
    }),
  );
  assert.ok(undo({ state, dispatch }));
  assert.ok(redo({ state, dispatch }));
  const [, edited] = state.field(trackedRanges);
  dispatch(state.update({ changes: { from: edited.from - 1, to: edited.to + 1, insert: '' } }));
  assert.ok(undo({ state, dispatch }));
  const old = state.field(trackedRanges);
  dispatch(
    state.update({
      annotations: [external.of(true), Transaction.addToHistory.of(false)],
      changes: { from: 0, to: 1, insert: '序' },
    }),
  );
  assert.deepEqual(content(state), []);
  dispatch(state.update({ effects: bindRanges.of(old) }));
  dispatch(
    state.update({
      effects: setReviewDisplay.of({ ...state.field(reviewDecorations).display!, label: 'Old' }),
    }),
  );
  assert.ok(
    content(state)
      .filter(({ spec }) => spec.block)
      .every(({ spec }) => spec.widget.label === 'Old'),
  );
});

test('adjacent changes that join and split lines retain one plus sign per marked line', () => {
  let state = createReview(20);
  const [a, b, ...rest] = state.field(trackedRanges);
  state = state.update({
    effects: bindRanges.of([
      { ...a, to: a.from + 1, tail: false },
      { ...b, from: a.from + 1, to: a.to },
      ...rest,
    ]),
  }).state;
  const shared = content(state).filter(({ from }) => from === a.from);
  assert.equal(shared.filter(({ spec }) => spec.widget && !spec.block).length, 1);
  assert.equal(shared.filter(({ spec }) => spec.block).length, 2);
  const display = state.field(reviewDecorations).display!;
  state = state.update({
    effects: setReviewDisplay.of({ ...display, activeId: display.hunks[1].id }),
  }).state;
  compareFullRefresh(state);
  let seed = 20261217;
  const number = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % max;
  };
  const edits = ['', '新', '\n', '段\n落', '🌞', '剪贴\r\n'];
  for (let i = 0; i < 300; i++) {
    const from = number(state.doc.length + 1);
    const to = Math.min(from + number(3), state.doc.length);
    state = state.update({ changes: { from, to, insert: edits[number(edits.length)] } }).state;
    compareFullRefresh(state);
    const signs = content(state)
      .filter(({ spec }) => spec.widget && !spec.block)
      .map(({ from }) => from);
    assert.equal(new Set(signs).size, signs.length);
  }
});

test('a confirmed decision and later text undo do not resurrect the removed review member', () => {
  let state = createReview(4);
  const [first] = state.field(trackedRanges);
  state = state.update({ changes: { from: first.from + 1, insert: '改' } }).state;
  const display = state.field(reviewDecorations).display!;
  state = state.update({
    effects: [
      bindRanges.of(state.field(trackedRanges).slice(1)),
      setReviewDisplay.of({ ...display, hunks: display.hunks.slice(1) }),
    ],
  }).state;
  assert.ok(undo({ state, dispatch: (tr) => (state = tr.state) }));
  compareFullRefresh(state);
  assert.deepEqual(
    content(state)
      .filter(({ spec }) => spec.block)
      .map(({ spec }) => spec.widget.hunkId),
    ['hunk-1', 'hunk-2', 'hunk-3'],
  );
  state = state.update({ effects: setReviewDisplay.of(null) }).state;
  assert.deepEqual(content(state), []);
});
