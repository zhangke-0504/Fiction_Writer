import { GFM, parser } from '@lezer/markdown';
import type { Manuscript } from '../../shared/contracts.js';
import { isId } from '../documents.js';
import { chapterOrdinal, noteExcerpt, type NoteExcerpt } from './story-notes.js';
import type { storyVisibility } from './story-visibility.js';
import { charBoundary } from './tool-context.js';
import { mentionsSource } from './writing-evidence.js';

const markdown = parser.configure(GFM);
type Node = ReturnType<typeof markdown.parse>['topNode'];
type Visibility = ReturnType<typeof storyVisibility>;
type Anchor = { type: 'chapter' | 'beat' | 'link'; id: string };
type Boundary = { from: number; to: number; type?: 'chapter' | 'beat' | 'common'; id?: string };
type Field = NoteExcerpt & { label?: string };
type Plan = { anchors: Anchor[]; fields: Field[]; number?: number; title?: string; filtered?: number };
type Part = Field & { kind: Anchor['type'] | 'summary' | 'legacy' | 'common' | 'dictionary' };
type Selection = { parts: Part[]; reason?: 'missing' | 'conflict' | 'invalid'; filtered: number };

const marker = /^<!--\s*(chapter|beat):\s*([^<>\s]*)\s*-->/u;
// Keep title matching exact apart from full-width ASCII and whitespace.
const normalized = (text: string) =>
  text
    .replace(/[！-～]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim()
    .replace(/\s+/gu, ' ');
const header = (text: string) => normalized(text).replace(/[\s*]/gu, '');
const chapterColumn = /^(?:章节|章号|章节号|章序|章次|序号|章)$/u;
const titleColumn = /^(?:标题|章名|章节名|章节标题|章标题)$/u;
const planColumn =
  /^(?:核心事件|核心情节|主要事件|事件|情节|内容|梗概|概要|章节概要|章节内容|剧情|承接上章|承接|章首引子类型|章首引子|悬念钩子|钩子|章末悬念|出场人物|出场角色|人物|场景列表|场景|可见线索)$/u;
const nameColumn = /^(?:名词\/事实|名词|事实|条目|设定名)$/u;
const firstColumn = /^(?:首现章节|首现章|首现|首次出现|首次出场)$/u;
const publicColumn = /^(?:表象|可见线索|稳定事实|稳定设定|初始表象|首现表象)$/u;
const hiddenColumn = /^(?:完整真相|真相|回收真相|终极揭秘|计划揭示|计划回收)$/u;

// Lezer omits empty cells. Count actual delimiter nodes so escaped pipes and empty columns retain their positions.
function cells(row: Node) {
  const result: (Node | undefined)[] = [];
  let column = 0;
  for (let node = row.firstChild; node; node = node.nextSibling) {
    if (node.name === 'TableDelimiter' && node.prevSibling) column++;
    if (node.name === 'TableCell') result[column] = node;
  }
  return result;
}

function anchorsIn(cell: Node, body: string, chapter: boolean) {
  const anchors: Anchor[] = [];
  cell.cursor().iterate((node) => {
    if (node.name === 'Comment') {
      const match = marker.exec(body.slice(node.from, node.to));
      if (match) anchors.push({ type: match[1] as 'chapter' | 'beat', id: match[2] });
    }
    if (node.name !== 'Link' || !chapter) return;
    const url = node.node.getChild('URL');
    if (!url) return;
    const ref = /^(?:\.\.?\/)?chapters\/(.*)\.md(?:#[^\s]*)?$/u.exec(body.slice(url.from, url.to));
    if (ref) anchors.push({ type: 'link', id: ref[1] });
  });
  return anchors;
}

function asField(node: Node, body: string, label?: string): Field {
  return { text: body.slice(node.from, node.to), range: [node.from, node.to], label };
}

type Entry = { name: Field; first: Field; values: Field[]; protected: boolean };

function readTable(body: string, table: Node, plans: Plan[], entries: Entry[], dictionaryOnly: boolean) {
  const labels = cells(table.getChild('TableHeader')!).map(
    (cell) => cell && header(body.slice(cell.from, cell.to)),
  );
  const columns = (pattern: RegExp) =>
    labels.flatMap((label, i) => (label && pattern.test(label) ? [i] : []));
  const chapter = columns(chapterColumn);
  const title = columns(titleColumn);
  const name = columns(nameColumn);
  const first = columns(firstColumn);
  if (chapter.length > 1 || title.length > 1) return;
  for (const row of table.getChildren('TableRow')) {
    const values = cells(row);
    if (values.length > labels.length) continue;
    const chapterCell = values[chapter[0]];
    const titleCell = values[title[0]];
    const nameCell = values[name[0]];
    const firstCell = values[first[0]];
    const fields = (filter: RegExp) =>
      columns(filter).flatMap((i) => (values[i] ? [asField(values[i], body, labels[i])] : []));
    const hidden = fields(hiddenColumn).filter((field) => !/^[-—–]+$/u.test(field.text));
    if (name.length === 1 && first.length === 1 && nameCell && firstCell) {
      entries.push({
        name: asField(nameCell, body, '名词/事实'),
        first: asField(firstCell, body),
        values: [...fields(publicColumn), ...fields(/^读者已知$/u)],
        protected: hidden.length > 0,
      });
      continue;
    }
    if (dictionaryOnly || !chapter.length) continue;
    const anchors = values.flatMap((cell, i) =>
      cell && (cell === chapterCell || cell === titleCell || planColumn.test(labels[i] ?? ''))
        ? anchorsIn(cell, body, cell === chapterCell)
        : [],
    );
    plans.push({
      anchors,
      number:
        chapterCell &&
        chapterOrdinal(
          body
            .slice(chapterCell.from, chapterCell.to)
            .replace(/<!--.*?-->/gu, '')
            .replace(/^\[([^\]]+)\]\(.*\)$/u, '$1'),
        ),
      title: titleCell && normalized(body.slice(titleCell.from, titleCell.to)),
      fields: fields(planColumn),
      filtered: hidden.length,
    });
  }
}

function outlineStructure(body: string) {
  const boundaries: Boundary[] = [];
  const entries: Entry[] = [];
  const plans: Plan[] = [];
  const common: Field[] = [];
  let structured = false;
  let privateLevel = 0;
  let dictionaryLevel = 0;

  // A space in place of the CR keeps original offsets and allows GFM's separator line to parse on Windows.
  markdown.parse(body.replace(/\r(?=\n)/gu, ' ').replace(/\r/gu, '\n')).iterate({
    enter({ name, node, from, to }) {
      if (/^(?:Blockquote|FencedCode|CodeBlock|HTMLBlock)$/u.test(name)) {
        if (/<!--\s*(?:chapter|beat):/u.test(body.slice(from, to))) structured = true;
        boundaries.push({ from, to });
        return false;
      }
      if (name === 'Table') {
        structured = true;
        boundaries.push({ from, to });
        if (!privateLevel) readTable(body, node, plans, entries, !!dictionaryLevel);
        return false;
      }
      const heading = /^(?:ATX|Setext)Heading([1-6])$/u.exec(name);
      if (heading && node.parent?.name === 'Document') {
        const label = header(
          body
            .slice(from, to)
            .split('\n')[0]
            .replace(/^#+\s*|\s*#+$/gu, ''),
        );
        const level = Number(heading[1]);
        if (level <= privateLevel) privateLevel = 0;
        if (level <= dictionaryLevel) dictionaryLevel = 0;
        if (/^(?:设定与事实词典|事实词典|设定词典)/u.test(label)) dictionaryLevel ||= level;
        if (/^(?:全书悬念|终极揭秘|完整真相|作者专用|回收真相)/u.test(label)) privateLevel ||= level;
        const isCommon =
          !privateLevel && !dictionaryLevel && /^(?:公共设定|稳定设定|公开设定)$/u.test(label);
        const chapterHeading = /^第[\d零〇一二三四五六七八九十百千万]+[章回]/u.test(label);
        // A standalone anchor can immediately precede its chapter heading. Keep the
        // anchor as the identity and start the excerpt after the heading, not before it.
        const previous = boundaries.at(-1);
        if (
          chapterHeading &&
          !privateLevel &&
          !dictionaryLevel &&
          previous?.id &&
          body.slice(previous.to - 3, previous.to) === '-->' &&
          !body.slice(previous.to, from).trim() &&
          !label.includes('<!--')
        ) {
          previous.to = to;
          return false;
        }
        if (
          isCommon ||
          privateLevel ||
          dictionaryLevel ||
          chapterHeading ||
          /^(?:章[节回](?:规划|安排|大纲|目录)|分章)/u.test(label)
        )
          structured = true;
        boundaries.push({ from, to, type: isCommon ? 'common' : undefined });
      }
      // An incomplete table under a missing or damaged heading is not a prose summary.
      if (
        name === 'Paragraph' &&
        /(?:章节|章号|首现章节|完整真相|读者已知)\s*\||\|\s*(?:核心事件|标题|章名)\s*\||^(?:[-*+\s]*)?(?:终极揭秘|完整真相|全书悬念线|回收真相)\s*[:：]/mu.test(
          body.slice(from, to),
        )
      ) {
        structured = true;
        boundaries.push({ from, to });
        return false;
      }
      if (name !== 'Comment' && name !== 'CommentBlock') return;
      const match = marker.exec(body.slice(from, to));
      if (!match || privateLevel || dictionaryLevel) return;
      structured = true;
      // The list marker belongs to this item, never to the previous plan.
      const previous = node.prevSibling;
      boundaries.push({
        type: match[1] as 'chapter' | 'beat',
        id: match[2],
        from: previous?.name === 'ListMark' ? previous.from : from,
        to: from + match[0].length,
      });
    },
  });
  const marked = boundaries.map(({ id, type, to }, i) => ({
    id,
    type,
    span: type && noteExcerpt(body, to, boundaries[i + 1]?.from),
  }));
  for (const { id, type, span } of marked) {
    if (!span || !type) continue;
    if (type === 'common') common.push(span);
    else if (id) plans.push({ anchors: [{ type, id }], fields: [span] });
  }
  return { marked, plans, common, entries, structured };
}

export function markedSpans(body: string) {
  return outlineStructure(body).marked;
}

type Structure = ReturnType<typeof outlineStructure>;
const snapshots = new WeakMap<Manuscript, { body: string; revision: string; value: Structure }>();

function parseSnapshot(body: string, source?: Manuscript) {
  if (!source) return outlineStructure(body);
  const cached = snapshots.get(source);
  if (cached && cached.body === body && source.revision === cached.revision) return cached.value;
  const value = outlineStructure(body);
  snapshots.set(source, { body, revision: source.revision, value });
  return value;
}

function add<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const rows = map.get(key);
  if (rows) rows.push(value);
  else map.set(key, [value]);
}

/** A redundant display prefix may be omitted only when it agrees with the independent ordinal. */
function titleKey(raw: string, ordinal: number | undefined) {
  const value = normalized(raw);
  const prefix = /^(第[\d一二三四五六七八九十百零]+[章回]) (.+)$/u.exec(value);
  if (!prefix) return value;
  return ordinal && chapterOrdinal(prefix[1]) === ordinal ? prefix[2] : undefined;
}

/** Bind one outline revision to the current, sorted catalog. No inferred relationship is persisted. */
export function indexOutline(body: string, chapters: Manuscript[], source?: Manuscript) {
  const { structured, plans, entries, common } = parseSnapshot(body, source);
  const position = new Map(chapters.map((doc, i) => [doc.id, i + 1]));
  const titles = new Map<string, string[]>();
  const beats = new Map<string, string[]>();
  for (const chapter of chapters) {
    const title = titleKey(chapter.fields.title ?? '', position.get(chapter.id));
    if (title) add(titles, title, chapter.id);
    for (const beat of new Set(chapter.fields.beatIds)) add(beats, beat, chapter.id);
  }
  type Binding = { plan: Plan; kind: Part['kind'] };
  const explicit = new Map<string, Binding[]>();
  const temporary = new Map<string, Binding[]>();
  const problems = new Map<string, 'conflict' | 'invalid'>();
  for (const plan of plans) {
    const { anchors, number, title } = plan;
    const numbered = number ? chapters[number - 1]?.id : undefined;
    const key = title && titleKey(title, number);
    const named = key ? titles.get(key) : undefined;
    if (!anchors.length) {
      if (!numbered || named?.length !== 1 || named[0] !== numbered || temporary.has(numbered)) {
        if (numbered) problems.set(numbered, 'conflict');
        for (const id of named ?? []) problems.set(id, 'conflict');
      } else add(temporary, numbered, { plan, kind: 'legacy' });
      continue;
    }
    const references = anchors.map(({ type, id }) =>
      !isId(id) ? undefined : type === 'beat' ? beats.get(id) : position.has(id) ? [id] : undefined,
    );
    const stale = references.some((ids) => !ids);
    const fixed = anchors.find((item) => item.type !== 'beat');
    const targets = fixed ? [fixed.id] : (references[0] ?? []);
    // A chapter and one or more beats in the same row must agree on ownership.
    const shared = targets.filter((id) => references.every((ids) => ids?.includes(id)));
    if (stale || !shared.length) {
      const reason = stale ? 'invalid' : 'conflict';
      if (numbered) problems.set(numbered, reason);
      for (const id of [...(named ?? []), ...references.flatMap((ids) => ids ?? [])])
        problems.set(id, reason);
      continue;
    }
    for (const id of shared) add(explicit, id, { plan, kind: fixed?.type ?? 'beat' });
  }
  return {
    forChapter(target: Manuscript, visibility: Visibility, cues = ''): Selection {
      const where = position.get(target.id);
      const selected: Selection = { parts: [], filtered: 0 };
      if (!where) return { ...selected, reason: 'invalid' };
      function include(field: Field, kind: Part['kind']) {
        const visible = visibility.parts(field);
        if (visible.length !== 1 || visible[0].text !== field.text) selected.filtered++;
        for (const part of visible) selected.parts.push({ ...part, kind, label: field.label });
      }
      if (!structured) {
        let budget = 2400;
        const summary = noteExcerpt(body);
        if (summary) {
          for (const span of visibility.parts(summary)) {
            const [start, end] = span.range;
            const part = noteExcerpt(body, start, charBoundary(body, Math.min(end, start + budget)));
            if (!part) break;
            selected.parts.push({ ...part, kind: 'summary' });
            budget -= part.text.length;
            if (!budget) break;
          }
          if (!visibility.safe(summary.text)) selected.filtered++;
        }
        if (!selected.parts.length) selected.reason = 'missing';
        return selected;
      }
      const problem = problems.get(target.id);
      const choices = explicit.get(target.id) ?? (!problem ? temporary.get(target.id) : undefined);
      if (choices) {
        for (const { plan, kind } of choices) {
          for (const field of plan.fields) include(field, kind);
          selected.filtered += plan.filtered ?? 0;
        }
      }
      if (!choices?.some(({ plan }) => plan.fields.length)) selected.reason = problem ?? 'missing';
      const relevant = [cues, ...selected.parts.map((part) => part.text)]
        .join('\n')
        .normalize('NFKC')
        .toLowerCase();
      for (const field of common) include(field, 'common');
      for (const entry of entries) {
        const { name, first, values } = entry;
        if (!visibility.safe(name.text) || !mentionsSource(relevant, name.text)) continue;
        const since = first.text === '背景' ? 0 : chapterOrdinal(first.text);
        if (since === undefined || since > where || !visibility.safe(first.text)) {
          selected.filtered++;
          continue;
        }
        if (entry.protected) selected.filtered++;
        for (const value of values) {
          // The mutable "reader knows" column is not proof of when a later discovery occurred.
          if (value.label === '读者已知') {
            const fixedNumber =
              !entry.protected &&
              /^[\d零〇一二三四五六七八九十百千万两]+(?:岁|年|月|天|日|小时|分钟|人|元|公里|米|次)(?:前|后)?$/u.test(
                value.text,
              );
            if (
              !fixedNumber &&
              !chapters.some(
                (chapter, i) =>
                  i < where - 1 &&
                  chapter.body.includes(value.text) &&
                  visibility.proseSpans(chapter.body).some(({ text }) => text.includes(value.text)),
              )
            ) {
              selected.filtered++;
              continue;
            }
          }
          include({ ...value, label: name.text }, 'dictionary');
        }
      }
      selected.parts.sort((a, b) => a.range[0] - b.range[0]);
      return selected;
    },
  };
}
