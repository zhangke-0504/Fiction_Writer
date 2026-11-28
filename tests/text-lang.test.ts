import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textLang } from '../src/script-language';

test('rendered text is labeled by whether it contains Chinese characters', () => {
  assert.equal(textLang('雨夜的尸体'), 'zh-CN');
  assert.equal(textLang('Bruce Wayne 布鲁斯'), 'zh-CN');
  assert.equal(textLang('标点：“引号”——省略号……'), 'zh-CN');
  assert.equal(textLang('Chapter 1 — “Night”'), 'en');
  assert.equal(textLang('😀 …'), 'en');
  assert.equal(textLang(''), 'en');
});
