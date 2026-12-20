import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { bookFormats, type BookFormat } from '../shared/contracts';
import { Icon } from './ui';
import { useLanguage } from './i18n';

export function moveMenuFocus(e: KeyboardEvent<HTMLDivElement>) {
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)'),
  );
  const index = items.findIndex((item) => item === e.target);
  const keys: Record<string, number> = {
    ArrowDown: (index + 1) % items.length,
    ArrowUp: (index + items.length - 1) % items.length,
    Home: 0,
    End: items.length - 1,
  };
  const target = items[keys[e.key]];
  if (target) {
    e.preventDefault();
    target.focus();
  }
}

export function TransferFormatMenu({
  parent,
  disabled,
  onSelect,
}: {
  parent?: RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  onSelect: (format: BookFormat) => void;
}) {
  const id = useId();
  const { transfers } = useLanguage();
  const direction = parent ? 'export' : 'import';
  const label = transfers[direction];
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  const cancelClose = () => window.clearTimeout(timer.current);
  useEffect(() => cancelClose, []);
  useEffect(() => {
    if (disabled) panel.current?.hidePopover();
  }, [disabled]);
  function open(focus: boolean) {
    cancelClose();
    const menu = panel.current;
    const button = trigger.current;
    if (!menu || !button || button.disabled) return;
    if (!menu.matches(':popover-open')) menu.showPopover({ source: button });
    if (focus) menu.querySelector('button')?.focus();
  }
  function leave() {
    cancelClose();
    timer.current = window.setTimeout(() => {
      const menu = panel.current;
      if (menu && !menu.matches(':focus-within, :hover') && !trigger.current?.matches(':hover'))
        menu.hidePopover();
    }, 200);
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        role={parent ? 'menuitem' : undefined}
        tabIndex={parent ? -1 : undefined}
        aria-haspopup="menu"
        aria-controls={id}
        aria-expanded={expanded}
        disabled={disabled}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') open(false);
        }}
        onPointerLeave={leave}
        onClick={() => open(true)}
        onKeyDown={(e) => {
          if (e.key === (parent ? 'ArrowRight' : 'ArrowDown')) {
            e.preventDefault();
            e.stopPropagation();
            open(true);
          } else if (e.key === 'Tab') panel.current?.hidePopover();
        }}
      >
        <Icon name={direction} size={parent ? 15 : undefined} />
        {label}
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        className="book-actions-menu book-formats"
        onPointerEnter={cancelClose}
        onPointerLeave={leave}
        onToggle={(e) => {
          setExpanded(e.newState === 'open');
          if (e.newState === 'closed') cancelClose();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' || (parent && e.key === 'ArrowLeft')) {
            e.preventDefault();
            e.currentTarget.hidePopover();
            trigger.current?.focus();
          } else if (e.key === 'Tab') {
            e.currentTarget.hidePopover();
            parent?.current?.hidePopover();
          } else moveMenuFocus(e);
        }}
      >
        {bookFormats.map((format) => (
          <button
            key={format}
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              panel.current?.hidePopover();
              parent?.current?.hidePopover();
              onSelect(format);
            }}
          >
            {format.toUpperCase()}
          </button>
        ))}
      </div>
    </>
  );
}
