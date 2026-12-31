import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, access, rm, readdir, rename } from 'node:fs/promises';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import {
  ZipWriter,
  Uint8ArrayWriter,
  Uint8ArrayReader,
  type ZipWriterAddDataOptions,
} from '@zip.js/zip.js';
import { WorkspaceService } from '../electron/workspace.js';
import { BookTransferManager } from '../electron/book-transfers.js';
import { prepareTransfer, type Progress } from '../electron/transfer-files.js';
import {
  archiveLimits,
  checkDirectory,
  checkSize,
  readArchive,
  readEntry,
} from '../electron/zip-archive.js';
import { archivePaths, directories } from '../electron/zip-layout.js';
import { renderDocument } from '../electron/documents.js';
import { transferActive } from '../shared/contracts.js';
import { checkZipVersion, zipVersion, type ZipVersion } from '../electron/transfer-path.js';

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'fw-zip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const libraryRoot = join(dir, 'library');
  const open = async () => {
    const service = new WorkspaceService({ libraryRoot });
    await service.init();
    return service;
  };
  const service = await open();
  const file = join(dir, '远航.ZIP');
  const published: string[] = [];
  const hooks: {
    onProgress?: (p: Progress) => void;
    beforeConfirm?: () => Promise<void>;
    afterConfirm?: () => Promise<void>;
    beforePublish?: () => Promise<void>;
    afterPrepare?: (version: ZipVersion | void) => ZipVersion | void;
  } = {};
  const manager = new BookTransferManager(
    service,
    () => {},
    (id) => published.push(id),
    async () => hooks.beforePublish?.(),
    async (work, signal, progress, confirm) => {
      const version = await prepareTransfer(
        work,
        (p) => {
          progress(p);
          hooks.onProgress?.(p);
        },
        async () => {
          await hooks.beforeConfirm?.();
          await confirm();
          await hooks.afterConfirm?.();
        },
      );
      return hooks.afterPrepare ? hooks.afterPrepare(version) : version;
    },
  );
  t.after(() => manager.shutdown());
  async function send(bookId?: string, path = file) {
    const requestKey = randomUUID();
    const reply = await manager.start(
      bookId
        ? { direction: 'export', bookId, format: 'zip', requestKey }
        : { direction: 'import', target: 'personal', format: 'zip', requestKey },
      path,
    );
    assert.ok(reply && 'taskId' in reply);
    for (let i = 0; i < 750; i++) {
      const task = manager.snapshot().tasks.find((task) => task.taskId === reply.taskId)!;
      if (!transferActive(task)) return task;
      await wait(10);
    }
    throw Error('transfer timeout');
  }
  async function success(bookId?: string, path = file) {
    const task = await send(bookId, path);
    assert.equal(task.phase, 'completed', task.problem ?? 'transfer did not complete');
    return task;
  }
  return { service, manager, open, file, dir, libraryRoot, published, hooks, send, success };
}

type Part = [string, string | Uint8Array, ZipWriterAddDataOptions?];
async function pack(file: string, parts: Part[]) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 });
  for (const [name, data, opts] of parts)
    await writer.add(
      name,
      new Uint8ArrayReader(typeof data === 'string' ? Buffer.from(data) : data),
      opts,
    );
  await writeFile(file, await writer.close());
}

test('portable ZIP keeps all saved text and local references across repeated independent imports', async (t) => {
  const { service, file, dir, success, open, published, hooks } = await fixture(t);
  const { id } = await service.createBook({
    title: '同名书',
    genre: '科幻',
    style: '冷峻',
    summary: '摘要\n\n完整简介',
  });
  const root = service.bookRoot(id);
  const old = await service.readDocument(id, { type: 'book', id });
  await service.writeDesktopDocument(id, { ...old, fields: { ...old.fields, author: '作者' } });
  const material: Record<string, string> = {
    'outline.md': '---\n\n<!-- beat:start -->\n开场\n<!-- beat:end -->',
    'subjects/a.md': renderDocument(
      { type: 'subject', id: 'a' },
      { name: 'A:B', kind: 'character' },
      '人物',
    ),
    'subjects/b.md': renderDocument(
      { type: 'subject', id: 'b' },
      { name: 'a?b', kind: 'character' },
      '人物2',
    ),
    'subjects/key.md': renderDocument(
      { type: 'subject', id: 'key' },
      { name: 'CON', kind: 'item' },
      '钥匙',
    ),
    'subjects/home.md': renderDocument(
      { type: 'subject', id: 'home' },
      { name: '灯塔', kind: 'scene' },
      '场景',
    ),
    'foreshadowing/hint.md': renderDocument(
      { type: 'clue', id: 'hint' },
      { title: '秘密', subjectIds: ['a', 'key'], setupChapterId: 'two', payoffBeatId: 'end' },
      '线索',
    ),
    'chapters/one.md': renderDocument({ type: 'chapter', id: 'one' }, { title: '同章', order: 2 }, ''),
    'chapters/two.md': renderDocument(
      { type: 'chapter', id: 'two' },
      { title: '同章', order: 1, beatIds: ['start'] },
      '  [人物](../subjects/a.md)  \r\n\r\n',
    ),
  };
  for (const [name, content] of Object.entries(material)) await writeFile(join(root, name), content);
  await writeFile(join(root, 'secret.md'), 'private');
  await writeFile(join(root, '.fiction-writer/memory.json'), 'private');
  const original = await service.readAll(id);
  await success(id);
  await readArchive(file, directories, async (entries) => {
    assert.equal(entries.length, Object.keys(material).length + 1);
    const names = entries.map((e) => e.filename);
    for (const path of [
      '大纲/全书大纲.md',
      '大纲/基本信息.md',
      '主体/人物/A_B.md',
      '主体/人物/a_b (2).md',
      '主体/物品/_CON.md',
      '正文/0001_同章.md',
      '正文/0002_同章.md',
    ])
      assert.ok(names.includes(path), path);
    for (const e of entries) assert.ok(!Buffer.from(await readEntry(e)).includes('private'));
  });
  const renamed = join(dir, '不同标题.zip');
  await rename(file, renamed);
  const before = await readFile(renamed);
  hooks.beforePublish = async () => {
    assert.equal((await service.listBooks()).books.length, 1 + published.length);
  };
  const first = await success(undefined, renamed),
    second = await success(undefined, renamed);
  assert.deepEqual(first.counts, { chapters: 2, subjects: 4, clues: 1 });
  assert.equal(first.title, '同名书');
  assert.equal(new Set([id, first.bookId, second.bookId]).size, 3);
  const next = await open();
  for (const copy of [first, second]) {
    const docs = await next.readAll(copy.bookId);
    assert.deepEqual(docs.diagnostics, []);
    assert.equal(docs.documents.length, original.documents.length);
    for (const doc of original.documents) {
      const ref = doc.type === 'book' ? { type: doc.type, id: copy.bookId } : doc;
      const item = await next.readDocument(copy.bookId, ref);
      assert.deepEqual(item.fields, {
        ...doc.fields,
        ...(doc.type === 'book' ? { id: copy.bookId } : {}),
      });
      assert.equal(item.body, doc.body);
    }
    const summary = (await next.listBooks()).books.find((b) => b.id === copy.bookId)!;
    assert.equal(summary.lastEditedAt, null);
    assert.equal(summary.createdAt, copy.createdAt);
    await assert.rejects(access(join(next.bookRoot(copy.bookId), '.fiction-writer/memory.json')));
  }
  await writeFile(join(next.bookRoot(second.bookId), 'outline.md'), 'independent');
  await next.deleteBook(first.bookId);
  assert.equal(await readFile(join(root, 'outline.md'), 'utf8'), material['outline.md']);
  assert.deepEqual(await readFile(renamed), before);
});

test('plain, mixed and zero-chapter archives use predictable titles, order and categories', async (t) => {
  const { file, service, success } = await fixture(t);
  await pack(file, [
    ['正文/10.md', '10'],
    ['主体/人物/阿宁.md', '人'],
    ['正文/2.md', '2'],
    ['伏笔/怀表.md', '线索'],
  ]);
  const { bookId, title } = await success();
  assert.equal(title, '远航');
  const all = await service.readAll(bookId);
  assert.deepEqual(
    all.documents.filter((d) => d.type === 'chapter').map((d) => d.body),
    ['2', '10'],
  );
  assert.equal(all.documents.find((d) => d.type === 'subject')!.fields.kind, 'character');
  assert.equal(all.documents.find((d) => d.type === 'book')!.body, '暂无简介');
  await pack(file, [
    ['正文/1.md', 'plain'],
    ['正文/9.md', '---\ntitle: 开头\norder: 8\nid: start\n---\ntext'],
  ]);
  const mixed = await service.readAll((await success()).bookId);
  assert.deepEqual(
    mixed.documents.filter((d) => d.type === 'chapter').map((d) => d.fields.order),
    [8, 9],
  );
  await pack(file, [
    ['大纲/基本信息.md', '保留简介'],
    ['主体/物品/钥匙.md', ''],
  ]);
  const empty = await success();
  assert.deepEqual(empty.counts, { subjects: 1, chapters: 0, clues: 0 });
  await success(empty.bookId);
  const bytes = await readFile(file);
  for (const d of directories) assert.ok(bytes.includes(d));
  assert.deepEqual((await success()).counts, empty.counts);
});

test('guard archive boundaries, ambiguous paths and damaged data without publishing a partial book', async (t) => {
  const { file, send, service, dir, libraryRoot } = await fixture(t);
  const duplicate = '---\ntitle: C\nid: same\norder: 2\n---\n';
  const cases: Part[][] = [
    [],
    [['正文/../outside.md', 'a']],
    [['正文\\outside.md', 'a']],
    [['C:/outside.md', 'a']],
    [['/正文/a.md', 'a']],
    [
      ['正文/a.md', '1'],
      ['正文/A.md', '2'],
    ],
    [['正文/x/y.md', 'a']],
    [['正文/a.txt', 't']],
    [['主体/人.md', 't']],
    [['正文/1.md', 'link', { unixMode: 0o120777 }]],
    [['正文/1.md', 'x', { password: 'pw' }]],
    [['正文/1.md', new Uint8Array([255])]],
    [['正文/1.md', '---\ntitle: Bad']],
    [
      ['正文/1.md', duplicate],
      ['正文/2.md', duplicate],
    ],
    [['主体/人物/1.md', '---\nname: A\nkind: item\n---\n']],
    [['正文/1.md', 'x'.repeat(2_000_001)]],
  ];
  for (const parts of cases) {
    await pack(file, parts);
    const result = await send();
    assert.equal(result.phase, 'failed', parts[0]?.[0]);
    assert.notEqual(result.problem, 'io', parts[0]?.[0]);
  }
  await pack(file, [
    ['正文/1.md', 'first'],
    ['正文/2.md', 'crc-message'],
  ]);
  const data = await readFile(file);
  const pos = data.indexOf('crc-message');
  assert.ok(pos > 0);
  data[pos] ^= 1;
  await writeFile(file, data);
  assert.equal((await send()).problem, 'archive');
  assert.equal((await service.listBooks()).books.length, 0);
  await assert.rejects(access(join(dir, 'outside.md')));
  assert.ok(!(await readdir(libraryRoot)).some((n) => n.startsWith('.pending-transfer')));
  const { expanded, document } = archiveLimits;
  assert.equal(checkSize(document, expanded - document), expanded);
  assert.throws(() => checkSize(document + 1, 0));
  assert.throws(() => checkSize(1, expanded));
  const { entries, directory } = archiveLimits;
  checkDirectory(entries, directory);
  assert.throws(() => checkDirectory(entries + 1, 0));
  assert.throws(() => checkDirectory(1, directory + 1));
  await pack(file, [['正文/end.md', 'x'.repeat(2_000_000)]]);
  assert.equal((await send()).phase, 'completed');
});

test('snapshot conflict retries, post-confirmation edits, target races and source changes', async (t) => {
  const { service, hooks, file, success, send } = await fixture(t);
  const { id } = await service.createBook({ title: '书', summary: '简介' });
  const root = service.bookRoot(id);
  const change = async (body: string) => {
    const doc = await service.readDocument(id, { type: 'outline', id: 'outline' });
    await service.writeDesktopDocument(id, { ...doc, body });
  };
  let attempts = 0;
  hooks.beforeConfirm = async () => {
    if (++attempts === 1) await change('first');
  };
  hooks.afterConfirm = () => change('second');
  await success(id);
  assert.equal(attempts, 2);
  assert.equal(await readFile(join(root, 'outline.md'), 'utf8'), 'second');
  const copy = await success();
  assert.equal(await readFile(join(service.bookRoot(copy.bookId), 'outline.md'), 'utf8'), 'first');
  hooks.beforeConfirm = () => change(String(++attempts));
  assert.equal((await send(id)).problem, 'changed');
  assert.equal(attempts, 5);
  hooks.beforeConfirm = undefined;
  hooks.afterConfirm = undefined;
  hooks.beforePublish = () => writeFile(file, 'other');
  assert.equal((await send(id)).problem, 'target');
  assert.equal(await readFile(file, 'utf8'), 'other');
  await pack(file, [['正文/x.md', 'abc']]);
  assert.equal((await send()).problem, 'changed');
});

test('the staging directory stays private and damaged staged content is never published', async (t) => {
  const { service, file, send, hooks, manager, libraryRoot, published } = await fixture(t);
  await pack(file, [
    ['正文/1.md', 'A'],
    ['正文/2.md', 'B'],
  ]);
  const { writeFileSync } = await import('node:fs');
  hooks.onProgress = (p) => {
    if (p.phase !== 'checking') return;
    const active = manager.snapshot().tasks.at(-1)!;
    writeFileSync(
      join(libraryRoot, '.pending-transfer-' + active.taskId, 'manuscript', 'outline.md'),
      'tampered',
    );
  };
  assert.equal((await send()).problem, 'io');
  assert.equal(published.length, 0);
  hooks.onProgress = undefined;
  hooks.beforePublish = async () => {
    const active = manager.snapshot().tasks.at(-1)!;
    await assert.rejects(service.readBook(active.bookId));
    assert.equal((await service.listBooks()).books.length, 0);
  };
  assert.equal((await send()).phase, 'completed');
  assert.equal(published.length, 1);
});

test('snapshot verification notices an external same-size edit and new subject without a workspace write', async (t) => {
  const { service, success, hooks } = await fixture(t);
  const { id } = await service.createBook({ title: '编辑', summary: '说明' });
  const root = service.bookRoot(id);
  await writeFile(join(root, 'outline.md'), '旧稿');
  const { writeFileSync } = await import('node:fs');
  let edits = 0;
  hooks.onProgress = (p) => {
    if (p.phase !== 'checking' || p.done !== 0 || edits) return;
    edits++;
    writeFileSync(join(root, 'outline.md'), '新稿');
    writeFileSync(join(root, 'subjects', 'later.md'), '---\nname: 后来\nkind: item\n---\n内容');
  };
  await success(id);
  const copy = await success();
  assert.equal(copy.counts?.subjects, 1);
  assert.equal(await readFile(join(service.bookRoot(copy.bookId), 'outline.md'), 'utf8'), '新稿');
});

test('truncate and disambiguate titles including generated suffixes', () => {
  const docs = ['A'.repeat(200), 'a'.repeat(200), 'a'.repeat(100) + ' (2)'].map((name, i) => ({
    type: 'subject' as const,
    id: String(i),
    fields: { name, kind: 'character' as const },
  }));
  const paths = [...archivePaths(docs).values()];
  assert.equal(new Set(paths.map((p) => p.toLowerCase())).size, 3);
  assert.ok(paths.every((path) => path.length < 130));
});

test('ZIP accepts a status-only change before the first read only on Windows', async (t) => {
  const { file, send, published, hooks } = await fixture(t);
  await pack(file, [['正文/1.md', 'A']]);
  const bytes = await readFile(file);
  const { lstat } = fs;
  let accepted: bigint | undefined;
  let publishing = false;
  t.mock.method(fs, 'lstat', async (...args: Parameters<typeof lstat>) => {
    const stat = await lstat(...args);
    if (args[0] === file && 'ctimeNs' in stat && (accepted === undefined || publishing)) {
      accepted ??= stat.ctimeNs - 1n;
      stat.ctimeNs = accepted;
    }
    return stat;
  });
  const task = await send();
  assert.notEqual(accepted, undefined);
  if (process.platform === 'win32') {
    assert.equal(task.phase, 'completed', task.problem ?? 'ZIP import did not complete');
    // If the path goes back to A after reading R, the publication check must still use R.
    accepted = undefined;
    hooks.beforePublish = async () => {
      publishing = true;
    };
    assert.equal((await send()).problem, 'changed');
    assert.ok(publishing);
    assert.deepEqual(published, [task.bookId]);
  } else {
    assert.equal(task.problem, 'changed');
    assert.deepEqual(published, []);
  }
  assert.deepEqual(await readFile(file), bytes);
});

test('ZIP verifies the opened handle before reading and closes a mismatched file', async (t) => {
  const { file, dir, service, libraryRoot, published, send } = await fixture(t);
  const other = join(dir, 'other.zip');
  await pack(file, [['正文/1.md', 'A']]);
  await pack(other, [['正文/1.md', 'B']]);
  const { open } = fs;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  let reads = 0;
  t.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
    if (args[0] !== file) return open(...args);
    handle = await open(other, 'r');
    t.mock.method(handle, 'read', () => {
      reads++;
      throw new Error('read from mismatched ZIP');
    });
    return handle;
  });
  const task = await send();
  assert.equal(task.problem, 'changed');
  assert.equal(handle?.fd, -1);
  assert.equal(reads, 0);
  assert.deepEqual(published, []);
  assert.equal((await service.listBooks()).books.length, 0);
  assert.ok(!(await readdir(libraryRoot)).some((name) => name.startsWith('.pending-transfer-')));
});

test('only Windows pre-read checks can tolerate ctime drift with a reliable file identity', async (t) => {
  const { file } = await fixture(t);
  await writeFile(file, 'A');
  const stat = await fs.lstat(file, { bigint: true });
  const read = zipVersion(stat);
  const selected = { ...read, ctimeNs: read.ctimeNs - 1n };
  const conflict = { problem: 'changed' };
  checkZipVersion(selected, stat, 'beforeRead', 'win32');
  checkZipVersion(read, stat, 'strict', 'win32');
  assert.throws(() => checkZipVersion(selected, stat, 'strict', 'win32'), conflict);
  assert.throws(() => checkZipVersion(selected, stat, 'beforeRead', 'linux'), conflict);
  for (const key of ['dev', 'ino', 'birthtimeNs', 'size', 'mtimeNs'] as const) {
    const changed = { ...selected, [key]: read[key] + 1n };
    assert.throws(() => checkZipVersion(changed, stat, 'beforeRead', 'win32'), conflict, key);
  }
  for (const key of ['dev', 'ino', 'birthtimeNs'] as const) {
    const unknown = Object.assign(Object.create(stat), { [key]: 0n });
    assert.throws(
      () => checkZipVersion({ ...selected, [key]: 0n }, unknown, 'beforeRead', 'win32'),
      conflict,
      key,
    );
  }
});

test('ZIP never publishes missing, failed or late preparation results', async (t) => {
  const { file, send, published, hooks, manager, service, libraryRoot } = await fixture(t);
  await pack(file, [['正文/1.md', 'A']]);
  hooks.afterPrepare = () => undefined;
  assert.equal((await send()).problem, 'interrupted');
  hooks.afterPrepare = () => {
    throw new Error('failed executor');
  };
  assert.equal((await send()).phase, 'failed');
  hooks.afterPrepare = (version) => {
    manager.cancel(manager.snapshot().tasks.at(-1)!.taskId);
    return version;
  };
  assert.equal((await send()).phase, 'cancelled');
  assert.deepEqual(published, []);
  assert.equal((await service.listBooks()).books.length, 0);
  assert.ok(!(await readdir(libraryRoot)).some((name) => name.startsWith('.pending-transfer-')));
});

for (const point of ['read', 'staged', 'publish'] as const) {
  test('ZIP rejects a status-only conflict at ' + point, async (t) => {
    const { file, hooks, published, send, service, libraryRoot } = await fixture(t);
    await pack(file, [['正文/1.md', 'A']]);
    let phase: typeof point | undefined;
    let changed = false;
    hooks.onProgress = (p) => {
      if (p.phase === 'extracting' && p.done === p.total) phase = 'read';
      if (p.phase === 'checking') phase = 'staged';
    };
    hooks.beforePublish = async () => {
      phase = 'publish';
    };
    const { open, lstat } = fs;
    // Change just the observation under test. A later check cannot catch it instead.
    if (point === 'read') {
      t.mock.method(fs, 'open', async (...args: Parameters<typeof open>) => {
        const handle = await open(...args);
        if (args[0] === file) {
          const stat = handle.stat.bind(handle);
          t.mock.method(handle, 'stat', async (...opts: Parameters<typeof stat>) => {
            const result = await stat(...opts);
            if (phase === point && 'ctimeNs' in result) {
              result.ctimeNs += 1n;
              changed = true;
            }
            return result;
          });
        }
        return handle;
      });
    } else {
      t.mock.method(fs, 'lstat', async (...args: Parameters<typeof lstat>) => {
        const result = await lstat(...args);
        if (args[0] === file && phase === point && 'ctimeNs' in result) {
          result.ctimeNs += 1n;
          changed = true;
        }
        return result;
      });
    }
    assert.equal((await send()).problem, 'changed');
    assert.ok(changed);
    assert.equal(phase, point);
    assert.deepEqual(published, []);
    assert.equal((await service.listBooks()).books.length, 0);
    assert.ok(!(await readdir(libraryRoot)).some((name) => name.startsWith('.pending-transfer-')));
  });
}

for (const change of ['rewrite', 'replace'] as const) {
  test('ZIP catches a same-size ' + change + ' with restored mtime before publication', async (t) => {
    const { file, dir, service, libraryRoot, published, hooks, send, success } = await fixture(t);
    const foreign = join(libraryRoot, '.pending-transfer-' + randomUUID());
    await fs.mkdir(foreign);
    const other = join(dir, 'other.zip');
    await pack(file, [['正文/1.md', 'A']]);
    await pack(other, [['正文/1.md', 'B']]);
    const replacement = await readFile(other);
    const time = 1700000000;
    await fs.utimes(file, time, time);
    const before = await fs.lstat(file, { bigint: true });
    hooks.beforePublish = async () => {
      if (change === 'rewrite') await writeFile(file, replacement);
      else await rename(other, file);
      await fs.utimes(file, time, time);
    };
    const task = await send();
    const after = await fs.lstat(file, { bigint: true });
    assert.equal(before.ino === after.ino, change === 'rewrite');
    assert.equal(before.size, after.size);
    assert.equal(before.mtimeNs, after.mtimeNs);
    if (change === 'rewrite') assert.notEqual(before.ctimeNs, after.ctimeNs);
    assert.deepEqual(await readFile(file), replacement);
    assert.equal(task.problem, 'changed');
    assert.deepEqual(published, []);
    assert.equal((await service.listBooks()).books.length, 0);
    await assert.rejects(access(join(libraryRoot, '.pending-transfer-' + task.taskId)));
    await access(foreign);
    hooks.beforePublish = undefined;
    const next = await success();
    assert.deepEqual(published, [next.bookId]);
  });
}
