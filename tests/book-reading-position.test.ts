import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  forgetBookReadingPosition,
  readBookReadingPosition,
  saveBookReadingPosition,
} from '../src/book-reading-position';

const values = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  },
});

const key = (bookId: string) => `fiction-writer.reading-position.${bookId}`;

test('round-trips detail pages, asset lists, and per-book isolation across storage reloads', () => {
  saveBookReadingPosition('book-a', {
    doc: { type: 'chapter', id: 'chapter-2' },
    viewportLine: 42.375,
  });
  saveBookReadingPosition('book-b', {
    doc: { type: 'subject', id: 'subject-hero' },
    viewportLine: 18,
  });

  // Simulate reloading into a fresh in-memory cache by copying the serialized record to a new bookId.
  values.set(key('book-a-reloaded'), values.get(key('book-a'))!);
  assert.deepEqual(readBookReadingPosition('book-a-reloaded'), {
    doc: { type: 'chapter', id: 'chapter-2' },
    viewportLine: 42.375,
  });
  assert.deepEqual(readBookReadingPosition('book-b'), {
    doc: { type: 'subject', id: 'subject-hero' },
    viewportLine: 18,
  });
  assert.equal(readBookReadingPosition('book-missing'), undefined);

  // Book and outline records normalize their ids.
  saveBookReadingPosition('book-norm', { doc: { type: 'book', id: 'stale-id' }, viewportLine: 5 });
  assert.deepEqual(readBookReadingPosition('book-norm'), {
    doc: { type: 'book', id: 'book-norm' },
    viewportLine: 5,
  });
  saveBookReadingPosition('book-outline', { doc: { type: 'outline', id: 'other' }, viewportLine: 12 });
  assert.deepEqual(readBookReadingPosition('book-outline'), {
    doc: { type: 'outline', id: 'outline' },
    viewportLine: 12,
  });

  // Asset list views omit viewportLine even if one is passed.
  saveBookReadingPosition('book-list', { doc: { type: 'clue', id: '' }, viewportLine: 25 });
  assert.deepEqual(readBookReadingPosition('book-list'), { doc: { type: 'clue', id: '' } });
  assert.equal(JSON.parse(values.get(key('book-list'))!).viewportLine, undefined);
});

test('encodes bottom-of-document Infinity safely through JSON serialization', () => {
  saveBookReadingPosition('book-bottom', {
    doc: { type: 'chapter', id: 'chapter-last' },
    viewportLine: Infinity,
  });
  const raw = JSON.parse(values.get(key('book-bottom'))!) as { viewportLine: number };
  assert.equal(raw.viewportLine, Number.MAX_SAFE_INTEGER);
  assert.equal(readBookReadingPosition('book-bottom')?.viewportLine, Infinity);

  values.set(key('book-bottom-reloaded'), values.get(key('book-bottom'))!);
  assert.deepEqual(readBookReadingPosition('book-bottom-reloaded'), {
    doc: { type: 'chapter', id: 'chapter-last' },
    viewportLine: Infinity,
  });
});

test('ignores invalid, corrupted, or malformed records safely', () => {
  values.set(key('corrupt-json'), '{not valid json');
  assert.equal(readBookReadingPosition('corrupt-json'), undefined);

  values.set(key('bad-type'), JSON.stringify({ doc: { type: 'unknown', id: '1' }, viewportLine: 10 }));
  assert.equal(readBookReadingPosition('bad-type'), undefined);

  values.set(key('empty-chapter'), JSON.stringify({ doc: { type: 'chapter', id: '  ' }, viewportLine: 3 }));
  assert.equal(readBookReadingPosition('empty-chapter'), undefined);

  values.set(
    key('bad-line'),
    JSON.stringify({ doc: { type: 'clue', id: 'clue-1' }, viewportLine: -4 }),
  );
  assert.deepEqual(readBookReadingPosition('bad-line'), { doc: { type: 'clue', id: 'clue-1' } });

  values.set(
    key('list-with-line'),
    JSON.stringify({ doc: { type: 'subject', id: '' }, viewportLine: 99 }),
  );
  assert.deepEqual(readBookReadingPosition('list-with-line'), { doc: { type: 'subject', id: '' } });
});

test('forgets both cached and stored records without affecting other books', () => {
  saveBookReadingPosition('book-purge', {
    doc: { type: 'chapter', id: 'chapter-1' },
    viewportLine: 33,
  });
  saveBookReadingPosition('book-keep', {
    doc: { type: 'outline', id: 'outline' },
    viewportLine: 7,
  });

  forgetBookReadingPosition('book-purge');
  assert.equal(values.has(key('book-purge')), false);
  assert.equal(readBookReadingPosition('book-purge'), undefined);
  assert.deepEqual(readBookReadingPosition('book-keep'), {
    doc: { type: 'outline', id: 'outline' },
    viewportLine: 7,
  });
});
