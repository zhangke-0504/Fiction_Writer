import { createRoot } from 'react-dom/client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BookSummary, LibraryView, ModelProfile } from '../shared/contracts';
import { bookDreamsStartMethod, type BookDreamProfileChoices } from '../shared/rpc';
import type { EditReviewScope } from '../shared/edit-review';
import { InterfaceLanguageContext, languageRegistry, useLanguage } from './i18n';
import { useRuntime } from './runtime';
import { api, reportTheme } from './bridge';
import { defaultSettingsCategory, Settings, type SettingsCategory } from './Settings';
import {
  CompletionProfileContext,
  readCompletionPreferences,
  saveCompletionPreferences,
} from './completion-preferences';
import {
  readInterfacePreferences,
  saveInterfacePreferences,
  ThemeContext,
  type InterfacePreferences,
} from './interface-preferences';
import { Library, type LibraryPosition } from './Library';
import { Workspace, type ActiveChapter, type ActiveDocument } from './Workspace';
import { Harness } from './Harness';
import { PaneSeparator } from './PaneSeparator';
import { Icon } from './ui';
import darkBrand from './assets/brand/fiction-writer-brand-dark.svg?no-inline';
import lightBrand from './assets/brand/fiction-writer-brand-light.svg?no-inline';
import { useEditReview } from './use-edit-review';
import { Drafts } from './workspace-drafts';
import { readModelPreferences, rememberLastSessionModel } from './session-model-preferences';
import {
  readWorkspacePreferences,
  saveWorkspacePreferences,
  workspaceSidebarBounds,
  type Sidebar,
} from './workspace-layout';
import '@fontsource-variable/noto-sans-sc';
import './tokens.css';
import './styles.css';

const noProfiles: ModelProfile[] = [];
type CompletionVisit = { bookId: string; profileId?: string; restoreProfileId?: string };

function startBookDreams(library: LibraryView) {
  const choices: BookDreamProfileChoices = {};
  for (const { id } of [...library.books, ...library.trash]) {
    const { recent, lastSession, sessions } = readModelPreferences(id);
    const candidates = [recent, lastSession?.profileId, ...Object.values(sessions).reverse()];
    const saved = candidates.filter((profile): profile is string => !!profile);
    if (saved.length) choices[id] = [...new Set(saved)];
  }
  void api.request<void>(bookDreamsStartMethod, choices).catch(() => {});
}

function App({
  display,
  setDisplay,
}: {
  display: InterfacePreferences;
  setDisplay: (preferences: InterfacePreferences) => void;
}) {
  const { actions, shell } = useLanguage();
  const [openedBook, setBook] = useState<Pick<BookSummary, 'id' | 'title'>>(),
    [open, setOpen] = useState(false),
    [settings, setSettings] = useState<SettingsCategory>();
  const bookId = openedBook?.id;
  const [chapter, setChapter] = useState<ActiveChapter>(),
    [savedProfiles, setProfiles] = useState<ModelProfile[]>();
  const profiles = savedProfiles ?? noProfiles;
  const [completion, setCompletion] = useState(readCompletionPreferences);
  const [completionVisit, setCompletionVisit] = useState<CompletionVisit>();
  const [libraryPosition, setLibraryPosition] = useState<LibraryPosition>({
    query: '',
    start: 0,
    pageSize: 1,
  });
  const editorBook = settings ? undefined : bookId;
  const completionProfile =
    completion.enabled && completionVisit?.bookId === editorBook
      ? profiles.find((profile) => profile.id === completionVisit?.profileId)
      : undefined;
  const onCompletionSession = useCallback(
    (bookId: string, sessionId: string, profileId: string) => {
      rememberLastSessionModel(bookId, { sessionId, profileId });
      setCompletionVisit((visit) => {
        if (visit?.bookId !== bookId || visit.profileId) return visit;
        const restored = profiles.find((profile) => profile.id === visit.restoreProfileId);
        return { bookId, profileId: restored?.id ?? profileId };
      });
    },
    [profiles],
  );
  const aiOpen = open && !!editorBook;
  const desktop = useRef<HTMLDivElement>(null);
  const [desktopWidth, setDesktopWidth] = useState(() => document.documentElement.clientWidth);
  const [preferences, setPreferences] = useState(readWorkspacePreferences);
  const [sizing, setSizing] = useState<{ side: Sidebar; width: number }>();
  const bounds = workspaceSidebarBounds(desktopWidth, aiOpen);
  const navWidth = Math.min(bounds.nav.max, sizing?.side === 'nav' ? sizing.width : preferences.nav);
  const aiWidth = Math.min(bounds.ai.max, sizing?.side === 'ai' ? sizing.width : preferences.ai);
  const { view, ready, refresh, error } = useRuntime(editorBook);
  const [drafts] = useState(() => new Drafts());
  const [reviewSession, setReviewSession] = useState<EditReviewScope>();
  const [reviewDocument, setReviewDocument] = useState<ActiveDocument>();
  const panelSessionId =
    aiOpen && reviewSession?.bookId === editorBook ? reviewSession?.sessionId : undefined;
  const activeRuns = view.sessions.flatMap(({ session, run }) =>
    session.bookId === editorBook && !session.missing && run?.status === 'running' ? [run.id] : [],
  );
  const { editorReview, panelReview } = useEditReview({
    bookId: editorBook,
    panelSessionId,
    activeRuns,
    document: reviewDocument?.bookId === editorBook ? reviewDocument?.doc : undefined,
    previewOnly: reviewDocument?.bookId === editorBook && !!reviewDocument?.previewOnly,
    refresh,
    drafts,
  });
  const settingsOpen = settings !== undefined;
  useLayoutEffect(() => {
    const node = desktop.current!;
    const measure = () => setDesktopWidth(node.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => saveWorkspacePreferences(preferences), [preferences]);
  useLayoutEffect(() => saveCompletionPreferences(completion), [completion]);
  useLayoutEffect(() => {
    if (!savedProfiles) return;
    setCompletionVisit((visit) => {
      if (!visit?.restoreProfileId) return visit;
      const profile = savedProfiles.find(({ id }) => id === visit.restoreProfileId);
      return { bookId: visit.bookId, profileId: profile?.id };
    });
  }, [savedProfiles]);
  useLayoutEffect(() => {
    setSizing(undefined);
  }, [editorBook, aiOpen]);
  function resizeSidebar(side: Sidebar, width: number | undefined, commit: boolean) {
    if (commit || width === undefined) {
      setSizing(undefined);
      if (width !== undefined) setPreferences((current) => ({ ...current, [side]: width }));
      return;
    }
    setSizing((current) =>
      current?.side === side && current.width === width ? current : { side, width },
    );
  }
  useEffect(() => {
    api.diagnostic('ui.ready', {});
    const error = () => api.diagnostic('ui.error', { reason: 'exception' });
    const rejection = () => api.diagnostic('ui.error', { reason: 'unhandled_rejection' });
    window.addEventListener('error', error);
    window.addEventListener('unhandledrejection', rejection);
    return () => {
      window.removeEventListener('error', error);
      window.removeEventListener('unhandledrejection', rejection);
    };
  }, []);
  useEffect(() => {
    api.diagnostic('ui.section', {
      section: settingsOpen ? 'settings' : bookId ? 'book' : 'library',
      workspaceRef: settingsOpen ? undefined : bookId,
    });
  }, [settingsOpen, bookId]);
  useEffect(() => {
    if (open && editorBook)
      api.diagnostic('ui.section', { section: 'harness', workspaceRef: editorBook });
  }, [open, editorBook]);
  const previews = view.sessions.flatMap(({ run }) =>
    run?.status === 'running' && run.preview && run.preview.bookId === editorBook ? [run.preview] : [],
  );
  const dreamLibrary = useRef<LibraryView | undefined>(undefined);
  const onLibraryLoaded = useCallback((library: LibraryView) => {
    const first = dreamLibrary.current === undefined;
    dreamLibrary.current = library;
    if (first) startBookDreams(library);
  }, []);
  const profileLoad = useRef(0);
  const loadProfiles = useCallback(() => {
    const load = ++profileLoad.current;
    void api.request<ModelProfile[]>('profiles.list').then(
      (items) => {
        if (load === profileLoad.current) setProfiles(items);
      },
      () => {},
    );
  }, []);
  function onProfileSaved(profile: ModelProfile) {
    setProfiles((current) => [...(current ?? []).filter(({ id }) => id !== profile.id), profile]);
    loadProfiles();
  }
  async function removeProfile(id: string) {
    const remaining = await api.request<ModelProfile[]>('profiles.delete', { id });
    setProfiles(remaining);
    // Reconcile newer changes if a notification arrived while this request was in flight.
    loadProfiles();
    return remaining;
  }
  useEffect(() => {
    loadProfiles();
    return api.subscribe((e) => {
      if (e.type === 'backend-reset') {
        setProfiles(undefined);
        if (dreamLibrary.current) startBookDreams(dreamLibrary.current);
      }
      if (e.type === 'profiles-change' || e.type === 'backend-reset') loadProfiles();
    });
  }, [loadProfiles]);
  const back = () => {
    setCompletionVisit(undefined);
    setOpen(false);
    setBook(undefined);
    setSettings(undefined);
  };
  const showSettings = (category: SettingsCategory = defaultSettingsCategory) => {
    setCompletionVisit(undefined);
    setOpen(false);
    setSettings(category);
  };
  useEffect(() => {
    if (!editorBook) return;
    const toggle = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.altKey && (event.code === 'KeyI' || event.key.toLowerCase() === 'i')) {
        event.preventDefault();
        if (!event.repeat) setOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', toggle);
    return () => window.removeEventListener('keydown', toggle);
  }, [editorBook]);
  return (
    <div className="app">
      <header className="topbar">
        <button className="brand text-button" onClick={back}>
          <img
            className="brand-icon"
            src={display.theme === 'dark' ? darkBrand : lightBrand}
            width={24}
            height={24}
            alt=""
            draggable={false}
          />
          <strong>Fiction Writer</strong>
        </button>
        <nav aria-label={shell.mainNavigation}>
          <button
            className={!settingsOpen && !bookId ? 'active' : ''}
            lang={display.language}
            onClick={back}
          >
            <Icon name="book" />
            {actions.library}
          </button>
          <button
            className={settingsOpen ? 'active' : ''}
            lang={display.language}
            onClick={() => showSettings()}
          >
            <Icon name="sliders" />
            {actions.settings}
          </button>
        </nav>
        <div className="topbar-end">
          {editorBook && (
            <button
              className={open ? 'pressed' : ''}
              title="Ctrl+Alt+I"
              aria-pressed={open}
              onClick={() => setOpen((value) => !value)}
            >
              <Icon name="chat" />
              AI
            </button>
          )}
        </div>
      </header>
      <div
        className={`desktop-grid ${aiOpen ? 'with-harness' : ''}`}
        ref={desktop}
        style={aiOpen ? { gridTemplateColumns: `minmax(0, 1fr) 1px ${aiWidth}px` } : undefined}
      >
        <main aria-label={settingsOpen ? shell.settingsContent : undefined}>
          {settings ? (
            <Settings
              category={settings}
              setCategory={setSettings}
              profiles={profiles}
              onProfileSaved={onProfileSaved}
              removeProfile={removeProfile}
              display={display}
              setDisplay={setDisplay}
              completion={completion}
              setCompletion={setCompletion}
            />
          ) : openedBook ? (
            <CompletionProfileContext.Provider value={completionProfile}>
              <Workspace
                key={openedBook.id}
                bookId={openedBook.id}
                bookTitle={openedBook.title}
                refresh={refresh}
                previews={previews}
                back={back}
                drafts={drafts}
                onChapter={setChapter}
                onDocument={setReviewDocument}
                editReview={editorReview}
                layout={{
                  mode: preferences.mode,
                  setMode: (mode) => setPreferences((current) => ({ ...current, mode })),
                  navWidth,
                  navMin: bounds.nav.min,
                  navMax: bounds.nav.max,
                  resizeNav: (width, commit) => resizeSidebar('nav', width, commit),
                }}
              />
            </CompletionProfileContext.Provider>
          ) : (
            <Library
              refresh={refresh}
              position={libraryPosition}
              setPosition={setLibraryPosition}
              onLoaded={onLibraryLoaded}
              open={({ id, title }) => {
                const remembered = readModelPreferences(id).lastSession?.profileId;
                const profile = savedProfiles?.find((profile) => profile.id === remembered);
                setCompletionVisit({
                  bookId: id,
                  profileId: profile?.id,
                  restoreProfileId: savedProfiles ? undefined : remembered,
                });
                setOpen(false);
                setBook({ id, title });
              }}
            />
          )}
        </main>
        {aiOpen && (
          <PaneSeparator
            label={shell.resizeAi}
            controls="harness-sidebar"
            edge="left"
            width={aiWidth}
            min={bounds.ai.min}
            max={bounds.ai.max}
            onResize={(width, commit) => resizeSidebar('ai', width, commit)}
          />
        )}
        {editorBook && (
          <Harness
            key={editorBook}
            open={open}
            width={aiWidth}
            close={() => setOpen(false)}
            view={view}
            ready={ready}
            bookId={editorBook}
            chapter={chapter}
            profiles={profiles}
            settings={() => showSettings('models')}
            backendError={error}
            editReview={panelReview}
            onReviewSession={setReviewSession}
            onCompletionSession={onCompletionSession}
          />
        )}
      </div>
    </div>
  );
}

const initialDisplay = readInterfacePreferences();
applyDisplay(initialDisplay);

function applyDisplay(display: InterfacePreferences) {
  const root = document.documentElement;
  const locale = languageRegistry.get(display.language);
  root.dataset.theme = display.theme;
  root.lang = locale.code;
  root.dir = locale.dir;
}

/** How long the main process may wait for this report; `document.fonts` usually settles far sooner. */
const fontSettleLimitMs = 1000;

function Desktop() {
  const [display, setDisplay] = useState(initialDisplay);
  const reported = useRef(false);
  useLayoutEffect(() => {
    applyDisplay(display);
    saveInterfacePreferences(display);
    if (reported.current) reportTheme(display.theme);
  }, [display]);
  useEffect(() => {
    // The main process shows the window after this report, once the saved theme and the bundled fonts
    // have settled, so the first frame the author sees is already in the right material and type.
    let active = true;
    const report = () => {
      if (!active || reported.current) return;
      reported.current = true;
      reportTheme(initialDisplay.theme);
    };
    const timeout = setTimeout(report, fontSettleLimitMs);
    let frame = 0;
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => void document.fonts.ready.then(report));
    });
    return () => {
      active = false;
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <ThemeContext.Provider value={display.theme}>
      <InterfaceLanguageContext.Provider value={display.language}>
        <App display={display} setDisplay={setDisplay} />
      </InterfaceLanguageContext.Provider>
    </ThemeContext.Provider>
  );
}

createRoot(document.getElementById('root')!, {
  onCaughtError: () => api.diagnostic('ui.error', { reason: 'react_error' }),
  onUncaughtError: () => api.diagnostic('ui.error', { reason: 'react_error' }),
  onRecoverableError: () => api.diagnostic('ui.error', { reason: 'react_error' }),
}).render(<Desktop />);
