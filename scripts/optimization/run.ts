import { instrument } from './probes.js';
import { isDeepStrictEqual } from 'node:util';
import { fork } from 'node:child_process';
import { mkdtempDisposable, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cases, differences, type Case, type Trial } from '../../tests/optimization/observations.js';
import { policy, seed, sizes } from '../../tests/optimization/fixtures.js';
import { build, checkout, environment, fingerprint, reference } from './environment.js';
import { aggregate, compareConditions, project, type Sample, type Outcome } from './report.js';

type Reply = { outcome: 'ok'; trial: Trial } | { outcome: Exclude<Outcome, 'ok'>; line?: number };
interface Arm {
  root: string;
  out: string;
}
function launch({ root, out }: Arm, name: Case, size: number, check: boolean): Promise<Reply> {
  const tsx = createRequire(join(root, 'package.json')).resolve('tsx');
  return new Promise((resolveReply) => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith('FW_')),
    );
    const child = fork(
      join(out, 'tests', 'optimization', 'child.ts'),
      [name, String(size), check ? 'check' : 'time'],
      {
        cwd: root,
        env,
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        execArgv: ['--expose-gc', '--import', pathToFileURL(tsx).href],
      },
    );
    let reply: Reply | undefined,
      expired = false;
    const timer = setTimeout(() => {
      expired = true;
      child.kill();
    }, 300_000);
    child.on('message', (received: Reply) => {
      reply = received;
    });
    child.once('error', () => {
      clearTimeout(timer);
      resolveReply({ outcome: 'failed' });
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (expired) resolveReply({ outcome: 'timeout' });
      else if (!reply || (code !== 0 && reply.outcome === 'ok')) resolveReply({ outcome: 'failed' });
      else resolveReply(reply);
    });
  });
}
async function main() {
  const [a, b, commit, nameArg, mode = 'check', index = '0', flag] = process.argv.slice(2);
  const probe = flag === '--probe';
  if (
    flag &&
    (!probe || !['chapters', 'window', 'choices', 'assembly', 'recall', 'snapshot'].includes(nameArg))
  )
    throw Error('usage');
  const name = nameArg as Case,
    size = Number(index);
  if (
    !cases.includes(name) ||
    !['check', 'once', 'screen', 'measure'].includes(mode) ||
    !sizes[size] ||
    !a ||
    !b ||
    !commit
  )
    throw Error('usage');
  const left = checkout(a, reference),
    right = checkout(b, commit);
  if (left.root === right.root) throw Error('shared');
  await using dirA = await mkdtempDisposable(join(left.root, '.fw-opt-'));
  await using dirB = await mkdtempDisposable(join(right.root, '.fw-opt-'));
  const fixtures = resolve(import.meta.dirname, '../../tests/optimization');
  const arms = { A: { root: left.root, out: dirA.path }, B: { root: right.root, out: dirB.path } };
  const A = build(left.root, dirA.path, fixtures),
    B = build(right.root, dirB.path, fixtures);
  const calibration = commit === reference;
  if (A.fixture !== B.fixture || (calibration && A.build !== B.build)) throw Error('build');
  const identity = ({ commit, version, electron, lock }: typeof left) => ({
    commit,
    version,
    electron,
    lock,
  });
  const conditions = environment();
  const meta = {
    name,
    mode,
    probe,
    seed,
    size,
    policy,
    conditions,
    calibration,
    controller: fingerprint(import.meta.dirname),
    A: { ...identity(left), ...A },
    B: { ...identity(right), ...B },
  };
  const samples: Sample[] = [];
  const failures: { arm: string; pair: number; outcome: Outcome; line?: number }[] = [];
  async function attempt(arm: 'A' | 'B', pair: number) {
    const reply = await launch(arms[arm], name, size, pair === 0);
    if (reply.outcome === 'ok') return reply.trial;
    failures.push({
      arm,
      pair,
      outcome: reply.outcome,
      line: Number.isSafeInteger(reply.line) ? reply.line : undefined,
    });
  }
  let first = await attempt('A', 0),
    second = await attempt('B', 0);
  const changes = first && second ? differences(first.trace, second.trace) : [];
  const input = first?.input;
  const matches = (trial: Trial | undefined) =>
    trial && input === trial.input && /^[a-f0-9]{64}$/.test(trial.input);
  let comparable =
    matches(first) && matches(second) && compareConditions(conditions, environment()) === 'ok';
  if (probe && first && second && comparable && !changes.length) {
    const memory = name === 'recall' || name === 'snapshot';
    for (const arm of [arms.A, arms.B]) instrument(arm.out, memory);
    const observedA = await attempt('A', 0),
      observedB = await attempt('B', 0);
    if (observedA && observedB && matches(observedA) && matches(observedB)) {
      changes.push(
        ...differences(first.trace, observedA.trace),
        ...differences(second.trace, observedB.trace),
      );
      first = observedA;
      second = observedB;
    } else comparable = false;
  }
  const count =
    mode === 'check' ? 0 : mode === 'once' ? 1 : mode === 'screen' ? policy.screen : policy.measure;
  if (comparable && !changes.length)
    for (let pair = 1; pair <= count; pair++) {
      const order: ('A' | 'B')[] = pair % 2 ? ['A', 'B'] : ['B', 'A'];
      for (const arm of order) {
        const trial = await attempt(arm, pair);
        const control = arm === 'A' ? first : second;
        const equivalent =
          trial && control && isDeepStrictEqual(control.trace.result, trial.trace.result);
        const outcome = trial
          ? matches(trial)
            ? equivalent
              ? 'ok'
              : 'failed'
            : 'incomparable'
          : failures.at(-1)!.outcome;
        if (trial && outcome !== 'ok') failures.push({ arm, pair, outcome });
        if (outcome === 'incomparable') comparable = false;
        samples.push({ pair, arm, outcome, metrics: trial ? project(trial.metrics) : {} });
      }
    }
  if (compareConditions(conditions, environment()) !== 'ok') {
    comparable = false;
    for (const s of samples) if (s.outcome === 'ok') s.outcome = 'incomparable';
  }
  const passed = !!comparable && !changes.length && !failures.length;
  const report = {
    ...meta,
    input: matches(first) ? input : undefined,
    passed,
    comparable: !!comparable,
    changes,
    failures,
    observed: first && second ? { A: project(first.metrics), B: project(second.metrics) } : undefined,
    samples,
    ...aggregate(samples, calibration),
  };
  const dir = 'test-results/optimization';
  await mkdir(dir, { recursive: true });
  const file = `${name}-${size}-${mode}-${Date.now()}.json`;
  await writeFile(join(dir, file), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log({ file, passed, changes, failures, counts: report.counts });
  if (!passed) process.exitCode = 1;
}
main().catch((error) => {
  const reasons = ['usage', 'identity', 'dependencies', 'shared', 'build', 'probe'];
  console.error('No comparison:', reasons.includes(error.message) ? error.message : 'setup failed');
  process.exitCode = 1;
});
