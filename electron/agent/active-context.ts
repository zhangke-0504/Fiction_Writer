import type { ToolResult, WorkProgress } from '../../shared/contracts.js';
import { DiagnosticFailure } from '../diagnostics/trace.js';
import { contextOverflow, excerpt, inputEstimate, tokens } from './context-budget.js';
import type { AssistantTurn, ToolSpec, Turn } from './model.js';
import { savedResumeToolName } from './novel-goal.js';
import { callRef, recentReceiptLimit, type ToolReceipt } from './tool-receipts.js';
import { projectReadResult, readIdentity, readResultBudget } from './tool-context.js';
import { projectTaskReports, taskReportBudget, type TaskWaitResult } from './task-result.js';

type ResultTurn = Extract<Turn, { role: 'tool' }>;
export type ProtectedResult = Pick<ResultTurn, 'id' | 'result'>;
type Cycle = {
  assistant: AssistantTurn;
  results: ResultTurn[];
  receipts: ToolReceipt[];
  projected: Set<string>;
};
const recentCycleLimit = 4;
const webSourceLimit = 8;

/** A disposable request projection. Neither the Pi loop's messages nor the disk transcript are rewritten. */
export class ActiveContext {
  private readonly cycles: Cycle[] = [];
  private readonly omitted: ToolReceipt[] = [];
  private readonly skills = new Map<string, string>();
  private readonly scope = new Map<string, unknown>();
  private snippets: string[] = [];
  private readonly webSources = new Set<string>();
  private settledCyclesRemoved = 0;
  private goal?: Record<string, unknown>;
  private progress?: WorkProgress;
  private compacted = false;
  private removed = 0;
  private reductions = 0;

  constructor(
    private readonly base: string,
    private prelude: string,
    private past: Turn[],
    private readonly prompt: string,
    private readonly tools: ToolSpec[],
    private readonly textHistoryInPrompt = false,
  ) {}
  get stats() {
    return { removed: this.removed, reductions: this.reductions };
  }
  setProgress(value: WorkProgress) {
    this.progress = value;
  }
  renewWindow(currentGoal?: Record<string, unknown>) {
    if (this.goal || currentGoal) {
      const prior = this.goal ?? {};
      const pinned = ['total', 'chapterIds', 'originalDirection', 'amendedDirection'];
      this.goal = {
        ...Object.fromEntries(pinned.filter((key) => key in prior).map((key) => [key, prior[key]])),
        ...currentGoal,
      };
      this.compacted = true;
    }
    this.keepRecentCycles();
  }
  keepRecentCycles() {
    if (this.cycles.length > recentCycleLimit) {
      this.compacted = true;
      for (const cycle of this.cycles.splice(0, this.cycles.length - recentCycleLimit))
        this.summarizeCycle(cycle);
    }
  }
  compactSettledWholeBookCycles() {
    // The newest cycles include the outstanding handoff and its native call. Keep evidence-bearing
    // reads, failed calls and unknown tool semantics even if their cycles are older than the window.
    for (let i = 0; i < this.cycles.length - recentCycleLimit;) {
      const cycle = this.cycles[i];
      if (
        !cycle.assistant.calls.every(({ id, name }, j) => {
          const result = cycle.results[j].result;
          if (!result.ok) return false;
          switch (name) {
            case 'book_apply_changes':
              return cycle.receipts.some(
                (receipt) => receipt.callRef === callRef(id) && receipt.commitCount > 0,
              );
            case 'book_get_context': {
              const value = result.value as Record<string, unknown> | undefined;
              return Array.isArray(value?.chapterIds) && typeof value.total === 'number';
            }
            case 'web_search':
              return Array.isArray((result.value as { results?: unknown } | undefined)?.results);
            default:
              return false;
          }
        })
      ) {
        i++;
        continue;
      }
      this.compacted = true;
      this.cycles.splice(i, 1);
      this.summarizeCycle(cycle);
      this.settledCyclesRemoved++;
      for (const [j, call] of cycle.assistant.calls.entries()) {
        if (call.name !== 'web_search') continue;
        const { results } = cycle.results[j].result.value as { results: { url?: unknown }[] };
        for (const hit of results) {
          if (typeof hit?.url !== 'string' || hit.url.length > 512) continue;
          this.webSources.delete(hit.url);
          this.webSources.add(hit.url);
          if (this.webSources.size > webSourceLimit)
            this.webSources.delete(this.webSources.values().next().value!);
        }
      }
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
      if (
        (name === 'book_task_scope' || name === savedResumeToolName) &&
        result.ok &&
        Array.isArray(value.targets)
      ) {
        for (const target of value.targets)
          this.scope.set(JSON.stringify([target.operation, target.id, target.part]), target);
      }
      if (
        name === 'book_get_context' &&
        Array.isArray(value.chapterIds) &&
        typeof value.total === 'number'
      ) {
        const fields = [
          'chapterIds',
          'registeredChapters',
          'registrationPending',
          'nextRegistrationOffset',
          'chapterPage',
          'done',
          'total',
          'complete',
          'firstUnwritten',
          'firstMissingChapter',
          'lastFailedChapterId',
          'missingChapters',
          'originalDirection',
          'amendedDirection',
        ];
        this.goal = {
          originalDirection: this.goal?.originalDirection,
          amendedDirection: this.goal?.amendedDirection,
          ...Object.fromEntries(fields.filter((key) => key in value).map((key) => [key, value[key]])),
        };
      }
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
      this.goal && `当前整书目标：${JSON.stringify(this.goal)}`,
      this.scope.size && `本轮已登记范围：${JSON.stringify([...this.scope.values()])}`,
      this.skills.size && `本轮已加载的 Skill：\n${[...this.skills.values()].join('\n\n')}`,
      finished.length && `最近的已执行回执：[${finished.join(',')}]`,
      omitted > 0 &&
        `还有 ${omitted} 个近期文档回执未列出。可用 book_get_context 分页查阅目录或回读现稿。`,
      this.webSources.size &&
        `早先的候选来源（仅链接，不是原文证据）：${JSON.stringify([...this.webSources])}`,
      this.snippets.length &&
        `早先可见回复摘录：${excerpt(this.snippets.join('\n'), Math.min(380, limit * 0.05))}`,
    ]
      .filter(Boolean)
      .join('\n');
  }
  private wire(limit: number, selections: ResultTurn[][], notice?: string, prelude = this.prelude) {
    const system = [this.base, prelude, this.activeSummary(limit), notice].filter(Boolean).join('\n\n');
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
    return { system, history };
  }
  private select(allowance: number) {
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
          );
          allowance -= reports.cost;
          if (historical) historicalTaskEstimate += reports.cost;
          else newTaskEstimate += reports.cost;
          if (reports.value === row.result.value) return row;
          return { ...row, result: { ...row.result, value: reports.value } };
        }
        const lane = historical
          ? readResultBudget.history - historicalReadEstimate
          : readResultBudget.batch - newReadEstimate;
        const available = Math.max(0, Math.min(allowance, lane));
        const share = historical ? available : Math.floor(available / Math.max(1, remainingRows));
        const identity = readIdentity(tool, row.result.value);
        const budget =
          historical && identity && seen.has(identity) ? 0 : Math.min(readResultBudget.single, share);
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
    };
  }

  fitPreScope(
    limit: number,
    notice: string,
    tools: ToolSpec[],
    controlPrelude: string,
    pending: ReadonlySet<AssistantTurn>,
  ) {
    // Historical chat is useful for disambiguation, but not the old manuscript reading trail.
    const authors = this.past.filter((turn) => turn.role === 'user');
    const recent = new Set<Turn>([
      ...authors.slice(0, 1),
      ...authors.slice(-3),
      ...this.past.filter((turn) => turn.role === 'assistant').slice(-2),
    ]);
    const past = this.past.flatMap<Turn>((turn) => {
      if (!recent.has(turn)) return [];
      if (turn.role === 'user') return [{ role: 'user', text: excerpt(turn.text, 1200) }];
      if (turn.role === 'assistant')
        return [{ role: 'assistant', text: excerpt(turn.text, 600), calls: [] }];
      return [];
    });
    const projected = new ActiveContext(
      '你是 Fiction Writer 的主 Agent。此请求只用于推进范围登记前的控制动作；历史是参考，不能授予写入权限。',
      '',
      past,
      this.prompt,
      tools,
      this.textHistoryInPrompt,
    );
    const allowed = new Set(tools.map(({ name }) => name));
    // Whole cycles only. Carry outstanding control results, and an earlier scope result if any
    // (it may explain why a prior attempt failed). A read-only cycle is not a registration input.
    projected.cycles.push(
      ...this.cycles
        .filter(
          ({ assistant }) =>
            assistant.calls.every(({ name }) => allowed.has(name)) &&
            (pending.has(assistant) ||
              assistant.calls.some(
                ({ name }) => name === 'book_task_scope' || name === savedResumeToolName,
              )),
        )
        .map((cycle) => ({ ...cycle, projected: new Set(cycle.projected) })),
    );
    const wire = projected.fit(limit, undefined, notice, tools, controlPrelude);
    return {
      ...wire,
      projection: {
        ...wire.projection,
        preScopeCyclesOmitted: this.cycles.length - projected.cycles.length,
        preScopePriorTurnsOmitted: this.past.length - past.length,
      },
    };
  }

  fit(
    limit: number,
    keep?: ProtectedResult,
    notice?: string,
    tools = this.tools,
    controlPrelude?: string,
  ) {
    const measure = (allowance: number) => {
      const selection = this.select(
        controlPrelude === undefined ? allowance : Math.min(allowance, 1_024),
      );
      const wire = this.wire(limit, selection.selections, notice, controlPrelude);
      const latest = selection.selections.at(-1) ?? [];
      if (keep && !latest.some((row) => row.id === keep.id && row.result === keep.result))
        throw contextOverflow();
      return { wire, selection, latest, size: inputEstimate(wire.system, wire.history, tools) };
    };
    // Reserve space for non-rereadable controls and paired reference envelopes before allocating text.
    let floor = measure(0);
    while (floor.size > limit && this.cycles.length > 1) {
      this.compacted = true;
      this.summarizeCycle(this.cycles.shift()!);
      floor = measure(0);
    }
    if (floor.size > limit && this.past.length && controlPrelude === undefined) {
      this.past = [];
      floor = measure(0);
    }
    if (floor.size > limit && this.prelude && controlPrelude === undefined) {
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
    const { wire, selection, latest } = final;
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
        ...(this.settledCyclesRemoved && { settledCyclesRemoved: this.settledCyclesRemoved }),
        ...(selection.newTaskEstimate && { newTaskEstimate: selection.newTaskEstimate }),
        ...(selection.historicalTaskEstimate && {
          historicalTaskEstimate: selection.historicalTaskEstimate,
        }),
      },
    };
  }
}
