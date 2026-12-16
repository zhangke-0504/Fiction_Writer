import type { DocRef, DocType } from '../shared/contracts';

export type BookReadingPosition = {
  doc: DocRef;
  viewportLine?: number;
};

const prefix = 'fiction-writer.reading-position.';
const books = new Map<string, BookReadingPosition | null>();
const maxEncodedLine = Number.MAX_SAFE_INTEGER;
const docTypes = new Set<DocType>(['book', 'outline', 'subject', 'clue', 'chapter']);

function isDocType(value: unknown): value is DocType {
  return typeof value === 'string' && docTypes.has(value as DocType);
}

function normalizeDoc(bookId: string, raw: unknown): DocRef | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { type?: unknown; id?: unknown };
  if (!isDocType(candidate.type) || typeof candidate.id !== 'string') return undefined;
  switch (candidate.type) {
    case 'book':
      return { type: 'book', id: bookId };
    case 'outline':
      return { type: 'outline', id: 'outline' };
    case 'chapter':
      return candidate.id.trim() ? { type: 'chapter', id: candidate.id } : undefined;
    case 'subject':
    case 'clue':
      return { type: candidate.type, id: candidate.id };
  }
}

function decodeLine(value: unknown, hasDocument: boolean): number | undefined {
  if (!hasDocument || typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return value >= maxEncodedLine ? Infinity : value;
}

function encodeLine(value: number | undefined, hasDocument: boolean): number | undefined {
  if (!hasDocument || value === undefined || Number.isNaN(value) || value < 0) {
    return undefined;
  }
  if (!Number.isFinite(value) || value >= maxEncodedLine) {
    return maxEncodedLine;
  }
  return Math.round(value * 1000) / 1000;
}

export function readBookReadingPosition(bookId: string): BookReadingPosition | undefined {
  if (books.has(bookId)) {
    return books.get(bookId) ?? undefined;
  }
  let position: BookReadingPosition | undefined;
  try {
    const saved = JSON.parse(localStorage.getItem(prefix + bookId) ?? 'null') as {
      doc?: unknown;
      viewportLine?: unknown;
    } | null;
    const doc = normalizeDoc(bookId, saved?.doc);
    if (doc) {
      const viewportLine = decodeLine(saved?.viewportLine, doc.id !== '');
      position = viewportLine !== undefined ? { doc, viewportLine } : { doc };
    }
  } catch {
    // Corrupted or unavailable storage falls back to the default workspace entry.
  }
  books.set(bookId, position ?? null);
  return position;
}

export function saveBookReadingPosition(bookId: string, position: BookReadingPosition): void {
  const doc = normalizeDoc(bookId, position.doc);
  if (!doc) return;
  const viewportLine = encodeLine(position.viewportLine, doc.id !== '');
  const stored: BookReadingPosition = viewportLine !== undefined ? { doc, viewportLine } : { doc };
  const inMemory: BookReadingPosition =
    viewportLine !== undefined
      ? { doc, viewportLine: viewportLine >= maxEncodedLine ? Infinity : viewportLine }
      : { doc };
  books.set(bookId, inMemory);
  try {
    localStorage.setItem(prefix + bookId, JSON.stringify(stored));
  } catch {
    // Keep the position in memory for this session if storage is unavailable.
  }
}

export function forgetBookReadingPosition(bookId: string): void {
  books.delete(bookId);
  try {
    localStorage.removeItem(prefix + bookId);
  } catch {
    // The in-memory record is already cleared.
  }
}
