// Offline pressure study: node --expose-gc --import tsx tests/complex-memory.ts
import assert from 'node:assert/strict';
import { mkdir, mkdtempDisposable, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recallBookMemory, saveBookDreams } from '../electron/agent/book-memory.js';
import { digest, renderDocument } from '../electron/documents.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';
import { independentMemory } from './independent-memory.js';

const seed = 20261229;
const chapter = (n: number) => ({ type: 'chapter' as const, id: 'ch-' + n });
const labels = { alpha: '碧海潮纹', beta: '寒山霜纹' };
type Book = keyof typeof labels;
const truth = (id: Book) => labels[id] + '刻出了北岛的密道';
const subjectIds = Array.from({ length: 12 }, (_, i) => 'keeper-' + i);
const links = subjectIds.map((id, i) => '[守门人' + i + '](subjects/' + id + '.md)').join(' ');
const signal = new AbortController().signal;

async function seedComplex(ws: WorkspaceService, id: Book, n: number, units: number) {
  const root = ws.bookRoot(id);
  let state = seed + Number(id === 'beta');
  // Distinct Han runs put real pressure on bi-/trigram extraction, even with
  // many repeated document links and identical chapter IDs across books.
  const vocab = () => {
    let result = '';
    for (let i = 0; i < units; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      result += String.fromCharCode(0x4e00 + (state % 20000));
    }
    return result;
  };
  const label = labels[id];
  const hashes: string[] = [];
  const save = async (name: string, text: string) => {
    hashes.push(name + ':' + digest(text));
    await writeFile(join(root, name), text);
  };
  for (const folder of ['chapters', 'subjects', 'foreshadowing'])
    await mkdir(join(root, folder), { recursive: true });
  await save('book.md', renderDocument({ type: 'book', id }, { title: label }, label + '的故事。'));
  for (const key of subjectIds)
    await save(
      'subjects/' + key + '.md',
      renderDocument(
        { type: 'subject', id: key },
        { name: key, kind: 'character' },
        '## 稳定设定\n' + label + '与灯塔。',
      ),
    );
  await save(
    'foreshadowing/lamp.md',
    renderDocument(
      { type: 'clue', id: 'lamp' },
      { title: '旧灯', setupChapterId: chapter(2).id, payoffChapterId: chapter(n).id, subjectIds },
      '## 可见线索\n第2章：' +
        label +
        '留在窗台。第6章：浮现暗纹。\n\n## 回收真相\n揭示事实：' +
        truth(id) +
        '。',
    ),
  );
  const plan = ['## 章节规划', '|章节|标题|核心事件|悬念钩子|', '|---|---|---|---|'];
  for (let i = 1; i <= n; i++) {
    plan.push(`|第${i}章|灯塔${i}|${label} <!-- beat:b${i} -->|[旧灯](foreshadowing/lamp.md)|`);
    const hidden = i === 1 ? '\n\n<!-- reveal:lamp -->\n\n' + truth(id) + '。\n\n' : '';
    const body = label + '，灯塔' + i + '。' + hidden + vocab() + '\n\n' + links;
    await save(
      'chapters/' + chapter(i).id + '.md',
      renderDocument(chapter(i), { title: '灯塔' + i, order: i, beatIds: ['b' + i] }, body),
    );
  }
  plan.push(
    '',
    '## 全书悬念线',
    '灯塔为什么熄灭？',
    '',
    '## 设定与事实词典',
    '|名词/事实|首现章节|读者已知|完整真相|计划揭示|',
    '|---|---|---|---|---|',
    '|旧灯|第2章|' + truth(id) + '|' + truth(id) + '|第' + n + '章|',
  );
  await save('outline.md', plan.join('\n'));
  await saveBookDreams(ws, id, { notes: [label + '笔记'], through: { one: 2 } }, signal);
  return digest(hashes.join('\n'));
}

export async function complexRecall(n: number, units: number, memoryBytes?: number, verify = true) {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-complex-recall-'));
  const probe = new ReadProbe();
  const ws = new WorkspaceService({ libraryRoot: root.path, probe, batch: { memoryBytes } });
  await ws.init();
  const input = (await seedComplex(ws, 'alpha', n, units)) + (await seedComplex(ws, 'beta', n, units));
  if (verify)
    for (const id of ['alpha', 'beta'])
      assert.deepEqual((await ws.readDiagnostics(id, signal)).diagnostics, []);
  ws.discardIndex();
  const ranking: string[] = [];
  if (verify) probe.observeRanking = (hash) => ranking.push(hash);
  const metrics = [];
  // Isolate author work from the surrounding corpus scan. Planning and the
  // pre-rename verification retain their existing nested probe scopes.
  const stop = new AbortController();
  const checkpoint = ws.batches.checkpoint.bind(ws.batches);
  let overlap = false,
    interrupted = false,
    foregroundMs = 0,
    cancelMs = 0,
    extra = 0;
  ws.batches.checkpoint = async (kind, cancel) => {
    if (kind === 'memory' && cancel === stop.signal) {
      interrupted = true;
      stop.abort();
    } else if (kind === 'memory' && overlap) {
      overlap = false;
      const start = performance.now();
      const doc = await probe.run('authorRead', () =>
        ws.readDocument('alpha', chapter(1), signal, true),
      );
      const saved = await probe.run('authorSave', () =>
        ws.writeDesktopDocument('alpha', { ...doc, body: '新潮标记。' + doc.body }),
      );
      assert.ok(saved.committedRevision);
      const confirmed = await probe.run('authorConfirm', () =>
        ws.readSavedDocument('alpha', chapter(1), signal),
      );
      assert.equal(confirmed.revision, saved.committedRevision);
      foregroundMs = performance.now() - start;
      let cancelledAt = 0,
        reads = 0;
      stop.signal.addEventListener(
        'abort',
        () => {
          cancelledAt = performance.now();
          reads = probe.inspect()['io:cancel:full'] ?? 0;
        },
        { once: true },
      );
      await assert.rejects(
        probe.run('cancel', () =>
          recallBookMemory(ws, 'beta', {
            chapterId: chapter(n).id,
            query: labels.beta,
            signal: stop.signal,
          }),
        ),
        { name: 'AbortError' },
      );
      cancelMs = performance.now() - cancelledAt;
      extra = (probe.inspect()['io:cancel:full'] ?? 0) - reads;
    }
    return checkpoint(kind, cancel);
  };
  for (const [id, at, phase] of [
    ['alpha', n, 'late'],
    ['alpha', n, 'repeat'],
    ['beta', n, 'peer'],
    ['alpha', 3, 'early'],
    ['beta', 3, 'peerEarly'],
    ['alpha', n, 'overlap'],
  ] as const) {
    if (phase !== 'late') ws.discardIndex(true);
    overlap = phase === 'overlap';
    const options = {
      chapterId: chapter(at).id,
      query: labels[id] + ' 北岛密道 新潮标记',
      signal,
      includeDreamNotes: true,
      limit: 20,
    };
    ranking.length = 0;
    global.gc?.();
    const before = probe.inspect();
    const start = performance.now();
    const result = await probe.run('sample', () => recallBookMemory(ws, id, options));
    const ms = performance.now() - start;
    const after = probe.inspect();
    const delta = (key: string) => (after[key] ?? 0) - (before[key] ?? 0);
    metrics.push({
      phase,
      ms,
      full: delta('io:sample:full'),
      parse: delta('io:sample:parse'),
      evictions: delta('batch.memory.evictions'),
      extracts: delta('batch.memory.extracts'),
      hits: delta('batch.memory.hits'),
      deferred: delta('batch.memory.deferred'),
      fallback: delta('batch.memory.fullFallback'),
      rerank: delta('batch.memory.rerank'),
      queue: delta('ms:batch.memory.queue'),
      extractionMs: delta('ms:batch.memory.extract'),
      indexMs: delta('ms:batch.memory.index'),
      rss: process.resourceUsage().maxRSS / 1024,
      answer: digest(JSON.stringify(result)),
    });
    if (verify) {
      const expected = await independentMemory(ws, id, options);
      assert.ok(ranking.length > 0);
      assert.deepEqual(ranking, expected.ranking);
      assert.deepEqual(result, expected.result);
      const file = JSON.parse(
        await readFile(join(ws.bookRoot(id), '.fiction-writer', 'memory.json'), 'utf8'),
      );
      assert.deepEqual(file, expected.sidecar);
    }
    const text = JSON.stringify(result);
    assert.ok(!text.includes(labels[id === 'alpha' ? 'beta' : 'alpha']));
    assert.ok(
      result.earlierStory.length > 0 && result.earlierStory.every((row) => row.chapterOrder! < at),
    );
    if (at === 3) {
      assert.ok(!text.includes(truth(id)));
      assert.ok(!text.includes('浮现暗纹'));
    } else assert.ok(result.plans.some((row) => row.type === 'clue' && row.excerpt.includes(truth(id))));
    if (phase === 'overlap') assert.ok(text.includes('新潮标记'));
  }
  assert.ok(interrupted && !overlap);
  assert.equal(extra, 0);
  // A single book has at most n + 15 canonical proofs. More evictions than
  // that on the very first scan prove that terms, not just proofs, were evicted.
  assert.ok(metrics[0].evictions > n + 15);
  assert.ok(metrics[1].extracts > 0);
  assert.ok(probe.inspect()['batch.memory.cacheBytes'] <= ws.batches.memoryBytes);
  const counts = probe.inspect();
  const foreground = Object.fromEntries(
    ['authorRead', 'authorSave', 'planning', 'verify', 'authorConfirm'].map((scope) => [
      scope,
      {
        ms: counts['ms:' + scope],
        full: counts['io:' + scope + ':full'] ?? 0,
        parse: counts['io:' + scope + ':parse'] ?? 0,
      },
    ]),
  );
  return { seed, n, units, input, metrics, foregroundMs, foreground, cancelMs, extra };
}

if (import.meta.main)
  console.log(
    JSON.stringify(await complexRecall(120, 2600, undefined, process.argv.includes('--verify'))),
  );
