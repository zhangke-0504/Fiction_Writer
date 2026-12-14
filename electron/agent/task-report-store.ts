import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { charBoundary, fitArtifactPage, type ArtifactPage } from './tool-context.js';

/** Private report text that exists only for one parent Run. */
export class TaskReportStore {
  private root?: Promise<string>;
  private readonly files = new Map<string, string>();
  private readonly lengths = new Map<string, number>();

  private directory() {
    this.root ??= mkdtemp(join(tmpdir(), 'fiction-writer-task-reports-'));
    return this.root;
  }

  async append(taskId: string, text: string) {
    if (!text) return this.length(taskId);
    const directory = await this.directory();
    let path = this.files.get(taskId);
    if (!path) {
      path = join(directory, taskId);
      this.files.set(taskId, path);
    }
    await appendFile(path, text, { encoding: 'utf8', mode: 0o600 });
    const length = (this.lengths.get(taskId) ?? 0) + text.length;
    this.lengths.set(taskId, length);
    return length;
  }

  length(taskId: string) {
    return this.lengths.get(taskId) ?? 0;
  }

  async read(taskId: string, offset: number, limit: number, signal: AbortSignal) {
    const path = this.files.get(taskId);
    if (!path) return;
    const text = await readFile(path, { encoding: 'utf8', signal });
    const start = charBoundary(text, Math.min(offset, text.length));
    const requestedEnd = Math.min(start + limit, text.length);
    let end = charBoundary(text, requestedEnd);
    if (end === start && start < text.length && text.codePointAt(start)! > 0xffff) end = start + 2;
    return fitArtifactPage({
      artifactId: taskId,
      length: text.length,
      range: [start, end],
      text: text.slice(start, end),
      nextOffset: end < text.length ? end : null,
      pageState: end < text.length ? 'partial' : 'complete',
    } satisfies ArtifactPage);
  }

  async close() {
    const root = this.root;
    if (!root) return;
    await rm(await root, { recursive: true, force: true });
    this.files.clear();
    this.lengths.clear();
    this.root = undefined;
  }
}
