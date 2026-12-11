import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { ModelDirectoryResult } from '../shared/contracts';
import { useLanguage } from './i18n';
import { Dialog, ErrorText, type DisplayFeedback } from './ui';

export function ModelDirectoryPicker({
  result,
  busy,
  error,
  single,
  configured,
  refresh,
  close,
  apply,
}: {
  result?: ModelDirectoryResult;
  busy: boolean;
  error?: DisplayFeedback;
  single: boolean;
  configured: Set<string>;
  refresh: () => void;
  close: () => void;
  apply: (ids: string[]) => void;
}) {
  const { shell, actions } = useLanguage();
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
              return (
                <li key={entry.model}>
                  {single ? (
                    <button type="button" disabled={busy || added} onClick={() => apply([entry.model])}>
                      <strong>{entry.model}</strong>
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
                      <strong>{entry.model}</strong>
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
