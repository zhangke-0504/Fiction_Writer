import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLanguage } from './i18n';
import { api, duplicateBook, transferApi } from './bridge';
import { useTransfer } from './TransferProvider';
import {
  compareBooks,
  type BookSummary,
  type LibraryView,
  type TrashedBook,
  importTarget,
  canCancelTransfer,
  transferActive,
  type TransferProblem,
  type TransferTask,
  type PersonalBook,
  bookFormats,
} from '../shared/contracts';
import { isReadCancelled, useViewReads, type ViewRefresh } from './view-reads';
import { startReload } from './diagnostics';
import { forgetBookReadingPosition } from './book-reading-position';
import { forgetBookModelPreferences } from './session-model-preferences';
import { Dialog, ErrorText, Icon, errorDetails, norm, type DisplayFeedback } from './ui';
import './library-actions.css';

export type LibraryPosition = { query: string; start: number; pageSize: number; firstBookId?: string };

// Keep sorting and search independent of the progress counters in transfer snapshots.
function useImportRows(active: TransferTask[]): PersonalBook[] {
  const previous = useRef<PersonalBook[]>([]);
  const imports = active.filter((task) => task.direction === 'import');
  const rows =
    imports.length === previous.current.length &&
    imports.every((item, index) => {
      const row = previous.current[index];
      return (
        row.id === item.bookId &&
        row.title === item.title &&
        row.author === item.author &&
        row.createdAt === item.createdAt
      );
    })
      ? previous.current
      : imports.map(({ bookId: id, title, author, createdAt }) => ({
          id,
          title,
          author,
          createdAt,
          summary: '',
          lastEditedAt: null,
        }));
  useLayoutEffect(() => {
    previous.current = rows;
  }, [rows]);
  return rows;
}

function isTrashedBook(book: BookSummary): book is TrashedBook {
  return 'pendingPurge' in book;
}

function BookActions({
  title,
  edit,
  duplicate,
  remove,
  openDirectory,
  exportBook,
  exporting,
}: {
  title: string;
  edit: () => void;
  duplicate: () => void;
  remove: () => void;
  openDirectory: () => void;
  exportBook: () => void;
  exporting: boolean;
}) {
  const { actions, transfers } = useLanguage();
  const formats = useId();
  const submenu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const name = actions.bookActions(title);
  const entries = [
    { label: actions.edit, icon: 'edit', run: edit },
    { label: actions.duplicateBook, icon: 'copy', run: duplicate },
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
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
          );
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
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          popoverTarget={formats}
          aria-haspopup="menu"
          ref={trigger}
          disabled={exporting}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              trigger.current?.click();
            }
          }}
        >
          <Icon name="export" size={15} />
          {transfers.export}
        </button>
      </div>
      <div
        ref={submenu}
        id={formats}
        popover="auto"
        role="menu"
        aria-label={transfers.export}
        className="book-actions-menu book-formats"
        onToggle={(e) => {
          if (e.newState === 'open') e.currentTarget.querySelector('button')?.focus();
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'Escape') {
            e.preventDefault();
            e.currentTarget.hidePopover();
            trigger.current?.focus();
          }
          if (e.key === 'Tab') {
            e.currentTarget.hidePopover();
            menu.current?.hidePopover();
          }
        }}
      >
        {bookFormats.map((format) => (
          <button
            key={format}
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              submenu.current?.hidePopover();
              menu.current?.hidePopover();
              exportBook();
            }}
          >
            {format.toUpperCase()}
          </button>
        ))}
      </div>
    </>
  );
}

export function Library({
  saves,
  checks,
  refresh,
  open,
  position: personalPosition,
  setPosition: setPersonalPosition,
  onLoaded,
}: {
  refresh: ViewRefresh;
  checks: { requested: number; accepted: number };
  saves: import('./manuscript-saves').ManuscriptSaves;
  open: (book: BookSummary) => void;
  position: LibraryPosition;
  setPosition: (position: LibraryPosition) => void;
  onLoaded: (view: LibraryView) => void;
}) {
  const { actions, shell, feedback, transfers } = useLanguage();
  const { snapshot } = useTransfer();
  const active = snapshot.tasks.filter(transferActive);
  const [problem, setProblem] = useState<TransferProblem>();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const failed = snapshot.tasks.find((t) => t.problem && !dismissed.includes(t.taskId));
  const transferError = problem
    ? transfers.problem[problem]
    : failed?.problem
      ? failed.title + ' · ' + transfers.problem[failed.problem]
      : undefined;
  const tooltip = useId();
  const [tab, setTab] = useState<'personal' | 'trash'>('personal');
  const [trashPosition, setTrashPosition] = useState<LibraryPosition>({
    query: '',
    start: 0,
    pageSize: 1,
  });
  const [confirmPurge, setConfirmPurge] = useState<TrashedBook>();
  const [inProgress, setInProgress] = useState<string>();
  const [notice, setNotice] = useState('');
  const reads = useViewReads('library', refresh);
  const local = useRef(0);
  const current = useRef<{ result: Promise<LibraryView>; release(): void } | undefined>(undefined);
  const mounted = useRef(false);
  const latest = useRef({ reads, refresh });
  useLayoutEffect(() => {
    latest.current = { reads, refresh };
  }, [reads, refresh]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      current.current?.release();
      current.current = undefined;
    };
  }, [reads]);
  const copySequence = useRef(0);
  const tabId = useId();
  const position = tab === 'trash' ? trashPosition : personalPosition;
  const setPosition = tab === 'trash' ? setTrashPosition : setPersonalPosition;
  const { query } = position;
  const [view, setView] = useState<LibraryView>(),
    [create, setCreate] = useState(false),
    [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [error, setError] = useState<string | DisplayFeedback>(),
    [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState<DisplayFeedback>();
  const results = useRef<HTMLDivElement>(null),
    list = useRef<HTMLElement>(null);
  const [capacity, setCapacity] = useState({ withFooter: 1, withoutFooter: 1 });
  const [createdId, setCreatedId] = useState<string>();

  useEffect(() => {
    if (view) {
      window.fw.readMetric?.('libraryReady');
      onLoaded(view);
    }
  }, [view, onLoaded]);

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
  }, [tab]);

  async function load(user = false) {
    if (!mounted.current) return;
    const { reads, refresh } = latest.current;
    const requested = checks.requested;
    const trigger = user ? { ...refresh, reason: 'user' as const } : refresh;
    const reload = startReload('library', trigger);
    if (user) local.current++;
    const ticket = reads.read<LibraryView>(
      'library.list',
      {},
      { ...trigger, reconcile: requested > checks.accepted },
      { cause: local.current },
    );
    const previous = current.current;
    current.current = ticket;
    previous?.release();
    try {
      const result = await ticket.result;
      const valid = current.current === ticket && latest.current.refresh === refresh;
      if (valid) {
        checks.accepted = Math.max(checks.accepted, requested);
        setReadError(undefined);
        result.completedBookDeletions?.forEach((id) => {
          forgetBookModelPreferences(id);
          forgetBookReadingPosition(id);
        });
        setView(result);
      }
      reload.finish(valid ? 'ok' : 'superseded', {
        count: result.books.length,
        issueCount: result.diagnostics.length,
      });
    } catch (error) {
      const valid =
        current.current === ticket && latest.current.refresh === refresh && !isReadCancelled(error);
      reload.finish(valid ? 'failed' : 'superseded');
      if (!valid) return;
      if (user) throw error;
      setReadError(errorDetails(error));
    }
  }
  async function sync() {
    // A notification can supersede an action's reload. Wait for the replacement
    // too so the pagination anchor is applied against the published list.
    const operation = load(true);
    let active = current.current;
    await operation;
    while (current.current && active !== current.current) {
      active = current.current;
      try {
        await active.result;
      } catch (error) {
        if (current.current === active && !isReadCancelled(error)) throw error;
      }
    }
  }
  useEffect(() => {
    void load();
  }, [reads, refresh]);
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
      setPersonalPosition({ query: '', start: 0, pageSize });
      setTab('personal');
      setCreatedId(result.id);
      setCreate(false);
    } catch (e) {
      setError(errorDetails(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy(bookId: string) {
    setError(undefined);
    setNotice('');
    const sequence = ++copySequence.current;
    try {
      const pending = await duplicateBook({ bookId });
      if (copySequence.current !== sequence) return;
      setView((prev) => {
        if (
          !prev ||
          prev.books.some((book) => book.id === pending.id) ||
          prev.pendingCopies?.some((book) => book.id === pending.id) ||
          prev.copyFailure?.id === pending.id
        )
          return prev;
        return {
          ...prev,
          pendingCopies: [...(prev.pendingCopies ?? []), pending],
          copyFailure: undefined,
        };
      });
      setCreatedId(pending.id);
      await sync();
    } catch (e) {
      if (copySequence.current === sequence) setError(errorDetails(e));
    }
  }
  async function mutate(method: 'book.delete' | 'book.restore' | 'book.purge', id: string) {
    if (inProgress) return;
    setError(undefined);
    setNotice('');
    setInProgress(id);
    const pause = saves.pause(saves.forBook(id));
    try {
      await pause.ready;
      await api.request(method, { bookId: id });
      saves.invalidate(id);
      if (method === 'book.purge') {
        forgetBookModelPreferences(id);
        forgetBookReadingPosition(id);
      }
      setNotice(
        method === 'book.delete'
          ? shell.trashMoved
          : method === 'book.restore'
            ? shell.trashRestored
            : shell.trashPurged,
      );
      await sync();
    } catch (e) {
      setError(errorDetails(e));
      await sync().catch(() => {});
    } finally {
      pause.resume();
      setInProgress(undefined);
    }
  }
  function selectTab(next: 'personal' | 'trash') {
    if (next === tab) return;
    copySequence.current++;
    setError(undefined);
    setNotice('');
    setTab(next);
  }
  async function openDirectory(id: string) {
    setError(undefined);
    try {
      await api.request('book.openDirectory', { bookId: id });
    } catch (e) {
      setError(errorDetails(e));
    }
  }
  const target = importTarget(tab);
  async function startTransfer(bookId?: string) {
    if (!target) return;
    setProblem(undefined);
    const requestKey = crypto.randomUUID();
    try {
      const result = await transferApi.start(
        bookId
          ? { direction: 'export', bookId, format: 'txt', requestKey }
          : { direction: 'import', target, format: 'txt', requestKey },
      );
      if (result && 'problem' in result) setProblem(result.problem);
    } catch {
      setProblem('io');
    }
  }
  const normalizedQuery = norm(query);
  const failedCopy = tab === 'personal' && view?.copyFailure;
  const copyError = failedCopy
    ? failedCopy.reason === 'sourceChanged'
      ? shell.bookCopyConflict(failedCopy.title)
      : shell.bookCopyFailed(failedCopy.title)
    : undefined;
  const imports = useImportRows(active);
  const personal = useMemo(
    () =>
      [
        ...(view?.books ?? []),
        ...(view?.pendingCopies ?? []),
        ...imports.filter((item) => !view?.books.some((book) => book.id === item.id)),
      ].sort(compareBooks),
    [view, imports],
  );
  const books = useMemo(
    () =>
      (tab === 'trash' ? view?.trash : personal)?.filter((book) =>
        [book.title, book.author ?? ''].some((value) => norm(value).includes(normalizedQuery)),
      ) ?? [],
    [tab, view, personal, normalizedQuery],
  );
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
    copySequence.current++;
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
        <div className="library-heading-actions">
          {target && (
            <span className="import-trigger">
              <button type="button" aria-describedby={tooltip} onClick={() => void startTransfer()}>
                <Icon name="import" />
                {transfers.import}
              </button>
              <span role="tooltip" id={tooltip}>
                {transfers.formats}
              </span>
            </span>
          )}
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
      </div>
      <div className="tabline" role="tablist" aria-label={actions.library}>
        {(['personal', 'trash'] as const).map((name) => (
          <button
            type="button"
            key={name}
            id={`${tabId}-${name}`}
            role="tab"
            aria-selected={tab === name}
            aria-controls={`${tabId}-panel`}
            tabIndex={tab === name ? 0 : -1}
            className="library-tab"
            onClick={() => selectTab(name)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next =
                event.key === 'Home'
                  ? 'personal'
                  : event.key === 'End'
                    ? 'trash'
                    : name === 'trash'
                      ? 'personal'
                      : 'trash';
              event.currentTarget.parentElement
                ?.querySelectorAll('button')
                [next === 'personal' ? 0 : 1]?.focus();
              selectTab(next);
            }}
          >
            {name === 'trash' ? shell.libraryTrash : shell.personal}
            <small>
              {shell.librarySize((name === 'trash' ? view?.trash.length : personal.length) ?? 0)}
            </small>
          </button>
        ))}
      </div>
      <label className="search-box">
        <Icon name="search" />
        <input
          aria-label={shell.searchLibrary}
          placeholder={shell.searchLibraryPlaceholder}
          value={query}
          onChange={(e) => {
            copySequence.current++;
            setPosition({ query: e.target.value, start: 0, pageSize });
          }}
        />
      </label>
      {!create && <ErrorText text={error ?? readError ?? copyError} />}
      {!create && transferError && (
        <div className="error transfer-error" role="alert">
          <span>{transferError}</span>
          <button
            type="button"
            className="icon-button"
            aria-label={actions.close}
            onClick={() => {
              if (problem) setProblem(undefined);
              else if (failed) setDismissed([...dismissed, failed.taskId]);
            }}
          >
            <Icon name="close" />
          </button>
        </div>
      )}
      <span className="library-announcement" role="status">
        {notice}
      </span>
      <div
        className="library-results"
        ref={results}
        id={`${tabId}-panel`}
        role="tabpanel"
        aria-labelledby={`${tabId}-${tab}`}
      >
        <section
          className={`library-list surface ${tab === 'trash' ? 'trash-list' : 'personal-list'}`}
          aria-label={tab === 'trash' ? shell.libraryTrash : shell.personalLibrary}
          ref={list}
        >
          {books.slice(start, start + pageSize).map((b) => {
            const task = active.find((t) => t.bookId === b.id);
            const importing = task?.direction === 'import';
            return (
              <article key={b.id} data-book-id={b.id} className="book-row">
                <div className="book-info">
                  {isTrashedBook(b) || importing || 'copying' in b ? (
                    <span className="book-title" title={b.title}>
                      {b.title}
                    </span>
                  ) : (
                    <button className="text-button book-title" title={b.title} onClick={() => open(b)}>
                      {b.title}
                    </button>
                  )}
                  {task ? (
                    <p className="book-summary" role="status">
                      {transfers[task.direction]} · {transfers.phase[task.phase]}
                      {task.total !== undefined && task.total > 0
                        ? ' ' + task.done + ' / ' + task.total
                        : ''}
                    </p>
                  ) : (
                    <p className="book-summary">{b.summary}</p>
                  )}
                  {isTrashedBook(b) ? (
                    <small className="muted book-meta">
                      {b.trashedAt ? (
                        <time dateTime={b.trashedAt}>{shell.trashMovedAt(b.trashedAt)}</time>
                      ) : (
                        shell.trashUnknownDate
                      )}
                      {b.pendingPurge && <span className="trash-pending"> · {shell.trashPending}</span>}
                    </small>
                  ) : (
                    <>
                      {(b.author || b.genre) && (
                        <small className="muted book-meta">
                          {[b.author, b.genre].filter(Boolean).join(' · ')}
                        </small>
                      )}
                      {'copying' in b ? (
                        <small className="muted book-meta" role="status">
                          {shell.bookCopying}
                        </small>
                      ) : (
                        <time className="muted book-meta" dateTime={b.lastEditedAt ?? b.createdAt}>
                          {b.lastEditedAt
                            ? shell.bookEditedAt(b.lastEditedAt)
                            : shell.bookCreatedAt(b.createdAt)}
                        </time>
                      )}
                    </>
                  )}
                </div>
                {task && canCancelTransfer(task) && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => void transferApi.cancel(task.taskId).catch(() => setProblem('io'))}
                  >
                    {transfers.cancel}
                  </button>
                )}
                {isTrashedBook(b) ? (
                  <div className="trash-actions">
                    {!b.pendingPurge && (
                      <button
                        type="button"
                        disabled={!!inProgress}
                        onClick={() => void mutate('book.restore', b.id)}
                      >
                        {shell.trashRestore}
                      </button>
                    )}
                    <button
                      type="button"
                      className="destructive"
                      disabled={!!inProgress}
                      onClick={() => setConfirmPurge(b)}
                    >
                      {b.pendingPurge ? shell.trashRetry : shell.trashClean}
                    </button>
                  </div>
                ) : importing || 'copying' in b ? (
                  <span className="book-copy-spinner" aria-hidden="true" />
                ) : (
                  <BookActions
                    title={b.title}
                    edit={() => open(b)}
                    duplicate={() => void copy(b.id)}
                    remove={() => void mutate('book.delete', b.id)}
                    openDirectory={() => void openDirectory(b.id)}
                    exporting={!!task}
                    exportBook={() => void startTransfer(b.id)}
                  />
                )}
              </article>
            );
          })}
          {!books.length && (
            <div className="empty">
              <span className="book-mark">
                <Icon name={query ? 'search' : tab === 'trash' ? 'trash' : 'book'} size={23} />
              </span>
              <h2>
                {!view
                  ? shell.libraryLoading
                  : query
                    ? shell.noMatchingNovels
                    : tab === 'trash'
                      ? shell.trashEmpty
                      : shell.noNovels}
              </h2>
              <p>
                {query
                  ? shell.searchLibraryHelp
                  : tab === 'trash'
                    ? shell.trashEmptyHelp
                    : shell.createNovelHelp}
              </p>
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
      {confirmPurge && (
        <Dialog
          title={shell.trashConfirmTitle}
          kicker={shell.libraryTrash}
          close={() => setConfirmPurge(undefined)}
        >
          <p className="trash-warning">{shell.trashConfirmText(confirmPurge.title)}</p>
          <footer className="dialog-actions">
            <button type="button" autoFocus onClick={() => setConfirmPurge(undefined)}>
              {actions.cancel}
            </button>
            <button
              type="button"
              className="destructive trash-confirm"
              onClick={() => {
                setConfirmPurge(undefined);
                void mutate('book.purge', confirmPurge.id);
              }}
            >
              {shell.trashConfirmTitle}
            </button>
          </footer>
        </Dialog>
      )}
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
