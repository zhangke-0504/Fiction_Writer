import type { DocMetadata, Fields } from '../shared/contracts';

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
