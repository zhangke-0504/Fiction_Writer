// Explicit offline experiment. Each policy runs in its own process with unchanged budgets.
import assert from 'node:assert/strict';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BookIndex } from '../electron/book-index.js';
import { WorkspaceService } from '../electron/workspace.js';
import { ReadProbe } from '../electron/read-probe.js';
import { book, chapter, passage, seedBook } from './optimization/fixtures.js';

const mode = process.argv[2];
assert.ok(['lru', 'skip', 'spare'].includes(mode));
const insert = BookIndex.prototype.putDocument;
BookIndex.prototype.putDocument = function (doc, stamp, scan) {
  if (scan && mode === 'skip') {
    // Keep the same header/revision publication; omit only body admission.
    this['remember'](doc, stamp, doc.revision);
    return;
  }
  insert.call(this, doc, stamp, scan && mode === 'spare');
};
for (const count of [100, 1000]) {
  await using temp = await mkdtempDisposable(join(tmpdir(), 'fw-scan-'));
  const probe = new ReadProbe();
  const ws = new WorkspaceService({ libraryRoot: temp.path, probe });
  await ws.init();
  for (const name of [book, 'peer']) await seedBook(temp.path, count, (i) => passage(i, 5000), name);
  const hot = chapter(1);
  await ws.readNavigation(book);
  const saved = await ws.readDocument(book, hot);
  const start = performance.now();
  const scan = Promise.all([ws.readFacts(book), ws.readFacts('peer')]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const foreground = performance.now();
  const other = await ws.readDocument(book, chapter(2), undefined, true);
  const wait = performance.now() - foreground;
  assert.equal(other.body, passage(2, 5000));
  for (const result of await scan) assert.equal(result.documents.length, count + 2);
  const elapsed = performance.now() - start;
  const reread = await probe.run('hot', () => ws.readSavedDocument(book, hot));
  assert.deepEqual(saved, reread);
  const begin = performance.now();
  const { documents } = await probe.run('repeat', () => ws.memoryDocuments(book));
  const repeat = performance.now() - begin;
  assert.equal(documents.length, count + 2);
  const stats = probe.inspect();
  console.log(
    JSON.stringify({
      mode,
      count,
      elapsed,
      wait,
      repeat,
      hotParse: stats['io:hot:parse'] ?? 0,
      repeatFull: stats['io:repeat:full'] ?? 0,
      evictions: stats['index.bodies.evictions'] ?? 0,
      bodyBytes: stats['index.bodies.bytes'],
      peakRss: process.resourceUsage().maxRSS * 1024,
    }),
  );
}
