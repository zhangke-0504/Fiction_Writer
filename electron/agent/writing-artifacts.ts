import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Session } from '../../shared/contracts.js';
import { digest } from '../documents.js';
import { ToolFailure, object, str, type LocalTool } from './local-tool.js';
import { charBoundary, fitArtifactPage, type ArtifactPage } from './tool-context.js';

const sessionIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const artifactIdPattern = /^[0-9a-f]{64}$/u;
export type WritingArtifactScope = Pick<Session, 'id' | 'bookId'>;
export type WritingArtifactRef = { artifactId: string; length: number; preview: string };

export class WritingArtifacts {
  private readonly root: string;

  constructor(stateRoot: string) {
    this.root = join(stateRoot, 'sessions');
  }

  private directory(sessionId: string) {
    if (!sessionIdPattern.test(sessionId)) throw new ToolFailure('invalid_arguments', '会话标识无效。');
    return join(this.root, `${sessionId}.writing-artifacts`);
  }

  async save(
    session: WritingArtifactScope,
    text: string,
    signal: AbortSignal,
  ): Promise<WritingArtifactRef> {
    signal.throwIfAborted();
    if (!session.bookId) throw new ToolFailure('invalid_options', '写作产物需要绑定小说。');
    const directory = this.directory(session.id);
    const artifactId = digest(JSON.stringify([session.id, session.bookId, text]));
    const temporary = join(directory, `${randomUUID()}.tmp`);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    try {
      await writeFile(temporary, JSON.stringify({ bookId: session.bookId, text }), {
        flag: 'wx',
        encoding: 'utf8',
        mode: 0o600,
        signal,
      });
      signal.throwIfAborted();
      await rename(temporary, join(directory, artifactId));
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    return { artifactId, length: text.length, preview: text.slice(0, charBoundary(text, 160)) };
  }

  async removeSession(sessionId: string) {
    await rm(this.directory(sessionId), { recursive: true, force: true });
  }

  tool(): LocalTool {
    return {
      name: 'book_read_writing_artifact',
      description:
        '分页回读同一作品与会话保留的完整写作工具产物。仅用回执提供的 artifactId 和 nextOffset。',
      discovery: { purpose: '按引用分页读取暂存的写作工具产物' },
      schema: object(
        {
          artifactId: str('已保存产物的标识', 64),
          offset: { type: 'integer', minimum: 0 },
          limit: { type: 'integer', minimum: 1, maximum: 4096 },
        },
        ['artifactId'],
      ),
      execute: async ({ artifactId, offset = 0, limit = 2048 }, ctx) => {
        if (
          typeof artifactId !== 'string' ||
          !artifactIdPattern.test(artifactId) ||
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > 4096
        )
          throw new ToolFailure('invalid_arguments', '产物引用或分页范围无效。');
        const path = join(this.directory(ctx.session.id), artifactId);
        let stored: { bookId: string; text: string } | undefined;
        try {
          stored = JSON.parse(await readFile(path, { encoding: 'utf8', signal: ctx.signal }));
        } catch (error) {
          ctx.signal.throwIfAborted();
          if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT')
            throw error;
        }
        if (!stored || stored.bookId !== ctx.session.bookId || typeof stored.text !== 'string')
          return { artifactId, pageState: 'unavailable' };
        const text = stored.text;
        const start = charBoundary(text, Math.min(offset, text.length));
        const width = text.codePointAt(start)! > 0xffff ? Math.max(limit, 2) : limit;
        const end = charBoundary(text, Math.min(start + width, text.length));
        return fitArtifactPage({
          artifactId,
          length: text.length,
          range: [start, end],
          text: text.slice(start, end),
          nextOffset: end < text.length ? end : null,
          pageState: end < text.length ? 'partial' : 'complete',
        } satisfies ArtifactPage);
      },
    };
  }
}
