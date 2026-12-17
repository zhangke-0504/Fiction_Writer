import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge, DesktopReply, Push } from '../shared/rpc.js';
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
    } catch {
      /* Diagnostic delivery is best-effort. */
    }
  },
};
contextBridge.exposeInMainWorld('fw', bridge);
