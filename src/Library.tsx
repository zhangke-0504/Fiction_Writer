import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { BookSummary, LibraryView } from '../shared/contracts';
import { useLanguage } from './i18n';
import { api } from './bridge';
import type { UiRefreshContext } from '../shared/diagnostics';
import { startReload } from './diagnostics';
import { forgetBookModelPreferences } from './session-model-preferences';
import { Dialog, ErrorText, Icon, errorDetails, norm, type DisplayFeedback } from './ui';
import './library-actions.css';

export type LibraryPosition = { query: string; start: number; pageSize: number; firstBookId?: string };

function BookActions({
  title,
  edit,
  remove,
  openDirectory,
}: {
  title: string;
  edit: () => void;
  remove: () => void;
  openDirectory: () => void;
}) {
  const { actions } = useLanguage();
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const name = actions.bookActions(title);
  const entries = [
    { label: actions.edit, icon: 'edit', run: edit },
    { label: actions.delete, icon: 'trash', run: remove },
    { label: actions.openLocalDirectory, icon: 'folder', run: openDirectory },
  ] as const;
  return (
    <>
      <button
        type="button"
        className="icon-button book-actions-trigger"
        aria-label={name}
        title={name}
        aria-haspopup="menu"
        popoverTarget={id}
      >
        <span aria-hidden="true">…</span>
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        className="book-actions-menu"
        role="menu"
        aria-label={name}
        onToggle={(e) => {
          if (e.newState === 'open') e.currentTarget.querySelector('button')?.focus();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Tab') {
            e.currentTarget.hidePopover();
            return;
          }
          const items = Array.from(e.currentTarget.querySelectorAll('button'));
          const index = items.findIndex((item) => item === e.target);
          switch (e.key) {
            case 'ArrowDown':
              items[(index + 1) % items.length]?.focus();
              break;
            case 'ArrowUp':
              items[(index + items.length - 1) % items.length]?.focus();
              break;
            case 'Home':
              items[0]?.focus();
              break;
            case 'End':
              items.at(-1)?.focus();
              break;
            default:
              return;
          }
          e.preventDefault();
        }}
      >
        {entries.map(({ label, icon, run }) => (
          <button
            key={icon}
            type="button"
            role="menuitem"
            className={icon === 'trash' ? 'destructive' : undefined}
            tabIndex={-1}
            onClick={() => {
              menu.current?.hidePopover();
              run();
            }}
          >
            <Icon name={icon} size={15} />
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

export function Library({
  refresh,
  open,
  position,
  setPosition,
}: {
  refresh: UiRefreshContext;
  open: (id: string) => void;
  position: LibraryPosition;
  setPosition: (position: LibraryPosition) => void;
}) {
  const { actions, shell, feedback } = useLanguage();
  const { query } = position;
  const [view, setView] = useState<LibraryView>(),
    [create, setCreate] = useState(false),
    [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [error, setError] = useState<string | DisplayFeedback>(),
    [busy, setBusy] = useState(false);
  const results = useRef<HTMLDivElement>(null),
    list = useRef<HTMLElement>(null);
  const [capacity, setCapacity] = useState({ withFooter: 1, withoutFooter: 1 });
  const [createdId, setCreatedId] = useState<string>();

  useLayoutEffect(() => {
    const area = results.current!,
      node = list.current!;
    const measure = () => {
      const style = getComputedStyle(node);
      const areaStyle = getComputedStyle(area);
      const rowHeight = Number.parseFloat(style.getPropertyValue('--book-row-height'));
      const borderHeight =
        Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth);
      const available = area.getBoundingClientRect().height - borderHeight;
      const footer =
        Number.parseFloat(areaStyle.getPropertyValue('--library-footer-height')) +
        Number.parseFloat(areaStyle.getPropertyValue('--library-footer-gap'));
      const rows = (height: number) => Math.max(1, Math.floor(height / rowHeight));
      setCapacity({ withFooter: rows(available - footer), withoutFooter: rows(available) });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    measure();
    return () => observer.disconnect();
  }, []);

  const sync = async () => {
    const reload = startReload('library', { reason: 'user' });
    try {
      const result = await api.request<LibraryView>('library.list');
      result.completedBookDeletions?.forEach(forgetBookModelPreferences);
      setView(result);
      reload.finish('ok', { count: result.books.length, issueCount: result.diagnostics.length });
    } catch (error) {
      reload.finish('failed');
      throw error;
    }
  };
  useEffect(() => {
    let active = true;
    const reload = startReload('library', refresh);
    void api.request<LibraryView>('library.list').then(
      (v) => {
        if (active) {
          v.completedBookDeletions?.forEach(forgetBookModelPreferences);
          setView(v);
        }
        reload.finish(active ? 'ok' : 'superseded', {
          count: v.books.length,
          issueCount: v.diagnostics.length,
        });
      },
      (e) => {
        if (active) setError(errorDetails(e));
        reload.finish(active ? 'failed' : 'superseded');
      },
    );
    return () => {
      active = false;
    };
  }, [refresh]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const missing = (['title', 'summary'] as const).find(
      (field) => !String(form.get(field) ?? '').trim(),
    );
    if (missing) {
      setError(shell.requiredField(missing === 'title' ? shell.novelTitle : shell.summary));
      e.currentTarget.querySelector<HTMLElement>(`[name="${missing}"]`)?.focus();
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      const result = await api.request<Pick<BookSummary, 'id'>>('book.create', Object.fromEntries(form));
      await sync();
      setPosition({ query: '', start: 0, pageSize });
      setCreatedId(result.id);
      setCreate(false);
    } catch (e) {
      setError(errorDetails(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setError(undefined);
    try {
      await api.request('book.delete', { bookId: id });
      forgetBookModelPreferences(id);
    } catch (e) {
      setError(errorDetails(e));
      await sync().catch(() => {});
      return;
    }
    await sync().catch((e) => setError(errorDetails(e)));
  }
  async function openDirectory(id: string) {
    setError(undefined);
    try {
      await api.request('book.openDirectory', { bookId: id });
    } catch (e) {
      setError(errorDetails(e));
    }
  }
  const normalizedQuery = norm(query);
  const books =
    view?.books.filter((book) =>
      [book.title, book.author ?? ''].some((value) => norm(value).includes(normalizedQuery)),
    ) ?? [];
  const diagnosticCount = view?.diagnostics.length ?? 0;
  const showFooter = diagnosticCount > 0 || books.length > capacity.withoutFooter;
  const pageSize = showFooter ? capacity.withFooter : capacity.withoutFooter;
  const pageCount = Math.max(1, Math.ceil(books.length / pageSize));
  const anchorId = createdId ?? (pageSize !== position.pageSize ? position.firstBookId : undefined);
  const anchorIndex = anchorId ? books.findIndex((book) => book.id === anchorId) : -1;
  const page = Math.min(
    pageCount - 1,
    Math.floor((anchorIndex >= 0 ? anchorIndex : position.start) / pageSize),
  );
  const start = page * pageSize;
  const firstBookId = books[start]?.id;

  useLayoutEffect(() => {
    if (!view) return;
    if (
      start !== position.start ||
      pageSize !== position.pageSize ||
      firstBookId !== position.firstBookId
    )
      setPosition({ query, start, pageSize, firstBookId });
    if (createdId) setCreatedId(undefined);
  }, [createdId, firstBookId, pageSize, position, query, setPosition, start, view]);

  function showPage(next: number) {
    const start = next * pageSize;
    setPosition({ query, start, pageSize, firstBookId: books[start]?.id });
  }

  return (
    <div className="library page-container">
      <div className="page-heading">
        <div>
          <h1>{actions.library}</h1>
          <p className="muted">{shell.libraryDescription}</p>
        </div>
        <button
          className="primary"
          onClick={() => {
            setError(undefined);
            setCreate(true);
          }}
        >
          <Icon name="plus" />
          {actions.createBook}
        </button>
      </div>
      <div className="tabline">
        <span className="current-tab">
          {shell.personal} <small>{shell.librarySize(view?.books.length ?? 0)}</small>
        </span>
      </div>
      <label className="search-box">
        <Icon name="search" />
        <input
          aria-label={shell.searchLibrary}
          placeholder={shell.searchLibraryPlaceholder}
          value={query}
          onChange={(e) => setPosition({ query: e.target.value, start: 0, pageSize })}
        />
      </label>
      {!create && <ErrorText text={error} />}
      <div className="library-results" ref={results}>
        <section className="library-list surface" aria-label={shell.personalLibrary} ref={list}>
          {books.slice(start, start + pageSize).map((b) => (
            <article key={b.id} className="book-row">
              <div className="book-info">
                <button className="text-button book-title" title={b.title} onClick={() => open(b.id)}>
                  {b.title}
                </button>
                <p className="book-summary">{b.summary}</p>
                {(b.author || b.genre) && (
                  <small className="muted book-meta">
                    {[b.author, b.genre].filter(Boolean).join(' · ')}
                  </small>
                )}
              </div>
              <BookActions
                title={b.title}
                edit={() => open(b.id)}
                remove={() => void remove(b.id)}
                openDirectory={() => void openDirectory(b.id)}
              />
            </article>
          ))}
          {!books.length && (
            <div className="empty">
              <span className="book-mark">
                <Icon name={query ? 'search' : 'book'} size={23} />
              </span>
              <h2>{!view ? shell.libraryLoading : query ? shell.noMatchingNovels : shell.noNovels}</h2>
              <p>{query ? shell.searchLibraryHelp : shell.createNovelHelp}</p>
            </div>
          )}
        </section>
        {showFooter && (
          <footer className="library-foot">
            {diagnosticCount > 0 && (
              <button className="text-button muted" onClick={() => setDiagnosticsOpen(true)}>
                {actions.libraryDiagnostics} ({shell.number(diagnosticCount)})
              </button>
            )}
            {pageCount > 1 && (
              <nav aria-label={shell.libraryPagination} className="library-pagination">
                <button disabled={page === 0} onClick={() => showPage(page - 1)}>
                  {actions.previousPage}
                </button>
                <span aria-live="polite" className="muted">
                  {shell.libraryPage({ page: page + 1, total: pageCount })}
                </span>
                <button disabled={page + 1 === pageCount} onClick={() => showPage(page + 1)}>
                  {actions.nextPage}
                </button>
              </nav>
            )}
          </footer>
        )}
      </div>
      {diagnosticsOpen && (
        <Dialog
          title={actions.libraryDiagnostics}
          kicker={shell.personalLibrary}
          close={() => setDiagnosticsOpen(false)}
        >
          <div className="diagnostics">
            {view?.diagnostics.map((message, index) => {
              const details = view.diagnosticFeedback?.[index];
              const localized = feedback(details?.feedback);
              return (
                <p key={index}>{details && localized ? `${details.scope}: ${localized}` : message}</p>
              );
            })}
          </div>
        </Dialog>
      )}
      {create && (
        <Dialog
          title={actions.createBook}
          kicker={shell.personalLibrary}
          close={() => {
            if (!busy) {
              setCreate(false);
              setError(undefined);
            }
          }}
        >
          <form onSubmit={submit} className="form-grid" noValidate>
            <label className="wide">
              {shell.novelTitle} <span className="required">*</span>
              <input name="title" required autoFocus placeholder={shell.novelTitlePlaceholder} />
            </label>
            <label className="wide">
              {shell.summary} <span className="required">*</span>
              <textarea name="summary" required rows={4} placeholder={shell.summaryPlaceholder} />
            </label>
            <label>
              {shell.genre} <span className="muted">· {shell.optional}</span>
              <input name="genre" placeholder={shell.genrePlaceholder} />
            </label>
            <label>
              {shell.style} <span className="muted">· {shell.optional}</span>
              <input name="style" placeholder={shell.stylePlaceholder} />
            </label>
            <div className="wide">
              <ErrorText text={error} />
            </div>
            <footer className="wide dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setCreate(false);
                  setError(undefined);
                }}
              >
                {actions.cancel}
              </button>
              <button className="primary" disabled={busy}>
                <Icon name="plus" />
                {actions.createNovel}
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </div>
  );
}
