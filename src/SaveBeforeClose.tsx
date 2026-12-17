import { useEffect, useState } from 'react';
import { api } from './bridge';
import { useLanguage } from './i18n';
import type { ManuscriptSaves } from './manuscript-saves';
import { Dialog } from './ui';

export function SaveBeforeClose({ saves, language }: { saves: ManuscriptSaves; language: string }) {
  const { workspace } = useLanguage();
  const [prompt, setPrompt] = useState<string>();
  useEffect(() => {
    const off = api.onCloseRequest(async (id) => {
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
    });
    return off;
  }, [saves]);
  useEffect(() => api.closeState({ state: 'ready', language }), [language]);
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
