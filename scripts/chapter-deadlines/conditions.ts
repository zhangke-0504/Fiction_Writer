import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { digest } from '../../electron/documents.js';
import { genaiUrl } from '../../electron/agent/genai.js';
import { ProfileStore } from '../../electron/agent/profiles.js';
import { profileFileName } from '../../electron/agent/profile-records.js';
import type { StreamDeadlines } from '../../electron/agent/provider.js';
import { WritingGuideStore } from '../../electron/writing-guide-store.js';
import { resolveModelRoute } from '../../shared/model-routes.js';
import { mapHarnessThinking } from '../../shared/thinking-capabilities.js';
import { proseGuideIds } from '../../shared/writing-guides.js';
import { expectedPolicy, type Unit } from './plan.js';
import type { Evidence, Target } from './unit.js';

export async function savedTarget(state: string, unlock: (cipher: string) => Promise<string>) {
  // Resolve just the selected encrypted row. Never activate it, copy the catalog or probe a gateway.
  const file = join(state, profileFileName);
  const before = digest(await readFile(file));
  const store = new ProfileStore(state, unlock);
  await store.init();
  const entries = store.snapshot().profiles.filter((p) => p.name === 'gemini_for_test');
  const entry = entries[0];
  if (
    entries.length !== 1 ||
    entry.protocol !== 'genai' ||
    entry.models.length !== 1 ||
    !entry.models[0].thinking.options.includes('xhigh')
  )
    throw new Error('Unavailable trial model');
  const { profile, key } = await store.resolveFirstModel(entry.id);
  if (!key) throw new Error('Unavailable trial credential');
  const unchanged = async () => before === digest(await readFile(file));
  if (!(await unchanged())) throw new Error('Catalog changed');
  return { profile, key, unchanged };
}

// This process runs TS sources through tsx. Identity excludes user data, endpoints and credentials.
export async function buildId() {
  const files = ['package-lock.json'];
  for (const dir of ['electron', 'shared', 'scripts/chapter-deadlines', 'skills/write-chapter']) {
    for (const name of await readdir(dir, { recursive: true })) {
      if (/\.(?:ts|mjs|md)$/.test(name)) files.push(join(dir, name));
    }
  }
  return digest(
    JSON.stringify(
      await Promise.all(files.sort().map(async (file) => [file, digest(await readFile(file))])),
    ),
  );
}

export type Send = (url: string, init: RequestInit) => Promise<Response>;
export type Attempt = { spanId: string; policy?: Readonly<StreamDeadlines>; usage?: number };
export type Sample = { unit: Unit; attempts: Attempt[]; evidence?: Evidence; matched: boolean };

export async function conditions({ profile }: Target) {
  const mapping = mapHarnessThinking(profile, 'xhigh');
  if (profile.protocol !== 'genai' || mapping?.option !== 'xhigh')
    throw new Error('Unsupported trial profile');
  const address = genaiUrl(resolveModelRoute(profile).baseUrl, profile.model);
  const { items } = await new WritingGuideStore(resolve('skills')).readGuides(proseGuideIds);
  const guides = items.map((item) => {
    if (!('text' in item) || item.source !== 'default' || !item.text.trim())
      throw new Error('Missing default guide');
    const text = item.text.trim();
    return { id: item.id, text, fingerprint: digest(text).slice(0, 16) };
  });
  if (guides.length !== 5) throw new Error('Incomplete guide set');
  const inputs = new Map<number, string>();
  const estimates = new Map<number, number>();
  return {
    wire(
      unit: Unit,
      first: boolean,
      url: string,
      init: RequestInit,
      policy?: Readonly<StreamDeadlines>,
    ) {
      if (
        url !== address ||
        init.method !== 'POST' ||
        init.redirect !== 'manual' ||
        typeof init.body !== 'string'
      )
        return false;
      const data = JSON.parse(init.body);
      const { maxOutputTokens, ...thinking } = data.generationConfig;
      if (!isDeepStrictEqual(thinking, mapping.fields)) return false;
      if (!policy)
        return !first && data.tools?.[0]?.functionDeclarations?.[0]?.name === 'submit_chapter_beats';
      if (!isDeepStrictEqual(policy, expectedPolicy(unit.phase, unit.arm))) return false;
      if (!first) return true;
      const system = data.systemInstruction?.parts?.[0]?.text;
      if (
        maxOutputTokens !== 8320 ||
        data.tools ||
        typeof system !== 'string' ||
        !guides.every((g) => system.split(g.text).length === 2)
      )
        return false;
      const hash = digest(init.body);
      if (!inputs.has(unit.topic)) inputs.set(unit.topic, hash);
      return inputs.get(unit.topic) === hash;
    },
    verify({ unit, evidence, attempts }: Sample) {
      if (!evidence || !attempts.length) return false;
      const events = evidence.events.filter((e) => e.fields.runId === evidence.runId);
      const start = events.find(
        (e) => e.event === 'chapter.generation.started' && e.fields.action === 'draft',
      )?.fields;
      const sent = events.filter((e) => e.event === 'model.budget_dispatched');
      if (
        !start?.callId ||
        start.spanId !== attempts[0].spanId ||
        sent.length !== attempts.length ||
        !sent.every(
          ({ fields: f }, i) =>
            f.spanId === attempts[i].spanId &&
            f.callId === start.callId &&
            f.dispatchedThinkingOption === 'xhigh' &&
            f.lane === (attempts[i].policy ? 'draft' : 'readback'),
        )
      )
        return false;
      const original = sent[0].fields;
      const input = original.estimatedInput;
      if (
        original.purpose !== 'chapter-writing' ||
        original.maxTokens !== 8320 ||
        original.totalTimeoutMs !== 300_000 ||
        typeof input !== 'number'
      )
        return false;
      if (!estimates.has(unit.topic)) estimates.set(unit.topic, input);
      const refs = events.filter(
        (e) =>
          e.event === 'writing.guide' &&
          e.fields.callId === start.callId &&
          e.fields.spanId === original.spanId,
      );
      return (
        input === estimates.get(unit.topic) &&
        refs.length === guides.length &&
        guides.every((g) =>
          refs.some(
            ({ fields: f }) =>
              f.guide === g.id &&
              f.source === 'default' &&
              f.status === 'dispatched' &&
              f.fingerprint === g.fingerprint,
          ),
        )
      );
    },
  };
}
