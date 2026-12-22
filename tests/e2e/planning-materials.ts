import {
  reviewedContributions,
  type EvidenceReview,
  type planningCredits,
} from './delegated-finding-build.js';

/** Structural evidence only. A human review of plot and sources remains separate. */
export function materialPlans(markdown: string) {
  const rows: { number: number; plan: string }[] = [];
  let current: { number: number; plan: string } | undefined;
  let table = false;
  let titleColumn = false;
  const clean = (s: string) =>
    s
      .replace(/<!--.*?-->/gu, '')
      .replace(/\[[^\]]*\]\([^)]*\)/gu, '')
      .trim();
  for (const raw of markdown.split(/\r?\n/u)) {
    const line = clean(raw);
    if (!line) continue;
    if (line.startsWith('|')) {
      current = undefined;
      const cells = line
        .slice(1)
        .replace(/\|$/u, '')
        .split('|')
        .map((s) => s.replace(/\*\*/gu, '').trim());
      if (cells.every((c) => /^:?-+:?$/u.test(c))) continue;
      const n = cells[0].match(/^(?:第\s*)?(\d{1,3})\s*(章)?$/u);
      if (!n) {
        table = /章|chapter/iu.test(cells[0]);
        titleColumn = /章名|标题|名称|title/iu.test(cells[1] ?? '');
        continue;
      }
      if (table || n[2])
        rows.push({ number: Number(n[1]), plan: cells.slice(titleColumn ? 2 : 1).join(' ') });
      continue;
    }
    table = false;
    // Markdown ordered lists may wrap an explicit chapter heading. Do not count the
    // list marker alone, or let its number hide an inconsistent chapter label.
    // A Markdown heading may omit 第 (e.g. "### 145 章"). Do not
    // accept a bare prose reference or treat an ordered list as a plan.
    const chapterLine = line.replace(/^(#{1,6}\s+)(?=\d{1,3}\s*章)/u, '$1第');
    const heading = chapterLine.match(
      /^(?:(?:#{1,6}|[-*])\s*)?(?:(\d{1,3})[.．、)]\s+)?(?:\*\*)?第\s*(\d{1,3})\s*章(.*)$/u,
    );
    if (heading) {
      const [, ordinal, chapter, title] = heading;
      const number = ordinal && Number(ordinal) !== Number(chapter) ? 0 : Number(chapter);
      const tail = title.trim().replace(/\*\*/gu, '');
      // A title alone, even a long one, is not a plan. Prefer the description after the title.
      const inline = tail.replace(/^[^，。；、！？:：]{0,40}?(?:[:：]|——)\s*/u, '');
      current = { number, plan: /[，。；、！？,;!?]/u.test(inline) ? inline : '' };
      rows.push(current);
    } else if (/^#{1,6}\s|^第\s*\S+\s*卷/u.test(line)) current = undefined;
    else if (current) current.plan += ' ' + line;
  }
  const valid = new Map<number, string>();
  const seen = new Set<string>();
  let duplicates = 0,
    invalid = 0;
  for (const { number, plan } of rows) {
    const normalized = clean(plan).replace(/[\s\p{P}*]/gu, '');
    // A short complete event is common in the middle of a volume. Titles and boilerplate do not qualify.
    const shortSentence = normalized.length >= 6 && /[。！？!?]$/u.test(plan.trim());
    if (
      !number ||
      (!shortSentence && normalized.length < 10) ||
      /^(?:待定|待补|待写|暂无|占位|略|TODO|TBD)/iu.test(normalized)
    ) {
      invalid++;
      continue;
    }
    if (valid.has(number) || seen.has(normalized)) {
      duplicates++;
      continue;
    }
    seen.add(normalized);
    valid.set(number, normalized);
  }
  let contiguous = 0;
  while (valid.has(contiguous + 1)) contiguous++;
  return {
    detected: rows.length,
    distinct: valid.size,
    contiguous,
    duplicates,
    invalid,
    complete:
      contiguous >= 190 &&
      contiguous <= 210 &&
      contiguous === rows.length &&
      rows.every((r, i) => r.number === i + 1),
  };
}

// Human/source review is offline, scoped to a specific Run. Never require it for Writer saves.
export type MaterialsReview = {
  runId: string;
  rubricHash: string;
  materialsComplete: boolean;
  officialKeyClaims: boolean;
  gapsIdentified: boolean;
  findings: EvidenceReview[];
};
type Trial = {
  runId: string;
  status: string;
  runReason?: string;
  cutoff?: string;
  elapsedMs: number;
  planningTasks: number;
  actualTokens: number | null;
  output: {
    materialPlans: ReturnType<typeof materialPlans>;
    subjectCount: number;
    clueCount: number;
    chapterDirectoryEntries: number;
    chapterCommits: number;
    nonemptyChapterBodies: number;
    savedOfficialHostSourcesWithReadText: number;
    planningCredits?: ReturnType<typeof planningCredits>;
  };
};
export function reviewMaterials(trial: Trial, review?: MaterialsReview) {
  const { output } = trial;
  const validReview =
    !!review && review.runId === trial.runId && /^[0-9a-f]{64}$/u.test(review.rubricHash);
  const complete =
    trial.status === 'completed' &&
    trial.runReason === 'complete' &&
    !trial.cutoff &&
    Number.isFinite(trial.elapsedMs) &&
    trial.elapsedMs > 0;
  const structure =
    output.materialPlans.complete &&
    output.subjectCount > 0 &&
    output.clueCount > 0 &&
    output.chapterDirectoryEntries === 0 &&
    output.nonemptyChapterBodies === 0 &&
    output.chapterCommits === 0;
  const quality =
    validReview &&
    review.materialsComplete === true &&
    review.officialKeyClaims === true &&
    review.gapsIdentified === true &&
    output.savedOfficialHostSourcesWithReadText > 0;
  const contributions = output.planningCredits
    ? reviewedContributions(output.planningCredits, validReview ? review.findings : undefined)
    : null;
  const eligible = complete && structure && quality;
  const childVerified = trial.planningTasks > 0 && (contributions?.verifiedOfficialTasks ?? 0) > 0;
  return {
    complete,
    structure,
    quality,
    eligible,
    contributions,
    childVerified,
    readyForPair: eligible && childVerified,
  };
}

export function compareMaterials(
  control: Trial,
  treatment: Trial,
  baseline?: MaterialsReview,
  experiment?: MaterialsReview,
) {
  const dev = reviewMaterials(control, baseline),
    newTest = reviewMaterials(treatment, experiment);
  const comparable =
    dev.eligible &&
    newTest.eligible &&
    baseline?.rubricHash === experiment?.rubricHash &&
    control.runId !== treatment.runId;
  const usageAvailable = [control, treatment].every(
    (t) => t.actualTokens != null && Number.isSafeInteger(t.actualTokens) && t.actualTokens > 0,
  );
  // One pair is an observation only, never a speedup or a causal claim.
  return {
    dev,
    newTest,
    comparable,
    usageAvailable,
    observedDurationDeltaMs: comparable ? treatment.elapsedMs - control.elapsedMs : null,
    tokenDelta: comparable && usageAvailable ? treatment.actualTokens! - control.actualTokens! : null,
    status: !comparable
      ? 'incomparable'
      : !newTest.childVerified
        ? 'no_verified_delegation'
        : !usageAvailable
          ? 'usage_unknown'
          : 'paired_observation',
  };
}
