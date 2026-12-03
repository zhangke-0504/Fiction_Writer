import type { DocRef } from '../../shared/contracts.js';
import { isId } from '../documents.js';
import type { WorkspaceService } from '../workspace.js';
import type { LocalTool } from './local-tool.js';

/** Reserve explicit single-document writes before they read a revision or ask a model. */
export function writerDocument(
  workspace: WorkspaceService,
  bookId: string,
  tool: LocalTool,
  target: (args: Record<string, any>) => DocRef | undefined,
): LocalTool {
  return {
    ...tool,
    execute(args, ctx) {
      const doc = target(args);
      if (ctx.session.bookId !== bookId || !doc || !isId(doc.id)) return tool.execute(args, ctx);
      ctx.signal.throwIfAborted();
      return workspace.withWriterDocument(bookId, ctx.session.id, doc, () => tool.execute(args, ctx));
    },
  };
}
