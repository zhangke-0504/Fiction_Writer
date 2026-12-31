import { isDeepStrictEqual } from 'node:util';

// Only metadata explicitly passed by observers gets aliases. In particular, don't
// recursively rewrite UUID-looking text, JSON inside prompts, revisions or tool args.
export function identities() {
  const maps = new Map<string, Map<string, number>>();
  return (kind: string, id?: string) => {
    if (id === undefined) return;
    const map = maps.get(kind) ?? new Map<string, number>();
    maps.set(kind, map);
    if (!map.has(id)) map.set(id, map.size + 1);
    return `${kind}:${map.get(id)}`;
  };
}
export const layers = [
  'capability',
  'request',
  'execution',
  'replacement',
  'receipt',
  'result',
] as const;
export type Layer = (typeof layers)[number];
export type Trace = Record<Layer, unknown[]>;
export function trace(): Trace {
  return { capability: [], request: [], execution: [], replacement: [], receipt: [], result: [] };
}
export function differences(left: Trace, right: Trace) {
  return layers.flatMap((layer) => {
    const a = left[layer],
      b = right[layer];
    const first = a.findIndex((value, i) => i >= b.length || !isDeepStrictEqual(value, b[i]));
    return first < 0 && a.length === b.length
      ? []
      : [{ layer, index: first < 0 ? a.length : first, left: a.length, right: b.length }];
  });
}
export type Metrics = Record<string, number>;
export interface Trial {
  input: string;
  metrics: Metrics;
  trace: Trace;
}
export type Scenario = (root: string, check: boolean, size: number) => Promise<Trial>;
export const cases = [
  'smoke',
  'summary',
  'search',
  'recall',
  'snapshot',
  'choices',
  'chapters',
  'window',
  'assembly',
  'recovery',
] as const;
export type Case = (typeof cases)[number];
