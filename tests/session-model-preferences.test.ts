import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelCatalogConnection, ModelEntry, ModelReference } from '../shared/contracts';
import { legacyModelReference } from '../shared/model-reference';
import {
  confirmBookModel,
  forgetBookModelPreferences,
  readModelPreferences,
  rememberBookModelChoice,
  resolveBookModelChoice,
} from '../src/session-model-preferences';

const values = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  },
});

const key = (bookId: string) => `fiction-writer.session-model.${bookId}`;
const choice = (modelEntryId: string, profileId = 'first'): ModelReference => ({
  profileId,
  modelEntryId,
});
const baseLimits = {
  contextWindow: 64_000,
  maxOutputTokens: 8_192,
  source: 'generic-fallback',
} as const;
function row(
  id: string,
  options: ModelEntry['thinking']['options'] = ['low', 'high', 'max'],
): ModelEntry {
  const thinking = { options, defaultOption: options[0], mode: 'effort', source: 'manual' } as const;
  return {
    id,
    model: 'same-request-name',
    baseLimits,
    capabilities: baseLimits,
    thinking,
    availableThinking: thinking,
  };
}
const connection = (id: string, ...models: ModelEntry[]): ModelCatalogConnection => ({
  id,
  name: id,
  baseUrl: 'http://127.0.0.1:9/v1',
  protocol: 'chat',
  models,
});

test('legacy preferences prefer the last confirmed model over old session picks or recent drafts', () => {
  const old = choice('chosen');
  values.set(
    key('legacy'),
    JSON.stringify({
      lastSession: { sessionId: 'closed', model: old },
      sessions: { another: { first: { model: choice('other'), confirmed: true } } },
      recent: { first: choice('draft') },
    }),
  );
  const saved = readModelPreferences('legacy');
  assert.deepEqual(saved, { choice: { model: old }, confirmedModel: old });
  assert.equal(
    resolveBookModelChoice(saved.choice, connection('first', row('chosen')))?.thinkingOption,
    'low',
  );
});

test('a legacy recent model without confirmation is available to the composer only', () => {
  values.set(key('legacy-recent'), JSON.stringify({ recent: 'old-id' }));
  assert.deepEqual(readModelPreferences('legacy-recent').choice?.model, legacyModelReference('old-id'));
  assert.equal(readModelPreferences('legacy-recent').confirmedModel, undefined);
});

test('the last pair wins for a book and round-trips without a session or cross-book state', () => {
  const ref = choice('chosen');
  rememberBookModelChoice('book', { model: choice('previous'), thinkingOption: 'high' });
  rememberBookModelChoice('book', { model: ref, thinkingOption: 'max' });
  confirmBookModel('book', ref);
  values.set(key('reloaded'), values.get(key('book'))!);
  assert.deepEqual(readModelPreferences('reloaded'), {
    choice: { model: ref, thinkingOption: 'max' },
    confirmedModel: ref,
  });
  assert.equal(readModelPreferences('other').choice, undefined);
  forgetBookModelPreferences('book');
  assert.equal(values.has(key('book')), false);
  assert.equal(readModelPreferences('book').choice, undefined);
});

test('an exact model with a stale or malformed effort uses its current default', () => {
  const active = connection('first', row('fallback'), row('chosen', ['low', 'high']));
  const ref = choice('chosen');
  values.set(
    key('malformed'),
    JSON.stringify({ choice: { model: ref, thinkingOption: 'unrecognized' } }),
  );
  const stale = resolveBookModelChoice({ model: ref, thinkingOption: 'max' }, active);
  assert.deepEqual(stale?.model, ref);
  assert.equal(stale?.thinkingOption, 'low');
  assert.equal(
    resolveBookModelChoice(readModelPreferences('malformed').choice, active)?.thinkingOption,
    'low',
  );
});

test('a different profile or removed model uses the first row and default without writing back', () => {
  const preference = { model: choice('chosen'), thinkingOption: 'max' } as const;
  rememberBookModelChoice('switch', preference);
  const active = connection('second', row('fallback', ['medium', 'high']), row('chosen'));
  const other = resolveBookModelChoice(readModelPreferences('switch').choice, active);
  assert.deepEqual(other?.model, choice('fallback', 'second'));
  assert.equal(other?.thinkingOption, 'medium');
  const removed = resolveBookModelChoice(preference, connection('first', row('fallback')));
  assert.deepEqual(removed?.model, choice('fallback'));
  assert.equal(removed?.thinkingOption, 'low');
  assert.equal(resolveBookModelChoice(preference, connection('first')), undefined);
  assert.deepEqual(readModelPreferences('switch').choice, preference);
  assert.equal(
    resolveBookModelChoice(preference, connection('first', row('chosen')))?.thinkingOption,
    'max',
  );
});

test('a new draft choice does not change the model confirmed for background use', () => {
  const used = choice('used');
  assert.equal(confirmBookModel('draft', used), true);
  const draft = { model: choice('draft'), thinkingOption: 'high' } as const;
  rememberBookModelChoice('draft', draft);
  assert.equal(confirmBookModel('draft', used), false);
  assert.deepEqual(readModelPreferences('draft'), { confirmedModel: used, choice: draft });
});
