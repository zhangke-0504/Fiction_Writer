import assert from 'node:assert/strict';
import test from 'node:test';
import { tokens } from '../electron/agent/context-budget.js';
import { planningWebTool, webResearchTools } from '../electron/agent/web-research.js';
import { PlanningResearch } from '../electron/agent/task-planning.js';
import { isPlanningPage, projectPlanningPage } from '../electron/agent/task-sources.js';

const origin = 'https://press.example';
const base = origin + '/archive/';
const detail = base + 'clock';
const mirror = 'https://index.example/clock';
const label = 'Harbor Clock';
const rule = 'Harbor Clock: the keeper can open the north gate twice.';
const contrary = 'Harbor Clock: the keeper cannot open the north gate twice.';
const reset = 'Harbor Clock: charges reset only at low tide.';
const mixed = '<main><h1>Harbor Clock</h1><p>' + rule + '</p><a href="reset">Conditions</a></main>';
const directory =
  '<main><a href="clock">Harbor Clock</a><a href="./clock#dial">Again</a>' +
  '<a href="reset">Conditions</a>' +
  Array.from(
    { length: 100 },
    (_, i) =>
      '<a href="item-' + i + '">Other archive entry ' + i + ' with additional catalog information</a>',
  ).join('\n') +
  '</main>';
const ctx = { session: { cwd: '.', bookId: 'book' }, signal: new AbortController().signal };
const brief = {
  question: 'Clock dossier',
  sourceScope: 'Harbor edition',
  use: 'item card',
  officialHosts: ['press.example'],
  required: [
    { key: 'rule', need: 'gate and number of uses' },
    { key: 'reset', need: 'when charges return' },
    { key: 'origin', need: 'confirmed origin' },
    { key: 'owner', need: 'keeper' },
  ],
};
const fact = (point: string, claim: string, sourceId: string, paragraph = 1) => ({
  point,
  claim,
  sourceId,
  paragraph,
  applicability: 'direct',
  version: brief.sourceScope,
});
function prepare(task: PlanningResearch, url: string, text: string, truncated = false) {
  const value = task.sources.prepare({ url, text, truncated, citation: '[Source](<' + url + '>)' });
  assert.ok(isPlanningPage(value) && value.kind === 'planning-source');
  return value;
}
function deliver(task: PlanningResearch, page: ReturnType<typeof prepare>) {
  task.observeWeb({ ok: true, value: page });
  return page.sourceId;
}
// The edition, required facts and review boundaries are fixture annotations, not model judgements.
function archive() {
  const task = new PlanningResearch(brief);
  const first = deliver(task, prepare(task, detail, rule));
  const copy = deliver(task, prepare(task, mirror, rule));
  const other = deliver(task, prepare(task, detail, contrary));
  const damaged = prepare(task, base + 'gap', 'before\nHIDDEN_CONDITION\nafter');
  const hole = deliver(task, { ...damaged, paragraphs: [damaged.paragraphs[0], damaged.paragraphs[2]] });
  return { task, first, copy, other, hole };
}

test('fixture: a directory locates, but is not the mixed page or a later condition', () => {
  assert.ok(directory.includes('href="clock"') && !directory.includes(rule));
  assert.ok(mixed.includes(rule) && !mixed.includes(reset));
  const { task, first, copy, other, hole } = archive();
  assert.equal(new Set([first, copy, other, hole]).size, 4);
  assert.equal(task.sources.resolve(first, 1)?.excerpt, rule);
  assert.equal(task.sources.resolve(other, 1)?.excerpt, contrary);
  assert.equal(task.sources.resolve(hole, 2), undefined);
  assert.equal(task.sources.matchSnapshot(hole, 'before\nafter'), undefined);
  const evidence = [
    fact('rule', 'twice', first),
    fact('rule', 'twice', copy),
    { ...fact('rule', 'cannot open', other), applicability: 'wrong_version' },
  ];
  assert.deepEqual(
    task.accept({ evidence }, 'progress').added.map((f) => f.qualified),
    [true, false, false],
  );
  for (const size of [7, 7, 8]) {
    for (let i = 0; i < size; i++) {
      const page = task.sources.read([first, copy, other, hole][i % 4], undefined, 0, 8, {
        literal: 'low tide',
      });
      assert.ok(page?.kind === 'planning-source' && page.pageState === 'no_match');
    }
  }
  const late = deliver(task, prepare(task, base + 'reset', reset));
  assert.equal(task.sources.resolve(late, 1)?.excerpt, reset);
});

function manyClaims() {
  const task = new PlanningResearch(brief);
  const independent = [
    'north gate',
    'keeper',
    'two charges',
    'only at low tide',
    'bronze dial',
    'bell',
    'harbor seal',
  ];
  const source = deliver(task, prepare(task, detail, independent.join('\n')));
  const saved = task.accept(
    { evidence: independent.map((s, i) => fact('rule', s, source, i + 1)) },
    'progress',
  );
  return { task, saved, independent };
}

// Origin is either a wrong edition or a direct fact that leaves the place of manufacture unknown.
function mixedPoints(originKnownInPart = false) {
  const { task, first, other } = archive();
  const description =
    'The spring holds two charges. Each opening consumes one. The lamp is empty after two.';
  const spring = deliver(task, prepare(task, base + 'spring', description));
  const items = [
    ...['north gate', 'twice', 'can open', 'Harbor Clock'].map((s) => fact('rule', s, first)),
    ...['two charges', 'consumes one', 'empty after two'].map((s) => fact('reset', s, spring)),
    originKnownInPart
      ? {
          ...fact(
            'origin',
            'made in winter',
            deliver(task, prepare(task, base + 'maker', 'The clock was made in winter.')),
          ),
          gap: 'factory not identified',
        }
      : {
          ...fact('origin', 'cannot open', other),
          version: 'Other edition',
          applicability: 'wrong_version',
        },
    fact('owner', 'keeper', first),
  ];
  const saved = task.accept(
    { evidence: items.map((f) => (f.point === 'reset' ? { ...f, gap: 'missing reset time' } : f)) },
    'progress',
  );
  return { task, saved };
}

test('baseline: representatives do not expose the middle of seven, and counts do not resolve nine facts', () => {
  const { task, saved, independent } = manyClaims();
  assert.equal(saved.added.length, 7);
  assert.deepEqual(
    task.pointPage(0, 1).points[0].findings.map((f) => f.claim),
    [independent[6], independent[0]],
  );
  const mixed = mixedPoints();
  assert.equal(mixed.saved.added.length, 9);
  assert.deepEqual(mixed.saved.counts, { answeredCount: 0, pendingCount: 4, unverifiedCount: 0 });
});

test('a two-digit identifier is a valid paragraph but supplies no rule by itself', () => {
  const task = new PlanningResearch(brief);
  const rows = Array.from({ length: 11 }, (_, i) =>
    i === 4 ? 'Other item 42' : i === 10 ? '42' : 'Archive',
  );
  const source = deliver(task, prepare(task, detail, rows.join('\n')));
  assert.equal(task.sources.resolve(source, 5)?.excerpt, 'Other item 42');
  assert.equal(task.sources.resolve(source, 11)?.excerpt, '42');
});

function fixture(body: string, type = 'text/html', destination = base + 'index') {
  const requests: string[] = [];
  const [, ordinary] = webResearchTools(async (input) => {
    requests.push(String(input));
    const response = new Response(body, { headers: { 'content-type': type } });
    Object.defineProperty(response, 'url', { value: destination });
    return response;
  });
  const scoped = planningWebTool(ordinary);
  return {
    requests,
    ordinary,
    scoped,
    fetch: (view?: string) => scoped.execute({ url: mirror, view }, ctx),
  };
}

test('only the scoped fetch exposes navigation; links resolve against the final destination without follow-up', async () => {
  const f = fixture(
    '<main><div hidden><a href="hidden">PRIVATE_HIDDEN</a></div><a href="javascript:noop">invalid</a><a href="//user:pass@other.example/">bad</a>' +
      directory.slice(6),
  );
  assert.doesNotMatch(JSON.stringify(f.ordinary.schema), /view/u);
  assert.deepEqual(f.scoped.schema.required, ['url']);
  const value = (await f.fetch('links')) as {
    links: { url: string; title: string }[];
    limited: boolean;
    url: string;
    citation: string;
  };
  assert.deepEqual(f.requests, [mirror]);
  assert.equal(value.url, base + 'index');
  assert.ok(value.citation.includes(base + 'index'));
  assert.deepEqual(value.links.slice(0, 2), [
    { url: detail, title: label },
    { url: base + 'reset', title: 'Conditions' },
  ]);
  assert.ok(value.limited);
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE_HIDDEN|javascript:|user:pass|"text":/u);
  const text = await f.ordinary.execute({ url: mirror }, ctx);
  assert.doesNotMatch(JSON.stringify(text), /planning-links|"purpose"|"links"|linkHint/u);
});

test('navigation supports Markdown and bare HTTP links without treating a declared origin as the destination', async () => {
  const f = fixture(
    'URL Source: ' +
      detail +
      '\n[Harbor Clock](./clock)\n[Conditions](reset)\nhttps://other.example/path.',
    'text/markdown',
  );
  const value = (await f.fetch('links')) as { links: { url: string; title: string }[]; url: string };
  assert.equal(value.links[0].title, label);
  assert.deepEqual(
    value.links.map((link) => link.url),
    [detail, base + 'reset', 'https://other.example/path'],
  );
  assert.equal(value.url, base + 'index');
  assert.deepEqual(f.requests, [mirror]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    f.scoped.execute({ url: mirror, view: 'links' }, { ...ctx, signal: controller.signal }),
    { name: 'AbortError' },
  );
  assert.equal(f.requests.length, 1);
});

const fetchRow = (value: unknown) => ({ tool: 'web_fetch', result: { ok: true, value } });

test('a directory is bounded metadata, never a source of evidence or a destination read', async () => {
  const task = new PlanningResearch(brief);
  const listing = fixture(directory);
  const links = task.sources.prepare(await listing.fetch('links'));
  assert.ok(isPlanningPage(links) && links.kind === 'planning-links');
  assert.equal(links.sourceKind, 'target');
  assert.ok(links.links[0].target && !links.links[0].alreadyRead);
  const one = projectPlanningPage(links, tokens(JSON.stringify(links.links[0])) + 1).value;
  assert.ok(one.kind === 'planning-links' && one.limited);
  assert.deepEqual(one.links, links.links.slice(0, 1));
  const zero = projectPlanningPage(links, 0).value;
  assert.ok(zero.kind === 'planning-links' && zero.links.length === 0);
  assert.match(task.preview([fetchRow(zero)]).data.hint, /未装入/u);
  const preview = task.preview([fetchRow(links)]);
  assert.match(preview.data.hint, /入口.*定位/u);
  preview.commit();
  const observed = task.observeWeb(fetchRow(links).result);
  listing.scoped.onResultDispatched?.(observed, () => assert.fail('links were credited as text'));
  assert.equal(task.preview([]).data.distinctSources, 0);
  assert.equal(task.sources.match(detail, label), undefined);
  assert.equal(task.count(), 0);
  const page = task.sources.prepare(await fixture(mixed, 'text/html', detail).fetch());
  assert.ok(isPlanningPage(page) && page.kind === 'planning-source' && page.purpose === 'content');
  deliver(task, page);
  assert.equal(task.sources.resolve(page.sourceId, 2)?.excerpt, rule);
  const next = task.sources.prepare(await listing.fetch('links'));
  assert.ok(isPlanningPage(next) && next.kind === 'planning-links');
  assert.ok(next.links[0].alreadyRead && !next.links[1].alreadyRead);
  const third = task.sources.prepare(
    await fixture('URL Source: ' + detail + '\n[Title](' + base + 'title)', 'text/plain', mirror).fetch(
      'links',
    ),
  );
  assert.ok(isPlanningPage(third) && third.kind === 'planning-links');
  assert.equal(third.sourceKind, 'unknown');
  assert.equal(third.links[0].target, true);
  const none = task.sources.prepare(await fixture('<main>No index here</main>').fetch('links'));
  assert.match(task.preview([fetchRow(none)]).data.hint, /未识别到入口/u);
  const full = task.sources.prepare(await listing.fetch());
  assert.ok(isPlanningPage(full) && full.kind === 'planning-source' && full.purpose === 'navigation');
  assert.match(task.preview([fetchRow(full)]).data.hint, /目录为主/u);
  assert.doesNotMatch(task.preview([fetchRow(full)]).data.hint, /目标站有新原文/u);
});

test('visible duplicates remain separate evidence; changed versions are not erased by the URL trail', () => {
  const task = new PlanningResearch(brief);
  const a = prepare(task, detail, rule),
    b = prepare(task, mirror, rule),
    newer = prepare(task, detail, contrary);
  const preview = (...pages: (typeof a)[]) => task.preview(pages.map(fetchRow));
  const both = preview(a, b);
  assert.equal(both.data.hint, preview(b, a).data.hint);
  assert.match(both.data.hint, /不同地址.*可见内容相同.*不算独立/u);
  assert.doesNotMatch(both.data.hint, /目标站有新原文/u);
  assert.match(preview(b, newer, a).data.hint, /目标站有新原文/u);
  assert.doesNotMatch(preview(a).data.hint, /可见内容相同/u);
  preview(b).commit();
  const same = preview(a);
  assert.match(same.data.hint, /可见内容相同/u);
  assert.doesNotMatch(same.data.hint, /目标站有新原文/u);
  same.commit();
  same.commit();
  assert.equal(preview(a).data.distinctSources, 2);
  assert.match(preview(newer).data.hint, /同址有不同快照/u);
  assert.doesNotMatch(preview(newer).data.hint, /可见内容相同/u);
  for (const page of [a, b, newer]) deliver(task, page);
  assert.equal(task.sources.resolve(a.sourceId, 1)?.excerpt, rule);
  assert.equal(task.count(), 0);
  const result = task.accept(
    { evidence: [fact('rule', 'twice', a.sourceId), fact('rule', 'twice', b.sourceId)] },
    'progress',
  );
  assert.deepEqual(
    result.added.map((x) => [x.url, x.qualified]),
    [
      [detail, true],
      [mirror, false],
    ],
  );
  const p = prepare(task, base + 'a', 'Shared header\nhidden\nend');
  const q = prepare(task, base + 'b', 'Shared header\ndifferent\nend');
  assert.doesNotMatch(preview(p, q).data.hint, /可见内容相同/u);
  const head = (entry: typeof p) => ({ ...entry, paragraphs: entry.paragraphs.slice(0, 1) });
  assert.match(preview(head(p), head(q)).data.hint, /可见内容相同/u);
  preview(head(p)).commit();
  deliver(task, head(p));
  assert.match(preview(p).data.hint, /目标站有新原文/u);
  preview(p).commit();
  deliver(task, p);
  assert.doesNotMatch(
    preview({ ...p, paragraphs: p.paragraphs.slice(-1) }).data.hint,
    /目标站有新原文/u,
  );
  const gap = { ...p, paragraphs: [p.paragraphs[0], p.paragraphs[2]] };
  assert.doesNotMatch(
    preview(gap, prepare(task, base + 'c', 'Shared header\nend')).data.hint,
    /可见内容相同/u,
  );
});

async function search(task: PlanningResearch, literal: string, options: Record<string, unknown> = {}) {
  const page = await task.sources
    .tool(task.pointPage)
    .execute({ view: 'search', literal, ...options }, ctx);
  assert.ok(isPlanningPage(page) && page.kind === 'planning-search');
  return page;
}

test('scope searches only the dispatched prefix of each snapshot, preserving order and merged neighbors', async () => {
  const { task, first, copy, other } = archive();
  const before = task.preview([]).data;
  const target = await search(task, label, { scope: 'target' });
  assert.deepEqual(
    target.rows.map((r) => [r.sourceId, r.paragraph, r.text, r.match]),
    [
      [first, 1, rule, true],
      [other, 1, contrary, true],
    ],
  );
  assert.equal(target.searched, 3);
  assert.ok(target.incomplete);
  assert.deepEqual(
    (await search(task, label)).rows.map((r) => r.sourceId),
    [first, copy, other],
  );
  for (const literal of ['HIDDEN_CONDITION', 'before\nafter', 'PRIVATE_SIBLING']) {
    assert.equal((await search(task, literal)).pageState, 'no_match');
  }
  assert.deepEqual(task.preview([]).data, before);
  const sibling = new PlanningResearch(brief);
  deliver(sibling, prepare(sibling, mirror, 'PRIVATE_SIBLING ' + label));
  assert.equal((await search(sibling, label)).onlyLeads, true);
  assert.equal((await search(sibling, label, { scope: 'target' })).pageState, 'no_sources');
  assert.equal((await search(task, 'PRIVATE_SIBLING')).pageState, 'no_match');
  const unseen = prepare(task, base + 'hidden', 'NOT_DISPATCHED');
  task.observeWeb(fetchRow(projectPlanningPage(unseen, 0).value).result);
  assert.equal((await search(task, 'NOT_DISPATCHED')).pageState, 'no_match');
  const near = prepare(task, base + 'window', 'intro\nKEY alpha\nKEY beta\nend', true);
  deliver(task, near);
  const window = await search(task, 'KEY', { radius: 1 });
  assert.deepEqual(
    window.rows.map((r) => [r.paragraph, r.match]),
    [
      [1, false],
      [2, true],
      [3, true],
      [4, false],
    ],
  );
  assert.equal(window.incomplete, true);
  assert.equal(task.count(), 0);
  assert.equal(task.findingCount(), 0);
});

test('folding maps hits across adjacent rows only; quotation remains byte-for-byte original', async () => {
  const task = new PlanningResearch(brief);
  const text = 'Existing　ＨＡＲＢＯＲ\n  Ｃlock 42：ＯＮＬＹ   at low tide.';
  const snap = prepare(task, detail, text);
  deliver(task, snap);
  const literal = 'harbor CLOCK ４２:only at';
  const tool = task.sources.tool(task.pointPage);
  const args = { literal, sourceId: snap.sourceId };
  const exact = await tool.execute(args, ctx);
  assert.ok(isPlanningPage(exact) && exact.kind === 'planning-source' && exact.pageState === 'no_match');
  const loose = await tool.execute({ ...args, matchMode: 'folded' }, ctx);
  assert.ok(isPlanningPage(loose) && loose.kind === 'planning-source');
  assert.equal(loose.paragraphs.map((r) => r.text).join(''), text);
  assert.deepEqual(
    (await search(task, literal, { matchMode: 'folded' })).rows.map((r) => [r.paragraph, r.match]),
    [
      [1, true],
      [2, true],
    ],
  );
  assert.equal((await search(task, literal)).pageState, 'no_match');
  const quote = {
    point: 'reset',
    version: brief.sourceScope,
    claim: 'low tide',
    sourceId: snap.sourceId,
    applicability: 'direct',
  };
  assert.deepEqual(task.accept({ answers: [{ ...quote, excerpt: literal }] }, 'progress').unmatched, [
    'reset',
  ]);
  assert.equal(
    task.accept({ answers: [{ ...quote, excerpt: text }] }, 'progress').added[0].excerpt,
    text,
  );
  const missing = archive().task;
  assert.equal((await search(missing, 'BEFORE after', { matchMode: 'folded' })).pageState, 'no_match');
  const cut = prepare(task, detail, 'x'.repeat(438) + 'ＡＢＣＤ　 test');
  deliver(task, cut);
  assert.deepEqual(
    (await search(task, 'abcd TEST', { matchMode: 'folded' })).rows.map((r) => r.paragraph),
    [1, 2],
  );
});

async function findPoint(task: PlanningResearch, point: string, offset = 0, limit = 8) {
  const page = await task.sources
    .tool(task.pointPage)
    .execute({ view: 'findings', point, offset, limit }, ctx);
  assert.ok(isPlanningPage(page) && page.kind === 'planning-point-findings');
  return page;
}

test('page through seven independent facts by point, preserving the missing middle and original eligibility', async () => {
  const { task, saved, independent } = manyClaims();
  const before = task.count();
  const small = task.pointPage(0, 1).points[0];
  assert.equal(small.moreFindings, 5);
  const first = await findPoint(task, 'rule', 0, 3);
  const second = await findPoint(task, 'rule', first.nextOffset, 4);
  assert.equal(second.nextOffset, undefined);
  const all = first.rows.concat(second.rows);
  assert.deepEqual(
    all.map((r) => r.claim),
    independent,
  );
  assert.deepEqual(
    all.map((r) => r.findingId),
    saved.added.map((r) => r.findingId),
  );
  assert.equal(second.rows[0].excerpt, 'only at low tide');
  assert.deepEqual((await findPoint(task, 'reset')).rows, []);
  assert.equal(task.count(), before);
  assert.equal(task.findingCount(), 7);
  assert.equal(
    task.accept({ answers: [{ point: 'rule', findingId: second.rows[0].findingId }] }, 'progress').counts
      .answeredCount,
    1,
  );
  const mixed = mixedPoints();
  assert.equal((await findPoint(mixed.task, 'rule')).rows.length, 4);
  const old = (await findPoint(mixed.task, 'origin')).rows[0];
  assert.ok(!old.qualified && old.applicability === 'wrong_version' && old.version === 'Other edition');
  assert.equal(
    mixed.task.accept({ answers: [{ point: 'origin', findingId: old.findingId }] }, 'progress').counts
      .pendingCount,
    4,
  );
});

test('budgeted rows resume exactly, including metadata and a zero-row retry', async () => {
  const { task } = manyClaims();
  const matches = await search(task, 'e', { radius: 1 });
  const facts = await findPoint(task, 'rule');
  for (const view of [matches, facts]) {
    const firstCost = tokens(JSON.stringify(view.rows[0])) + 1;
    const { value: first, cost } = projectPlanningPage(view, firstCost);
    assert.ok('rows' in first);
    assert.equal(cost, firstCost);
    assert.deepEqual(first.rows, view.rows.slice(0, 1));
    assert.equal(first.nextOffset, 1);
    const next = async (offset: number) =>
      view.kind === 'planning-search'
        ? search(task, 'e', { radius: 1, offset, rangeVersion: view.rangeVersion })
        : findPoint(task, 'rule', offset);
    const empty = projectPlanningPage(await next(1), 0).value;
    assert.ok('rows' in empty && empty.pageState === 'deferred');
    assert.equal(empty.nextOffset, 1);
    assert.deepEqual(empty.rows, []);
    assert.doesNotMatch(JSON.stringify(empty), /press\.example|only at low tide|keeper/u);
    const remainder = await next(empty.nextOffset);
    assert.deepEqual([...first.rows, ...remainder.rows], view.rows);
    assert.equal(remainder.nextOffset, undefined);
  }
});

test('filling a projection gap invalidates old search offsets; replay and append do not', async () => {
  const task = new PlanningResearch(brief);
  const page = prepare(task, detail, 'Key A\nKey B\nKey C');
  const hole = { ...page, paragraphs: [page.paragraphs[0], page.paragraphs[2]] };
  deliver(task, hole);
  const first = await search(task, 'Key', { limit: 1 });
  const next = { offset: first.nextOffset, rangeVersion: first.rangeVersion };
  deliver(task, hole);
  deliver(task, prepare(task, base + 'extra', 'Key D'));
  assert.deepEqual(
    (await search(task, 'Key', next)).rows.map((r) => r.text.trim()),
    ['Key C', 'Key D'],
  );
  deliver(task, page);
  const changed = await search(task, 'Key', next);
  assert.equal(changed.pageState, 'changed');
  assert.equal(changed.nextOffset, 0);
  const again = await search(task, 'Key', { limit: 1 });
  const rest = await search(task, 'Key', { offset: again.nextOffset, rangeVersion: again.rangeVersion });
  assert.deepEqual(
    [...again.rows, ...rest.rows].map((r) => r.text.trim()),
    ['Key A', 'Key B', 'Key C', 'Key D'],
  );
  assert.equal(rest.incomplete, false);
});

test('the local views expire without discarding the separate parent findings', async () => {
  const { task } = manyClaims();
  const local = task.sources.tool(task.pointPage);
  const options = [
    { view: 'search', literal: 'north' },
    { view: 'findings', point: 'rule' },
    { view: 'points' },
  ];
  for (const args of options)
    await assert.rejects(local.execute(args, { ...ctx, signal: AbortSignal.abort() }), {
      name: 'AbortError',
    });
  const state = task.preview([]).data;
  for (const args of options) {
    const value = await local.execute(args, ctx);
    const preview = task.preview([{ tool: 'read_task_source', result: { ok: true, value } }]);
    preview.commit();
    preview.commit();
  }
  assert.deepEqual(task.preview([]).data, state);
  task.releaseSourceText();
  for (const args of options)
    assert.equal(((await local.execute(args, ctx)) as { pageState: string }).pageState, 'unavailable');
  assert.equal(task.select().length, 7);
});

const localRow = (value: unknown) => ({ tool: 'read_task_source', result: { ok: true, value } });

test('current scoped misses and real hits survive mixed failures without reviving an old lookup', async () => {
  const { task, first } = archive();
  task.accept({ evidence: [fact('rule', 'north gate', first)] }, 'progress');
  const local = task.sources.tool(task.pointPage);
  assert.deepEqual(
    ((await local.execute({ view: 'findings', point: 'absent' }, ctx)) as { pageState: string })
      .pageState,
    'unavailable',
  );
  const miss = await local.execute({ sourceId: first, literal: 'MISSING' }, ctx);
  const unavailable = await local.execute({ sourceId: first, paragraph: 123 }, ctx);
  const hint = (...values: unknown[]) => task.preview(values.map(localRow)).data.hint;
  assert.match(hint(...Array(8).fill(miss)), /指定来源.*未命中.*folded.*findingId/u);
  assert.match(hint(await search(task, 'absent', { scope: 'target' })), /目标来源未命中.*缺段或截断/u);
  assert.match(hint(await search(task, 'absent')), /全部实读来源未命中/u);
  const found = await search(task, label);
  const empty = projectPlanningPage(found, 0).value;
  assert.match(hint(empty), /未装入/u);
  assert.doesNotMatch(hint(empty), /未命中|已显示的命中/u);
  const failed = { tool: 'web_fetch', result: { ok: false } };
  for (const batch of [
    [miss, unavailable, found],
    [found, unavailable, miss],
  ]) {
    const { data } = task.preview([...batch.map(localRow), failed]);
    assert.match(data.hint, /已显示的命中.*回看不可用.*抓取失败.*findingId/u);
    assert.doesNotMatch(data.hint, /folded/u);
  }
  assert.doesNotMatch(task.preview([]).data.hint, /未命中|回看不可用|抓取失败/u);
  const sibling = new PlanningResearch(brief);
  deliver(sibling, prepare(sibling, mirror, rule));
  const lead = await search(sibling, label);
  const noTarget = await search(sibling, label, { scope: 'target' });
  deliver(sibling, prepare(sibling, detail, rule));
  const projected = await search(sibling, label, { limit: 1 });
  const scopedHint = sibling.preview([localRow(projected)]).data.hint;
  assert.match(scopedHint, /本页只显示非目标命中/u);
  assert.doesNotMatch(scopedHint, /此查找只命中非目标|已显示的命中原文/u);
  assert.match(
    sibling.preview([localRow(lead), localRow(noTarget)]).data.hint,
    /只命中非目标线索.*没有已实读的目标来源/u,
  );
});

test('nine qualified candidates still require independent decisions and a late reset condition', async () => {
  const { task, saved } = mixedPoints(true);
  assert.equal(saved.qualifiedCount, 9);
  const { points, hint } = task.preview([]).data;
  assert.deepEqual(
    points.map((p) => [p.point, p.saved, p.gap]),
    [
      ['owner', 1, undefined],
      ['origin', 1, 'factory not identified'],
      ['reset', 3, 'missing reset time'],
      ['rule', 4, undefined],
    ],
  );
  for (const row of points) {
    assert.match(row.action, row.gap ? /复核旧缺口/u : /对照需求/u);
    assert.ok(row.findingId);
    assert.ok(!('findings' in row || 'claim' in row || 'need' in row || 'version' in row));
  }
  assert.match(hint, /条件齐.*findingId.*unverified\.reason/u);
  assert.ok(task.reportPoints().every((row) => !('action' in row)));
  const [owner, origin] = points;
  const old = (await findPoint(task, 'rule')).rows[1];
  assert.equal(old.claim, 'twice');
  const decisions = task.accept(
    {
      answers: [
        { point: 'rule', findingId: old.findingId },
        { point: owner.point, findingId: owner.findingId },
      ],
      unverified: [{ point: origin.point, reason: origin.gap }],
    },
    'progress',
  );
  assert.equal(decisions.status, 'progress');
  assert.deepEqual(decisions.pending, ['reset']);
  assert.equal(decisions.added.length, 0);
  assert.deepEqual(decisions.unverified, [{ point: 'origin', reason: 'factory not identified' }]);
  const late = deliver(task, prepare(task, base + 'reset', reset));
  const done = task.accept({ answers: [fact('reset', 'only at low tide', late)] }, 'partial');
  assert.deepEqual(done.counts, { answeredCount: 3, pendingCount: 0, unverifiedCount: 1 });
  assert.equal(done.status, 'partial');
  assert.equal(done.added[0].excerpt, reset);
  assert.deepEqual(done.unverified, decisions.unverified);
  assert.equal(task.findingCount(), 10);
  assert.match(
    mixedPoints()
      .task.preview([])
      .data.points.find((p) => p.point === 'origin')!.action,
    /仅有线索/u,
  );
});

test('label advice neither widens the quotation nor blocks a narrow answer or supplies an unread condition', async () => {
  const task = new PlanningResearch({
    ...brief,
    required: [
      { key: 'id', need: 'catalog number' },
      { key: 'reset', need: 'reset condition' },
    ],
  });
  const snap = prepare(task, detail, ['## Harbor Clock', 'Serial', '42', reset].join('\n'));
  const source = deliver(task, snap);
  const preview = (page: unknown) => task.preview([localRow(page)]).data.hint;
  const warning = /数字、标签或标题.*编号或名称.*同一快照.*相邻已读段.*缩小结论/u;
  for (const paragraph of [1, 2, 3])
    assert.match(preview(task.sources.read(source, paragraph)), warning);
  assert.doesNotMatch(preview(task.sources.read(source, 4)), warning);
  const number = fact('id', 'serial 42', source, 3);
  const saved = task.accept({ answers: [number] }, 'progress');
  assert.equal(saved.counts.answeredCount, 1);
  assert.equal(saved.added[0].qualified, true);
  assert.equal(saved.added[0].excerpt, '42');
  const report = task.preview([
    { tool: 'task_report', result: { ok: true, value: { recorded: saved.recorded } } },
  ]).data;
  assert.match(report.hint, warning);
  assert.doesNotMatch(JSON.stringify(report), /serial 42|low tide|Harbor Clock/u);
  const view = await findPoint(task, 'id');
  assert.match(preview(view), warning);
  assert.doesNotMatch(preview(projectPlanningPage(view, 0).value), warning);
  const nearby = await search(task, '42', { radius: 1 });
  assert.deepEqual(
    nearby.rows.map((row) => row.paragraph),
    [2, 3, 4],
  );
  const first = projectPlanningPage(nearby, tokens(JSON.stringify(nearby.rows[0])) + 1);
  assert.match(preview(first.value), /只显示相邻段/u);
  assert.doesNotMatch(preview(first.value), /已显示的命中|未命中/u);
  assert.match(preview(nearby), warning);
  const duplicate = task.accept(
    { evidence: [{ ...number, paragraph: undefined, excerpt: 'Serial\n42' }] },
    'progress',
  );
  assert.equal(duplicate.duplicates, 1);
  assert.equal(task.select()[0].excerpt, '42');
  assert.equal(task.count(), 1);
  assert.equal(task.findingCount(), 1);
  assert.equal(
    task.accept({ answers: [fact('reset', 'low tide', source, 4)] }, 'progress').status,
    'completed',
  );
  const partial = new PlanningResearch(brief);
  const page = prepare(partial, detail, '42\n' + reset + '\nOther page');
  deliver(partial, { ...page, paragraphs: [page.paragraphs[0], page.paragraphs[2]] });
  const missing = await search(partial, '42', { radius: 1 });
  assert.deepEqual(
    missing.rows.map((row) => row.paragraph),
    [1],
  );
  assert.match(partial.preview([localRow(missing)]).data.hint, /缺段或截断.*相邻已读段/u);
  assert.equal(partial.sources.resolve(page.sourceId, 2), undefined);
  assert.equal(partial.findingCount(), 0);
});

test('exactly 8000 visible units do not imply that a destination has been truncated', async () => {
  const text = 'A'.repeat(7999 - detail.length) + '\n' + detail;
  const task = new PlanningResearch(brief);
  for (const suffix of ['', '/remaining']) {
    const f = fixture(text + suffix, 'text/plain');
    const page = task.sources.prepare(await f.fetch('links'));
    assert.ok(isPlanningPage(page) && page.kind === 'planning-links');
    assert.equal(page.truncated, !!suffix);
    assert.deepEqual(
      page.links.map((l) => l.url),
      suffix ? [] : [detail],
    );
  }
});

test('link hints reuse the bounded extract and never expose a hidden or clipped address', async () => {
  for (const [body, type, hint] of [
    [mixed, 'text/html', 'available'],
    ['<main>' + rule + '<div hidden><a href="other">Hidden</a></div></main>', 'text/html', 'unknown'],
    [rule, 'text/markdown', 'noneVisible'],
    [rule + '\n[More](./part)', 'text/markdown', 'available'],
    ['x'.repeat(8000), 'text/plain', 'noneVisible'],
    ['x'.repeat(8000) + ' ' + detail, 'text/plain', 'unknown'],
    [detail + ' ' + 'x'.repeat(8000), 'text/plain', 'available'],
  ] as const) {
    const f = fixture(body, type);
    const result = (await f.fetch()) as { text: string; linkHint: string };
    assert.equal(result.linkHint, hint);
    assert.equal(f.requests.length, 1);
    assert.ok(!('links' in result));
    const ordinary = (await f.ordinary.execute({ url: mirror }, ctx)) as { text: string };
    assert.equal(result.text, ordinary.text);
    assert.ok(!('linkHint' in ordinary));
  }
});
