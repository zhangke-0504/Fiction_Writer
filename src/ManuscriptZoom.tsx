import { useLayoutEffect, useRef, useState } from 'react';
import { useLanguage } from './i18n';
import { manuscriptScale, type WorkspaceLayout } from './workspace-layout';

export function ManuscriptZoom({ scale, setScale }: Pick<WorkspaceLayout, 'scale' | 'setScale'>) {
  const { workspace } = useLanguage();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const { min, max, step } = manuscriptScale;
  const percent = workspace.number(scale) + '%';

  useLayoutEffect(() => {
    if (!open) return;
    slider.current?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  return (
    <div
      className="manuscript-zoom"
      ref={root}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          toggle.current?.focus({ preventScroll: true });
        }
      }}
    >
      {open && (
        <div className="zoom-controls" role="group" aria-label={workspace.fontSize}>
          <button
            type="button"
            title={workspace.smaller}
            aria-label={workspace.smaller}
            disabled={scale === min}
            onClick={() => setScale('decrease')}
          >
            A−
          </button>
          <input
            type="range"
            ref={slider}
            min={min}
            max={max}
            step={step}
            value={scale}
            aria-label={workspace.fontSize}
            aria-valuetext={percent}
            onChange={(event) => setScale(event.currentTarget.valueAsNumber)}
          />
          <button
            type="button"
            title={workspace.larger}
            aria-label={workspace.larger}
            disabled={scale === max}
            onClick={() => setScale('increase')}
          >
            A+
          </button>
          <button
            type="button"
            className="zoom-reset"
            title={workspace.resetSize}
            aria-label={workspace.resetSize}
            onClick={() => setScale('reset')}
          >
            ↺
          </button>
        </div>
      )}
      <button
        type="button"
        ref={toggle}
        className="zoom-toggle"
        aria-expanded={open}
        title={workspace.fontSizeHint}
        aria-label={workspace.fontSize + ' ' + percent}
        onClick={() => setOpen(!open)}
      >
        Aa <span key={scale}>{percent}</span>
      </button>
    </div>
  );
}
