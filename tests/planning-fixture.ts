import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { AssistantTurn, ModelRequest } from '../electron/agent/model.js';
import { WorkspaceService } from '../electron/workspace.js';

export const call = (id: string, name: string, args: object) => ({
  id,
  name,
  args: JSON.stringify(args),
});
export const reply = (...calls: AssistantTurn['calls']): AssistantTurn => ({
  role: 'assistant',
  text: '',
  calls,
});

export function lastTool({ history }: ModelRequest) {
  const last = history.at(-1);
  assert.equal(last?.role, 'tool');
  return last.result as typeof last.result & { investigation?: { hint: string } };
}

export async function planningBook(t: TestContext) {
  const libraryRoot = await mkdtemp(join(tmpdir(), 'fw-point-research-'));
  t.after(() => rm(libraryRoot, { recursive: true, force: true }));
  const workspace = new WorkspaceService({ libraryRoot });
  const book = await workspace.createBook({ title: 'Lamp fixture', summary: 'controlled' });
  return { workspace, bookId: book.id, cwd: libraryRoot };
}
