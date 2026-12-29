import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { ToolFailure } from '../electron/agent/local-tool.js';
import { planningReadKind } from '../electron/agent/task-planning.js';
import { projectReadResult } from '../electron/agent/tool-context.js';
import { webResearchTools } from '../electron/agent/web-research.js';
import { diagnosticScope } from '../shared/diagnostics.js';
import { collectDiagnostics } from './diagnostic-fixture.js';

const pageUrl = 'https://publisher.example/archive';
const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/html' } });
const hit = (id: number) => `<a class="result__a" href="${pageUrl}/${id}">Title ${id}</a>`;
const hits = Array.from({ length: 9 }, (_, i) => hit(i)).join('');
const empty = '<div class="no-results__message">No results</div>';
const challenge = '<form id="challenge-form"></form>';

function fixture(fetcher: typeof fetch) {
  const requests: Request[] = [];
  const [search, page] = webResearchTools((input, init) => {
    requests.push(new Request(input, init));
    return fetcher(input, init);
  });
  const run = new AbortController();
  const trace = collectDiagnostics();
  const scope = { runId: randomUUID(), callId: randomUUID(), spanId: randomUUID(), lane: 'agent' };
  const ctx = {
    session: { cwd: '.' },
    signal: run.signal,
    diagnostic: diagnosticScope(trace.report, scope),
  };
  return {
    requests,
    run,
    verify(tool: string, kind: string, webStatus?: number, bodyTruncated?: boolean) {
      assert.equal(requests.length, 1);
      assert.deepEqual(trace.rejected, []);
      assert.deepEqual(trace.rows, [
        {
          event: 'web.lookup_finished',
          level: 'info',
          fields: {
            ...scope,
            tool,
            kind,
            ...(webStatus !== undefined && { webStatus }),
            ...(bodyTruncated !== undefined && { bodyTruncated }),
          },
        },
      ]);
    },
    search: () => search.execute({ query: 'archive' }, ctx),
    fetchPage: () => page.execute({ url: pageUrl }, ctx),
  };
}

async function failure(result: Promise<unknown>, reason: string, message: RegExp) {
  await assert.rejects(result, (error) => {
    assert.ok(error instanceof ToolFailure);
    assert.equal(error.diagnosticReason, reason);
    assert.match(error.message, message);
    assert.equal(error.value, undefined, 'no citation or raw page on failure');
    return true;
  });
}

test('search returns bounded unique candidates or an explicit empty result without following links', async () => {
  const f = fixture(async () => html(hit(0) + '<a class="result__a">missing</a>' + hits));
  assert.deepEqual(await f.search(), {
    provider: 'duckduckgo',
    results: Array.from({ length: 8 }, (_, i) => ({
      url: `${pageUrl}/${i}`,
      title: `Title ${i}`,
      snippet: '',
    })),
  });
  f.verify('web_search', 'matches', 200, false);
  assert.equal(f.requests[0].method, 'POST');
  assert.equal(f.requests[0].redirect, 'error');
  const none = fixture(async () => html(empty));
  assert.deepEqual(await none.search(), { provider: 'duckduckgo', results: [] });
  none.verify('web_search', 'no_match', 200, false);
});

test('an observed search status is not proof of a challenge', async () => {
  for (const status of [202, 403, 429, 503]) {
    const f = fixture(async () => html(challenge, status));
    await failure(f.search(), 'http_error', new RegExp(`^(?!.*验证).*HTTP ${status}`));
    f.verify('web_search', 'http_status', status);
  }
});

test('search recognizes challenge markers even beyond the last collected result', async () => {
  for (const body of [challenge, hits + '<div class="anomaly-modal"></div>']) {
    const f = fixture(async () => html(body));
    await failure(f.search(), 'http_error', /DuckDuckGo.*人工验证/u);
    f.verify('web_search', 'challenge', 200, false);
  }
});

test('unknown and truncated search pages cannot establish no matches', async () => {
  for (const body of ['<main>New layout</main>', empty.padEnd(512 * 1024 + 1)]) {
    const f = fixture(async () => html(body));
    await failure(f.search(), 'http_error', /识别/u);
    f.verify('web_search', 'unrecognized', 200, body.length > 512 * 1024);
  }
});

test('fetch follows redirects, cites only the final page and bounds the extract', async () => {
  const destination = `${pageUrl}/final`;
  const f = fixture(async () => {
    const response = html('<title>Archive</title><main>' + 'x'.repeat(8001) + '</main>');
    Object.defineProperty(response, 'url', { value: destination });
    return response;
  });
  assert.deepEqual(await f.fetchPage(), {
    title: 'Archive',
    url: destination,
    citation: `[Archive](<${destination}>)`,
    text: 'x'.repeat(8000),
    truncated: true,
  });
  f.verify('web_fetch', 'readable', 200, false);
  assert.equal(f.requests[0].method, 'GET');
  assert.equal(f.requests[0].redirect, 'follow');
});

test('fetch distinguishes HTTP, media type, missing text and I/O errors without a citation', async () => {
  const broken = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('broken stream'));
        },
      }),
    );
  const cases: [typeof fetch, string, RegExp, string, number?, boolean?][] = [
    [async () => html('', 404), 'http_error', /HTTP 404/u, 'http_status', 404],
    [
      async () => new Response('data', { headers: { 'content-type': 'image/png' } }),
      'invalid_options',
      /类型/u,
      'unsupported_type',
      200,
    ],
    [async () => html('<main></main>'), 'missing', /正文/u, 'no_text', 200, false],
    [
      async () => html(' '.repeat(2 * 1024 * 1024) + 'beyond the cap'),
      'missing',
      /正文/u,
      'no_text',
      200,
      true,
    ],
    [
      async () => {
        throw new Error('offline');
      },
      'io_failure',
      /连接/u,
      'io_failure',
    ],
    [async () => broken(), 'io_failure', /读取/u, 'io_failure', 200],
  ];
  for (const [fetcher, reason, message, kind, status, truncated] of cases) {
    const f = fixture(fetcher);
    await failure(f.fetchPage(), reason, message);
    f.verify('web_fetch', kind, status, truncated);
  }
});

test('the web deadline and a parent cancellation stop the same request with different outcomes', async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    assert.equal(ms, 15_000);
    return deadline.signal;
  });
  const blocked: typeof fetch = async (_, init) =>
    new Promise((_, reject) => {
      const signal = init!.signal!;
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  const f = fixture(blocked);
  const fetching = f.fetchPage();
  f.run.abort();
  await assert.rejects(fetching, (error) => error === f.run.signal.reason);
  const timed = fixture(blocked);
  const searching = timed.search();
  deadline.abort();
  await failure(searching, 'timeout', /超时/u);
  f.verify('web_fetch', 'cancelled');
  timed.verify('web_search', 'timeout');
});

test('cancelling a pending read keeps the observed status but no body or citation', async () => {
  const reading = Promise.withResolvers<void>();
  const f = fixture(
    async (_, init) =>
      new Response(
        new ReadableStream(
          {
            start(controller) {
              init!.signal!.addEventListener('abort', () => controller.error(new Error('stopped')), {
                once: true,
              });
            },
            pull() {
              reading.resolve();
            },
          },
          { highWaterMark: 0 },
        ),
      ),
  );
  const fetching = f.fetchPage();
  await reading.promise;
  f.run.abort();
  await assert.rejects(fetching, (error) => error === f.run.signal.reason);
  f.verify('web_fetch', 'cancelled', 200);
});

test('a projected search with no visible candidates differs from an explicit no-match page', () => {
  const item = { title: 'Archive', url: pageUrl, snippet: 'A public index' };
  const project = (count: number, limit: number) =>
    projectReadResult(
      'web_search',
      { ok: true, value: { provider: 'duckduckgo', results: Array(count).fill(item) } },
      limit,
    )!;
  const kind = (value: unknown) => planningReadKind('web_search', { ok: true, value });
  const full = project(1, 512);
  assert.equal(kind(full.value), 'candidate');
  const partial = project(2, full.cost);
  assert.equal(kind(partial.value), 'candidate');
  assert.equal((partial.value as { limited: boolean }).limited, true);
  assert.equal(kind(project(0, 0).value), 'noMatch');
  const deferred = project(1, 0).value;
  assert.equal(kind(deferred), 'searchDeferred');
  assert.match((deferred as { hint: string }).hint, /未带入链接/u);
  assert.notEqual(kind({}), 'noMatch');
});

test('only an actual web request counts, regardless of when or whether the result is dispatched', async () => {
  const trace = collectDiagnostics();
  const scope = { runId: randomUUID(), callId: randomUUID(), spanId: randomUUID(), lane: 'agent' };
  const ctx = {
    session: { cwd: '.' },
    signal: new AbortController().signal,
    diagnostic: diagnosticScope(trace.report, scope),
  };
  let attempts = 0;
  const [search, page] = webResearchTools(async () => {
    attempts++;
    return html('<main>Delivered article.</main>');
  });
  await failure(search.execute({ query: '  ' }, ctx), 'invalid_arguments', /关键词/u);
  await failure(page.execute({ url: 'invalid' }, ctx), 'invalid_arguments', /URL/u);
  await assert.rejects(page.execute({ url: pageUrl }, { ...ctx, signal: AbortSignal.abort() }), {
    name: 'AbortError',
  });
  assert.equal(attempts, 0);
  assert.equal(trace.rows.length, 0);
  const result = { ok: true, value: await page.execute({ url: pageUrl }, ctx) };
  assert.deepEqual(
    trace.rows.map(({ event }) => event),
    ['web.lookup_finished'],
  );
  for (const limit of [0, 0, 512]) {
    const projected = projectReadResult('web_fetch', result, limit, true)!;
    page.onResultDispatched?.(
      { ok: true, value: projected.value },
      diagnosticScope(ctx.diagnostic, { spanId: randomUUID() }),
    );
  }
  assert.equal(attempts, 1);
  assert.deepEqual(
    trace.rows.map(({ event }) => event),
    ['web.lookup_finished', 'web.source_dispatched'],
  );
  assert.equal(trace.rows[1].fields.callId, scope.callId);
  assert.notEqual(trace.rows[1].fields.spanId, scope.spanId);
  assert.deepEqual(trace.rejected, []);
});

test('a failing diagnostic sink cannot turn success into failure or replace a tool error', async () => {
  const ctx = {
    signal: new AbortController().signal,
    session: { cwd: '.' },
    diagnostic() {
      throw new Error('unavailable sink');
    },
  };
  const [search, page] = webResearchTools(async (_, init) =>
    init?.method === 'POST' ? html(empty) : html('', 503),
  );
  assert.deepEqual(await search.execute({ query: 'archive' }, ctx), {
    provider: 'duckduckgo',
    results: [],
  });
  await failure(page.execute({ url: pageUrl }, ctx), 'http_error', /HTTP 503/u);
});
