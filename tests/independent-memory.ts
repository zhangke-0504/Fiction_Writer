import { cp, mkdtempDisposable, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { recallBookMemory } from '../electron/agent/book-memory.js';
import { docKey } from '../electron/documents.js';
import { ReadProbe } from '../electron/read-probe.js';
import { WorkspaceService } from '../electron/workspace.js';

// Direct reads alone still share disk offsets. Start every comparison in a fresh
// process-local workspace with the exact saved Markdown and only durable memory.
export async function independentMemory(
  workspace: WorkspaceService,
  id: string,
  options: Parameters<typeof recallBookMemory>[2],
) {
  await using root = await mkdtempDisposable(join(tmpdir(), 'fw-memory-expected-'));
  const probe = new ReadProbe();
  const ranking: string[] = [];
  probe.observeRanking = (value) => ranking.push(value);
  const oracle = new WorkspaceService({ libraryRoot: root.path, probe, directReads: true });
  await oracle.init();
  await cp(workspace.bookRoot(id), oracle.bookRoot(id), {
    recursive: true,
    filter: (name) => basename(name) !== '.fiction-writer',
  });
  const { value } = await workspace.updateBookMemory(id, (text) => {
    const { conventions, dreams } = text ? JSON.parse(text) : { conventions: [] };
    return { value: JSON.stringify({ version: 1, bookId: id, conventions, sources: {}, dreams }) };
  });
  await oracle.updateBookMemory(id, () => ({ value: undefined, replacement: value }));
  if (options.documents) {
    // Reissue the same projection from the independent library, never carry
    // candidate members or its precomputed disclosure selection across books.
    const copies = new Map((await oracle.readAll(id)).documents.map((doc) => [docKey(doc), doc]));
    const documents = options.documents.map((doc) => {
      const copy = copies.get(docKey(doc));
      if (!copy || doc.revision !== copy.revision) throw Error('reference revision mismatch');
      return copy;
    });
    options = { ...options, documents, selection: undefined };
  }
  const result = await recallBookMemory(oracle, id, options);
  const sidecar = JSON.parse(
    await readFile(join(oracle.bookRoot(id), '.fiction-writer', 'memory.json'), 'utf8'),
  );
  return { ranking, result, sidecar };
}
