import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Journal } from '../../electron/journal.js';
import { WorkspaceService } from '../../electron/workspace.js';
import { bookChapterTools } from '../../electron/agent/book-chapter-tools.js';
import { runAgent } from '../../electron/agent/loop.js';
import { createHarnessProvider, type ChapterDeadlineTrial } from '../../electron/agent/provider.js';
import { RunManager } from '../../electron/agent/runs.js';
import { ScriptedProvider } from '../../electron/agent/scripted.js';
import { SkillCatalog } from '../../electron/agent/skills.js';
import { callRef, readReceipt, type ToolReceipt } from '../../electron/agent/tool-receipts.js';
import type { ModelProfile } from '../../shared/contracts.js';
import type { DiagnosticFields } from '../../shared/diagnostics.js';
import { cases, prompt, type Unit } from './plan.js';

export type Target = { profile: ModelProfile; key?: string };
export type Observation = { at: number; event: string; fields: DiagnosticFields };
export type Evidence = {
  runId: string;
  events: Observation[];
  receipts: ToolReceipt[];
  revision: string;
  chars: number;
};
export const chapterId = 'first';
export const toolName = 'book_generate_chapter';
const scriptedId = 'pilot-draft';

// Each collector belongs to exactly one isolated RunManager. Never persist this raw in-memory trace.
export async function runUnit(
  root: string,
  unit: Unit,
  target: Target,
  transport: Required<Pick<ChapterDeadlineTrial, 'send'>> & Pick<ChapterDeadlineTrial, 'onUsage'>,
  signal: AbortSignal,
): Promise<Evidence> {
  signal.throwIfAborted();
  const home = join(root, `${unit.pair}-${unit.arm}`);
  await mkdir(home);
  const workspace = new WorkspaceService({ libraryRoot: join(home, 'library') });
  await workspace.init();
  const { title, summary, direction } = cases[unit.topic];
  const { id: bookId } = await workspace.createBook({ title, summary });
  const outline = await workspace.readDocument(bookId, { type: 'outline', id: 'outline' });
  const chapter = { type: 'chapter', id: chapterId } as const;
  const setup = await workspace.writeChanges(bookId, [
    { ...outline, expect: outline.revision, body: `第一章：${direction}` },
    { ...chapter, fields: { title: '启程', order: 1 }, expect: null, body: '' },
  ]);
  if (setup.error || setup.committed.length !== 2) throw new Error('fixture setup');
  const runs = new RunManager(join(home, 'state'), new Journal(() => {}));
  await runs.init();
  const session = await runs.create({ bookId, cwd: workspace.bookRoot(bookId) }, 'pilot');
  const model = createHarnessProvider(target.profile, target.key, 'xhigh', {
    ...transport,
    policy: unit.arm === 'A' ? 'baseline' : unit.phase,
  });
  const tools = bookChapterTools(
    workspace,
    bookId,
    model,
    new SkillCatalog(resolve('skills')),
    prompt,
  ).filter((tool) => tool.name === toolName);
  const driver = new ScriptedProvider([
    () => ({
      role: 'assistant',
      text: '',
      calls: [
        {
          id: scriptedId,
          name: toolName,
          args: JSON.stringify({ chapterId, mode: 'draft', direction }),
        },
      ],
    }),
    () => ({ role: 'assistant', text: 'done', calls: [] }),
  ]);
  const events: Observation[] = [];
  signal.throwIfAborted();
  const { runId } = runs.start(
    session.id,
    prompt,
    async (ctx) => {
      await runAgent(ctx, driver, 'Fixture', [], prompt, tools);
    },
    undefined,
    (event, fields = {}) => events.push({ at: performance.now(), event, fields }),
    undefined,
    [],
    'xhigh',
  );
  let stopping: Promise<void> | undefined;
  const stop = () => {
    stopping = runs.stop(session.id);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) stop();
    await runs.wait(session.id);
    await stopping;
  } finally {
    signal.removeEventListener('abort', stop);
  }
  const history = await readFile(join(runs.directory, session.id + '.jsonl'), 'utf8');
  const receipts = history
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      const receipt = readReceipt(JSON.parse(line).toolReceipt);
      return receipt?.runId === runId &&
        receipt.callRef === callRef(scriptedId) &&
        receipt.tool === toolName
        ? [receipt]
        : [];
    });
  const doc = await workspace.readSavedDocument(bookId, chapter);
  return { runId, events, receipts, revision: doc.revision, chars: doc.body.replace(/\s/gu, '').length };
}
