import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const stylesheets = readdirSync(src)
  .filter((name) => name.endsWith('.css'))
  .map((name) => [name, readFileSync(src + name, 'utf8')] as const);
// Component modules carry editor themes and inline style strings, so they may name roles too.
const modules = readdirSync(src)
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => [name, readFileSync(src + name, 'utf8')] as const);
const tokens = readFileSync(src + 'tokens.css', 'utf8');

test('interface styles use the six-step type scale', () => {
  const allowed = new Set(['12', '13', '14', '16', '20', '28']);
  for (const [name, text] of stylesheets) {
    for (const [, size] of text.matchAll(/font-size:\s*([\d.]+)px/g)) {
      // The source editor keeps its own reading size next to the six interface sizes.
      assert.ok(allowed.has(size) || size === '15', `${name}: font-size ${size}px is off the scale`);
    }
  }
  assert.match(tokens, /--text-xs: 12px;/);
  assert.match(tokens, /--text-sm: 13px;/);
  assert.match(tokens, /--text-md: 14px;/);
  assert.match(tokens, /--text-lg: 16px;/);
  assert.match(tokens, /--text-xl: 20px;/);
  assert.match(tokens, /--text-2xl: 28px;/);
});

test('every custom property a stylesheet or component uses is defined', () => {
  const defined = new Set<string>();
  for (const [, text] of stylesheets)
    for (const [, name] of text.matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(name);
  for (const [name, text] of [...stylesheets, ...modules])
    for (const [, property] of text.matchAll(/var\((--[a-z0-9-]+)/g))
      assert.ok(defined.has(property), `${name}: ${property} is not defined`);
  // Roles retired by the two-material palette must not come back.
  for (const retired of ['--teal', '--teal-fill', '--teal-ink', '--panel', '--harness-bg', '--code-bg'])
    assert.ok(!defined.has(retired), `${retired} should be removed`);
});

test('corners stay flat and captions are not tracked out', () => {
  for (const [name, text] of stylesheets) {
    for (const [, radius] of text.matchAll(/border-radius:\s*(\d+(?:\.\d+)?)px/g))
      assert.ok(Number(radius) <= 6, `${name}: border-radius ${radius}px exceeds the overlay limit`);
    for (const [, spacing] of text.matchAll(/letter-spacing:\s*(-?[\d.]+)em/g))
      assert.ok(Math.abs(Number(spacing)) <= 0.05, `${name}: letter-spacing ${spacing}em`);
  }
});
