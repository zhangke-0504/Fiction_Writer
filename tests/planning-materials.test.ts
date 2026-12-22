import test from 'node:test';
import assert from 'node:assert/strict';
import { materialPlans, compareMaterials, reviewMaterials } from './e2e/planning-materials.js';

const ids = Array.from({ length: 200 }, (_, i) => i + 1);
const description = (i: number) => '调查员追查编号' + i + '的凭证，发现证人隐瞒了线索。';
const inline = (n: number) => '- **第' + n + '章 标题**：' + description(n);

test('materials-only plans can be inline, paragraphs or tables without a chapter index', () => {
  assert.equal(materialPlans('- **第1章 变故**：守卫封闭城门。').contiguous, 1);
  for (const text of [
    ids.map(inline).join('\n'),
    ids.map((i) => '### 第' + i + '章 标题\n\n' + description(i)).join('\n'),
    '|章号|标题|计划|\n|---|---|---|\n' +
      ids.map((i) => '|' + i + '|事件|' + description(i) + '|').join('\n'),
  ]) {
    assert.deepEqual(materialPlans(text), {
      detected: 200,
      distinct: 200,
      contiguous: 200,
      duplicates: 0,
      invalid: 0,
      complete: true,
    });
  }
});

test('headings, placeholders, duplicate descriptions, repeated numbers, missing numbers and prose alone do not qualify', () => {
  for (const text of [
    ids.map((n) => '## 第' + n + '章 这是只有标题没有计划的非常长的章节名称').join('\n'),
    ids.map((n) => '第' + n + '章：待补，稍后补充详细剧情内容。').join('\n'),
    ids.map((i) => '第' + i + '章：' + description(1)).join('\n'),
    ids.map((i) => inline(i === 100 ? 99 : i)).join('\n'),
    ids
      .filter((i) => i !== 100)
      .map(inline)
      .join('\n'),
    ids.map(description).join('\n'),
    '|章号|标题|\n|---|---|\n' +
      ids.map((i) => '|' + i + '|只有标题的长篇标题标题' + i + '|').join('\n'),
  ])
    assert.equal(materialPlans(text).complete, false);
});

test('quality and official contribution are separate from elapsed time and usage', () => {
  const credit = {
    taskId: 'task',
    findingId: 'finding',
    creditId: 'unique',
    docType: 'subject',
    source: 'notice',
    qualified: true,
  };
  const output = {
    materialPlans: materialPlans(ids.map(inline).join('\n')),
    subjectCount: 10,
    clueCount: 8,
    chapterDirectoryEntries: 0,
    chapterCommits: 0,
    nonemptyChapterBodies: 0,
    savedOfficialHostSourcesWithReadText: 1,
    planningCredits: [credit],
  };
  const trial = {
    runId: 'treatment',
    status: 'completed',
    runReason: 'complete',
    elapsedMs: 500,
    planningTasks: 1,
    actualTokens: null,
    output,
  };
  const baseline = {
    ...trial,
    runId: 'dev',
    elapsedMs: 700,
    planningTasks: 0,
    output: { ...output, planningCredits: undefined },
  };
  const review = {
    runId: trial.runId,
    rubricHash: 'a'.repeat(64),
    officialKeyClaims: true,
    materialsComplete: true,
    gapsIdentified: true,
    findings: [{ creditId: 'unique', publisher: true, edition: true, supportsClaim: true }],
  };
  const other = { ...review, runId: 'dev' };
  assert.equal(reviewMaterials(trial, review).readyForPair, true);
  assert.equal(reviewMaterials(trial).readyForPair, false);
  assert.equal(
    reviewMaterials(
      { ...trial, output: { ...output, planningCredits: [{ ...credit, qualified: false }] } },
      review,
    ).readyForPair,
    false,
  );
  const measure = compareMaterials(baseline, trial, other, review);
  assert.equal(measure.observedDurationDeltaMs, -200);
  assert.equal(measure.tokenDelta, null);
  assert.equal(measure.status, 'usage_unknown');
  assert.equal(
    compareMaterials(baseline, { ...trial, planningTasks: 0 }, other, review).status,
    'no_verified_delegation',
  );
  for (const run of [
    { ...trial, cutoff: 'window' },
    { ...trial, status: 'cancelled' },
    { ...trial, output: { ...output, chapterCommits: 1 } },
    { ...trial, output: { ...output, savedOfficialHostSourcesWithReadText: 0 } },
    { ...trial, output: { ...output, subjectCount: 0 } },
  ]) {
    assert.equal(compareMaterials(baseline, run, other, review).observedDurationDeltaMs, null);
  }
  for (const check of [
    undefined,
    { ...review, runId: 'wrong' },
    { ...review, officialKeyClaims: false },
    { ...review, rubricHash: 'b'.repeat(64) },
  ]) {
    assert.equal(compareMaterials(baseline, trial, other, check).status, 'incomparable');
  }
});

test('ordered lists with explicit chapter headings count once without relaxing quality checks', () => {
  const rows = ids.map((n) => n + '. **第' + n + '章 标题**——' + description(n));
  const result = materialPlans(rows.join('\n'));
  assert.equal(result.detected, 200);
  assert.equal(result.contiguous, 200);
  assert.equal(result.complete, true);
  assert.equal(materialPlans(rows.join('\n').replace('4. **第4章', '5. **第4章')).complete, false);
  assert.equal(materialPlans(rows.join('\n').replace(description(4), '结束。')).invalid, 1);
  assert.equal(materialPlans(ids.map((n) => n + '. ' + description(n)).join('\n')).detected, 0);
});

test('numeric Markdown chapter headings without 第 keep their actual number and section description', () => {
  const numbered = ids
    .map((i) => '### ' + (i === 145 ? '' : '第 ') + i + ' 章 标题\n' + description(i))
    .join('\n');
  assert.equal(materialPlans(numbered).complete, true);
  assert.equal(materialPlans(numbered.replace('### 145 章', '### 144 章')).complete, false);
  assert.equal(materialPlans('145 章 文字示例\n' + description(1)).detected, 0);
});
