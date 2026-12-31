// A separate Node process hosts the compiled production Worker. Only its Electron
// parent port and unused Electron network module are substituted (as in recovery-performance).
import { registerHooks } from 'node:module';
import { ReadProbe } from '../../electron/read-probe.js';

if (!process.send || process.argv[5] !== 'test') throw Error('isolated host only');
registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'electron'
      ? { url: 'data:text/javascript,export const net={}', shortCircuit: true }
      : next(specifier, context);
  },
});
// Let libuv drain closed watchers and fetch sockets after orderly shutdown.
// test.crash still uses the Worker's own immediate exit.
let shuttingDown = false;
process.once('disconnect', () => {
  if (!shuttingDown) process.exit(1);
});
const pause = ReadProbe.prototype.pause;
ReadProbe.prototype.pause = function (point, signal) {
  // afterReplace is strictly after the filesystem operation, before the commit
  // diagnostic and receipt. It also observes a second identical rename.
  if (point === 'afterReplace') process.send!({ replacement: true });
  return pause.call(this, point, signal);
};
let deliver: (event: { data: unknown }) => void;
Object.assign(process, {
  parentPort: {
    on(_event: string, listener: typeof deliver) {
      deliver = listener;
    },
    postMessage(data: {
      id?: number;
      secretTicket?: number;
      diagnostic?: { event: string; fields: Record<string, unknown> };
    }) {
      if (data.secretTicket) {
        queueMicrotask(() =>
          deliver({ data: { secretTicket: data.secretTicket, key: 'synthetic-local-token' } }),
        );
        return;
      }
      if (data.diagnostic) {
        const { event, fields } = data.diagnostic;
        if (
          ![
            'model.budget_dispatched',
            'model.finished',
            'tool.started',
            'model.connection_retry',
            'chapter.preview',
          ].includes(event)
        )
          return;
        const {
          spanId,
          originalSpanId,
          runId,
          callId,
          tool,
          lane,
          maxTokens,
          estimatedInput,
          effort,
          headersMs,
          firstPayloadMs,
          dispatchCount,
          recovery,
        } = fields;
        process.send!({
          event,
          fields: {
            spanId,
            originalSpanId,
            runId,
            callId,
            tool,
            lane,
            maxTokens,
            estimatedInput,
            effort,
            headersMs,
            firstPayloadMs,
            dispatchCount,
            recovery,
          },
        });
      } else if (data.id) process.send!(data);
    },
  },
});
await import('../../electron/worker.js');
process.on('message', (data: { method: string }) => {
  if (data.method === 'shutdown') shuttingDown = true;
  deliver({ data });
});
process.send({ ready: true });
