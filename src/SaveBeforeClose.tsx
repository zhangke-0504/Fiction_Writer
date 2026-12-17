import { useEffect, useState } from 'react';
import { api, transferApi } from './bridge';
import { transferActive } from '../shared/contracts';
import { useLanguage } from './i18n';
import type { ManuscriptSaves } from './manuscript-saves';
import { Dialog } from './ui';

export function SaveBeforeClose({ saves, language }: { saves: ManuscriptSaves; language: string }) {
  const { workspace, transfers } = useLanguage();
  const [filePrompt, setFilePrompt] = useState<string>();
  const [prompt, setPrompt] = useState<string>();
  async function verify(id: string) {
    const controller = new AbortController();
    let timer: number | undefined;
    const deadline = new Promise<false>((resolve) => {
      timer = window.setTimeout(() => {
        controller.abort();
        resolve(false);
      }, 10000);
    });
    const saved = await Promise.race([saves.flush(controller.signal).catch(() => false), deadline]);
    window.clearTimeout(timer);
    if (saved) api.closeState({ id, state: 'proceed' });
    else {
      api.closeState({ id, state: 'prompt' });
      setPrompt(id);
    }
  }
  useEffect(() => {
    return api.onCloseRequest(async (id) => {
      // The main process rejects new selections while this close handshake is pending.
      const snapshot = await transferApi.list().catch(() => undefined);
      if (snapshot?.tasks.some(transferActive)) {
        api.closeState({ id, state: 'prompt' });
        setFilePrompt(id);
      } else await verify(id);
    });
  }, [saves]);
  useEffect(() => api.closeState({ state: 'ready', language }), [language]);
  if (filePrompt) {
    const back = () => {
      setFilePrompt(undefined);
      api.closeState({ id: filePrompt, state: 'cancel' });
    };
    return (
      <Dialog title={transfers.closeTitle} kicker="Fiction Writer" close={back}>
        <p>{transfers.closeBody}</p>
        <footer className="dialog-actions">
          <button type="button" autoFocus onClick={back}>
            {transfers.back}
          </button>
          <button
            className="destructive"
            onClick={() => {
              setFilePrompt(undefined);
              void verify(filePrompt);
            }}
          >
            {transfers.quit}
          </button>
        </footer>
      </Dialog>
    );
  }
  if (!prompt) return null;
  const cancel = () => {
    setPrompt(undefined);
    api.closeState({ id: prompt, state: 'cancel' });
  };
  return (
    <Dialog title={workspace.closeUnsaved} kicker="Fiction Writer" close={cancel}>
      <p>{workspace.closeWarning}</p>
      <footer className="dialog-actions">
        <button
          ref={(button) => {
            if (button) button.autofocus = true;
          }}
          onClick={cancel}
        >
          {workspace.returnToWriting}
        </button>
        <button className="destructive" onClick={() => api.closeState({ id: prompt, state: 'proceed' })}>
          {workspace.discardExit}
        </button>
      </footer>
    </Dialog>
  );
}
