import assert from 'node:assert/strict';
import test from 'node:test';
import { complexRecall } from './complex-memory.js';

test('complex books with shared IDs remain isolated through eviction, edits and cancellation', async () => {
  const { metrics, foreground } = await complexRecall(48, 600, 512 * 1024);
  assert.ok(metrics.some((row) => row.evictions > 0));
  assert.ok(metrics.some((row) => row.fallback > 0));
  assert.equal(metrics.at(-1)?.rerank, 1);
  for (const step of ['authorRead', 'planning', 'verify', 'authorConfirm']) {
    assert.equal(foreground[step].full, 1);
    assert.ok(foreground[step].ms >= 0);
  }
});
