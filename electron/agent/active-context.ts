import type { ToolResult, WorkProgress } from '../../shared/contracts.js';
import { DiagnosticFailure } from '../diagnostics/trace.js';
import { ActiveBookEvidence, type ReadHandoff } from './active-book-evidence.js';
import { contextOverflow, excerpt, inputEstimate, tokens } from './context-budget.js';
import type { AssistantTurn, ToolSpec, Turn } from './model.js';
import { callRef, recentReceiptLimit, type CommitReceipt, type ToolReceipt } from './tool-receipts.js';
import {
  planBookReadBudget,
  projectReadResult,
  readIdentity,
  readResultBudget,
  type BookReadBudget,
} from './tool-context.js';
import {
  projectTaskReports,
  taskReportBudget,
  type TaskStatus,
  type TaskWaitResult,
} from './task-result.js';

type ResultTurn = Extract<Turn, { role: 'tool' }>;
export type ProtectedResult = Pick<ResultTurn, 'id' | 'result'>;
type Cycle = {
  assistant: AssistantTurn;
  results: ResultTurn[];
  receipts: ToolReceipt[];
  projected: Set<string>;
};
export const recentCycleLimit = 20;

/** A disposable request projection. Neither the Pi loop's messages nor the disk transcript are rewritten. */
export class ActiveContext {
  private readonly cycles: Cycle[] = [];
  private readonly omitted: ToolReceipt[] = [];
  private readonly skills = new Map<string, string>();
  private snippets: string[] = [];
  private progress?: WorkProgress;
  private compacted = false;
  private removed = 0;
  private reductions = 0;
  private readonly bookEvidence?: ActiveBookEvidence;

  constructor(
    private readonly base: string,
    private prelude: string,
    private past: Turn[],
    private readonly prompt: string,
    private readonly tools: ToolSpec[],
    private readonly textHistoryInPrompt = false,
    retainBookEvidence = false,
  ) {
    if (retainBookEvidence) this.bookEvidence = new ActiveBookEvidence();
  }
  get stats() {
    return { removed: this.removed, reductions: this.reductions };
  }
  setProgress(value: WorkProgress) {
    this.progress = value;
  }
  observeBookRead(tool: string, value: unknown, id?: string) {
    this.bookEvidence?.observeRead(tool, value, id);
  }
  observeBookCommit(receipt: CommitReceipt) {
    this.bookEvidence?.observeCommit(receipt);
  }
  recordBookDispatch(results: readonly ReadHandoff[]) {
    this.bookEvidence?.recordDispatch(results);
  }
  keepRecentCycles() {
    if (this.cycles.length > recentCycleLimit) {
      this.compacted = true;
      for (const cycle of this.cycles.splice(0, this.cycles.length - recentCycleLimit))
        this.summarizeCycle(cycle);
    }
  }
  append(assistant: AssistantTurn, results: ResultTurn[], receipts: ToolReceipt[]) {
    const byId = new Map(results.map((result) => [result.id, result]));
    if (!assistant.calls.length) return;
    if (
      byId.size !== results.length ||
      byId.size !== assistant.calls.length ||
      assistant.calls.some((call) => !byId.has(call.id))
    )
      throw new DiagnosticFailure('invalid_call', '工具往返不完整，未将不匹配的结果发送给模型');
    const ordered = assistant.calls.map((call) => byId.get(call.id)!);
    assistant.calls.forEach(({ name }, i) => {
      const result = ordered[i].result;
      if (!result.value || typeof result.value !== 'object') return;
      const value = result.value as Record<string, unknown>;
      if (
        name === 'skill_load' &&
        result.ok &&
        typeof value.name === 'string' &&
        typeof value.instructions === 'string'
      )
        this.skills.set(value.name, value.instructions);
    });
    this.cycles.push({ assistant, results: ordered, receipts, projected: new Set() });
  }

  private summarizeCycle(cycle: Cycle) {
    this.omitted.push(...cycle.receipts);
    if (this.omitted.length > recentReceiptLimit)
      this.omitted.splice(0, this.omitted.length - recentReceiptLimit);
    if (cycle.assistant.text.trim())
      this.snippets = [...this.snippets, excerpt(cycle.assistant.text, 170)].slice(-4);
    this.removed++;
  }
  private activeSummary(limit: number) {
    if (!this.compacted) return '';
    const seen = new Set<string>();
    const finished: string[] = [];
    let spare = Math.min(1_024, Math.floor(limit * 0.08));
    for (let i = this.omitted.length - 1; i >= 0; i--) {
      const { commits } = this.omitted[i];
      for (let j = commits.length - 1; j >= 0; j--) {
        const commit = commits[j];
        const key = `${commit.type}/${commit.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!spare || finished.length >= 12) continue;
        const serialized = JSON.stringify(commit);
        const size = tokens(serialized) + 2;
        if (size > spare) {
          spare = 0;
          continue;
        }
        finished.push(serialized);
        spare -= size;
      }
    }
    const omitted = seen.size - finished.length;

    return [
      '本轮已压缩的工具历史（不重做旧操作；不确定时重新读现稿）：',
      this.progress && `当前进度：${JSON.stringify(this.progress)}`,
      this.skills.size && `本轮已加载的 Skill：\n${[...this.skills.values()].join('\n\n')}`,
      finished.length && `最近的已执行回执：[${finished.join(',')}]`,
      omitted > 0 &&
        `还有 ${omitted} 个近期文档回执未列出。可用 book_get_context 分页查阅目录或回读现稿。`,
      this.snippets.length &&
        `早先可见回复摘录：${excerpt(this.snippets.join('\n'), Math.min(380, limit * 0.05))}`,
    ]
      .filter(Boolean)
      .join('\n');
  }
  private wire(limit: number, selections: ResultTurn[][], evidence: string, notice?: string) {
    const system = [this.base, this.prelude, this.activeSummary(limit), evidence, notice]
      .filter(Boolean)
      .join('\n\n');
    const flat = this.textHistoryInPrompt && this.past.length;
    const history: Turn[] = [
      ...(flat ? [] : this.past),
      {
        role: 'user',
        text: flat
          ? `会话上下文（前几轮文本，不含工具状态）：\n${JSON.stringify(this.past)}\n\n本轮：\n${this.prompt}`
          : this.prompt,
      },
      ...this.cycles.flatMap(({ assistant }, index) => [assistant, ...selections[index]]),
    ];
    return { system, history, promptIndex: flat ? 0 : this.past.length };
  }
  private select(
    allowance: number,
    compactWeb: boolean,
    readBudget: Pick<BookReadBudget, 'single' | 'batch' | 'history'>,
    historicalReservation = 0,
    includeTaskSummary?: (row: TaskStatus) => boolean,
  ) {
    let newReadEstimate = 0,
      historicalReadEstimate = 0,
      projectedResults = 0;
    let newTaskEstimate = 0,
      historicalTaskEstimate = 0;
    const selections: ResultTurn[][] = [];
    const seen = new Set<string>();
    const seenTasks = new Set<string>();
    const latest = this.cycles.length - 1;
    for (let c = latest; c >= 0; c--) {
      const cycle = this.cycles[c];
      const historical = c !== latest;
      let remainingRows = cycle.results.reduce(
        (count, row, i) =>
          count + Number(projectReadResult(cycle.assistant.calls[i].name, row.result, 0) !== undefined),
        0,
      );
      selections[c] = cycle.results.map((row, i) => {
        const tool = cycle.assistant.calls[i].name;
        if (tool === 'wait_tasks' && row.result.ok) {
          const remaining = historical
            ? taskReportBudget.history - historicalTaskEstimate
            : taskReportBudget.batch - newTaskEstimate;
          const reports = projectTaskReports(
            row.result.value as TaskWaitResult,
            Math.min(remaining, allowance),
            seenTasks,
            includeTaskSummary && ((row) => !historical && includeTaskSummary(row)),
          );
          allowance -= reports.cost;
          if (historical) historicalTaskEstimate += reports.cost;
          else newTaskEstimate += reports.cost;
          if (reports.value === row.result.value) return row;
          return { ...row, result: { ...row.result, value: reports.value } };
        }
        const lane = historical
          ? readBudget.history - historicalReadEstimate
          : readBudget.batch - newReadEstimate;
        const reserved = historical ? historicalReservation : 0;
        const available = Math.max(0, Math.min(allowance, lane) - reserved);
        let share: number;
        if (historical) {
          share = available;
        } else {
          const evenShare = Math.floor(available / Math.max(1, remainingRows));
          if (this.bookEvidence) {
            const minPerCall = Math.min(12_288, readBudget.single);
            share = available >= minPerCall ? Math.max(evenShare, minPerCall) : available;
          } else {
            share = evenShare;
          }
        }
        const identity = readIdentity(tool, row.result.value);
        const web = tool === 'web_fetch' || tool === 'web_search';
        const cap = compactWeb && web ? (historical ? 0 : 768) : readBudget.single;
        const budget =
          historical && identity && seen.has(identity) ? 0 : Math.min(cap, share, available);
        const projected = projectReadResult(tool, row.result, budget, historical);
        if (!projected) return row;
        remainingRows--;
        allowance -= projected.cost;
        if (historical) historicalReadEstimate += projected.cost;
        else newReadEstimate += projected.cost;
        const carried = readIdentity(tool, projected.value);
        if (carried) seen.add(carried);
        if (projected.value !== row.result.value || cycle.projected.has(row.id)) projectedResults++;
        if (projected.value === row.result.value) return row;
        return { ...row, result: { ...row.result, value: projected.value } };
      });
    }
    return {
      selections,
      newReadEstimate,
      historicalReadEstimate,
      projectedResults,
      newTaskEstimate,
      historicalTaskEstimate,
      allowance,
    };
  }

  private nativeReads(selections: ResultTurn[][]): ReadHandoff[] {
    return selections.flatMap((results, cycle) =>
      results.map(({ id, result }, index) => ({
        id,
        tool: this.cycles[cycle].assistant.calls[index].name,
        result,
      })),
    );
  }

  fit(
    limit: number,
    keep?: ProtectedResult,
    notice?: string,
    tools = this.tools,
    compactWeb = false,
    includeTaskSummary?: (row: TaskStatus) => boolean,
  ) {
    const bookBudget = this.bookEvidence ? planBookReadBudget(limit) : undefined;
    if (bookBudget) this.bookEvidence?.setBudget(bookBudget.history);
    const readBudget = bookBudget ?? readResultBudget;
    const measure = (allowance: number) => {
      let selection = this.select(allowance, compactWeb, readBudget, 0, includeTaskSummary);
      let evidence: ReturnType<ActiveBookEvidence['project']> | undefined;
      if (this.bookEvidence && bookBudget && allowance > 0) {
        const evidenceCap = bookBudget.evidenceCap;
        const capacity = () =>
          Math.max(
            0,
            Math.min(
              evidenceCap,
              bookBudget.history - selection.historicalReadEstimate,
              selection.allowance,
            ),
          );
        const wanted = this.bookEvidence.project(
          this.nativeReads(selection.selections),
          Math.min(evidenceCap, allowance),
        );
        if (wanted.cost > capacity()) {
          // Share the historical lane with excerpts and search coverage after earlier cycles leave it.
          selection = this.select(allowance, compactWeb, readBudget, wanted.cost, includeTaskSummary);
        }
        evidence = this.bookEvidence.project(this.nativeReads(selection.selections), capacity());
        selection.historicalReadEstimate += evidence.cost;
      }
      const wire = this.wire(limit, selection.selections, evidence?.text ?? '', notice);
      const latest = selection.selections.at(-1) ?? [];
      if (keep && !latest.some((row) => row.id === keep.id && row.result === keep.result))
        throw contextOverflow();
      return {
        wire,
        selection,
        latest,
        evidence,
        size: inputEstimate(wire.system, wire.history, tools),
      };
    };
    // Reserve space for non-rereadable controls and paired reference envelopes before allocating text.
    let floor = measure(0);
    while (floor.size > limit && this.cycles.length > 1) {
      this.compacted = true;
      this.summarizeCycle(this.cycles.shift()!);
      floor = measure(0);
    }
    if (floor.size > limit && this.past.length) {
      this.past = [];
      floor = measure(0);
    }
    if (floor.size > limit && this.prelude) {
      this.prelude = excerpt(this.prelude, Math.floor(limit * 0.09));
      floor = measure(0);
    }
    if (floor.size > limit) throw contextOverflow();

    let spare = limit - floor.size;
    let final = spare ? measure(spare) : floor;
    // Native/JSON wrapper overhead can differ from the read payload estimate. Never overrun the hard limit.
    if (final.size > limit) {
      spare -= final.size - limit;
      final = spare > 0 ? measure(spare) : floor;
      if (final.size > limit) final = floor;
    }
    const { wire, selection, latest, evidence } = final;
    // Never resurrect material withheld on a prior request or silently change its cursor later.
    for (const [i, cycle] of this.cycles.entries()) {
      const outgoing = selection.selections[i];
      for (const [j, row] of outgoing.entries()) {
        if (cycle.results[j] !== row) {
          cycle.projected.add(row.id);
          this.reductions++;
        }
      }
      cycle.results = outgoing;
    }
    return {
      ...wire,
      latest: new Map(latest.map((row) => [row.id, row.result])),
      waitTasks: includeTaskSummary
        ? latest.flatMap((row, i) =>
            this.cycles.at(-1)?.assistant.calls[i].name === 'wait_tasks' && row.result.ok
              ? (row.result.value as TaskWaitResult).tasks
              : [],
          )
        : [],
      handoffs: new Map(
        this.cycles.map(({ assistant, results }) => [
          assistant,
          new Map(results.map(({ id, result }) => [id, result])),
        ]),
      ),
      projection: {
        newReadEstimate: selection.newReadEstimate,
        historicalReadEstimate: selection.historicalReadEstimate,
        projectedResults: selection.projectedResults,
        ...(evidence?.sourceCount && { retainedBookSourceCount: evidence.sourceCount }),
        ...(evidence?.searchCount && { retainedBookSearchCount: evidence.searchCount }),
        ...(selection.newTaskEstimate && { newTaskEstimate: selection.newTaskEstimate }),
        ...(selection.historicalTaskEstimate && {
          historicalTaskEstimate: selection.historicalTaskEstimate,
        }),
      },
    };
  }
}
