import assert from 'node:assert/strict';
import { ActiveContext } from '../../electron/agent/active-context.js';
import { ActiveBookEvidence } from '../../electron/agent/active-book-evidence.js';
import { inputEstimate } from '../../electron/agent/context-budget.js';
import { ScriptedProvider } from '../../electron/agent/scripted.js';
import { fitTaskUpdates } from '../../electron/agent/task-context.js';
import {
  buildWritingRequest,
  WritingContextFailure,
  type WritingBlock,
} from '../../electron/agent/writing-request.js';
import { hash, chapter } from './fixtures.js';
import { trace, type Scenario } from './observations.js';

const text = '潮汐🌊\n"船\\闸"\t| 甲 | 乙 |';
const scope = { kind: 'subject', action: 'fill' } as const;
const intent = { author: '据此补写人物说明。' };
const required: WritingBlock = { group: 'book', required: true, value: text };
export function boundary() {
  const provider = new ScriptedProvider([]);
  const build = (limit: number, block: WritingBlock) =>
    buildWritingRequest(
      { ...provider, turn: provider.turn.bind(provider), inputTokenBudget: limit },
      scope,
      intent,
      [required, block],
    );
  const block: WritingBlock = { group: 'subject', value: text };
  const { system, history, tools } = build(50_000, block).request;
  const limit = inputEstimate(system, history, tools);
  const exact = build(limit, block);
  const small = build(limit - 1, block);
  assert.deepEqual(exact.included, [required, block]);
  assert.deepEqual(small.omitted, [block]);
  assert.throws(() => build(limit - 1, { ...block, required: true }), WritingContextFailure);
  return [exact.request, small.request];
}

// One CPU interval per synchronous group. No I/O, provider call, cloning or assertions inside it.
function clock<T>(work: () => T) {
  const before = process.cpuUsage(),
    start = performance.now();
  const value = work();
  const ms = performance.now() - start,
    cpu = process.cpuUsage(before);
  return { value, ms, cpuMs: (cpu.user + cpu.system) / 1000 };
}
export const assembly: Scenario = async (_root, check) => {
  const log = trace(),
    provider = new ScriptedProvider([]);
  const blocks: WritingBlock[] = [
    required,
    ...Array.from({ length: 60 }, (_, i) => ({
      group: 'subject' as const,
      value: { index: i, text: text.repeat(25) },
    })),
  ];
  const tasks = Array.from({ length: 8 }, (_, i) => ({
    taskId: 'task-' + i,
    status: 'completed' as const,
    report: { summary: text.repeat(18), references: [], unresolved: [] },
  }));
  const source = '银簪和潮汐。'.repeat(240);
  const input = hash(JSON.stringify([blocks, tasks, source]));
  const context = new ActiveContext('system', '', [], intent.author, [], false, true);
  const pages = [0, 480].map((start) => ({
    document: {
      ...chapter(1),
      revision: hash(source),
      bodyLength: source.length,
      body: source.slice(start, start + 720),
    },
    range: [start, start + 720],
    nextOffset: start + 720,
    pageState: 'partial',
  }));
  const fit = clock(() => context.fit(16_000));
  const assembled = clock(() => {
    const evidence = new ActiveBookEvidence();
    for (const page of pages) {
      evidence.observeRead('book_get_context', page);
      evidence.recordDispatch([{ tool: 'book_get_context', result: { ok: true, value: page } }]);
    }
    const fragments = evidence.project([], 480);
    const request = buildWritingRequest(provider, scope, intent, blocks);
    const handoff = fitTaskUpdates(
      { ...fit.value, tools: [] },
      fit.value.promptIndex,
      16_000,
      tasks,
      [],
      0,
    );
    return { fragments, request, handoff };
  });
  const { fragments, request, handoff } = assembled.value;
  assert.ok(fragments.sourceCount > 0 && fragments.text.includes('rereadRange'));
  assert.ok(handoff.updates.length > 0);
  log.result.push(request.request, fragments, handoff);
  if (check) log.request.push(fit.value, request.request, fragments, handoff, ...boundary());
  return {
    input,
    trace: log,
    metrics: {
      fit: 1,
      fitMs: fit.ms,
      fitCpuMs: fit.cpuMs,
      assemblyMs: assembled.ms,
      assemblyCpuMs: assembled.cpuMs,
      peakRss: process.resourceUsage().maxRSS * 1024,
      retained: request.included.length,
    },
  };
};
