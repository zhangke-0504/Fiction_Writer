import { useId, useLayoutEffect, useRef } from 'react';
import type { ModelEntry, ThinkingOptionId } from '../shared/contracts';
import { useLanguage } from './i18n';
import { Icon } from './ui';

export function ComposerModelPicker({
  open,
  modelRow,
  modelRows,
  selectedThinkingOption,
  onModel,
  onThinking,
}: {
  open: boolean;
  modelRow?: ModelEntry;
  modelRows: readonly ModelEntry[];
  selectedThinkingOption: ThinkingOptionId;
  onModel: (modelEntryId: string) => void;
  onThinking: (option: ThinkingOptionId) => void;
}) {
  const { harness } = useLanguage();
  const popoverId = useId();
  const popover = useRef<HTMLDivElement>(null);
  const thinkingText = harness.thinkingOptions[selectedThinkingOption];
  const triggerLabel = modelRow
    ? `${harness.model}: ${modelRow.model} · ${harness.thinkingLevel}: ${thinkingText}`
    : `${harness.model}: ${harness.noModel}`;

  useLayoutEffect(() => {
    if (!open) popover.current?.hidePopover();
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="composer-model-trigger"
        popoverTarget={modelRow ? popoverId : undefined}
        aria-haspopup={modelRow ? 'dialog' : undefined}
        aria-label={triggerLabel}
        title={triggerLabel}
        disabled={!modelRow}
      >
        <span className="composer-model-id">{modelRow?.model ?? harness.noModel}</span>
        {modelRow && (
          <>
            <span className="composer-model-effort">
              {selectedThinkingOption === 'default' ? harness.defaultThinkingSummary : thinkingText}
            </span>
            <Icon name="down" size={14} />
          </>
        )}
      </button>
      {modelRow && (
        <div
          ref={popover}
          id={popoverId}
          className="composer-model-popover"
          popover="auto"
          role="dialog"
          aria-label={harness.modelAndThinking}
          onToggle={(event) => {
            if (event.newState === 'open')
              event.currentTarget.querySelector<HTMLInputElement>('input:checked')?.focus();
          }}
        >
          <fieldset className="composer-picker-group">
            <legend>{harness.model}</legend>
            {modelRows.map((row) => (
              <label className="composer-picker-choice" key={row.id}>
                <input
                  type="radio"
                  name={`${popoverId}-model`}
                  value={row.id}
                  checked={row.id === modelRow.id}
                  onChange={() => onModel(row.id)}
                />
                <span>{row.model}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="composer-picker-group">
            <legend>{harness.thinkingLevel}</legend>
            {modelRow.thinking.options.map((option) => (
              <label className="composer-picker-choice" key={option}>
                <input
                  type="radio"
                  name={`${popoverId}-thinking`}
                  value={option}
                  checked={option === selectedThinkingOption}
                  onChange={() => onThinking(option)}
                />
                <span>{harness.thinkingOptions[option]}</span>
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </>
  );
}
