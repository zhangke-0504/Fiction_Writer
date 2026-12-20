import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Fields, Manuscript } from '../shared/contracts.js';
import { diagnosticScope } from '../shared/diagnostics.js';
import { chapterMemoryQuery } from '../electron/agent/book-memory.js';
import { storyBeats } from '../electron/documents.js';
import { activeCluePhase } from '../electron/agent/chapter-boundary.js';
import {
  chapterAssetRequirements,
  chapterContext,
  projectChapter,
} from '../electron/agent/chapter-context.js';
import { ScriptedProvider } from '../electron/agent/scripted.js';
import { buildWritingRequest } from '../electron/agent/writing-request.js';
import { prepareWritingDispatch } from '../electron/agent/writing-diagnostics.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const revision = 'a'.repeat(64);
test('a quoted example cannot supply a chapter beat, a real table cell can', () => {
  assert.deepEqual(
    storyBeats(
      '> <!-- beat:example -->\n\n| 章节 | 标题 |\n| --- | --- |\n| 第1章 <!-- beat:arrival --> | 抵达 |',
    ),
    ['arrival'],
  );
});
const doc = (type: Manuscript['type'], id: string, fields: Fields, body = ''): Manuscript => ({
  type,
  id,
  fields,
  body,
  revision,
});
const chapters = Array.from({ length: 10 }, (_, i) =>
  doc('chapter', 'c' + (i + 1), {
    order: (i + 1) * 10,
    title: '场景' + (i + 1),
    beatIds: ['b' + (i + 1)],
  }),
);
const protectedFact = 'THE_TICKET_IS_A_MAP';
const card = (
  fields: Fields,
  body = '## 可见线索\nTICKET_SURFACE\n\n## 回收真相\n揭示事实：' + protectedFact,
) => doc('clue', 'ticket', { title: '票角', ...fields }, body);
const anchors = { setupChapterId: 'c2', payoffChapterId: 'c8' };
const view = (docs: Manuscript[], at: number) =>
  JSON.stringify(
    projectChapter(
      chapterContext([...chapters, ...docs], chapters[at - 1], undefined, {
        plan: { clueIds: ['ticket'] },
      }).blocks,
    ),
  );

test('clue anchors keep setup, scheduled payoff and established evidence distinct', () => {
  for (const fields of [anchors, { setupBeatId: 'b2', payoffBeatId: 'b8' }]) {
    const clue = card(fields);
    assert.doesNotMatch(view([clue], 1), /TICKET_SURFACE|票角|THE_TICKET/);
    for (const i of [2, 5, 7, 9]) {
      const input = view([clue], i);
      assert.match(input, /TICKET_SURFACE/);
      assert.doesNotMatch(input, /THE_TICKET/);
    }
    assert.match(view([clue], 8), /THE_TICKET_IS_A_MAP/);
    assert.match(view([clue], 9), /实际发生以现稿为准/);
    assert.doesNotMatch(view([clue], 2), /THE_TICKET/);
  }
  const same = card({ ...anchors, payoffChapterId: 'c2' });
  assert.match(view([same], 2), /本章计划埋设并回收/);
  assert.match(view([same], 2), /THE_TICKET/);
  const mixed = card(anchors, 'LEGACY_MIXED_CARD');
  assert.doesNotMatch(view([mixed], 2), /LEGACY_MIXED/);
  assert.match(view([mixed], 8), /LEGACY_MIXED/);
  const legacy = card(anchors, '埋设：VEIL\n回收：BEHIND_VEIL');
  assert.match(view([legacy], 2), /VEIL/);
  assert.doesNotMatch(view([legacy], 2), /BEHIND/);
});

test('numbered progress on the same visible line belongs to that stage alone', () => {
  const clue = card(
    { ...anchors, title: 'FUTURE_TITLE' },
    '## 可见线索\n第 2 章：逆光看票；第5章辨认压痕。第七章：看清号码。\n\n## 回收真相\n票号对应站台。',
  );
  const early = view([clue], 2);
  assert.match(early, /逆光看票/);
  assert.doesNotMatch(early, /FUTURE_TITLE|压痕|号码|站台/);
  assert.doesNotMatch(
    chapterMemoryQuery([...chapters, clue], chapters[1], '检查'),
    /FUTURE_TITLE|压痕|号码|站台/,
  );
  assert.match(view([clue], 5), /辨认压痕/);
  assert.doesNotMatch(view([clue], 5), /号码|站台/);
  assert.doesNotMatch(view([clue], 6), /压痕|号码|站台/);
  assert.match(view([clue], 7), /看清号码/);
  assert.match(view([clue], 8), /票号对应站台/);
});

test('invalid, reversed and ambiguous anchors cannot release a scheduled secret', () => {
  const duplicate = chapters.map((ch, i) =>
    i === 6 ? { ...ch, fields: { ...ch.fields, beatIds: ['b8'] } } : ch,
  );
  for (const fields of [
    { setupChapterId: 'c2' },
    { ...anchors, payoffChapterId: 'removed' },
    { ...anchors, setupChapterId: 'removed' },
    { ...anchors, setupChapterId: 'c9' },
    { setupBeatId: 'b2', payoffBeatId: 'b8' },
  ]) {
    const clue = card(fields);
    const phase = activeCluePhase(clue, duplicate, duplicate[7]);
    assert.equal(phase.revealAllowed, false);
    assert.equal(phase.hidden, true);
    const blocks = chapterContext([...duplicate, clue], duplicate[7], undefined, {
      plan: { clueIds: ['ticket'] },
    }).blocks;
    assert.doesNotMatch(JSON.stringify(blocks), /THE_TICKET/);
  }
  assert.match(view([card({ setupChapterId: 'c2', payoffChapterId: 'removed' })], 2), /TICKET_SURFACE/);
});

test('only visible ranges can introduce dependencies, including insertion relations and rereads', () => {
  const secretLink = '[密室](subjects/private.md)';
  const gate = '<!-- reveal:ticket -->\n' + secretLink;
  const outline = doc(
    'outline',
    'outline',
    {},
    '<!-- chapter:c2 -->\n\n[站台](subjects/public.md)\n\n' + gate,
  );
  const visible = doc(
    'subject',
    'public',
    { name: '站台', kind: 'scene' },
    '## 稳定设定\nSAFE_PLATFORM\n\n## 关联主体\n' + gate,
  );
  const hidden = doc('subject', 'private', { name: '密室', kind: 'scene' }, 'PRIVATE_ROOM');
  const first = {
    ...chapters[0],
    body: 'OK\n\n<!-- reveal:ticket -->\n' + 'HIDDEN_BEFORE_WINDOW'.repeat(200),
  };
  const target = { ...chapters[1], body: '正在等候。\n\n' + gate };
  const docs = [first, target, ...chapters.slice(2), outline, visible, hidden, card(anchors)];
  assert.deepEqual(
    chapterAssetRequirements(docs)(target).map((ref) => ref.id),
    ['public', 'ticket'],
  );
  for (const mode of ['draft', 'append', 'replace', 'insert'] as const) {
    const ctx = chapterContext(docs, target, undefined, {
      agentDirected: true,
      mode,
      ...(mode === 'insert' && { insertion: { offset: 3, outlineAddition: gate } }),
    });
    const projected = JSON.stringify(projectChapter(ctx.blocks));
    assert.doesNotMatch(projected, /密室|private|PRIVATE_ROOM|HIDDEN_BEFORE_WINDOW|THE_TICKET/);
    assert.match(projected, /SAFE_PLATFORM/);
    assert.equal(ctx.chapterRange(first, 2000, 2099), undefined);
    assert.ok(ctx.skipped.get('filtered'));
  }
  const explicit = { ...outline, body: outline.body + '\n\n' + secretLink };
  assert.match(view([explicit, hidden, card(anchors)], 2), /PRIVATE_ROOM/);
});

test('a later update and a planned milestone do not establish a fifth-chapter fact in early drafts', () => {
  const clue = card(anchors);
  const outline = doc(
    'outline',
    'outline',
    {},
    [
      '<!-- chapter:c2 -->',
      '车票 TICKET_START',
      '<!-- chapter:c5 -->',
      'TICKET_PROGRESS',
      '<!-- chapter:c8 -->',
      protectedFact,
    ].join('\n\n'),
  );
  const docs = [...chapters, clue, outline];
  const at = (index: number) => JSON.stringify(chapterContext(docs, chapters[index - 1]).blocks);
  assert.match(at(5), /TICKET_PROGRESS/);
  assert.doesNotMatch(at(7), /TICKET_PROGRESS/);
  docs[4] = { ...chapters[4], body: 'TICKET_PROGRESS' };
  assert.match(at(7), /TICKET_PROGRESS/);
  assert.doesNotMatch(at(7), /THE_TICKET/);
  assert.match(at(8), /THE_TICKET/);
  assert.doesNotMatch(at(9), /THE_TICKET/);
  docs[7] = { ...chapters[7], body: protectedFact };
  assert.match(at(9), /THE_TICKET/);
  assert.doesNotMatch(at(2), /THE_TICKET|TICKET_PROGRESS/);
});

test('selection, cancellation, budget and actual retry spans have separate redacted evidence', () => {
  const trace = collectDiagnostics();
  const callId = randomUUID(),
    runId = randomUUID();
  const report = diagnosticScope(trace.report, {
    runId,
    callId,
    workspaceRef: 'book',
    documentRef: 'chapter/c2',
  });
  const scope = { kind: 'chapter', action: 'draft' } as const;
  const ctx = chapterContext(
    [
      ...chapters,
      card(anchors),
      doc('outline', 'outline', {}, '<!-- chapter:c2 -->\n\n' + 'TOO_MUCH'.repeat(3000)),
    ],
    chapters[1],
  );
  const model = Object.assign(new ScriptedProvider([]), { inputTokenBudget: 1800 });
  const compiled = buildWritingRequest(model, scope, {}, ctx.blocks, { project: projectChapter });
  assert.ok(compiled.omitted.some((block) => block.group === 'outline'));
  assert.ok(compiled.included.some((block) => block.group === 'clue'));
  const cancelled = randomUUID();
  prepareWritingDispatch(report, scope, compiled, cancelled, ctx.skipped);
  const first = randomUUID(),
    second = randomUUID();
  const dispatch = prepareWritingDispatch(report, scope, compiled, first, ctx.skipped);
  dispatch(first);
  dispatch(second);
  const rows = trace.rows.filter((r) => r.event === 'writing.context.plan').map((r) => r.fields);
  assert.ok(rows.every((row) => row.runId === runId && row.callId === callId));
  assert.deepEqual(
    rows.filter((r) => r.stage === 'dispatched').map((r) => [r.spanId, r.kind]),
    [
      [first, 'visible'],
      [second, 'visible'],
    ],
  );
  assert.deepEqual(
    rows.filter((r) => r.stage === 'budget').map((r) => r.kind),
    ['chapter', 'chapter'],
  );
  assert.ok(rows.some((r) => r.spanId === cancelled && r.stage === 'selected'));
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(JSON.stringify(trace.rows), /TICKET|TOO_MUCH|票角|chapter\/c2|ticket/);
  const broken = prepareWritingDispatch(
    () => {
      throw new Error('offline');
    },
    scope,
    compiled,
    first,
    ctx.skipped,
  );
  assert.doesNotThrow(() => broken(first));
});
