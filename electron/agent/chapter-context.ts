import { indexOutline, markedSpans } from './outline-index.js';
import type { DocRef, Manuscript } from '../../shared/contracts.js';
import { docKey, storyLinks } from '../documents.js';
import type { BookRecall } from './book-memory.js';
import type { AttachmentExcerpt } from './session-attachments.js';
import { storyVisibility } from './story-visibility.js';
import { explicitlyRequiresEvidence, mentionsSource } from './writing-evidence.js';
import { charBoundary } from './tool-context.js';
import { nextChapterBoundary, type ChapterPlan } from './chapter-boundary.js';
import {
  hasStoryDescription,
  noteExcerpt,
  noteSections,
  storyPart,
  storyLabel,
  type NoteExcerpt,
} from './story-notes.js';
import {
  groupedWritingData,
  WritingContextFailure,
  type ChapterAction,
  type WritingBlock,
  type WritingIssue,
  type PlanSkip,
  type WritingTarget,
} from './writing-request.js';

const source = (doc: Manuscript, range?: [number, number]): WritingTarget => ({
  type: doc.type,
  id: doc.id,
  revision: doc.revision,
  range,
});
const chapterOrder = (doc: Manuscript) => doc.fields.order ?? 0;
const chaptersOf = (documents: Manuscript[]) =>
  documents.filter((doc) => doc.type === 'chapter').sort((a, b) => chapterOrder(a) - chapterOrder(b));
function assetLinks(body: string) {
  return /subjects\/|foreshadowing\//u.test(body)
    ? storyLinks(body)
        .map(({ ref }) => ref)
        .filter(({ type }) => type === 'subject' || type === 'clue')
    : [];
}

/** One directory and one parsed outline per immutable snapshot. */
function chapterSelector(documents: Manuscript[]) {
  const chapters = chaptersOf(documents);
  const clues = documents.filter((doc) => doc.type === 'clue');
  const outline = documents.find((doc) => doc.type === 'outline');
  const index = indexOutline(outline?.body ?? '', chapters, outline);
  return (target: Manuscript, plan: ChapterPlan, direction?: string) => {
    const visibility = storyVisibility(clues, chapters, target);
    const position = chapters.findIndex((doc) => doc.id === target.id);
    const prior = chapters.slice(0, position).filter((doc) => doc.body.trim());
    const titleBody = visibility.visible(target.body);
    const prompt = [
      visibility.visible(direction ?? ''),
      titleBody,
      visibility
        .proseSpans(prior.at(-1)?.body ?? '')
        .map(({ text }) => text)
        .join('\n\n')
        .slice(-2400),
    ].join('\n');
    const selection = index.forChapter(target, visibility, prompt);
    const refs = new Map<string, DocRef>();
    const add = ({ type, id }: DocRef) => refs.set(docKey({ type, id }), { type, id });
    for (const id of plan.subjectIds ?? []) add({ type: 'subject', id });
    for (const id of plan.clueIds ?? []) add({ type: 'clue', id });
    for (const id of target.fields.subjectIds ?? []) add({ type: 'subject', id });
    for (const part of [...visibility.spans(target.body), ...selection.parts])
      assetLinks(part.text).forEach(add);
    const { phases } = visibility;
    for (const doc of clues) if (phases.get(doc.id)?.due) add(doc);
    return {
      outline,
      chapters,
      clues,
      phases,
      position,
      prior,
      visibility,
      selection,
      titleBody,
      prompt,
      refs,
      add,
    };
  };
}

export function chapterAssetRequirements(documents: Manuscript[]) {
  const select = chapterSelector(documents);
  return (target: Manuscript, plan: ChapterPlan = {}, includeClueSubjects = true) => {
    const { refs, clues, phases, add, visibility } = select(target, plan);
    for (const doc of clues) {
      if (!refs.has(docKey(doc))) continue;
      const phase = phases.get(doc.id)!;
      const notes = phase.revealAllowed
        ? [storyPart(doc.body, 'reveal')]
        : visibility.surface(doc).parts;
      const ranges = visibility.ranges(doc.body);
      if (!phase.surfaceAllowed || !notes.some((note) => note && ranges(note.range).length)) {
        refs.delete(docKey(doc));
        continue;
      }
      if (includeClueSubjects)
        for (const id of doc.fields.subjectIds ?? []) add({ type: 'subject', id });
    }
    return [...refs.values()];
  };
}

function excerpt(text: string, max: number) {
  if (text.length <= max) return text;
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim());
  return `[开头与结尾摘录；全文 ${text.length} 字符]\n${paragraphs[0]?.slice(0, Math.floor(max / 3)) ?? ''}\n[…]\n${text.slice(-Math.floor((max * 2) / 3))}`;
}
type Previous = {
  chapterId: string;
  order: number;
  header: string;
  text: string;
  revision: string;
  abridged: boolean;
};
type Target = {
  id: string;
  title: string;
  order?: number;
  beatIds?: string[];
  body: string;
  insertion?: { before: string; after: string; intendedBeat?: string };
  revision: string;
};

const emptyMemory = (): BookRecall => ({ conventions: [], earlierStory: [], plans: [], reference: [] });
function memoryPiece<K extends Exclude<keyof BookRecall, 'dreamNotes'>>(
  key: K,
  row: BookRecall[K][number],
  sources?: WritingTarget[],
): WritingBlock {
  return { group: 'memory', value: { [key]: [row] }, sources, required: key === 'conventions' };
}

export function projectChapter(blocks: readonly WritingBlock[]) {
  const groups = groupedWritingData(blocks);
  const previous = ((groups.previous ?? []) as Previous[]).slice().sort((a, b) => a.order - b.order);
  const memory = emptyMemory();
  for (const piece of (groups.memory ?? []) as Partial<BookRecall>[]) {
    if (piece.conventions) memory.conventions.push(...piece.conventions);
    if (piece.earlierStory) memory.earlierStory.push(...piece.earlierStory);
    if (piece.reference) memory.reference.push(...piece.reference);
  }
  return {
    book: groups.book?.[0],
    outline: groups.outline ?? [],
    target: groups.target?.[0] as Target,
    previous,
    subjects: groups.subject ?? [],
    clues: groups.clue ?? [],
    nextBoundary: groups.boundary?.[0],
    memory,
    ...(groups.readback?.length && { readbacks: groups.readback }),
    ...(groups.reference?.length && {
      attachmentReferences: {
        purpose: '附件原文仅作取材参考，不是本书已发生的前情。',
        excerpts: groups.reference as AttachmentExcerpt[],
      },
    }),
  };
}

export function chapterContext(
  documents: Manuscript[],
  target: Manuscript,
  precedingBudget = 43_000,
  options: {
    plan?: ChapterPlan;
    mode?: ChapterAction;
    agentDirected?: boolean;
    direction?: string;
    author?: string;
    insertion?: { offset: number; outlineAddition?: string };
  } = {},
) {
  const plan = options.plan ?? {};
  const {
    outline,
    chapters,
    clues,
    phases,
    position,
    prior,
    visibility,
    selection,
    titleBody,
    prompt,
    refs: direct,
    add,
  } = chapterSelector(documents)(
    target,
    plan,
    [options.author, options.direction].filter(Boolean).join('\n'),
  );
  const successor = chapters.slice(position + 1).find((doc) => doc.body.trim());
  const byKey = new Map(documents.map((doc) => [docKey(doc), doc]));
  const { safe, visible } = visibility;
  const planned = selection.parts;
  const skipped = new Map<PlanSkip, number>();
  const skip = (reason: PlanSkip, count = 1) => skipped.set(reason, (skipped.get(reason) ?? 0) + count);
  if (selection.reason) skip(selection.reason);
  if (selection.filtered) skip('filtered', selection.filtered);
  const cues = [prompt, ...planned.map(({ text }) => text)].join('\n').normalize('NFKC').toLowerCase();
  const assetDocs = documents.filter((doc) => doc.type === 'subject' || doc.type === 'clue');
  const isRequired = (ref: DocRef) =>
    explicitlyRequiresEvidence(options.author, ref, byKey.get(docKey(ref)));
  if (options.author) assetLinks(visible(options.author)).forEach(add);
  const visibleLabel = (doc: Manuscript) =>
    safe(storyLabel(doc)) &&
    (doc.type !== 'clue' || phases.get(doc.id)?.revealAllowed || !visibility.surface(doc).staged);
  for (const doc of assetDocs)
    if (isRequired(doc) || (mentionsSource(cues, storyLabel(doc)) && visibleLabel(doc))) add(doc);
  const refs = [...direct.values()];
  const chapterSpans = new Map<string, NoteExcerpt[]>();
  const chapterRange = (doc: Manuscript, from: number, to: number, focus?: [number, number]) => {
    let spans = chapterSpans.get(doc.id);
    if (!spans) {
      spans = doc.id === target.id ? visibility.spans(doc.body) : visibility.proseSpans(doc.body);
      chapterSpans.set(doc.id, spans);
    }
    const candidates = spans
      .map(({ range }) => noteExcerpt(doc.body, Math.max(range[0], from), Math.min(range[1], to)))
      .filter(
        (part): part is NoteExcerpt =>
          !!part && (!focus || (part.range[0] <= focus[0] && part.range[1] >= focus[1])),
      );
    return candidates.sort((a, b) => b.text.length - a.text.length)[0];
  };
  const missing: WritingIssue[] = [];
  const material: WritingBlock[] = [];
  const safeTitle = (doc: Manuscript) => (visibleLabel(doc) ? storyLabel(doc) : doc.id);
  const targetValue: Target = {
    id: target.id,
    title: safeTitle(target),
    order: target.fields.order,
    beatIds: target.fields.beatIds,
    body: options.insertion ? '' : excerpt(titleBody, 4000),
    ...(options.insertion && {
      insertion: {
        before:
          chapterRange(target, Math.max(0, options.insertion.offset - 2400), options.insertion.offset)
            ?.text ?? '',
        after:
          chapterRange(target, options.insertion.offset, options.insertion.offset + 2400)?.text ?? '',
        intendedBeat: options.insertion.outlineAddition && visible(options.insertion.outlineAddition),
      },
    }),
    revision: target.revision,
  };
  material.push({ group: 'target', value: targetValue, required: true, sources: [source(target)] });
  const book = documents.find((doc) => doc.type === 'book');
  if (book) {
    let summary = '';
    const sources: WritingTarget[] = [];
    for (const {
      range: [start, end],
    } of visibility.spans(book.body)) {
      const join = summary ? '\n\n' : '';
      const available = 4000 - summary.length - join.length;
      if (available <= 0) break;
      const to = charBoundary(book.body, Math.min(end, start + available));
      if (to <= start) break;
      summary += join + book.body.slice(start, to);
      sources.push(source(book, [start, to]));
      if (to < end) break;
    }
    material.push({
      group: 'book',
      value: {
        title: safeTitle(book),
        genre: book.fields.genre && visible(book.fields.genre),
        style: book.fields.style && visible(book.fields.style),
        summary,
      },
      sources: sources.length ? sources : [source(book)],
    });
  }
  for (const { text, range, kind, label } of planned) {
    if (!outline) continue;
    const origin = source(outline, range);
    material.push({
      group: 'outline',
      planKind: kind,
      value: {
        text,
        source: origin,
        status:
          kind === 'summary'
            ? '作品大纲（计划）'
            : kind === 'dictionary'
              ? '截至本章的设定'
              : kind === 'common'
                ? '公共设定'
                : '本章计划',
        ...(label && { label }),
      },
      sources: [origin],
    });
  }

  // Read complete mandatory notes or a specifically marked, usable section. Do not scale them away.
  const subjectBlock = (doc: Manuscript, must: boolean) => {
    const sections = noteSections(doc.body);
    const note = storyPart(doc.body, 'stable');
    const parts = note && visibility.ranges(doc.body)(note.range);
    const text = parts?.map((part) => part.text).join('\n\n');
    if (!parts || !text || !hasStoryDescription(text)) return;
    const state = sections.get('已发生变化');
    const earlierState = (state ? markedSpans(state.text) : []).flatMap(({ type, id, span }) => {
      if (type !== 'chapter' || !id || !span || !safe(span.text)) return [];
      const chapter = prior.find((entry) => entry.id === id);
      if (!chapter) return [];
      const quote =
        /^\s*(?:[-*>]\s*)?(?:原文|证据)\s*[:：]\s*(.+)$/mu
          .exec(span.text)?.[1]
          ?.trim()
          .replace(/^[「“]|[」”]$/gu, '') ?? span.text.trim();
      if (quote.length < 4 || quote.length > 400) return [];
      const offset = chapter.body.indexOf(quote);
      if (
        offset < 0 ||
        !chapterRange(chapter, offset, offset + quote.length, [offset, offset + quote.length])
      )
        return [];
      return [
        { chapterId: id, text: span.text, source: source(chapter, [offset, offset + quote.length]) },
      ];
    });
    const sources = [
      ...parts.map((part) => source(doc, part.range)),
      ...earlierState.map((row) => row.source),
    ];
    return {
      group: 'subject',
      required: must,
      sources,
      value: {
        id: doc.id,
        kind: doc.fields.kind,
        name: safeTitle(doc),
        stable: must ? text : excerpt(text, 1700),
        earlierState,
        source: sources[0],
      },
    } satisfies WritingBlock;
  };
  const requestsPayoff = (ref: DocRef, doc: Manuscript) =>
    ref.type === 'clue' &&
    !!options.author
      ?.split(/[，,。；;！!？?\n]/u)
      .some(
        (clause) =>
          /回收|揭晓|揭露|揭示|\b(?:payoff|pay off|reveal)\b/iu.test(clause) &&
          explicitlyRequiresEvidence(clause, ref, doc),
      );
  const clueBlock = (doc: Manuscript, must: boolean) => {
    const phase = phases.get(doc.id)!;
    if (phase.invalid) skip('invalid');
    if (!phase.surfaceAllowed || (must && !phase.revealAllowed && requestsPayoff(doc, doc))) {
      if (phase.beforeSetup) skip('before_setup');
      return;
    }
    const surface = visibility.surface(doc);
    const reveal = phase.revealAllowed && storyPart(doc.body, 'reveal');
    if (surface.staged) skip('filtered');
    if (phase.revealAllowed ? !reveal : !surface.parts.length) {
      if (phase.revealAllowed || !surface.staged) skip('no_section');
      return;
    }
    const ranges = visibility.ranges(doc.body);
    const visibleParts = surface.parts.flatMap((part) => ranges(part.range));
    const parts = reveal ? ranges(reveal.range) : visibleParts;
    const text = parts.map((part) => part.text).join('\n\n');
    if (!text || !hasStoryDescription(text)) {
      skip('filtered');
      return;
    }
    const setup = phase.revealAllowed ? visibleParts : [];
    const sources = [
      ...[...parts, ...setup].map((part) => source(doc, part.range)),
      ...[phase.setup, phase.payoff]
        .filter((chapter): chapter is Manuscript => !!chapter)
        .map((chapter) => source(chapter)),
    ];
    return {
      group: 'clue',
      planKind: phase.revealAllowed
        ? 'payoff'
        : !phase.hidden
          ? 'after_payoff'
          : phase.setup && phase.setup.id !== target.id
            ? 'progress'
            : 'visible',
      required: must,
      sources,
      value: {
        id: doc.id,
        title: safeTitle(doc),
        phase: phase.phase,
        subjectIds: doc.fields.subjectIds,
        setupChapterId: phase.setup?.id,
        payoffChapterId: phase.payoff?.id,
        ...(phase.revealAllowed
          ? {
              payoff: text,
              ...(setup.length && { visible: setup.map((part) => part.text).join('\n\n') }),
            }
          : { visible: must ? text : excerpt(text, 1600) }),
        source: sources[0],
      },
    } satisfies WritingBlock;
  };
  const partFor = (doc: Manuscript) =>
    doc.type === 'subject'
      ? ('stable' as const)
      : phases.get(doc.id)?.revealAllowed
        ? ('reveal' as const)
        : ('visible' as const);
  const issueFor = (ref: DocRef, doc?: Manuscript): WritingIssue => {
    if (!doc) return { kind: 'missing_asset', ref, chapterId: target.id };
    const phase = doc.type === 'clue' ? phases.get(doc.id) : undefined;
    if (phase && !phase.revealAllowed && requestsPayoff(ref, doc))
      return {
        kind: 'no_visible_evidence',
        ref,
        chapterId: target.id,
        part: 'reveal',
        revision: doc.revision,
      };
    const part = partFor(doc);
    return {
      kind: phase?.invalid
        ? 'invalid_anchor'
        : !hasStoryDescription(doc.body)
          ? 'empty_description'
          : !storyPart(doc.body, part)
            ? 'missing_section'
            : 'no_visible_evidence',
      ref,
      chapterId: target.id,
      part,
      revision: doc.revision,
    };
  };
  const subjectRefs = new Map(
    refs.filter(({ type }) => type === 'subject').map((ref) => [docKey(ref), ref]),
  );
  const takeClue = (ref: DocRef) => {
    const doc = byKey.get(docKey(ref));
    const must = isRequired(ref);
    const block = doc && clueBlock(doc, must);
    if (!doc || !block) {
      if (must) missing.push(issueFor(ref, doc));
      return;
    }
    material.push(block);
    for (const id of doc.fields.subjectIds ?? [])
      subjectRefs.set(`subject/${id}`, { type: 'subject', id });
  };
  for (const ref of refs) if (ref.type === 'clue') takeClue(ref);
  let extras = 0;
  for (const doc of clues) {
    if (direct.has(docKey(doc))) continue;
    const phase = phases.get(doc.id)!;
    if (phase.beforeSetup) skip('before_setup');
    else if (phase.setup && phase.hidden && extras < 16) {
      takeClue(doc);
      extras++;
    }
  }
  if (options.insertion) {
    // A single hop through the new character's declared stable relationships keeps its linked actors in the actual scene prompt.
    for (const ref of [...subjectRefs.values()]) {
      const doc = byKey.get(docKey(ref));
      if (!doc) continue;
      const relations = noteSections(doc.body).get('关联主体');
      if (!relations) continue;
      for (const { text } of visibility.ranges(doc.body)(relations.range))
        for (const linked of assetLinks(text))
          if (linked.type === 'subject') subjectRefs.set(docKey(linked), linked);
    }
  }
  const boundary = nextChapterBoundary(
    successor,
    documents,
    [...subjectRefs.values()],
    plan,
    options.agentDirected ? '' : visible(options.direction ?? ''),
    !options.agentDirected &&
      options.mode !== undefined &&
      (!options.insertion || !target.body.slice(options.insertion.offset).trim()),
    (text) => (safe(text) && text ? text : undefined),
    options.agentDirected,
  );
  if (boundary) material.push(boundary);
  for (const ref of subjectRefs.values()) {
    const must = isRequired(ref);
    const doc = byKey.get(docKey(ref));
    const block = doc && subjectBlock(doc, must);
    if (block) material.push(block);
    else if (must) missing.push(issueFor(ref, doc));
  }
  if (missing.length) {
    const issues = missing.slice(0, 12);
    const marked = issues.flatMap(({ ref }) => (ref ? [ref] : []));
    const labels = {
      missing_asset: '没有资产',
      empty_description: '空说明',
      missing_section: '已有说明但小节缺失',
      no_visible_evidence: '已有说明但当前阶段无可核验段落',
      invalid_anchor: '锚点无效',
      continuity_conflict: '前后冲突',
      budget_limit: '预算不足',
    };
    throw new WritingContextFailure(
      'context_required',
      `目标章 ${target.id} 暂不能写：${issues.map(({ ref, kind }) => `${ref ? docKey(ref) : target.id}（${labels[kind]}）`).join('、')}。请按各问题的建议定向处理。`,
      marked,
      issues,
    );
  }

  const previous: Previous[] = [];
  let budget = precedingBudget;
  // Short passages still consume request and revision-check overhead per chapter.
  // Distant evidence comes from the book recall and targeted readback paths.
  const recentStart = Math.max(0, prior.length - 24);
  for (let i = prior.length - 1; i >= recentStart; i--) {
    const doc = prior[i];
    const established = visibility
      .proseSpans(doc.body)
      .map(({ text }) => text)
      .join('\n\n');
    if (!established) continue;
    const reserved = Math.min(i * 310, Math.floor(precedingBudget / 5));
    const available = Math.max(0, budget - reserved);
    if (available < 160) break;
    const keep = i === prior.length - 1 ? Math.min(available, 2400) : Math.min(available, 2500);
    const text = excerpt(established, keep);
    budget -= text.length;
    const row = {
      chapterId: doc.id,
      order: chapterOrder(doc),
      header: `前章 ${safeTitle(doc)} [chapters/${doc.id}.md]`,
      text,
      abridged: text !== doc.body.trim(),
      revision: doc.revision,
    };
    previous.unshift(row);
    material.push({
      group: 'previous',
      value: row,
      sources: [source(doc, row.abridged ? undefined : [0, doc.body.length])],
      required: i === prior.length - 1,
    });
  }
  return {
    blocks: material,
    skipped,
    memorySelection: { visibility, parts: planned, documents, target },
    refs,
    previous,
    visible,
    safe,
    chapterRange,
    memory(result: BookRecall): WritingBlock[] {
      // All plans are regenerated from individually selected chapter/foreshadowing blocks.
      // Never duplicate arbitrary outline/asset passages from general memory into prose.
      return [
        ...result.conventions
          .filter(({ text }) => safe(text))
          .map((row) => memoryPiece('conventions', row)),
        ...result.earlierStory.flatMap((row) => {
          const doc = prior.find((entry) => entry.id === row.id && entry.revision === row.revision);
          const part = doc && chapterRange(doc, row.range[0], row.range[1]);
          return part && doc
            ? [
                memoryPiece(
                  'earlierStory',
                  {
                    ...row,
                    range: part.range,
                    excerpt: part.text,
                    title: safe(row.title) ? row.title : row.id,
                  },
                  [source(doc, part.range)],
                ),
              ]
            : [];
        }),
      ];
    },
    readbackContext(included: readonly WritingBlock[]) {
      const data = projectChapter(included);
      const full = new Set(
        data.previous.filter(({ abridged }) => !abridged).map(({ chapterId }) => chapterId),
      );
      const candidates =
        !options.insertion && targetValue.body !== titleBody ? [...prior, target] : prior;
      return {
        ...data,
        outline: JSON.stringify(data.outline),
        cast: [...data.subjects, ...data.clues].map((row) => JSON.stringify(row)),
        readbackSources: candidates
          .filter((doc) => !full.has(doc.id))
          .map((doc) => ({
            chapterId: doc.id,
            title: safeTitle(doc),
            order: doc.fields.order,
            length: doc.body.length,
          })),
      };
    },
  };
}
export type ChapterReadbackContext = ReturnType<ReturnType<typeof chapterContext>['readbackContext']>;
