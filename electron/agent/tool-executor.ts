import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { ToolResult } from '../../shared/contracts.js';
import { classified, elapsed } from '../diagnostics/trace.js';
import { DocumentBusyError } from '../document-occupancy.js';
import type { ActiveContext } from './active-context.js';
import { ToolFailure, type LocalTool, type ReadToolContext } from './local-tool.js';
import type { RunContext } from './runs.js';
import type { RoundLifecycle } from './round-lifecycle.js';
import { ToolExecutionFacts } from './tool-execution.js';
import {
  callRef,
  humanizeToolName,
  readUnchangedHumanization,
  receiptReason,
  type ToolReceipt,
} from './tool-receipts.js';

export function safeText(thing: unknown) {
  return (thing instanceof Error ? thing.message : String(thing)).slice(0, 2000);
}
function commandOutcome(value: unknown) {
  const result = value as { code: number | null; timeout: boolean; truncated: boolean };
  return {
    outcome: result.timeout
      ? ('timeout' as const)
      : result.code === 0
        ? ('ok' as const)
        : ('failed' as const),
    reason: result.timeout ? 'command_timeout' : result.code === 0 ? undefined : 'command_failed',
    exitCode: result.code ?? undefined,
    timedOut: result.timeout,
    truncated: result.truncated,
    termination: result.timeout ? 'confirmed' : 'none',
  };
}

interface Execution {
  runId: string;
  parent?: Pick<RunContext, 'recordTool' | 'progress'>;
  context: Pick<ActiveContext, 'setProgress' | 'observeBookRead' | 'observeBookCommit'>;
  rounds: Pick<RoundLifecycle, 'active' | 'number' | 'savedUnit'>;
  readGuides: boolean;
}

export function toolExecutor<Context extends ReadToolContext>(
  ctx: Context,
  registry: LocalTool<Context>[],
  { runId, parent, context, rounds, readGuides }: Execution,
) {
  let receiptFailure = false;
  const wrapped: AgentTool[] = registry.map((tool) => ({
    name: tool.name,
    label: tool.name,
    description: tool.description,
    parameters: tool.schema,
    replay: 'never',
    async execute(id, params) {
      ctx.signal.throwIfAborted();
      const round = rounds.active;
      const call = round?.candidates.get(id);
      const started = performance.now();
      const receipt: ToolReceipt = {
        runId,
        round: round?.number ?? rounds.number,
        callRef: callRef(id),
        tool: tool.name,
        outcome: 'ok',
        commits: [],
        commitCount: 0,
      };
      const report = call?.context ?? ctx.diagnostic;
      if (call) {
        call.executed = true;
        call.report('tool.started');
      }
      try {
        const args = params as Record<string, unknown>;
        const execution = parent ? new ToolExecutionFacts() : undefined;
        let value: unknown;
        try {
          value = await tool.execute(args, {
            ...ctx,
            ...(parent && {
              execution,
              callId: call?.callId,
              onToolResultDispatch(
                ...[observe, options]: Parameters<NonNullable<RunContext['onToolResultDispatch']>>
              ) {
                if (!call) return;
                if (options?.diagnosticOnly) call.traceDispatch = observe;
                else call.observeDispatch = observe;
              },
              progress(value: Parameters<RunContext['progress']>[0]) {
                context.setProgress(value);
                parent.progress(value);
              },
            }),
            diagnostic: report,
          });
        } finally {
          if (execution) {
            execution.collect(receipt, (commit) => context.observeBookCommit(commit));
            for (const unitId of execution.savedUnits) rounds.savedUnit(unitId);
          }
        }
        if (call && readGuides && tool.selectsOutlineTemplate)
          call.selectsOutlineTemplate = tool.selectsOutlineTemplate.bind(tool, args);
        context.observeBookRead(tool.name, value, id);
        if (tool.name === 'run_command') {
          const command = commandOutcome(value);
          receipt.outcome = command.outcome;
          receipt.reason = command.reason;
          receipt.exitCode = command.exitCode;
        }
        if (tool.name === 'book_memory_remember' || tool.name === 'book_memory_forget')
          receipt.conventionId = (value as { id?: string } | undefined)?.id;
        if (
          tool.name === humanizeToolName &&
          (value as { status?: unknown } | undefined)?.status === 'unchanged'
        )
          receipt.unchangedHumanization = readUnchangedHumanization(value);
        const payload = JSON.stringify({ ok: true, value } satisfies ToolResult);
        const oversized = payload.length > 120_000;
        if (oversized) receipt.resultOmitted = true;
        call?.report('tool.finished', {
          transportOk: !oversized,
          elapsedMs: elapsed(started),
          ...(oversized
            ? { outcome: 'failed', reason: 'result_limit', truncated: true }
            : tool.name === 'run_command'
              ? commandOutcome(value)
              : { outcome: 'ok' }),
        });
        return {
          content: [
            {
              type: 'text',
              text: oversized
                ? JSON.stringify({ ok: false, error: '工具结果超出上下文范围，请缩小查询' })
                : payload,
            },
          ],
          details: undefined,
          isError: oversized,
        };
      } catch (e) {
        const reason = classified(e, ctx.signal);
        receipt.outcome = receipt.commitCount
          ? 'partial'
          : reason === 'cancelled'
            ? 'cancelled'
            : reason === 'timeout'
              ? 'timeout'
              : 'failed';
        receipt.reason = receiptReason(reason);
        call?.report('tool.finished', {
          reason: reason === 'unknown' ? 'tool_failed' : reason,
          outcome: receipt.commitCount ? 'partial' : reason === 'cancelled' ? 'cancelled' : 'failed',
          elapsedMs: elapsed(started),
          transportOk: false,
          termination: reason === 'termination_uncertain' ? 'uncertain' : undefined,
        });
        const result: ToolResult = { ok: false, error: safeText(e), reason };
        const payload = JSON.stringify({
          ...result,
          ...(e instanceof ToolFailure && { value: e.value }),
          ...(e instanceof DocumentBusyError && { value: { documentBusy: e.busy } }),
        });
        return {
          content: [
            { type: 'text', text: payload.length <= 120_000 ? payload : JSON.stringify(result) },
          ],
          details: undefined,
          isError: true,
        };
      } finally {
        round?.receipts.push(receipt);
        try {
          await parent?.recordTool?.(receipt);
        } catch {
          // The original action may have committed; do not let the loop retry it.
          receiptFailure = true;
        }
      }
    },
  }));
  return {
    tools: wrapped,
    get receiptFailure() {
      return receiptFailure;
    },
  };
}
