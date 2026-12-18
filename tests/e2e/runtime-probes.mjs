// Opt-in measurement build for both the full-snapshot baseline and the scoped renderer.
import { build } from 'vite';

const probes = new Set();
function before(code, needle, snippet) {
  if (code.split(needle).length !== 2) throw new Error('Missing or ambiguous probe: ' + needle);
  probes.add(needle);
  return code.replace(needle, () => snippet + '\n' + needle);
}

await build({
  plugins: [
    {
      name: 'measure-chat-work',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/src/bridge.ts')) {
          return before(
            code,
            'return reply.result;',
            `
          if(method === 'runtime.snapshot' || method === 'runtime.project') {
            const metrics=window.fwChatWork;
            if(metrics){
              metrics.reads++;
              if(method==='runtime.snapshot') metrics.snapshots++;
              metrics.bytes+=new TextEncoder().encode(JSON.stringify(reply.result)).length;
            }
          }`,
          );
        }
        if (id.endsWith('/src/HarnessMarkdown.tsx')) {
          code = code.replaceAll('\r\n', '\n');
          return before(
            code,
            'return (\n    <div className="chat-body',
            `
          if(window.fwChatWork) window.fwChatWork.markdown+=text.length;`,
          );
        }
        if (!id.endsWith('/src/Harness.tsx')) return;
        code = before(code, 'const start = i;', 'if(window.fwChatWork) window.fwChatWork.groups++;');
        code = before(
          code,
          code.includes('const rows = sessions')
            ? 'const rows = sessions'
            : 'const search = norm(query);',
          'if(window.fwChatWork) window.fwChatWork.sorts++;',
        );
        return before(
          code,
          'const language = useLanguage();',
          `
        const measurement = window.fwChatWork;
        const renderedAt = performance.now();
        useLayoutEffect(()=>{
          if(measurement){
            measurement.renders++;
            measurement.renderMs+=performance.now()-renderedAt;
          }
        });`,
        );
      },
    },
  ],
});
if (probes.size !== 5) throw new Error('Incomplete runtime instrumentation');
