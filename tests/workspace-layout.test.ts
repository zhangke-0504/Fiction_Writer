import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextScale, readWorkspacePreferences, saveWorkspacePreferences } from '../src/workspace-layout';

test('manuscript zoom shares one bounded five-point scale', () => {
  assert.equal(nextScale(100, 'increase'), 105);
  assert.equal(nextScale(100, 'decrease'), 95);
  assert.equal(nextScale(80, 'decrease'), 80);
  assert.equal(nextScale(200, 'increase'), 200);
  assert.equal(nextScale(200, 'reset'), 100);
  assert.equal(nextScale(100, 132), 130);
});

test('old and invalid scale preferences do not reset mode or panel widths', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  let stored: string | null = null;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => stored,
      setItem: (_key: string, value: string) => {
        stored = value;
      },
    },
  });
  assert.equal(readWorkspacePreferences().scale, 100);
  const layout = { mode: 'preview', nav: 180, ai: 340 } as const;
  for (const scale of [undefined, '115', 75, 122, 205, null]) {
    stored = JSON.stringify({ ...layout, scale });
    assert.deepEqual(readWorkspacePreferences(), { ...layout, scale: 100 });
  }
  saveWorkspacePreferences({ ...layout, scale: 135 });
  assert.deepEqual(readWorkspacePreferences(), { ...layout, scale: 135 });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('disabled');
    },
  });
  const preferences = readWorkspacePreferences();
  assert.equal(preferences.scale, 100);
  const adjusted = { ...preferences, scale: nextScale(preferences.scale, 'increase') };
  saveWorkspacePreferences(adjusted);
  assert.equal(adjusted.scale, 105);
});
