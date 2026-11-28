import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLanguageRegistry, languageRegistry, languageResources } from '../src/i18n';
import { decodeInterfacePreferences } from '../src/interface-preferences';

test('a registered test language uses the same settings choices, messages and saved preference', () => {
  const registry = createLanguageRegistry(
    {
      ...languageResources,
      ja: {
        ...languageResources.en,
        name: '日本語',
        actions: { ...languageResources.en.actions, library: '本棚' },
      },
    },
    'zh-CN',
  );
  const option = registry.choices.find(({ name }) => name === '日本語');
  assert.ok(option);
  const saved = JSON.stringify({ theme: 'dark', language: option.code });
  const restored = decodeInterfacePreferences(saved, registry.resolve);
  assert.deepEqual(restored, { theme: 'dark', language: 'ja' });
  assert.equal(registry.get(restored.language).actions.library, '本棚');
  assert.deepEqual(
    languageRegistry.choices.map(({ code }) => code),
    ['zh-CN', 'en'],
  );
});

test('missing, unknown and malformed language preferences default to English', () => {
  const read = (saved: string | null) => decodeInterfacePreferences(saved, languageRegistry.resolve);
  assert.deepEqual(read(null), { theme: 'light', language: 'en' });
  assert.deepEqual(read('invalid'), { theme: 'light', language: 'en' });
  assert.deepEqual(read('{"theme":"dark"}'), { theme: 'dark', language: 'en' });
  assert.deepEqual(read('{"theme":"dark","language":"__proto__"}'), {
    theme: 'dark',
    language: 'en',
  });
  assert.deepEqual(read('{"theme":"dark","language":"zh-CN"}'), { theme: 'dark', language: 'zh-CN' });
  assert.deepEqual(read('{"theme":"dark","language":"en"}'), { theme: 'dark', language: 'en' });
});
