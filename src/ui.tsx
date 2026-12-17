import { diagnosticFailure } from '../shared/diagnostics';
import type { FeedbackMessage } from '../shared/feedback';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { DesktopRequestError } from './bridge';
import { useLanguage } from './i18n';
const icons = {
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  import: 'M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5',
  book: 'M4 5.5c3-1.5 5.7-1.4 8 .5 2.3-1.9 5-2 8-.5v13c-3-1.5-5.7-1.4-8 .5-2.3-1.9-5-2-8-.5v-13ZM12 6v13',
  sliders: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  language: 'M3 6h12m-6-3v3m3 0C11 11 8 14 4 16m2-7c1.5 3 3.6 5.3 6 7m1 4 4-9 4 9m-6.7-3h5.4',
  moon: 'M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 11v5m0-8h.01',
  chat: 'M20 11.5a7.8 7.8 0 0 1-8 7.5c-1.1 0-2.2-.2-3.1-.6L4 20l1.2-4A7 7 0 0 1 4 11.5a8 8 0 0 1 16 0Z',
  plus: 'M12 5v14M5 12h14',
  search: 'M20 20l-4-4m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  close: 'm6 6 12 12M18 6 6 18',
  back: 'm12 6-6 6 6 6m-6-6h14',
  right: 'm9 6 6 6-6 6',
  edit: 'M14 5l5 5M4 20l4.5-1 11-11a2.1 2.1 0 0 0-3-3l-11 11L4 20Z',
  copy: 'M8 8h12v13H8zM4 16H3V3h12v1',
  trash: 'M5 7h14M9 7V4h6v3m2 0-.8 13H7.8L7 7m3 4v5m4-5v5',
  page: 'M6 3h8l4 4v14H6V3Zm8 0v5h4M9 12h6m-6 4h6',
  people: 'M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM5 20v-2c0-3 2.7-4 7-4s7 1 7 4v2',
  spark: 'M12 2 14.4 9.6 22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4L12 2Z',
  outline: 'M9 5h11M9 12h11M9 19h11M4 5h.1M4 12h.1M4 19h.1',
  up: 'm6 14 6-6 6 6',
  down: 'm6 10 6 6 6-6',
  check: 'm5 12 4 4L19 6',
  folder: 'M3 7h7l2 2h9v11H3V7Z',
  attach: 'm9 15 6.6-6.6a2 2 0 0 1 2.8 2.8l-8.1 8.1a4 4 0 0 1-5.7-5.7l8.6-8.6',
  send: 'M12 19V5m-6 6 6-6 6 6',
  stop: 'M7 7h10v10H7Z',
  unavailable: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM6.4 17.6 17.6 6.4',
};
export function Icon({ name, size = 17 }: { name: keyof typeof icons; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
export function Dialog({
  title,
  kicker,
  close,
  children,
}: {
  title: string;
  kicker: string;
  close: () => void;
  children: ReactNode;
}) {
  const { actions } = useLanguage();
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="dialog-inner">
        <header className="dialog-header">
          <div>
            <p className="eyebrow">{kicker}</p>
            <h2 id={id}>{title}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label={actions.close}
            title={actions.close}
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}
export type DisplayFeedback = { message: string; requestId?: string; feedback?: FeedbackMessage };

export function ErrorText({ text }: { text?: string | DisplayFeedback }) {
  const { feedback } = useLanguage();
  const message = typeof text === 'string' ? text : feedback(text?.feedback, text?.message);
  return message ? (
    <p className="error" role="alert">
      {message}
    </p>
  ) : null;
}
export function errorDetails(error: unknown): DisplayFeedback {
  if (error instanceof DesktopRequestError)
    return { message: error.message, requestId: error.requestId, feedback: error.feedback };
  return diagnosticFailure(
    (error instanceof Error ? error.message : String(error)).replace(
      /^Error invoking remote method '[^']+': Error: /,
      '',
    ),
  );
}
export const norm = (text: string) => text.normalize('NFKC').trim().toLocaleLowerCase();
