import type { Manuscript } from '../../shared/contracts.js';
import { activeCluePhase } from './chapter-boundary.js';
import { noteExcerpt, stagedSurface, type NoteExcerpt } from './story-notes.js';

const gatePattern = /<!--\s*reveal:([a-zA-Z0-9_-]+)\s*-->/gu;
const protectedLabel = '(?:揭示事实|保密事实)';
const explicitFact = new RegExp(
  `^\\s*(?:[-*+]\\s*)?(?:\\*\\*)?${protectedLabel}\\s*(?:\\*\\*)?[:：](?:\\*\\*)?\\s*([^\\r\\n]+)$`,
  'gmu',
);
const clause = (text: string) =>
  text
    .normalize('NFKC')
    .trim()
    .replace(/[。.!！?？;；]+$/u, '')
    .trim();

/** Payoff prose stays gated by source. Only an explicitly identified proposition can gate its copies elsewhere. */
export function protectedFacts(body: string) {
  // An explicit protection label can also occur on a free-form card without Markdown sections.
  // A card may put several statements on the same labelled line. Match the same
  // sentence units used by the visibility scan, even when a copy uses full-width punctuation.
  return [...body.matchAll(explicitFact)]
    .flatMap((match) => match[1].split(/[。！？!?；;]/u))
    .map(clause)
    .filter((claim) => claim.length >= 4 && claim.length <= 800);
}

function claimInUnit(text: string, facts: string[]) {
  const unit = clause(text);
  // A neighbouring label or quotation may surround a complete assertion. A repeated noun or fragment isn't an assertion.
  return facts.some((fact) => {
    for (let from = unit.indexOf(fact); from >= 0; from = unit.indexOf(fact, from + fact.length)) {
      if (
        (!from || /[\s:：>「『“"'（(【,，\[*_|`]/u.test(unit[from - 1])) &&
        (from + fact.length === unit.length ||
          /[\s:：」』”"')）】,，。!?！？；;\]*_|`]/u.test(unit[from + fact.length]))
      )
        return true;
    }
    return false;
  });
}

export function storyVisibility(clues: Manuscript[], chapters: Manuscript[], target?: Manuscript) {
  const accessible = new Set<string>();
  const noPlans = new Set<string>();
  const facts = new Set<string>();
  const past = new Set<string>();
  const phases = new Map<string, ReturnType<typeof activeCluePhase>>();
  const surfaces = new Map<string, ReturnType<typeof stagedSurface>>();
  for (const clue of clues) {
    const phase = target && activeCluePhase(clue, chapters, target);
    if (phase) phases.set(clue.id, phase);
    if (phase?.revealAllowed) accessible.add(clue.id);
    else {
      const protectedSet = phase && !phase.hidden ? past : facts;
      for (const fact of protectedFacts(clue.body)) protectedSet.add(fact);
    }
  }
  // Only an exact, independently saved statement can establish a past disclosure.
  // Never unlock the rest of its planned paragraph just because the date has passed.
  if (past.size) {
    for (const chapter of chapters) {
      if (chapter.id === target?.id || !past.size) break;
      for (const { text } of spans(chapter.body, [], noPlans)) {
        const body = text.normalize('NFKC');
        for (const fact of past)
          if (
            body.includes(fact) &&
            body.split(/[\r\n。！？!?；;]/u).some((line) => claimInUnit(line, [fact]))
          )
            past.delete(fact);
      }
    }
    for (const fact of past) facts.add(fact);
  }
  const assertions = [...facts];
  function withheld(text: string, claims = assertions, allowed = accessible) {
    const masked: [number, number][] = [];
    for (const match of text.matchAll(gatePattern)) {
      const from = match.index;
      const after = from + match[0].length;
      if (allowed.has(match[1])) {
        masked.push([from, after]);
        continue;
      }
      // Allow standalone markers before the next paragraph as well as inline markers within a paragraph.
      const leading = /^\s*/u.exec(text.slice(after))![0].length;
      const start = after + leading;
      const next = /\r?\n[ \t]*\r?\n|<!--\s*(?:chapter|beat|reveal):/u.exec(text.slice(start));
      masked.push([from, next ? start + next.index : text.length]);
    }
    if (claims.length) {
      for (const unit of text.matchAll(/[^\r\n。！？!?；;]+[。！？!?；;]*/gu))
        if (claimInUnit(unit[0], claims)) masked.push([unit.index, unit.index + unit[0].length]);
    }
    return masked.sort((a, b) => a[0] - b[0]);
  }
  function spans(text: string, claims = assertions, allowed = accessible) {
    const result: NoteExcerpt[] = [];
    let start = 0;
    for (const [from, to] of withheld(text, claims, allowed)) {
      if (from > start) {
        const part = noteExcerpt(text, start, from);
        if (part) result.push(part);
      }
      start = Math.max(start, to);
    }
    const tail = noteExcerpt(text, start);
    if (tail) result.push(tail);
    return result;
  }
  return {
    phases,
    surface(doc: Manuscript) {
      const phase = phases.get(doc.id);
      if (!phase?.surfaceAllowed) return { parts: [], staged: true };
      let surface = surfaces.get(doc.id);
      if (!surface) {
        surface = stagedSurface(doc.body, phase.ordinal, phase.setupOrdinal);
        surfaces.set(doc.id, surface);
      }
      return surface;
    },
    spans: (text: string) => spans(text),
    proseSpans: (text: string) => spans(text, assertions, noPlans),
    parts: ({ text, range: [offset] }: NoteExcerpt): NoteExcerpt[] =>
      spans(text).map(({ text, range: [start, end] }) => ({
        text,
        range: [offset + start, offset + end],
      })),
    // Resolve protection on the original text before clipping windows that may omit the marker.
    ranges(text: string) {
      const visible = spans(text);
      return ([start, end]: NoteExcerpt['range']): NoteExcerpt[] =>
        visible.flatMap(({ range: [from, to] }) => {
          if (from >= end || to <= start) return [];
          return noteExcerpt(text, Math.max(start, from), Math.min(end, to)) ?? [];
        });
    },
    visible: (text: string) =>
      spans(text)
        .map(({ text }) => text)
        .join('\n\n'),
    safe: (text: string) => !withheld(text).length,
  };
}
