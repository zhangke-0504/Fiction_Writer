import { useLayoutEffect, useRef, useState } from 'react';
import { useLanguage } from './i18n';

type Props = {
  label: string;
  controls: string;
  edge: 'left' | 'right';
  width: number;
  min: number;
  max: number;
  onResize: (width: number | undefined, commit: boolean) => void;
};

export function PaneSeparator({ label, controls, edge, width, min, max, onResize }: Props) {
  const { shell } = useLanguage();
  const drag = useRef<{ pointer: number; x: number; width: number; latestX: number; frame?: number }>(
    null,
  );
  const [dragging, setDragging] = useState(false);
  const sign = edge === 'right' ? 1 : -1;
  const clamp = (value: number) => Math.min(max, Math.max(min, Math.round(value)));
  const applyPosition = useRef((value: number) => onResize(clamp(value), false));
  useLayoutEffect(() => {
    applyPosition.current = (value: number) => onResize(clamp(value), false);
  });
  useLayoutEffect(
    () => () => {
      if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
      drag.current = null;
    },
    [],
  );

  function finish(width?: number) {
    if (drag.current?.frame !== undefined) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
    setDragging(false);
    onResize(width, true);
  }

  return (
    <div
      className="pane-separator"
      data-dragging={dragging || undefined}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-controls={controls}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={shell.pixels(width)}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, x: event.clientX, latestX: event.clientX, width };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start?.pointer !== event.pointerId) return;
        start.latestX = event.clientX;
        start.frame ??= requestAnimationFrame(() => {
          start.frame = undefined;
          if (drag.current === start)
            applyPosition.current(start.width + sign * (start.latestX - start.x));
        });
      }}
      onPointerUp={(event) => {
        const start = drag.current;
        if (start?.pointer !== event.pointerId) return;
        const next = clamp(start.width + sign * (event.clientX - start.x));
        finish(next === start.width ? undefined : next);
      }}
      onPointerCancel={(event) => {
        if (drag.current?.pointer === event.pointerId) finish();
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointer === event.pointerId) finish();
      }}
      onKeyDown={(event) => {
        if (drag.current || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
        event.preventDefault();
        const next = clamp(width + sign * (event.key === 'ArrowRight' ? 12 : -12));
        if (next !== width) onResize(next, true);
      }}
    />
  );
}
