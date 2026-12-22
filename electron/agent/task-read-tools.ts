import type { WorkspaceService } from '../workspace.js';
import { bookReadTools } from './book-read-tools.js';
import type { FileTools } from './files.js';
import type { ReadToolContext } from './local-tool.js';
import { webResearchTools } from './web-research.js';

export function taskReadTools(
  workspace: WorkspaceService,
  files: FileTools,
  session: ReadToolContext['session'],
  pageBudget?: number,
  fetcher?: typeof fetch,
) {
  return session.bookId
    ? [...bookReadTools(workspace, session.bookId, undefined, pageBudget), ...webResearchTools(fetcher)]
    : files.readTools();
}
