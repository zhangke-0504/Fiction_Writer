// Opt-in Electron trial only. Observe synthetic inputs before transport without logging a body,
// headers, URL, model settings, credentials, or any original document identifiers.
const { appendFileSync, readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { basename, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { isDeepStrictEqual } = require('node:util');

const hash = (value) => createHash('sha256').update(value).digest('hex');
const quoted = (text) => JSON.stringify(text.trim()).slice(1, -1);

function inspect(url, body, expected, guides) {
  const payload = JSON.parse(body);
  const validRoute =
    hash(url) === expected.endpoint && payload.model === 'deepseek-flash' && payload.stream === true;
  const thinkingMatches = Object.entries(expected.thinking).every(([key, value]) =>
    isDeepStrictEqual(payload[key], value),
  );
  return {
    validRoute,
    thinkingMatches,
    counts: Object.fromEntries(guides.map(([id, needle]) => [id, body.split(needle).length - 1])),
  };
}

module.exports = { inspect };

function monitor(root) {
  const expected = JSON.parse(readFileSync(join(root, 'check.json'), 'utf8'));
  const folder = join(process.argv[6], 'write-chapter');
  const guides = expected.ids.map((id) => [
    id,
    quoted(readFileSync(join(folder, 'references', id + '.md'), 'utf8')),
  ]);
  guides.push(['outlinePreface', quoted(expected.outlinePreface)]);
  guides.push(['prosePreface', quoted(readFileSync(join(folder, 'PROSE.md'), 'utf8'))]);

  const record = (event) => appendFileSync(join(root, 'checks.jsonl'), JSON.stringify(event) + '\n');
  const send = globalThis.fetch;
  let handoff;
  globalThis.fetch = function (url, options) {
    if (options?.method !== 'POST' || typeof options.body !== 'string' || options.redirect !== 'manual')
      return send(url, options);
    const check = inspect(String(url), options.body, expected, guides);
    if (!expected.live || !check.validRoute || !check.thinkingMatches) {
      record({ event: 'blocked', validRoute: check.validRoute, thinkingMatches: check.thinkingMatches });
      throw new Error('Unexpected trial dispatch');
    }
    const pending = send(url, options);
    // Writer emits budget_dispatched synchronously after fetch returns, including on retries.
    handoff = check;
    return pending;
  };

  const port = process.parentPort;
  const post = port.postMessage.bind(port);
  port.postMessage = (message, ...args) => {
    const result = post(message, ...args);
    const { event, fields } = message?.diagnostic ?? {};
    if (event === 'model.budget_dispatched') {
      record({ event: 'wire', spanId: fields.spanId, ...handoff });
      handoff = undefined;
    } else if (
      event === 'workspace.document.committed' &&
      fields.runId &&
      fields.operation === 'write'
    ) {
      const { runId, callId, changeId, documentRef, revision } = fields;
      record({
        event: 'write',
        runId,
        callId,
        changeId,
        stamp: hash([runId, documentRef, revision].join('/')),
      });
    } else if (event === 'worker.ready') {
      record({ event: 'ready', guideCount: guides.length, hooked: globalThis.fetch !== send });
    }
    return result;
  };
}

// Playwright's Electron launcher starts the normal app with this single test-only preload.
if (process.env.FW_OUTLINE_TRIAL === '1' && process.env.FW_E2E === '1' && process.env.FW_TEST_ROOT) {
  if (process.type === 'browser') {
    const { utilityProcess } = require('electron');
    const fork = utilityProcess.fork.bind(utilityProcess);
    utilityProcess.fork = (file, args, options) =>
      basename(file) === 'worker.js' && args[3] === 'test'
        ? fork(__filename, [file, ...args], options)
        : fork(file, args, options);
  } else if (process.type === 'utility' && basename(process.argv[2]) === 'worker.js') {
    process.argv.splice(1, 1);
    monitor(process.env.FW_TEST_ROOT);
    import(pathToFileURL(process.argv[1]).href);
  }
}
