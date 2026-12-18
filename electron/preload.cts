import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge, DesktopReply, Push } from '../shared/rpc.js';
let observeRefresh: DesktopBridge['diagnostic'] | undefined;
async function requestReply<T>(method: string, args?: unknown): Promise<DesktopReply<T>> {
  return ipcRenderer.invoke('fw:request', method, args);
}
const bridge: DesktopBridge = {
  requestReply,
  onCloseRequest(listener) {
    const handle = (_event: Electron.IpcRendererEvent, id: string) => listener(id);
    ipcRenderer.on('fw:prepare-close', handle);
    return () => {
      ipcRenderer.removeListener('fw:prepare-close', handle);
    };
  },
  closeState(state) {
    ipcRenderer.send('fw:close-state', state);
  },
  async request<T>(method: string, args?: unknown) {
    const reply = await requestReply<T>(method, args);
    if ('error' in reply)
      throw new Error(reply.requestId ? `[fw-request:${reply.requestId}] ${reply.error}` : reply.error);
    return reply.result;
  },
  subscribe(listener) {
    const handler = (_event: Electron.IpcRendererEvent, data: Push) => listener(data);
    ipcRenderer.on('fw:push', handler);
    return () => {
      ipcRenderer.removeListener('fw:push', handler);
    };
  },
  diagnostic(event, fields) {
    try {
      ipcRenderer.send('fw:diagnostic', { event, fields });
      observeRefresh?.(event, fields);
    } catch {
      /* Diagnostic delivery is best-effort. */
    }
  },
};
// The main process passes this switch only to the instrumented desktop test window.
// Keep counters in memory from the first request, before Playwright gets the page.
if (process.argv.includes('--fw-refresh-test')) {
  const counts: Record<string, number> = {};
  const documents = new Map<string, number>();
  let times: Record<string, number> = {};
  const count = (name: string) => (counts[name] = (counts[name] ?? 0) + 1);
  bridge.readMetric = (name) => {
    count(name);
    if (['libraryReady', 'moduleRequest', 'moduleReady', 'editorMounted'].includes(name))
      times[name] ??= performance.now();
  };
  observeRefresh = (event, fields) => {
    if (event === 'ui.reload.started' && 'area' in fields) count('started:' + fields.area);
    if (event === 'ui.reload.finished' && 'area' in fields && 'outcome' in fields) {
      count(fields.outcome + ':' + fields.area);
      if (fields.area === 'document' && fields.outcome === 'ok')
        documents.set(fields.reloadId, performance.now());
    }
    if (event === 'ui.revision_applied' && 'reloadId' in fields && fields.reloadId) {
      const read = documents.get(fields.reloadId);
      if (read !== undefined && times.applied === undefined) {
        times.documentReady = read;
        times.applied = performance.now();
        const current = times;
        requestAnimationFrame(() => (current.frameCallback = performance.now()));
      }
    }
  };
  contextBridge.exposeInMainWorld('fwReadMetrics', (reset = false) => {
    if (reset) {
      times = {};
      documents.clear();
    }
    return { counts, times };
  });
}
contextBridge.exposeInMainWorld('fw', bridge);
