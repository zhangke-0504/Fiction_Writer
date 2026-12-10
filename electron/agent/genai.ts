import type { ModelRequest } from './model.js';
import { requestModelId } from '../../shared/model-providers.js';

type JsonObject = Record<string, unknown>;
type GenaiContent = { role: 'user' | 'model'; parts: JsonObject[] };
export type GenaiContinuation = { kind: 'genai'; parts: JsonObject[] };

export function genaiObject(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : undefined;
}

export function genaiCandidate(value: JsonObject) {
  if (!Array.isArray(value.candidates)) return;
  return value.candidates
    .map(genaiObject)
    .find((candidate) => candidate && (candidate.index ?? 0) === 0);
}

export function genaiParts(candidate: JsonObject | undefined): unknown[] {
  const content = genaiObject(candidate?.content);
  return Array.isArray(content?.parts) ? content.parts : [];
}

export function genaiUrl(base: string, model: string) {
  const id = encodeURIComponent(requestModelId(model, 'genai'));
  return `${base}/models/${id}:streamGenerateContent?alt=sse`;
}

export function genaiBody(
  { system, history, tools }: ModelRequest,
  maxTokens: number,
  generationSettings: JsonObject,
) {
  const contents: GenaiContent[] = [];
  for (let i = 0; i < history.length; i++) {
    const turn = history[i];
    if (turn.role === 'user') contents.push({ role: 'user', parts: [{ text: turn.text }] });
    if (turn.role !== 'assistant') continue;

    const native = turn.native as GenaiContinuation | undefined;
    const parts = native?.kind === 'genai' ? native.parts : turn.text ? [{ text: turn.text }] : [];
    if (parts.length) contents.push({ role: 'model', parts });

    // The Harness uses its own call IDs. The provider correlates function responses with
    // its optional wire IDs, or by the original order of the function calls.
    const wireCalls = parts.flatMap((part) => {
      const call = genaiObject(part.functionCall);
      return call ? [call] : [];
    });
    const toolResults = new Map<string, JsonObject>();
    while (history[i + 1]?.role === 'tool') {
      const next = history[++i];
      if (next.role === 'tool') toolResults.set(next.id, { ...next.result });
    }
    const results = turn.calls.flatMap(({ id, name }, index) => {
      const response = toolResults.get(id);
      const wire = wireCalls[index];
      if (!response || !wire) return [];
      return [
        { functionResponse: { name, response, ...(typeof wire.id === 'string' && { id: wire.id }) } },
      ];
    });
    if (results.length) contents.push({ role: 'user', parts: results });
  }
  return {
    ...(system && { systemInstruction: { parts: [{ text: system }] } }),
    contents,
    generationConfig: { ...generationSettings, maxOutputTokens: maxTokens },
    ...(tools.length && {
      tools: [
        {
          functionDeclarations: tools.map(({ name, description, schema }) => ({
            name,
            description,
            parametersJsonSchema: schema,
          })),
        },
      ],
    }),
  };
}
