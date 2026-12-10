import { useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  ModelCapabilities,
  ModelDirectoryEntry,
  ModelDirectoryResult,
  ThinkingCapabilities,
} from '../shared/contracts';
import { effortOnly } from '../shared/thinking-capabilities';
import { useLanguage } from './i18n';
import { Dialog, ErrorText, type DisplayFeedback } from './ui';

export function ModelDirectoryPicker({
  result,
  busy,
  error,
  single,
  configured,
  thinking,
  baseLimits,
  refresh,
  close,
  apply,
}: {
  result?: ModelDirectoryResult;
  busy: boolean;
  error?: DisplayFeedback;
  single: boolean;
  configured: Set<string>;
  thinking: (entry: ModelDirectoryEntry) => ThinkingCapabilities;
  baseLimits: (entry: ModelDirectoryEntry) => ModelCapabilities;
  refresh: () => void;
  close: () => void;
  apply: (ids: string[]) => void;
}) {
  const { shell, harness, actions } = useLanguage();
  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const listed =
    result?.models.filter(({ model }) => model.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const selected = checked.filter((id) => result?.models.some(({ model }) => model === id));
  return createPortal(
    <Dialog kicker={shell.modelList} title={shell.chooseModels} close={close}>
      <div className="model-directory">
        <div className="model-directory-tools">
          <input
            type="search"
            aria-label={shell.searchModels}
            placeholder={shell.searchModels}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
          />
          <button type="button" onClick={refresh} disabled={busy}>
            {shell.refreshModels}
          </button>
        </div>
        <ErrorText text={error} />
        {busy && <p role="status">{shell.loadingModels}</p>}
        {!busy && !error && result?.issue && <p role="status">{shell.directoryIssues[result.issue]}</p>}
        {!busy && result && !result.issue && !listed.length && (
          <p role="status">{shell.noDirectoryModels}</p>
        )}
        {listed.length > 0 && (
          <ul className="model-directory-list scroll-region">
            {listed.map((entry) => {
              const added = configured.has(entry.model);
              const known = thinking(entry);
              const levels = known.options
                .filter(effortOnly)
                .map((option) => harness.thinkingOptions[option]);
              const limits = baseLimits(entry);
              const details = (['contextWindow', 'maxOutputTokens'] as const).map((name) => {
                const value = limits[name];
                const source = limits.limitSources?.[name] ?? limits.source;
                const reference = entry.reference?.[name];
                const label = name === 'contextWindow' ? shell.contextWindow : shell.maxOutput;
                const effective = `${label} ${shell.number(value)} · ${shell.limitSources[source]}`;
                return reference !== undefined &&
                  reference !== value &&
                  source !== 'directory' &&
                  source !== 'public-catalog'
                  ? `${effective} (${shell.number(reference)} · ${shell.directoryReference})`
                  : effective;
              });
              details.push(
                levels.length
                  ? `${harness.thinkingLevel}: ${levels.join(', ')} · ${known.source === 'manual' ? shell.manualThinkingSource : shell.knownThinkingSource}`
                  : entry.thinkingHint?.length
                    ? `${harness.thinkingLevel}: ${entry.thinkingHint.join(', ')} · ${shell.directoryReference}`
                    : harness.thinkingOptions.default,
              );
              const info = (
                <>
                  <strong>{entry.model}</strong>
                  <small>{details.join(' / ')}</small>
                </>
              );
              return (
                <li key={entry.model}>
                  {single ? (
                    <button type="button" disabled={busy || added} onClick={() => apply([entry.model])}>
                      {info}
                    </button>
                  ) : (
                    <label>
                      <input
                        type="checkbox"
                        aria-label={entry.model}
                        disabled={busy || added}
                        checked={added || selected.includes(entry.model)}
                        onChange={({ currentTarget: { checked: next } }) => {
                          setChecked((ids) =>
                            next ? [...ids, entry.model] : ids.filter((id) => id !== entry.model),
                          );
                        }}
                      />
                      <span>{info}</span>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={close}>
            {actions.close}
          </button>
          {!single && (
            <button
              type="button"
              className="primary"
              disabled={busy || !selected.length}
              onClick={() => apply(selected)}
            >
              {shell.addSelectedModels}
            </button>
          )}
        </div>
      </div>
    </Dialog>,
    document.body,
  );
}
