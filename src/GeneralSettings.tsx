import { useEffect, useState } from 'react';
import { aigcSettingsMethods, type AigcMode, type AigcSettingsView } from '../shared/aigc';
import { api } from './bridge';
import type { CompletionPreferences } from './completion-preferences';
import { useLanguage } from './i18n';
import { ErrorText, Icon, errorDetails, type DisplayFeedback } from './ui';
import { useGuideDrafts, type GuideDrafts } from './guide-drafts';

export function GeneralSettings({
  guideDrafts,
  editGuides,
  completion,
  setCompletion,
  autosave,
  setAutosave,
}: {
  guideDrafts: GuideDrafts;
  editGuides: () => void;
  completion: CompletionPreferences;
  setCompletion: (preferences: CompletionPreferences) => void;
  autosave: boolean;
  setAutosave: (value: boolean) => void;
}) {
  const { actions, shell, feedback, guides } = useLanguage();
  useGuideDrafts(guideDrafts, false);
  const [detector, setDetector] = useState<AigcSettingsView>();
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<DisplayFeedback>();

  useEffect(() => {
    if (changing) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const view = await api.request<AigcSettingsView>(aigcSettingsMethods.get);
        if (!active) return;
        setDetector(view);
        if (view.download) timer = setTimeout(refresh, 400);
      } catch (cause) {
        if (active) setError(errorDetails(cause));
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [changing]);

  async function choose(mode: AigcMode) {
    setChanging(true);
    setError(undefined);
    try {
      setDetector(await api.request<AigcSettingsView>(aigcSettingsMethods.choose, { mode }));
    } catch (cause) {
      setError(errorDetails(cause));
    } finally {
      setChanging(false);
    }
  }

  const download = detector?.download;
  const downloadError = detector?.error;
  const selected = download ? 'local' : detector?.mode;
  return (
    <div className="settings-page page-container">
      <div className="page-heading">
        <h1>{actions.general}</h1>
      </div>
      <div className="general-settings-group surface">
        <label>
          <input type="checkbox" checked={autosave} onChange={(e) => setAutosave(e.target.checked)} />
          {shell.autosave}
        </label>
        <small>{shell.autosaveHelp}</small>
      </div>
      <div className="general-settings-group surface">
        <label>
          <input
            type="checkbox"
            checked={completion.enabled}
            onChange={(event) => setCompletion({ enabled: event.target.checked })}
          />
          {shell.inlineCompletion}
        </label>
        <small>{shell.inlineCompletionHelp}</small>
      </div>
      <div className="general-settings-group surface">
        <div className="guide-preference">
          <label>
            <input
              type="checkbox"
              checked={guideDrafts.settings?.enabled ?? false}
              disabled={!guideDrafts.settings || guideDrafts.busy || guideDrafts.settingsError}
              onChange={(e) => guideDrafts.toggle(e.target.checked)}
            />
            {actions.writingGuides}
          </label>
          <button type="button" className="text-button" onClick={editGuides}>
            {guides.edit}
            <Icon name="right" size={14} />
          </button>
        </div>
        <small>{guides.help}</small>
        <ErrorText
          text={
            guideDrafts.settingsError
              ? guides.loadError
              : guideDrafts.error?.kind === 'toggleError'
                ? guides.toggleError
                : undefined
          }
        />
      </div>
      <section className="general-settings-group surface" aria-label={shell.aigcDetection}>
        <h2>{shell.aigcDetection}</h2>
        <div className="settings-options" role="group" aria-label={shell.aigcDetection}>
          {(['api', 'local'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={selected === mode}
              disabled={changing}
              onClick={() => void choose(mode)}
            >
              {mode === 'api' ? shell.aigcOnline : shell.aigcLocal}
            </button>
          ))}
        </div>
        {download && (
          <div className="model-download">
            <p role="status">
              {download.phase === 'retrying'
                ? shell.aigcRetrying(download.nextAttempt)
                : download.phase === 'connecting'
                  ? shell.aigcConnecting
                  : download.phase === 'transferring'
                    ? shell.aigcDownloading
                    : shell.aigcPreparing}
            </p>
            {download.phase === 'transferring' && (
              <>
                <progress
                  aria-label={shell.aigcDownloadProgress}
                  max={download.totalBytes}
                  value={download.receivedBytes}
                />
                <small>{shell.number(Math.round(download.receivedBytes / 100_000) / 10)} MB</small>
              </>
            )}
          </div>
        )}
        <ErrorText
          text={
            error ??
            (downloadError &&
              shell.aigcDownloadFailed(feedback(downloadError.feedback), downloadError.diagnosticId))
          }
        />
      </section>
    </div>
  );
}
