import type { ReportDiagnostic } from '../../shared/diagnostics.js';
import type { WorkspaceService } from '../workspace.js';
import { readBookDreams, saveBookDreams } from './book-memory.js';
import { excerpt, inputEstimate, planModelBudget, tokens } from './context-budget.js';
import type { ModelProvider } from './model.js';
import type { RunManager } from './runs.js';

// Count the escaping added when the transcript is placed inside the request JSON.
const quotedSize = (text: string) => tokens(JSON.stringify(text));
function dreamBatch(
  sessions: ReturnType<RunManager['bookDialogues']>,
  previous: Record<string, number>,
  remaining: number,
) {
  const through: Record<string, number> = {};
  const lines: string[] = [];
  sessions: for (const { sessionId, messages } of sessions) {
    for (let i = previous[sessionId] ?? 0; i < messages.length; i++) {
      const { role, text } = messages[i];
      if ((role !== 'user' && role !== 'assistant') || !text.trim()) continue;
      const speaker = role === 'user' ? '作者' : '助手';
      const heading = through[sessionId] === undefined ? `\n\n会话 ${sessionId}` : '';
      const prefix = `${heading}\n${speaker}：`;
      let line = prefix + text;
      let size = quotedSize(line);
      if (size > remaining) {
        if (lines.length) break sessions;
        // One unusually long message should not keep the rest of the session unread.
        for (
          let limit = remaining - quotedSize(prefix);
          size > remaining && limit >= 12;
          limit = Math.floor(limit / 2)
        ) {
          line = prefix + excerpt(text, limit);
          size = quotedSize(line);
        }
        if (size > remaining) break sessions;
      }
      lines.push(line);
      through[sessionId] = i + 1;
      remaining -= size;
    }
  }
  return { transcript: lines.join(''), through };
}

const system = [
  '你在整理同一本书的长期写作笔记。只留下一次开新会话仍值得知道的内容，不写对话流水账。',
  '优先提炼作者随口交代的写作习惯、风格和协作规则，以及已经定下的创作决定。不必等作者说「记住」，有清楚语境时一次表达就够。',
  '例如作者说「这段用动作来写吧，我不喜欢旁白直接解释人物在想什么」，可以记为「用动作或反应表现人物内心，少用旁白代为解释」。',
  '保留适用范围。「这次把这一句改短」不是全书偏好，助手提出但作者未采纳的结局也不要记录。不要把聊天当成已经写进正文的事实。',
  '和旧梦记合并：保留仍有效的内容，按作者后来的修正更新，不重复已有的显式约定。只输出完整的 JSON 字符串数组，每项一条短笔记；旧梦记不变时只输出 null。',
].join('\n');

export async function consolidateBookDreams(
  workspace: WorkspaceService,
  runs: RunManager,
  bookId: string,
  provider: ModelProvider,
  signal: AbortSignal,
  diagnostic?: ReportDiagnostic,
) {
  const { dreams, conventions } = await readBookDreams(workspace, bookId, signal);
  const message = {
    role: 'user' as const,
    text: `已有梦记：${JSON.stringify(dreams.notes)}\n显式约定（供比对）：${JSON.stringify(conventions)}\n新增对话：`,
  };
  const history = [message];
  const budgetPurpose = 'dreams';
  const room = planModelBudget(provider, budgetPurpose).inputTokens - inputEstimate(system, history, []);
  const batch = dreamBatch(runs.bookDialogues(bookId), dreams.through, Math.min(7_200, room));
  if (!batch.transcript) return;
  message.text += batch.transcript;
  const reply = await provider.turn({
    system,
    history,
    tools: [],
    budgetPurpose,
    signal,
    onText() {},
    diagnostic,
  });
  const notes: unknown = JSON.parse(
    reply.text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu, '$1'),
  );
  if (
    reply.calls.length ||
    (notes !== null &&
      (!Array.isArray(notes) || !notes.every((note) => typeof note === 'string' && note.trim())))
  )
    throw new Error('Dreams expected a list of notes');
  await saveBookDreams(
    workspace,
    bookId,
    { notes: notes ?? dreams.notes, through: { ...dreams.through, ...batch.through } },
    signal,
  );
}
