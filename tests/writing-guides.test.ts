import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { inputEstimate, tokens } from '../electron/agent/context-budget.js';
import { fitGuides, fitOutlineTemplate } from '../electron/agent/guide-context.js';
import type { GuideSnapshot } from '../electron/writing-guide-store.js';
import { diagnosticScope } from '../shared/diagnostics.js';
import { collectDiagnostics } from './diagnostic-fixture.js';
import {
  guideIds,
  guideTokens,
  isGuideId,
  outlineTemplateId,
  proseGuideIds,
} from '../shared/writing-guides.js';

test('the sixth guide is available for planning but never selected as chapter prose', () => {
  assert.deepEqual(proseGuideIds, [
    'chapter-guide',
    'dialogue-writing',
    'content-expansion',
    'hook-techniques',
    'character-building',
  ]);
  assert.deepEqual(guideIds, [...proseGuideIds, 'outline-template']);
  for (const id of guideIds) assert.ok(isGuideId(id));
  for (const id of [
    null,
    false,
    '__proto__',
    '../subject',
    'chapter-guide.md',
    'novel',
    'subject',
    'clue',
    'outline',
    'catalog',
  ]) {
    assert.ok(!isGuideId(id));
  }
});

test('the current guide estimate uses trimmed text and matches the budget proxy', () => {
  assert.equal(guideTokens('  你好\n'), 3);
  assert.equal(guideTokens('abc'), 2);
  assert.equal(guideTokens(' \r\n'), 0);
  for (const sample of ['你好', 'abc', '  ', '🎭', ' Ａ\r\n推理 é\n']) {
    assert.equal(guideTokens(sample), tokens(sample.trim()));
  }
});

test('planning sends only the complete template and its instructions, within the original allowance', () => {
  const base = {
    system: 'TASK',
    history: [{ role: 'user' as const, text: 'outline evidence' }],
    tools: [],
  };
  const snapshot: GuideSnapshot = {
    preface: 'PROSE_ONLY',
    items: [
      { id: 'chapter-guide', source: 'default', text: 'CHAPTER_ONLY' },
      { id: outlineTemplateId, source: 'custom', text: 'CUSTOM_TEMPLATE' },
    ],
  };
  const full = fitOutlineTemplate(snapshot, base, Infinity);
  const limit = inputEstimate(full.system, base.history, base.tools);
  assert.equal(fitOutlineTemplate(snapshot, base, limit).system, full.system);
  assert.ok(full.system.endsWith('CUSTOM_TEMPLATE'));
  assert.doesNotMatch(full.system, /PROSE_ONLY|CHAPTER_ONLY/);
  assert.match(full.system, /仅供本次规划参考/);
  assert.match(full.system, /没有目录也可先写/);
  assert.match(full.system, /chapter:章节ID/);
  assert.match(full.system, /reveal:伏笔ID/);
  assert.match(full.system, /不创建 99-章节摘要.md/);
  assert.doesNotMatch(fitGuides(snapshot, base, Infinity).system, /CUSTOM_TEMPLATE|规划参考/);
  const omitted = fitOutlineTemplate(snapshot, base, limit - 1);
  assert.equal(omitted.system, base.system);
  assert.equal(omitted.reference, undefined);
  const trace = collectDiagnostics();
  const callId = randomUUID();
  for (const result of [omitted, full, full]) {
    result.report(diagnosticScope(trace.report, { spanId: randomUUID() }), callId);
  }
  assert.deepEqual(
    trace.rows.map((r) => r.fields.status),
    ['budget', 'dispatched', 'dispatched'],
  );
  assert.ok(trace.rows.every((r) => r.fields.guide === outlineTemplateId && r.fields.callId === callId));
  assert.equal(new Set(trace.rows.map((r) => r.fields.spanId)).size, 3);
  assert.doesNotMatch(JSON.stringify(trace.rows), /CUSTOM_TEMPLATE|TASK|规划参考/);
  assert.deepEqual(trace.rejected, []);
});

test('whole custom files get spare capacity first, with exact preface and boundary overhead', () => {
  const base = {
    system: '任务\n\n边界',
    history: [{ role: 'user' as const, text: '不能丢失的证据' }],
    tools: [{ name: 'tool', description: 'test', schema: {} }],
  };
  const snapshot: GuideSnapshot = {
    preface: '参考',
    items: [
      { id: 'hook-techniques', text: '短篇', source: 'custom' },
      { id: 'dialogue-writing', text: '内容'.repeat(500), source: 'custom' },
      { id: 'chapter-guide', text: '默认', source: 'default' },
      { id: 'hook-techniques', text: '短篇', source: 'custom' },
      { id: 'content-expansion', text: ' ', source: 'custom' },
    ],
  };
  const system = '任务\n\n参考\n\n---\n\n短篇\n\n边界';
  const limit = inputEstimate(system, base.history, base.tools);
  assert.equal(fitGuides(snapshot, base, limit, 2).system, system);
  assert.equal(fitGuides(snapshot, base, limit - 1, 2).system, base.system);
  assert.equal(fitGuides(snapshot, base, limit + 20, 2).reference, '参考\n\n---\n\n默认\n\n---\n\n短篇');
  assert.equal(base.system, '任务\n\n边界');
});

test('guide diagnostics describe only the handoff for each span, with no guide body or file path', () => {
  const trace = collectDiagnostics();
  const secret = 'D:/secret/我的草稿.md';
  const selection = fitGuides(
    {
      preface: '适用说明',
      items: [
        { id: 'chapter-guide', source: 'default', text: '秘密'.repeat(500) },
        { id: 'dialogue-writing', source: 'custom', text: secret },
        { id: 'content-expansion', skip: 'unavailable' },
        { id: 'hook-techniques', skip: 'disabled' },
        { id: 'character-building', source: 'custom', text: ' ' },
      ],
    },
    { system: '', history: [], tools: [] },
    300,
  );
  assert.equal(trace.rows.length, 0);
  for (const spanId of [randomUUID(), randomUUID()]) {
    selection.report(diagnosticScope(trace.report, { spanId }));
    const rows = trace.rows.filter((r) => r.fields.spanId === spanId);
    assert.deepEqual(
      rows.map((r) => r.fields.status),
      ['budget', 'dispatched', 'unavailable', 'disabled', 'empty'],
    );
    assert.equal(rows[1].fields.source, 'custom');
    assert.equal(rows[1].fields.estimatedInput, guideTokens(secret));
    assert.ok(rows[1].fields.fingerprint);
    assert.equal(rows[3].fields.fingerprint, undefined);
  }
  assert.deepEqual(trace.rejected, []);
  assert.doesNotMatch(JSON.stringify(trace.rows), /secret|草稿|秘密|适用说明/);
  const invalid = [
    { guide: secret },
    { status: secret },
    { text: secret },
    ...['novel', 'subject', 'clue', 'outline', 'catalog'].map((guide) => ({ guide })),
  ];
  for (const fields of invalid) {
    trace.report('writing.guide', {
      spanId: randomUUID(),
      guide: outlineTemplateId,
      status: 'dispatched',
      ...fields,
    });
  }
  assert.equal(trace.rejected.length, invalid.length);
});

test('shipped craft references stay separate from workflow and chapter boundaries', async () => {
  const resource = (path: string) => readFile(new URL('../skills/' + path, import.meta.url), 'utf8');
  const novel = await resource('generate-novel/SKILL.md');
  const chapter = await resource('write-chapter/SKILL.md');
  const consistency = await resource('story-consistency/SKILL.md');
  const workflow = [novel, chapter, consistency].join('\n');
  assert.match(novel, /book_work_note.*chapters=N/);
  assert.match(novel, /chapters\.withProse/);
  assert.match(novel, /web_fetch.*citation/);
  assert.match(chapter, /续写只追加.*明确要求时重写/);
  assert.match(
    chapter,
    /按故事时点从原文推算.*最近生效.*不按资料重复次数.*作者明确改设优先.*谎报或误认/,
  );
  assert.match(
    chapter,
    /此前已经知道的事实.*本次才获得的新信息.*可以向谁透露.*行动或承诺.*保密约定.*不为表现知情而泄露秘密/,
  );
  assert.match(chapter, /book_patch_chapter/);
  assert.match(consistency, /book_apply_changes/);
  assert.match(novel, /核心冲突、阶段转折、结尾方向和总章数/);
  assert.match(novel, /不同的矛盾、场景和跨卷呼应/);
  assert.match(novel, /不强求每章用同一种悬念收尾/);
  assert.doesNotMatch(chapter, /关键处可放慢/);
  assert.doesNotMatch(await resource('write-chapter/PROSE.md'), /五篇/);
  const notice = await resource('write-chapter/NOTICE.md');
  assert.match(notice, /3357582d95de9614aace7e16bc732e0ce822bb6a/);
  assert.match(notice, /outline-template.md/);
  assert.match(await resource('write-chapter/LICENSE'), /MIT License/);
  // Upstream files at the revision in NOTICE.md. A clean install has no design checkout.
  const upstream = {
    'chapter-guide': 'ab2c654f2bc1db9914adf94a958ad6dda6202d2777c94e2231a76d08d70b2b36',
    'dialogue-writing': '8c3b5952cc3e88f4a7b6251fdb5dd0b4a16c2143efe0bb652b8f01fc13e6b3c7',
    'content-expansion': '7c0718f306686dd92b5379356e7c580e5c9d9a3fe4c7e0fb22e0c321ee4eb96b',
    'hook-techniques': '9b22e6be0da9e589b83d6c3e367da2288d22e22cd6fbf80dfcefee3a706a43bc',
    'character-building': '036cd662bd806083825d739ae4777b94fbd0f56a77a04df1bc2f8b75e3ab3bf1',
    'outline-template': '1af70d871492630c0e46777347fa7c7433d52bf1f59528d90d863a39c9fad370',
  };
  for (const id of guideIds) {
    const body = (await resource('write-chapter/references/' + id + '.md')).replaceAll('\r\n', '\n');
    assert.equal(createHash('sha256').update(body).digest('hex'), upstream[id], id);
    assert.ok(!workflow.includes(body.trim()));
  }
});
