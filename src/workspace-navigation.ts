import type { DocMetadata, Fields, SubjectKind } from '../shared/contracts';

function sameFields(left: Fields, right: Fields) {
  const keys = Object.keys(left) as (keyof Fields)[];
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(right, key)) return false;
    const a = left[key],
      b = right[key];
    if (a === b) continue;
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    if (!a.every((value, index) => value === b[index])) return false;
  }
  return true;
}

// Keep the full, fresh directory separately. Non-chapter changes and file diagnostics
// should not invalidate the chapter search or replace the rendered list.
export function chapterRows(documents: DocMetadata[], previous: DocMetadata[] = []) {
  const rows: DocMetadata[] = [];
  let unchanged = true;
  for (const document of documents) {
    if (document.type !== 'chapter') continue;
    const old = previous[rows.length];
    if (old?.type === document.type && old.id === document.id && sameFields(old.fields, document.fields))
      rows.push(old);
    else {
      rows.push(document);
      unchanged = false;
    }
  }
  return unchanged && rows.length === previous.length ? previous : rows;
}

export function navigationIndex(documents: DocMetadata[], previous?: NavigationIndex): NavigationIndex {
  if (
    previous &&
    documents.length === previous.documents.length &&
    documents.every((doc, i) => {
      const old = previous.documents[i];
      return doc.type === old.type && doc.id === old.id && sameFields(doc.fields, old.fields);
    })
  )
    return previous;

  const chapters = chapterRows(documents, previous?.chapters);
  const chapterIndex =
    previous && previous.chapters === chapters
      ? previous.chapterIndex
      : new Map(chapters.map((chapter, i) => [chapter.id, i]));
  const byRef = new Map<string, DocMetadata>();
  const clues: DocMetadata[] = [];
  const subjects: DocMetadata[] = [];
  const subjectGroups: Record<SubjectKind, DocMetadata[]> = { character: [], item: [], scene: [] };
  let book: DocMetadata | undefined;
  for (const doc of documents) {
    byRef.set(`${doc.type}/${doc.id}`, doc);
    if (doc.type === 'book') book ??= doc;
    else if (doc.type === 'clue') clues.push(doc);
    else if (doc.type === 'subject') {
      subjects.push(doc);
      if (doc.fields.kind) subjectGroups[doc.fields.kind]?.push(doc);
    }
  }
  return { documents, chapters, chapterIndex, byRef, book, clues, subjects, subjectGroups };
}

export type NavigationIndex = {
  documents: DocMetadata[];
  chapters: DocMetadata[];
  chapterIndex: Map<string, number>;
  byRef: Map<string, DocMetadata>;
  book?: DocMetadata;
  clues: DocMetadata[];
  subjects: DocMetadata[];
  subjectGroups: Record<SubjectKind, DocMetadata[]>;
};
