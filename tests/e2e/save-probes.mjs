// Build a local measurement renderer after npm run build. Never loaded by production builds.
import { build } from 'vite';

const seen = new Set();
function insert(source, needle, snippet) {
  if (source.split(needle).length !== 2) throw new Error(`Ambiguous or missing probe at ${needle}`);
  seen.add(needle);
  return source.replace(needle, (match) => snippet + '\n' + match);
}

await build({
  plugins: [
    {
      name: 'measure-save-through-readback',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/src/bridge.ts')) {
          return insert(
            code,
            'return reply.result;',
            `
            if (method === 'book.diagnostics.read' && reply.result?.coverage) {
              window.fwLastDiagnostics = {
                seq: reply.result.coverage.startSeq,
                at: performance.now(),
              };
            }`,
          );
        }
        if (!id.endsWith('/src/manuscript-saves.ts')) return;
        code = insert(
          code,
          'report = await this.api.request<DesktopDocumentWriteReport>',
          `
          const sample = { automatic, start: performance.now() };
          (window.fwSaveSamples ??= []).push(sample);`,
        );
        code = insert(
          code,
          'if (this.entries.get(key) !== e || epoch !== this.epoch)',
          `
          sample.reply = performance.now();
          sample.revision = report.committedRevision;
          sample.committed = !report.error && report.committed.length === 1 && !report.pending.length;`,
        );
        return insert(
          code,
          'if (report.error && confirmed && !this.drafts.has(key))',
          `
          sample.end = performance.now();
          sample.confirmed = confirmed;
          sample.clean = !this.drafts.has(key);`,
        );
      },
    },
  ],
});
if (seen.size !== 4) throw new Error('Incomplete save probes');
