import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Only called with freshly compiled disposable outputs. Fail closed on anchor drift.
export function insertOnce(source: string, anchor: string, addition: string) {
  const parts = source.split(anchor);
  if (parts.length !== 2) throw Error('probe');
  return parts.join(anchor + addition);
}
// Instrument the whole synchronous body, including exceptional returns. The build
// emits the closing brace at the declaration's indentation; reject ambiguous sites.
function timed(text: string, head: string, group: string) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith(head));
  if (
    start < 0 ||
    lines.filter((line) => line.startsWith(head)).length !== 1 ||
    !lines[start].trimEnd().endsWith('{')
  )
    throw Error('probe');
  const closing = head.startsWith(' ') ? '    }' : '}';
  const end = lines.findIndex((line, i) => i > start && line.trimEnd() === closing);
  if (end < 0) throw Error('probe');
  lines[start] += "const __close=globalThis.__fwCost.start('" + group + "');try{";
  lines[end] = '}finally{__close()}' + lines[end];
  return lines.join('\n');
}
export function instrument(build: string, memory: boolean) {
  const path = (name: string) => join(build, 'electron', 'agent', `${name}.js`);
  const read = (name: string) => readFileSync(path(name), 'utf8');
  if (memory) {
    writeFileSync(
      path('book-memory'),
      insertOnce(
        read('book-memory'),
        'candidates.sort((a, b) => b.score - a.score);',
        "batches.probe?.add('batch.memory.scored',candidates.length);",
      ),
    );
    return;
  }
  // Intercept individual stringify call sites, not the process-wide function. Each
  // result is passed through once, without retaining it or counting nested timings.
  for (const [module, group] of Object.entries({
    'context-budget': 'budget',
    'active-context': 'budget',
    'writing-request': 'writing',
    'active-book-evidence': 'evidence',
    'task-context': 'task',
    'task-result': 'task',
  })) {
    let text = read(module);
    if (!text.includes('JSON.stringify(')) throw Error('probe');
    text = text.replaceAll('JSON.stringify(', `globalThis.__fwCost.encode('${group}',`);
    if (module === 'active-context') text = timed(text, '    fit(limit,', 'fit');
    if (module === 'writing-request')
      text = timed(text, 'export function buildWritingRequest(', 'writing');
    if (module === 'task-context') text = timed(text, 'export function fitTaskUpdates(', 'task');
    if (module === 'active-context')
      text = insertOnce(
        text,
        'const measure = (allowance) => {',
        "globalThis.__fwCost.count('measure');",
      );
    if (module === 'writing-request')
      text = insertOnce(
        text,
        'const candidate = historyFor(included);',
        "globalThis.__fwCost.count('trials');",
      );
    if (module === 'active-book-evidence') {
      text = insertOnce(text, 'while (low <= high) {', "globalThis.__fwCost.count('evidence.clips');");
      text = insertOnce(
        text,
        'const after = part(previous, merged.range[1], end).text;',
        "globalThis.__fwCost.count('evidence.merges');",
      );
    }
    writeFileSync(path(module), text);
  }
}
