import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { report } from './report.js';
import { runBatch } from './batch.js';
import { savedTarget } from './conditions.js';
import { fixtureProfile, fixtureResponse, type Phase } from './plan.js';

export async function execute(
  signal: AbortSignal,
  phase: Phase,
  unlock?: (cipher: string) => Promise<string>,
) {
  const live = !!unlock;
  const parent = resolve('data/state');
  await mkdir(parent, { recursive: true });
  const target = unlock ? await savedTarget(parent, unlock) : { profile: fixtureProfile };
  const suffix = phase === 'headers' ? 'headers-' : '';
  const root = await mkdtemp(join(parent, (live ? 'chapter-live-' : 'chapter-offline-') + suffix));
  console.log('Trial root:', root);
  try {
    const result = await runBatch(
      root,
      target,
      live ? fetch : async () => fixtureResponse(),
      signal,
      phase,
    );
    const summary = report(result, live ? 'live' : 'offline');
    await writeFile(join(root, 'report.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
    console.log({
      mode: summary.mode,
      phase,
      cut: summary.cut,
      originals: summary.originals,
      sends: summary.sends,
      validPairs: summary.validPairs,
      conclusion: summary.conclusion,
    });
    return result.cut ? 1 : 0;
  } finally {
    if ('unchanged' in target && !(await target.unchanged())) throw new Error('Catalog changed');
  }
}
