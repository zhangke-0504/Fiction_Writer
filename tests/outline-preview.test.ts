import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outlinePreviewText } from '../src/outline-preview';

test('outline preview removes only the chapter prefix of marked bullet items', () => {
  const source = [
    '- <!-- chapter:ch-221 --> 221 **Synopsis**',
    '- <!-- chapter:ch-222 --> 222 with `Markdown`',
    '  continuation',
    '  + <!-- chapter:ch-223 --> 223 nested item',
    '',
    '> * <!-- chapter:ch-224 --> 224 quoted item',
  ];
  const expected = [
    '- 221 **Synopsis**',
    '- 222 with `Markdown`',
    '  continuation',
    '  + 223 nested item',
    '',
    '> * 224 quoted item',
  ];
  for (const newline of ['\n', '\r\n', '\r']) {
    assert.equal(outlinePreviewText(source.join(newline)), expected.join(newline));
  }
});

test('outline preview keeps standalone markers, code, and unrelated HTML intact', () => {
  const item = '- <!-- chapter:ch-221 --> Example';
  const source = [
    '<!-- chapter:ch-standalone -->',
    '```md\n' + item + '\n```',
    '    ' + item,
    '`' + item + '`',
    `<details>\n${item}\n</details>`,
    '1. <!-- chapter:ch-221 --> Ordered item',
    '- <!-- beat:harbor --> Beat',
    '- <!-- chapter:bad.id --> Unrecognized marker',
    '- <!-- chapter:ch-221 -->\n  Synopsis on a different line',
    '-\n  <!-- chapter:ch-221 --> Marker not on the list marker line',
  ].join('\n\n');
  assert.equal(outlinePreviewText(source), source);
});
