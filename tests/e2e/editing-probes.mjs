// Build a local benchmark renderer after npm run build. Production builds do not
// load this plugin. Both phase 01 and phase 02 run the same benchmark script.
import { build } from 'vite';

const seen = new Set();
function mark(code, pattern, metric) {
  return code.replace(pattern, (match) => {
    seen.add(metric);
    return `window.fwEditingMetric?.('${metric}');\n${match}`;
  });
}

await build({
  plugins: [
    {
      name: 'editing-benchmark',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/react-markdown/lib/index.js')) {
          // Time the actual parser used by ReactMarkdown, before plugins and rendering.
          return code.replace('processor.parse(file)', (match) => {
            seen.add('parse');
            return `(() => {
              const started = performance.now();
              const tree = ${match};
              window.fwEditingMetric?.('parse', started);
              return tree;
            })()`;
          });
        }
        if (id.endsWith('/src/MarkdownReviewOverlay.tsx') || id.endsWith('/src/review-decorations.ts'))
          return mark(code, 'const previousText = hunk.lineDiff?.before ?? hunk.before;', 'hunks');
        if (id.endsWith('/src/MarkdownEditor.tsx'))
          return mark(code, 'const previous = editor.state.doc.toString();', 'comparisonReads');
        if (id.endsWith('/src/Workspace.tsx') || id.endsWith('/src/workspace-navigation.ts'))
          return mark(code, /const subjects = documents\.filter|const byRef = new Map/, 'catalogs');
      },
    },
  ],
});
for (const metric of ['parse', 'hunks', 'comparisonReads', 'catalogs'])
  if (!seen.has(metric)) throw new Error(`Editing probe did not match ${metric}`);
