import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  themeOf,
  windowMaterials,
  windowMayShow,
  windowShowFallbackMs,
} from '../electron/window-theme.js';
import type { InterfaceTheme } from '../shared/rpc.js';

const tokens = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const split = tokens.indexOf(":root[data-theme='dark']");
const blocks: Record<InterfaceTheme, string> = {
  light: tokens.slice(0, split),
  dark: tokens.slice(split),
};
const token = (block: string, name: string) => {
  const match = new RegExp(`${name}:\\s*(#[0-9a-f]{6})\\b`).exec(block);
  assert.ok(match, `${name} should be a six-digit color in the theme tokens`);
  return match[1];
};

test('window materials mirror the renderer tokens of each theme', () => {
  const topbar = /\.topbar \{[^}]*?height:\s*(\d+)px/s.exec(styles);
  assert.ok(topbar, 'the top bar should have a pixel height');
  for (const theme of ['light', 'dark'] as const) {
    const material = windowMaterials[theme];
    assert.equal(material.backgroundColor, token(blocks[theme], '--paper'), `${theme} background`);
    assert.equal(material.overlay.color, token(blocks[theme], '--paper'), `${theme} overlay color`);
    assert.equal(
      material.overlay.symbolColor,
      token(blocks[theme], '--muted'),
      `${theme} overlay symbols`,
    );
    assert.equal(material.overlay.height, Number(topbar[1]), `${theme} overlay height`);
  }
});

test('only the two interface themes are accepted as a reported theme', () => {
  assert.equal(themeOf('light'), 'light');
  assert.equal(themeOf('dark'), 'dark');
  for (const value of [undefined, null, '', 'system', 'DARK', {}, 1])
    assert.equal(themeOf(value), undefined);
});

test('the window waits for its first frame and the theme unless the interface never reports', () => {
  const decide = (firstFrame: boolean, themeReported: boolean, fallbackElapsed: boolean) =>
    windowMayShow({ firstFrame, themeReported, fallbackElapsed });
  assert.equal(decide(false, false, false), false);
  assert.equal(decide(true, false, false), false, 'first frame alone is not enough');
  assert.equal(decide(false, true, false), false, 'the theme alone is not enough');
  assert.equal(decide(true, true, false), true);
  assert.equal(decide(true, false, true), true, 'the fallback shows the window after three seconds');
  assert.equal(decide(false, false, true), true, 'even a renderer that never loads gets a window');
  assert.equal(decide(true, true, true), true);
  assert.equal(windowShowFallbackMs, 3000);
});
