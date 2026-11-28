import { createRoot } from 'react-dom/client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ModelProfile } from '../shared/contracts';
import { InterfaceLanguageContext, languageRegistry, useLanguage } from './i18n';
import { useRuntime } from './runtime';
import { api, reportTheme } from './bridge';
import { Settings, type SettingsCategory } from './Settings';
import {
  readInterfacePreferences,
  saveInterfacePreferences,
  ThemeContext,
  type InterfacePreferences,
} from './interface-preferences';
import { Library, type LibraryPosition } from './Library';
import { Workspace, type ActiveChapter, type Drafts } from './Workspace';
import { Harness } from './Harness';
import { PaneSeparator } from './PaneSeparator';
import { Icon } from './ui';
import {
  readWorkspacePreferences,
  saveWorkspacePreferences,
  workspaceSidebarBounds,
  type Sidebar,
} from './workspace-layout';
import '@fontsource-variable/noto-sans-sc';
import './tokens.css';
import './styles.css';
function App({
  display,
  setDisplay,
}: {
  display: InterfacePreferences;
  setDisplay: (preferences: InterfacePreferences) => void;
}) {
  const { actions, shell } = useLanguage();
  const [bookId, setBook] = useState<string>(),
    [open, setOpen] = useState(false),
    [settings, setSettings] = useState<SettingsCategory>();
  const [chapter, setChapter] = useState<ActiveChapter>(),
    [profiles, setProfiles] = useState<ModelProfile[]>([]);
  const [libraryPosition, setLibraryPosition] = useState<LibraryPosition>({
    query: '',
    start: 0,
    pageSize: 1,
  });
  const editorBook = settings ? undefined : bookId;
  const aiOpen = open && !!editorBook;
  const desktop = useRef<HTMLDivElement>(null);
  const [desktopWidth, setDesktopWidth] = useState(() => document.documentElement.clientWidth);
  const [preferences, setPreferences] = useState(readWorkspacePreferences);
  const [sizing, setSizing] = useState<{ side: Sidebar; width: number }>();
  const bounds = workspaceSidebarBounds(desktopWidth, aiOpen);
  const navWidth = Math.min(bounds.nav.max, sizing?.side === 'nav' ? sizing.width : preferences.nav);
  const aiWidth = Math.min(bounds.ai.max, sizing?.side === 'ai' ? sizing.width : preferences.ai);
  const { view, ready, refresh, error } = useRuntime(editorBook);
  const drafts = useRef<Drafts>(new Map());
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
  const preview = view.sessions.find((s) => s.run?.preview?.bookId === bookId)?.run?.preview;
  const loadProfiles = () => {
    void api.request<ModelProfile[]>('profiles.list').then(setProfiles, () => {});
  };
  useEffect(() => {
    loadProfiles();
    return api.subscribe((e) => {
      if (e.type === 'profiles-change' || e.type === 'backend-reset') loadProfiles();
    });
  }, []);
  const back = () => {
    setOpen(false);
    setBook(undefined);
    setSettings(undefined);
  };
  const showSettings = () => {
    setOpen(false);
    setSettings('models');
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
          <span className="brand-icon">
            <Icon name="logo" size={15} />
          </span>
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
            onClick={showSettings}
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
              refresh={loadProfiles}
              display={display}
              setDisplay={setDisplay}
            />
          ) : bookId ? (
            <Workspace
              key={bookId}
              bookId={bookId}
              refresh={refresh}
              preview={preview}
              back={back}
              drafts={drafts.current}
              onChapter={setChapter}
              layout={{
                mode: preferences.mode,
                setMode: (mode) => setPreferences((current) => ({ ...current, mode })),
                navWidth,
                navMin: bounds.nav.min,
                navMax: bounds.nav.max,
                resizeNav: (width, commit) => resizeSidebar('nav', width, commit),
              }}
            />
          ) : (
            <Library
              refresh={refresh}
              position={libraryPosition}
              setPosition={setLibraryPosition}
              open={(id) => {
                setOpen(false);
                setBook(id);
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
            settings={showSettings}
            backendError={error}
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
