import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BookIndex, documentFacts, type IndexBudgets } from '../electron/book-index.js';
import {
  chapterPlacementFingerprint,
  digest,
  docKey,
  documentReferences,
  parseDocument,
  referenceErrors,
  referenceIssues,
  renderDocument,
  storyBeats,
} from '../electron/documents.js';
import type { DocRef, Fields, Manuscript } from '../shared/contracts.js';

function fixture(budgets?: Partial<IndexBudgets>) {
  const counts: Record<string, number> = {};
  const index = new BookIndex(
    {
      add(key, value = 1) {
        counts[key] = (counts[key] ?? 0) + value;
      },
    },
    budgets,
  );
  return { index, counts };
}

function manuscript(ref: DocRef, fields: Fields, body: string) {
  return parseDocument(ref, Buffer.from(renderDocument(ref, fields, body)));
}

const chapter = (id: string, body = '内容', beatIds: string[] = []) =>
  manuscript({ type: 'chapter', id }, { title: '同名', order: 1, beatIds }, body);
const subject = (id: string) =>
  manuscript({ type: 'subject', id }, { name: '同名', kind: 'character' }, '人物');
const outline = (body: string) => manuscript({ type: 'outline', id: 'outline' }, {}, body);

const clue = manuscript(
  { type: 'clue', id: 'hint' },
  { title: '线索', subjectIds: ['hero', 'other', 'hero'], setupChapterId: 'A', payoffBeatId: 'end' },
  [
    '[甲](../subjects/hero.md#section) [乙](subjects/hero.md) [A](chapters/A.md)',
    '同名 subjects/plain.md',
    '`[无效](subjects/inline.md)`',
    '```',
    '[无效](subjects/example.md)',
    '```',
  ].join('\n'),
);

test('submission preserves field identity and order while display deduplicates by target', () => {
  const references = documentReferences(clue);
  assert.deepEqual(
    [...references.keys()],
    [
      'body:subject/hero',
      'body:chapter/A',
      'subjectIds:subject/hero',
      'subjectIds:subject/other',
      'setupChapterId:chapter/A',
      'payoffBeatId:beat/end',
    ],
  );
  const valid = new Set(['chapter/A', 'subject/other']);
  const beats = new Set(['end']);
  assert.deepEqual(
    [...referenceIssues(clue, valid, beats).keys()],
    ['body:subject/hero', 'subjectIds:subject/hero'],
  );
  assert.deepEqual(referenceErrors(clue, valid, beats), ['subject/hero']);
  assert.deepEqual(referenceErrors(clue, new Set(['chapter/a']), new Set()), [
    'subject/hero',
    'chapter/A',
    'subject/other',
    'beat/end',
  ]);
});

test('header-only reads, revisions and mutable snapshots stay isolated by layer, location and ID', () => {
  const index = new BookIndex();
  const copy = new BookIndex();
  const first = chapter('A', '[甲](subjects/hero.md)', ['start']);
  const saved = structuredClone(first);
  const header = { type: first.type, id: first.id, fields: first.fields };
  index.putMetadata(header, 'one');
  assert.deepEqual(index.metadata(first, 'one'), header);
  assert.equal(index.revision(first, 'one'), undefined);
  assert.equal(index.document(first, 'one'), undefined);
  assert.equal(index.facts(first, 'one'), undefined);
  index.putDocument(first, 'one');
  assert.equal(index.facts(first, 'one'), undefined);
  const facts = documentFacts(first);
  assert.ok(!('body' in facts));
  index.putFacts(facts, 'one');
  first.fields.beatIds!.push('local');
  facts.references.clear();
  index.metadata(first, 'one')!.fields.order = 42;
  index.document(first, 'one')!.body = '预览';
  index.atRevision(first, first.revision)!.fields.beatIds!.pop();
  index.facts(first, 'one')!.references.clear();
  assert.deepEqual(index.document(first, 'one'), saved);
  assert.deepEqual(index.facts(first, 'one'), documentFacts(saved));
  assert.equal(index.revision(first, 'one'), first.revision);
  assert.equal(index.atRevision(first, 'old'), undefined);
  assert.equal(index.document(first, 'two'), undefined);
  assert.equal(index.metadata(chapter('a'), 'one'), undefined);
  assert.equal(index.facts(subject('A'), 'one'), undefined);
  assert.equal(copy.atRevision(first, first.revision), undefined);

  const changed = chapter('A', '外部替换');
  index.putDocument(changed, 'one');
  assert.equal(index.atRevision(first, first.revision), undefined);
  assert.deepEqual(index.atRevision(first, changed.revision), changed);
  assert.equal(index.facts(first, 'one'), undefined);
  index.putMetadata({ ...header, fields: { ...header.fields, title: '修改属性' } }, 'one');
  assert.equal(index.atRevision(changed, changed.revision), undefined);
  index.putDocument(changed, 'one');
  index.putMetadata(header, 'new-stamp');
  assert.equal(index.revision(changed, 'one'), undefined);
  assert.equal(index.atRevision(changed, changed.revision), undefined);
  index.prune([chapter('a')]);
  assert.equal(index.metadata(first, 'new-stamp'), undefined);
});

test('body budget evicts the least recently used entry independently and skips oversized bodies', () => {
  const a = chapter('a');
  const b = chapter('b');
  const c = chapter('c');
  const measure = new BookIndex();
  measure.putDocument(a, 's');
  const bodies = measure.bytes().bodies * 2;
  const { index, counts } = fixture({ bodies });
  for (const doc of [a, b]) {
    index.putDocument(doc, 's');
    index.putFacts(documentFacts(doc), 's');
  }
  assert.deepEqual(index.document(a, 's'), a);
  index.putDocument(c, 's');
  assert.equal(index.document(b, 's'), undefined);
  assert.equal(counts['index.bodies.evictions'], 1);
  assert.equal(index.bytes().bodies, bodies);
  assert.deepEqual(index.facts(b, 's'), documentFacts(b));
  assert.equal(index.revision(b, 's'), b.revision);
  assert.deepEqual(index.metadata(b, 's')?.fields, b.fields);
  const huge = chapter('big', '长'.repeat(bodies));
  index.putDocument(huge, 's');
  assert.equal(index.document(huge, 's'), undefined);
  assert.equal(counts['index.bodies.oversize'], 1);
  assert.deepEqual(index.document(a, 's'), a);
  assert.deepEqual(index.document(c, 's'), c);
  index.clearBodies();
  assert.equal(index.bytes().bodies, 0);
  assert.equal(index.atRevision(a, a.revision), undefined);
  assert.deepEqual(index.facts(a, 's'), documentFacts(a));
  index.invalidate();
  assert.deepEqual(index.bytes(), { metadata: 0, versions: 0, bodies: 0, dependencies: 0 });
  for (const name of Object.keys(index.bytes())) assert.equal(counts[`index.${name}.bytes`], 0);
  index.putDocument(a, 's');
  assert.deepEqual(index.atRevision(a, a.revision), a);
});

function compareWithScan(index: BookIndex, documents: Manuscript[]) {
  const keys = new Set(documents.map(docKey));
  const beats = storyBeats(documents.find((doc) => doc.type === 'outline')?.body ?? '');
  const beatIds = new Set(beats);
  const expected = new Map<string, string[]>();
  const snapshot = documents.map((doc) => {
    const errors = referenceErrors(doc, keys, beatIds);
    if (errors.length) expected.set(docKey(doc), errors);
    const cached = index.facts(doc, doc.revision);
    if (cached) return cached;
    const facts = documentFacts(doc);
    index.putFacts(facts, doc.revision);
    return facts;
  });
  const result = index.diagnose(snapshot);
  assert.equal(result.duplicateBeats, beatIds.size !== beats.length);
  assert.deepEqual([...result.broken], [...expected]);
  return result;
}

test('broken links follow readability, exact IDs and edited sources without recomputing unrelated rows', () => {
  const { index, counts } = fixture();
  const a = chapter('A', '[甲](subjects/hero.md) [乙](subjects/hero.md)');
  const b = chapter('B');
  const hero = subject('hero');
  const run = (rows: Manuscript[], expected: number) => {
    const before = counts['index.diagnostics.recomputed'] ?? 0;
    const result = compareWithScan(index, rows);
    assert.equal(counts['index.diagnostics.recomputed'] - before, expected);
    return result;
  };
  const missing = run([clue, a, b], 3);
  missing.broken.get('chapter/A')!.push('mutated');
  run([a, b, clue], 0);
  run([a, b, clue, hero], 3);
  index.invalidate(hero);
  run([a, b, clue], 2);
  run([a, b, clue, subject('Hero')], 1);
  run([a, b, clue, hero], 3);
  const repaired = chapter('A', '不再指向甲');
  run([repaired, b, clue, hero], 1);
  index.prune([clue, repaired, b]);
  run([repaired, b, clue], 1);
  run([repaired, b, clue, hero], 2);
  run([repaired, b, clue, hero], 0);
});

test('outline counts detect duplicate, removed and restored beats, ignoring fenced comments', () => {
  const { index, counts } = fixture();
  const a = chapter('A', '同名', ['end']);
  const unrelated = chapter('B');
  const once = '<!-- beat:end -->';
  const twice = once + '\n\n' + once;
  const literal = '```\n' + once + '\n```';
  const run = (body: string) => compareWithScan(index, [outline(body), a, unrelated, clue]);
  assert.deepEqual(run(literal).broken.get('chapter/A'), ['beat/end']);
  assert.equal(run(once).broken.has('chapter/A'), false);
  assert.equal(run(twice).duplicateBeats, true);
  assert.equal(run(once).duplicateBeats, false);
  assert.deepEqual(run('').broken.get('chapter/A'), ['beat/end']);
  assert.equal(run(once).broken.has('chapter/A'), false);
  assert.equal(counts['index.diagnostics.recomputed'], 4 + 5 * 3);
});

test('evicted edges and oversized entries use the current scan, including newly restored targets', () => {
  const sample = new BookIndex();
  sample.putFacts(documentFacts(clue), clue.revision);
  const dependencies = sample.bytes().dependencies;
  const { index, counts } = fixture({ metadata: 0, versions: 0, dependencies });
  const hero = subject('hero');
  const reports = [clue, chapter('A'), chapter('B'), subject('other')];
  compareWithScan(index, reports);
  assert.equal(index.facts(clue, clue.revision), undefined);
  assert.ok(counts['index.dependencies.evictions'] > 0);
  compareWithScan(index, [...reports, hero]);
  assert.ok(index.bytes().dependencies <= dependencies);
  assert.equal(index.bytes().metadata, 0);
  assert.equal(index.bytes().versions, 0);
  const many = chapter(
    'links',
    Array.from({ length: 50 }, (_, i) => `[甲](subjects/id${i}.md)`).join(' '),
  );
  assert.equal(compareWithScan(index, [many]).broken.get('chapter/links')?.length, 50);
  assert.equal(counts['index.dependencies.oversize'], 1);
  assert.equal(index.facts(many, many.revision), undefined);
  index.invalidate();
  compareWithScan(index, [...reports, hero]);
});

test('body facts belong to a parsed revision and survive independent body eviction', () => {
  const { index } = fixture({ bodies: 1 });
  for (const body of ['', '  \r\n\t\u3000', '\r\n🔑', '字'.repeat(5000)]) {
    const doc = chapter('one', body);
    index.putDocument(doc, 's');
    index.putFacts(documentFacts(doc), 's');
    assert.equal(index.document(doc, 's'), undefined);
    const facts = index.facts(doc, 's')!;
    assert.equal(facts.bodyLength, body.length);
    assert.equal(facts.hasBody, !!body.trim());
    assert.equal(facts.revision, doc.revision);
    assert.ok(!('body' in facts));
    facts.hasBody = !facts.hasBody;
    assert.deepEqual(index.facts(doc, 's'), documentFacts(doc));
    assert.equal(index.facts(doc, 'changed'), undefined);
  }
});

test('catalog placement uses exactly the full-plan order, beats and prose state', () => {
  const docs = [subject('a'), chapter('first', ' \r\n', ['one', 'two']), chapter('last', '正文')];
  const facts = docs.map(documentFacts);
  const expected = digest(
    JSON.stringify([
      ['first', 1, ['one', 'two'], false],
      ['last', 1, [], true],
    ]),
  );
  assert.equal(chapterPlacementFingerprint(docs), expected);
  assert.equal(chapterPlacementFingerprint(facts), expected);
  assert.notEqual(chapterPlacementFingerprint(facts.toReversed()), expected);
  for (const update of [{ order: 2 }, { beatIds: ['two', 'one'] }]) {
    const changed = structuredClone(facts);
    Object.assign(changed[1].fields, update);
    assert.notEqual(chapterPlacementFingerprint(changed), expected);
  }
  facts[1].hasBody = true;
  assert.notEqual(chapterPlacementFingerprint(facts), expected);
});

test('bulk admission uses spare space without evicting a recently read body', () => {
  const recent = chapter('one'),
    cold = chapter('two'),
    extra = chapter('new');
  const size = new BookIndex();
  size.putDocument(recent, 's');
  const { index, counts } = fixture({ bodies: size.bytes().bodies * 2 });
  index.putDocument(recent, 's');
  index.putDocument(cold, 's', true);
  index.putDocument(extra, 's', true);
  assert.deepEqual(index.document(recent, 's'), recent);
  assert.deepEqual(index.document(cold, 's'), cold);
  assert.equal(index.document(extra, 's'), undefined);
  assert.equal(index.revision(extra, 's'), extra.revision);
  assert.equal(counts['index.bodies.bypassed'], 1);
});
