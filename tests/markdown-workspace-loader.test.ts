import assert from 'node:assert/strict';
import test from 'node:test';
import { moduleLoader } from '../src/markdown-workspace-loader';

test('opening the editor joins the pending module preload and reuses a completed load', async () => {
  let requests = 0;
  const module = Promise.withResolvers<string>();
  const loader = moduleLoader(() => {
    requests++;
    return module.promise;
  });
  assert.equal(requests, 0);
  loader.preload();
  loader.preload();
  const opening = loader.load();
  module.resolve('loaded');
  assert.equal(await opening, 'loaded');
  assert.equal(await loader.load(), 'loaded');
  assert.equal(requests, 1);
});

for (const joined of [true, false]) {
  test(`editor retries a failed module preload ${joined ? 'during' : 'before'} opening`, async () => {
    let requests = 0;
    const first = Promise.withResolvers<string>();
    const loader = moduleLoader(async () => (++requests === 1 ? first.promise : 'loaded'));
    loader.preload();
    const opening = joined ? loader.load() : undefined;
    first.reject(new Error('preload failed'));
    if (!joined) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await (opening ?? loader.load()), 'loaded');
    assert.equal(requests, 2);
  });
}
