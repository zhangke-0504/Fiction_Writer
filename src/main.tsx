import { createRoot } from 'react-dom/client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  BookSummary,
  DocRef,
  LibraryView,
  ModelCatalog,
  ModelCatalogConnection,
  ModelReference,
} from '../shared/contracts';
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
import { markdownWorkspace } from './markdown-workspace-loader';
import { SaveBeforeClose } from './SaveBeforeClose';
import { GuideDrafts } from './guide-drafts';
import { TransferProvider, useTransfer } from './TransferProvider';
import { transferActive } from '../shared/contracts';
import { SaveIssues } from './SaveIssues';
import { Workspace, type ActiveChapter, type ActiveDocument } from './Workspace';
import { Harness } from './Harness';
import { PaneSeparator } from './PaneSeparator';
import { Icon, errorDetails, type DisplayFeedback } from './ui';
import darkBrand from './assets/brand/fiction-writer-brand-dark.svg?no-inline';
import lightBrand from './assets/brand/fiction-writer-brand-light.svg?no-inline';
import { useEditReview } from './use-edit-review';
import { Drafts } from './workspace-drafts';
import { ManuscriptSaves, readAutosave, saveAutosave, documentKey } from './manuscript-saves';
import { confirmBookModel, readModelPreferences } from './session-model-preferences';
import {
  nextScale,
  readWorkspacePreferences,
  type ScaleChange,
  saveWorkspacePreferences,
  workspaceSidebarBounds,
  type Sidebar,
} from './workspace-layout';
import '@fontsource-variable/noto-sans-sc';
import './tokens.css';
import './styles.css';

// Only the desktop performance fixture can schedule the idle preload experiment.
if (window.fw.readMetric) Object.assign(window, { fwWarmEditor: markdownWorkspace.preload });

const noProfiles: ModelCatalogConnection[] = [];
type CompletionVisit = { bookId: string; model?: ModelReference; initialized: boolean };

function usable(active: ModelCatalogConnection | undefined, model: ModelReference | undefined) {
  return !!(
    active &&
    model &&
    active.id === model.profileId &&
    active.models.some(({ id }) => id === model.modelEntryId)
  );
}

function TransferCount() {
  const { snapshot } = useTransfer();
  const count = snapshot.tasks.filter(transferActive).length;
  const { transfers } = useLanguage();
  return count ? (
    <small className="transfer-count" role="status">
      {transfers.active} · {count}
    </small>
  ) : null;
}
function startBookDreams(library: LibraryView) {
  const choices: BookDreamProfileChoices = {};
  for (const { id } of [...library.books, ...library.trash]) {
    const { confirmedModel } = readModelPreferences(id);
    if (confirmedModel) choices[id] = [confirmedModel];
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
    [catalog, setCatalog] = useState<ModelCatalog>();
  const [catalogError, setCatalogError] = useState<DisplayFeedback>();
  const profiles = catalog?.profiles ?? noProfiles;
  const activeConnection = profiles.find(({ id }) => id === catalog?.activeProfileId);
  const [completion, setCompletion] = useState(readCompletionPreferences);
  const [completionVisit, setCompletionVisit] = useState<CompletionVisit>();
  const [libraryPosition, setLibraryPosition] = useState<LibraryPosition>({
    query: '',
    start: 0,
    pageSize: 1,
  });
  const editorBook = settings ? undefined : bookId;
  const completionModel =
    !catalogError &&
    completion.enabled &&
    completionVisit?.bookId === editorBook &&
    usable(activeConnection, completionVisit?.model)
      ? completionVisit?.model
      : undefined;
  const onConfirmBookModel = useCallback(
    (bookId: string, model: ModelReference) => {
      if (catalogError || !usable(activeConnection, model)) return;
      if (confirmBookModel(bookId, model))
        void api.request(bookDreamsStartMethod, { [bookId]: [model] }).catch(() => {});
      setCompletionVisit((visit) => {
        if (visit?.bookId !== bookId || visit.initialized) return visit;
        if (usable(activeConnection, visit.model)) return { ...visit, initialized: true };
        return { bookId, model, initialized: true };
      });
    },
    [activeConnection, catalogError],
  );
  const aiOpen = open && !!editorBook;
  const desktop = useRef<HTMLDivElement>(null);
  const [desktopWidth, setDesktopWidth] = useState(() => document.documentElement.clientWidth);
  const [preferences, setPreferences] = useState(readWorkspacePreferences);
  const setScale = useCallback((change: ScaleChange) => {
    setPreferences((current) => {
      const scale = nextScale(current.scale, change);
      return scale === current.scale ? current : { ...current, scale };
    });
  }, []);
  const [sizing, setSizing] = useState<{ side: Sidebar; width: number }>();
  const bounds = workspaceSidebarBounds(desktopWidth, aiOpen);
  const navWidth = Math.min(bounds.nav.max, sizing?.side === 'nav' ? sizing.width : preferences.nav);
  const aiWidth = Math.min(bounds.ai.max, sizing?.side === 'ai' ? sizing.width : preferences.ai);
  const [autosave, setAutosave] = useState(readAutosave);
  const [saves] = useState(() => new ManuscriptSaves(new Drafts(), api, autosave));
  const [guideDrafts] = useState(() => new GuideDrafts());
  const { reads, view, refresh, localCommit, checks } = useRuntime(
    editorBook,
    saves,
    chapter?.bookId === editorBook ? chapter?.chapterId : undefined,
  );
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
    saves,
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
    if (catalogError) return;
    setCompletionVisit((visit) => {
      if (!visit || visit.initialized || !usable(activeConnection, visit.model)) return visit;
      return { ...visit, initialized: true };
    });
  }, [activeConnection, catalogError]);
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
    void api.request<ModelCatalog>('profiles.list').then(
      (items) => {
        if (load === profileLoad.current) {
          setCatalog(items);
          setCatalogError(undefined);
        }
      },
      (error) => {
        if (load === profileLoad.current) setCatalogError(errorDetails(error));
      },
    );
  }, []);
  function onCatalogChanged(catalog: ModelCatalog) {
    setCatalog(catalog);
    setCatalogError(undefined);
    loadProfiles();
  }
  useEffect(() => {
    loadProfiles();
    return api.subscribe((e) => {
      if (e.type === 'backend-reset') {
        saves.backendReset();
        setCatalog(undefined);
        setCatalogError(undefined);
        if (dreamLibrary.current) startBookDreams(dreamLibrary.current);
      }
      if (e.type === 'profiles-change' || e.type === 'backend-reset') loadProfiles();
    });
  }, [loadProfiles]);
  const leaveEditor = () => {
    if (reviewDocument) saves.leave(documentKey(reviewDocument.bookId, reviewDocument.doc));
  };
  useEffect(() => {
    window.addEventListener('blur', leaveEditor);
    return () => window.removeEventListener('blur', leaveEditor);
  }, [reviewDocument, saves]);
  const [recovery, setRecovery] = useState<DocRef>();
  function openBook({ id, title }: Pick<BookSummary, 'id' | 'title'>, target?: DocRef) {
    if (!window.fw.readMetric || !('fwLoadOnDemand' in window)) markdownWorkspace.preload();
    leaveEditor();
    setSettings(undefined);
    setRecovery(target);
    if (bookId === id) return;
    const remembered = readModelPreferences(id).confirmedModel;
    setCompletionVisit({
      bookId: id,
      model: remembered,
      initialized: usable(activeConnection, remembered),
    });
    setOpen(false);
    setBook({ id, title });
  }
  const back = () => {
    setRecovery(undefined);
    leaveEditor();
    setCompletionVisit(undefined);
    setOpen(false);
    setBook(undefined);
    setSettings(undefined);
  };
  const showSettings = (category: SettingsCategory = defaultSettingsCategory) => {
    leaveEditor();
    setRecovery(undefined);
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
      <SaveBeforeClose
        language={display.language}
        saves={saves}
        guideDrafts={guideDrafts}
        onGuideReview={() => showSettings('guides')}
      />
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
          <TransferCount />
          <SaveIssues saves={saves} open={(id, title, doc) => openBook({ id, title }, doc)} />
          {settings && openedBook && (
            <button type="button" onClick={() => setSettings(undefined)}>
              <Icon name="back" /> {shell.backToNovel}
            </button>
          )}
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
              guideDrafts={guideDrafts}
              category={settings}
              setCategory={setSettings}
              profiles={profiles}
              activeProfileId={catalog?.activeProfileId ?? null}
              onCatalogChanged={onCatalogChanged}
              display={display}
              setDisplay={setDisplay}
              completion={completion}
              setCompletion={setCompletion}
              autosave={autosave}
              setAutosave={(value) => {
                saves.setEnabled(value);
                setAutosave(value);
                saveAutosave(value);
              }}
            />
          ) : openedBook ? (
            <CompletionProfileContext.Provider value={completionModel}>
              <Workspace
                key={openedBook.id}
                bookId={openedBook.id}
                bookTitle={openedBook.title}
                refresh={refresh}
                localCommit={localCommit}
                previews={previews}
                back={back}
                saves={saves}
                recovery={recovery}
                onChapter={setChapter}
                onDocument={setReviewDocument}
                editReview={editorReview}
                layout={{
                  scale: preferences.scale,
                  setScale,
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
              checks={checks}
              saves={saves}
              refresh={refresh}
              position={libraryPosition}
              setPosition={setLibraryPosition}
              onLoaded={onLibraryLoaded}
              open={openBook}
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
        {bookId && (
          <Harness
            key={bookId}
            open={aiOpen}
            width={aiWidth}
            close={() => setOpen(false)}
            reads={reads}
            bookId={bookId}
            chapter={chapter}
            activeConnection={activeConnection}
            catalogReady={!!catalog}
            catalogError={catalogError}
            settings={() => showSettings('models')}
            editReview={panelReview}
            onReviewSession={setReviewSession}
            onConfirmBookModel={onConfirmBookModel}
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
        <TransferProvider>
          <App display={display} setDisplay={setDisplay} />
        </TransferProvider>
      </InterfaceLanguageContext.Provider>
    </ThemeContext.Provider>
  );
}

createRoot(document.getElementById('root')!, {
  onCaughtError: () => api.diagnostic('ui.error', { reason: 'react_error' }),
  onUncaughtError: () => api.diagnostic('ui.error', { reason: 'react_error' }),
  onRecoverableError: () => api.diagnostic('ui.error', { reason: 'react_error' }),
}).render(<Desktop />);
