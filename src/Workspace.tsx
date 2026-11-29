import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { api } from './bridge';
import { startReload } from './diagnostics';
import { useEditReviewMessages } from './EditReviewPanel';
import { useLanguage } from './i18n';
import { PaneSeparator } from './PaneSeparator';
import { sameReviewDocument, type EditReview } from './use-edit-review';
import type { BookInfo, Draft, Drafts } from './workspace-drafts';
import type { WorkspaceLayout } from './workspace-layout';
import type { UiRefreshContext } from '../shared/diagnostics';
import { Dialog, ErrorText, Icon, errorDetails, norm, type DisplayFeedback } from './ui';
import type {
  BookView,
  ChapterPreview,
  DocRef,
  DocSummary,
  DocType,
  Fields,
  Manuscript,
  SubjectKind,
  WriteReport,
} from '../shared/contracts';
const MarkdownWorkspace = lazy(() =>
  import('./MarkdownWorkspace').then((m) => ({ default: m.MarkdownWorkspace })),
);
const modes = ['source', 'split', 'preview'] as const;
const subjectKinds = ['character', 'item', 'scene'] as const satisfies readonly SubjectKind[];
const splitWidth = 600;
export type ActiveChapter = { bookId: string; chapterId: string };
export type ActiveDocument = { bookId: string; doc: DocRef };
const icons = {
  book: 'page',
  outline: 'outline',
  subject: 'people',
  clue: 'spark',
  chapter: 'book',
} as const;
const matches = (doc: DocRef, ref: DocRef) => doc.type === ref.type && doc.id === ref.id;
const documentReference = ({ type, id }: DocRef) => `${type}/${id}`;
class DocumentWriteFailure extends Error {
  constructor(readonly report: WriteReport) {
    super(report.error);
  }
}
function check(report: WriteReport) {
  if (report.error) throw new DocumentWriteFailure(report);
}
function workspaceError(error: unknown) {
  return error instanceof DocumentWriteFailure ? error.report : errorDetails(error);
}

export function Workspace({
  bookId,
  refresh,
  preview,
  drafts,
  layout,
  back,
  onChapter,
  onDocument,
  editReview,
}: {
  bookId: string;
  refresh: UiRefreshContext;
  preview?: ChapterPreview;
  drafts: Drafts;
  layout: WorkspaceLayout;
  back: () => void;
  onChapter?: (chapter: ActiveChapter | undefined) => void;
  onDocument?: (document: ActiveDocument | undefined) => void;
  editReview?: EditReview;
}) {
  const { actions, workspace, feedback } = useLanguage();
  const reviewMessages = useEditReviewMessages();
  const title = (doc?: DocSummary) => doc?.fields.title ?? doc?.fields.name ?? workspace.untitled;
  const [view, setView] = useState<BookView>(),
    [loaded, setLoaded] = useState<{
      doc: Manuscript;
      origin?: ReturnType<typeof startReload>['origin'];
    }>(),
    [selection, setSelection] = useState<DocRef>({ type: 'book', id: bookId });
  const [error, setError] = useState<
      ReturnType<typeof workspaceError> | 'missingBookInfo' | 'missingAssetName'
    >(),
    [tick, setTick] = useState(0),
    [saving, setSaving] = useState(false);
  const [query, setQuery] = useState(''),
    [editing, setEditing] = useState<{ type: 'subject' | 'clue' | 'chapter'; item?: Manuscript }>();
  const [orphan, setOrphan] = useState<Draft>(),
    [, redraw] = useState(0);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [wideEditor, setWideEditor] = useState(true);
  const writingArea = useRef<HTMLDivElement>(null);
  const assetFormElement = useRef<HTMLFormElement>(null);
  const writingDraftKey = useRef<string>(undefined);
  const chapterList = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const assetListScroll = useRef({ subject: 0, clue: 0 });
  const doc = loaded?.doc;
  const bookReadOrigin = useRef<UiRefreshContext>({ reason: 'load' });
  const lastReadDocument = useRef<string>(undefined);
  const documents = view?.documents ?? [],
    book = documents.find((d) => d.type === 'book');
  const chapters = documents.filter((d) => d.type === 'chapter'),
    subjects = documents.filter((d) => d.type === 'subject'),
    clues = documents.filter((d) => d.type === 'clue');
  const selected = documents.find((d) => matches(d, selection)),
    current = doc && matches(doc, selection) ? doc : undefined;
  const manuscript = current?.type === 'book' ? undefined : current;
  const markdown = !!manuscript;
  const narrowSplit = layout.mode === 'split' && !wideEditor;
  const mode = narrowSplit ? 'source' : layout.mode;
  useLayoutEffect(() => {
    const area = writingArea.current;
    if (!area) return;
    const measure = () => setWideEditor(area.clientWidth >= splitWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [markdown]);
  const assetType =
    selection.type === 'subject' || selection.type === 'clue' ? selection.type : undefined;
  const listType = selection.id ? undefined : assetType;
  const assetList = !!listType;
  const { type: selectionType, id: selectionId } = selection;
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = listType ? assetListScroll.current[listType] : 0;
  }, [listType, selectionType, selectionId]);
  const draftKey = `${bookId}/${selection.type}/${selection.id}`,
    draft = drafts.get(draftKey);
  const savedInfo =
    current?.type === 'book'
      ? {
          title: current.fields.title ?? '',
          summary: current.body,
          genre: current.fields.genre ?? '',
          style: current.fields.style ?? '',
        }
      : undefined;
  const info = savedInfo ? (draft?.info ?? savedInfo) : undefined;
  const live =
    !draft &&
    current?.type === 'chapter' &&
    preview?.bookId === bookId &&
    preview.chapterId === current.id &&
    preview.base === current.revision
      ? preview
      : undefined;
  const conflict = !!draft && !!current && draft.base !== current.revision;
  const manuscriptText = live?.content ?? draft?.text ?? manuscript?.body ?? '';
  const reviewTarget = editReview?.target;
  const reviewResult = editReview?.result;
  const reviewProblem = reviewResult?.stale
    ? reviewMessages.changedSinceReview
    : reviewResult?.failed
      ? reviewMessages.reason.write_failed
      : [
          ...new Set(
            reviewResult?.outcomes.flatMap(({ reason }) =>
              reason ? [reviewMessages.reason[reason]] : [],
            ),
          ),
        ].join(' ');
  const pendingDocument = editReview?.detail?.documents.find(({ doc }) =>
    sameReviewDocument(doc, selection),
  );
  const reviewKey =
    pendingDocument && `${editReview?.sessionId}/${editReview?.runId}/${documentReference(selection)}`;
  const currentJump =
    reviewTarget && sameReviewDocument(reviewTarget.doc, selection) ? reviewTarget : undefined;
  const [dismissedReview, setDismissedReview] = useState<{ key: string; serial?: number }>();
  const inspection = { key: reviewKey, serial: currentJump?.serial };
  const dismissed =
    !!reviewKey &&
    dismissedReview?.key === reviewKey &&
    (!currentJump || dismissedReview.serial === currentJump.serial);
  const reviewDocument = manuscript && !dismissed ? pendingDocument : undefined;
  const [reviewView, setReviewView] = useState<{ key: string; serial?: number; saved: boolean }>();
  const hasReviewDraft = !!(draft || live);
  const inspecting =
    !!reviewView &&
    reviewView.key === reviewKey &&
    (!currentJump || reviewView.serial === currentJump.serial);
  const savedReview = !!reviewDocument && hasReviewDraft && inspecting && reviewView.saved;
  const temporarySource = !!reviewDocument && mode === 'preview' && (!!currentJump || inspecting);
  const inspectionMode = temporarySource ? 'source' : mode;
  const reviewMatches = !!manuscript && reviewDocument?.revision === manuscript.revision;

  useLayoutEffect(() => {
    onDocument?.(selection.id ? { bookId, doc: selection } : undefined);
    return () => onDocument?.(undefined);
  }, [bookId, selection, onDocument]);
  useLayoutEffect(() => {
    if (!reviewTarget) return;
    if (listType && content.current) assetListScroll.current[listType] = content.current.scrollTop;
    setError(undefined);
    setSelection((previous) =>
      sameReviewDocument(previous, reviewTarget.doc) ? previous : reviewTarget.doc,
    );
  }, [reviewTarget, listType]);
  useLayoutEffect(() => {
    if (!reviewKey || !currentJump || !reviewDocument) return;
    setReviewView((previous) =>
      previous?.key === reviewKey && previous.serial === currentJump.serial
        ? previous
        : {
            key: reviewKey,
            serial: currentJump.serial,
            saved: !!draft || (!!live && currentJump.explicitlyReview),
          },
    );
  }, [reviewKey, currentJump, reviewDocument, draft, live]);
  function closeReview() {
    if (reviewKey) setDismissedReview({ ...inspection, key: reviewKey });
  }
  function showSavedReview() {
    if (!reviewKey) return;
    if (!currentJump) {
      const first =
        pendingDocument?.hunks.find((hunk) => hunk.from !== undefined) ?? pendingDocument?.hunks[0];
      if (first) editReview?.reveal(selection, first.id);
    }
    setReviewView({ ...inspection, key: reviewKey, saved: true });
  }
  let displayError: string | DisplayFeedback | undefined;
  if (typeof error === 'string') displayError = workspace[error];
  else if (error && 'committed' in error) {
    const message = error.error ?? '';
    displayError = error.committed.length
      ? workspace.partialWrite(
          error.errorFeedback ? feedback(error.errorFeedback, message) : message,
          error.committed.map(documentReference),
          error.pending.map(documentReference),
        )
      : { message, feedback: error.errorFeedback };
  } else displayError = error;
  const select = (ref: DocRef) => {
    editReview?.openDocument(ref);
    setDismissedReview(undefined);
    if (listType && content.current) assetListScroll.current[listType] = content.current.scrollTop;
    setError(undefined);
    setSelection({ type: ref.type, id: ref.id });
  };
  const refreshLocal = () => setTick((n) => n + 1);
  useEffect(() => {
    let active = true;
    const context = { ...refresh, workspaceRef: bookId };
    const reload = startReload('workspace', context);
    void api.request<BookView>('book.read', { bookId }).then(
      (v) => {
        if (active) {
          bookReadOrigin.current = context;
          setView(v);
        }
        reload.finish(active ? 'ok' : 'superseded', {
          count: v.documents.length,
          issueCount: v.diagnostics.length,
        });
      },
      (e) => {
        if (active) setError(workspaceError(e));
        reload.finish(active ? 'failed' : 'superseded');
      },
    );
    return () => {
      active = false;
    };
  }, [bookId, refresh, tick]);
  useEffect(() => {
    onChapter?.(selection.type === 'chapter' ? { bookId, chapterId: selection.id } : undefined);
    api.diagnostic('ui.section', {
      section: selection.type,
      workspaceRef: bookId,
      documentRef: selection.id ? `${selection.type}/${selection.id}` : undefined,
    });
    return () => onChapter?.(undefined);
  }, [bookId, selection, onChapter]);
  useEffect(() => {
    if (!selection.id) {
      setLoaded(undefined);
      lastReadDocument.current = undefined;
      return;
    }
    let active = true;
    const documentRef = `${selection.type}/${selection.id}`;
    const origin = bookReadOrigin.current;
    const reason =
      lastReadDocument.current !== documentRef && origin.reason !== 'load' ? 'user' : origin.reason;
    lastReadDocument.current = documentRef;
    const reload = startReload('document', { ...origin, reason, workspaceRef: bookId, documentRef });
    void api.request<Manuscript>('book.doc.read', { bookId, doc: selection }).then(
      (d) => {
        if (active) setLoaded({ doc: d, origin: reload.origin });
        reload.finish(active ? 'ok' : 'superseded', { revision: d.revision });
      },
      (e) => {
        if (active) {
          setLoaded(undefined);
          if (selected) setError(workspaceError(e));
        }
        reload.finish(active ? 'failed' : 'superseded');
      },
    );
    return () => {
      active = false;
    };
  }, [bookId, selection, selected?.revision]);
  const lastVisible = useRef('');
  const currentRef = current && `${current.type}/${current.id}`;
  const revision = current?.revision,
    base = draft?.base;
  const showingPreview = !!live,
    showingDraft = !!draft;
  const observeVisible = useCallback(() => {
    if (!currentRef || !revision || showingPreview) {
      lastVisible.current = '';
      return;
    }
    const context = { workspaceRef: bookId, documentRef: currentRef, ...loaded?.origin };
    const key = `${currentRef}/${revision}/${showingDraft}/${base ?? ''}`;
    if (lastVisible.current === key) return;
    lastVisible.current = key;
    if (conflict && base)
      api.diagnostic('ui.draft_preserved', {
        ...context,
        expectedRevision: base,
        revision,
        reason: 'conflict',
      });
    else if (!showingDraft) api.diagnostic('ui.revision_applied', { ...context, revision });
  }, [currentRef, revision, showingDraft, showingPreview, conflict, base, bookId, loaded?.origin]);
  useEffect(() => {
    if (!markdown) observeVisible();
  }, [markdown, observeVisible]);
  useEffect(() => {
    if (!showingPreview || !currentRef) return;
    const fields = { workspaceRef: bookId, documentRef: currentRef };
    api.diagnostic('ui.preview', { ...fields, outcome: 'started' });
    return () => api.diagnostic('ui.preview', { ...fields, outcome: 'cleared' });
  }, [bookId, currentRef, showingPreview]);
  useEffect(() => {
    if (
      view &&
      selection.id &&
      !selected &&
      !pendingDocument?.revision &&
      ['chapter', 'subject', 'clue', 'outline'].includes(selection.type)
    ) {
      if (draft) {
        setOrphan(draft);
        drafts.delete(draftKey);
        const { journalSeq, workerId } = bookReadOrigin.current;
        api.diagnostic('ui.draft_preserved', {
          workspaceRef: bookId,
          documentRef: `${selection.type}/${selection.id}`,
          journalSeq,
          workerId,
          expectedRevision: draft.base,
          reason: 'missing',
        });
      }
      setSelection(
        selection.type === 'chapter' || selection.type === 'outline'
          ? { type: 'book', id: bookId }
          : { type: selection.type, id: '' },
      );
    }
  }, [view, selected, selection, draft, drafts, draftKey, bookId, pendingDocument?.revision]);
  function editText(text: string) {
    if (!manuscript) return;
    const pending = drafts.get(draftKey);
    if (
      text === manuscript.body &&
      writingDraftKey.current !== draftKey &&
      (!pending || pending.base === manuscript.revision)
    )
      drafts.delete(draftKey);
    else
      drafts.set(draftKey, {
        base: pending?.base ?? manuscript.revision,
        baseText: pending?.baseText ?? manuscript.body,
        text,
      });
    redraw((n) => n + 1);
  }
  async function saveBody() {
    const pending = drafts.get(draftKey);
    if (
      !manuscript ||
      pending?.base !== manuscript.revision ||
      saving ||
      live ||
      mode === 'preview' ||
      savedReview ||
      editing
    )
      return;
    writingDraftKey.current = draftKey;
    setSaving(true);
    setError(undefined);
    try {
      check(
        await api.request<WriteReport>('book.doc.write', {
          bookId,
          doc: { ...manuscript, revision: pending.base, body: pending.text },
        }),
      );
      const latest = await api.request<Manuscript>('book.doc.read', { bookId, doc: manuscript });
      const next = drafts.get(draftKey);
      if (next === pending) drafts.delete(draftKey);
      else if (next?.base === pending.base && latest.body === pending.text) {
        if (next.text === latest.body) drafts.delete(draftKey);
        else drafts.set(draftKey, { ...next, base: latest.revision, baseText: latest.body });
      }
      setLoaded((old) => (old && matches(old.doc, manuscript) ? { doc: latest } : old));
      refreshLocal();
    } catch (e) {
      setError(workspaceError(e));
      refreshLocal();
    } finally {
      writingDraftKey.current = undefined;
      setSaving(false);
    }
  }
  const saveRef = useRef<() => void>(() => {});
  saveRef.current = () => {
    if (saving || showDiagnostics) return;
    if (editing) assetFormElement.current?.requestSubmit();
    else if (current?.type === 'book') void saveInfo();
    else void saveBody();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.isComposing && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!e.repeat) saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  function editInfo(field: keyof BookInfo, value: string) {
    if (!current || !savedInfo || !info) return;
    const next = { ...info, [field]: value };
    const base = draft?.base ?? current.revision;
    if (
      base === current.revision &&
      (Object.keys(next) as (keyof BookInfo)[]).every((key) => next[key] === savedInfo[key])
    ) {
      drafts.delete(draftKey);
    } else {
      drafts.set(draftKey, { base, text: next.summary, info: next });
    }
    redraw((n) => n + 1);
  }
  async function saveInfo() {
    if (current?.type !== 'book' || !draft?.info || saving || conflict) return;
    const { title, summary, genre, style } = draft.info;
    const name = title.trim(),
      body = summary.trim();
    if (!name || !body) {
      setError('missingBookInfo');
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      check(
        await api.request<WriteReport>('book.doc.write', {
          bookId,
          doc: {
            ...current,
            revision: draft.base,
            fields: {
              ...current.fields,
              title: name,
              genre: genre.trim() || undefined,
              style: style.trim() || undefined,
            },
            body,
          },
        }),
      );
      const latest = await api.request<Manuscript>('book.doc.read', { bookId, doc: current });
      if (drafts.get(draftKey) === draft) drafts.delete(draftKey);
      setLoaded((old) => (old && matches(old.doc, current) ? { doc: latest } : old));
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      refreshLocal();
      setSaving(false);
    }
  }
  async function remove(item: DocSummary) {
    setError(undefined);
    try {
      check(await api.request<WriteReport>('book.doc.delete', { bookId, doc: item }));
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      refreshLocal();
    }
  }
  async function reorder(index: number, offset: number) {
    const a = chapters[index],
      b = chapters[index + offset];
    if (!a || !b) return;
    setError(undefined);
    try {
      const reordered = [...chapters];
      [reordered[index], reordered[index + offset]] = [b, a];
      const changes = [];
      for (const [i, item] of reordered.entries()) {
        if (item.fields.order === i + 1) continue;
        const full = await api.request<Manuscript>('book.doc.read', { bookId, doc: item });
        changes.push({
          type: item.type,
          id: item.id,
          expect: full.revision,
          fields: { ...full.fields, order: i + 1 },
          body: full.body,
        });
      }
      check(await api.request<WriteReport>('book.changes.write', { bookId, changes }));
      if (current?.type === 'chapter') {
        const latest = await api.request<Manuscript>('book.doc.read', { bookId, doc: current });
        const previous = drafts.get(draftKey);
        if (previous?.base === current.revision && latest.body === current.body)
          drafts.set(draftKey, { ...previous, base: latest.revision });
      }
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      refreshLocal();
    }
  }
  async function assetForm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing || saving) return;
    const values = new FormData(e.currentTarget),
      original = editing.item;
    const id = original?.id ?? crypto.randomUUID(),
      type = editing.type;
    const text = String(values.get('name') ?? '').trim();
    if (!text) {
      setError('missingAssetName');
      return;
    }
    const fields: Fields = { ...original?.fields };
    if (type === 'subject') {
      fields.name = text;
      fields.kind = String(values.get('kind')) as SubjectKind;
    } else fields.title = text;
    if (type === 'chapter' && !original)
      fields.order = 1 + Math.max(0, ...chapters.map((c) => c.fields.order ?? 0));
    if (type === 'clue') {
      fields.subjectIds = values.getAll('subject').map(String);
      fields.setupChapterId = String(values.get('setup') ?? '') || undefined;
      fields.payoffChapterId = String(values.get('payoff') ?? '') || undefined;
      if (fields.setupChapterId) delete fields.setupBeatId;
      if (fields.payoffChapterId) delete fields.payoffBeatId;
    }
    setSaving(true);
    setError(undefined);
    const ref = { type, id };
    const body = original?.body ?? (type === 'chapter' ? '' : String(values.get('body') ?? ''));
    try {
      check(
        await api.request<WriteReport>('book.doc.write', {
          bookId,
          doc: { ...ref, revision: original?.revision ?? '', body, fields },
        }),
      );
      setEditing(undefined);
      if (original) {
        const latest = await api.request<Manuscript>('book.doc.read', { bookId, doc: ref });
        const key = `${bookId}/${type}/${id}`;
        const pending = drafts.get(key);
        if (pending?.base === original.revision && latest.body === original.body)
          drafts.set(key, { ...pending, base: latest.revision });
        setLoaded((old) =>
          old && matches(old.doc, ref) && old.doc.revision === original.revision ? { doc: latest } : old,
        );
      } else if (type === 'chapter') {
        const nextView = await api.request<BookView>('book.read', { bookId });
        bookReadOrigin.current = { reason: 'user' };
        setView(nextView);
        select(ref);
      }
    } catch (e) {
      setError(workspaceError(e));
    } finally {
      refreshLocal();
      setSaving(false);
    }
  }
  async function editAsset(item: DocSummary) {
    try {
      setError(undefined);
      setEditing({
        type: item.type as 'chapter' | 'subject' | 'clue',
        item: await api.request('book.doc.read', { bookId, doc: item }),
      });
    } catch (e) {
      setError(workspaceError(e));
    }
  }
  const openSection = (type: DocType) =>
    select({ type, id: type === 'outline' ? 'outline' : type === 'book' ? bookId : '' });
  const sectionTitle =
    current && ['chapter', 'subject', 'clue'].includes(current.type)
      ? title(current)
      : selection.type === 'chapter'
        ? workspace.chapters
        : actions.workspaceNavigation[selection.type];
  const editingTitle =
    editing &&
    (editing.item
      ? editing.type === 'chapter'
        ? actions.renameChapter
        : workspace.editAssetTitle[editing.type]
      : editing.type === 'chapter'
        ? actions.newChapter
        : actions.newAsset[editing.type]);
  const editAction = current?.type === 'chapter' ? actions.renameChapter : actions.editAsset;
  const deleteAction = current?.type === 'chapter' ? actions.deleteChapter : actions.deleteAsset;
  return (
    <div className="workspace">
      <div
        className="workspace-frame"
        style={{ gridTemplateColumns: `${layout.navWidth}px 1px minmax(0, 1fr)` }}
      >
        <aside id="workspace-nav" className="workspace-nav">
          <div className="workspace-brand">
            <button className="text-button workspace-back" onClick={back}>
              <Icon name="back" size={16} />
              {actions.backToLibrary}
            </button>
            <strong className="workspace-title-text" title={book ? title(book) : undefined}>
              {book ? title(book) : workspace.workspaceTitle}
            </strong>
          </div>
          <div className="nav-block">
            <p className="eyebrow">{workspace.storyAssets}</p>
            {(['book', 'subject', 'clue', 'outline'] as const).map((type) => (
              <button
                key={type}
                onClick={() => openSection(type)}
                className={`nav-item ${selection.type === type ? 'selected' : ''}`}
              >
                <Icon name={icons[type]} />
                {actions.workspaceNavigation[type]}
              </button>
            ))}
          </div>
          <div className="nav-block chapters-nav">
            <div className="section-label">
              <span>
                {workspace.chapters} <small>{workspace.number(chapters.length)}</small>
              </span>
              <button
                className="icon-button"
                aria-label={actions.newChapter}
                title={actions.newChapter}
                onClick={() => {
                  setError(undefined);
                  setEditing({ type: 'chapter' });
                }}
              >
                <Icon name="plus" />
              </button>
            </div>
            {!!chapters.length && (
              <input
                className="chapter-search"
                aria-label={workspace.chapterSearch}
                placeholder={workspace.chapterSearch}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (chapterList.current) chapterList.current.scrollTop = 0;
                }}
              />
            )}
            <section
              className="chapter-list scroll-region"
              aria-label={workspace.chapterList}
              tabIndex={0}
              ref={chapterList}
            >
              {chapters.map((c, i) =>
                norm(title(c)).includes(norm(query)) ? (
                  <div className={`chapter-row ${matches(selection, c) ? 'selected' : ''}`} key={c.id}>
                    <button className="nav-item" onClick={() => select(c)}>
                      <span aria-hidden="true" className="chapter-number">
                        {workspace.number(i + 1)}
                      </span>
                      {title(c)}
                    </button>
                  </div>
                ) : null,
              )}
              {!chapters.length && <p className="empty-mini">{workspace.noChapters}</p>}
            </section>
          </div>
        </aside>
        <PaneSeparator
          label={workspace.resizeNavigation}
          controls="workspace-nav"
          edge="right"
          width={layout.navWidth}
          min={layout.navMin}
          max={layout.navMax}
          onResize={layout.resizeNav}
        />
        <section
          className="workspace-main"
          data-view={info ? 'book-details' : undefined}
          aria-label={workspace.writingArea}
        >
          <div className="workspace-heading">
            <div className="workspace-title">
              {selection.type === 'chapter' && (
                <p className="eyebrow">
                  {workspace.chapterNumber(
                    Math.max(1, chapters.findIndex((c) => c.id === selection.id) + 1),
                  )}
                </p>
              )}
              <h1 title={sectionTitle}>{sectionTitle}</h1>
            </div>
            <div className="workspace-toolbar">
              <div className="actions heading-actions">
                {listType && (
                  <button
                    className="primary"
                    onClick={() => {
                      setError(undefined);
                      setEditing({ type: listType });
                    }}
                  >
                    <Icon name="plus" />
                    {actions.newAsset[listType]}
                  </button>
                )}
                {current && ['subject', 'clue', 'chapter'].includes(current.type) && (
                  <>
                    <button
                      className="icon-button"
                      aria-label={editAction}
                      title={editAction}
                      onClick={() => void editAsset(current)}
                    >
                      <Icon name="edit" />
                    </button>
                    {current.type === 'chapter' && (
                      <>
                        <button
                          className="icon-button"
                          aria-label={actions.moveChapterUp}
                          title={actions.moveChapterUp}
                          disabled={chapters[0]?.id === current.id}
                          onClick={() =>
                            void reorder(
                              chapters.findIndex((c) => c.id === current.id),
                              -1,
                            )
                          }
                        >
                          <Icon name="up" />
                        </button>
                        <button
                          className="icon-button"
                          aria-label={actions.moveChapterDown}
                          title={actions.moveChapterDown}
                          disabled={chapters.at(-1)?.id === current.id}
                          onClick={() =>
                            void reorder(
                              chapters.findIndex((c) => c.id === current.id),
                              1,
                            )
                          }
                        >
                          <Icon name="down" />
                        </button>
                      </>
                    )}
                    <button
                      className="icon-button destructive"
                      aria-label={deleteAction}
                      title={deleteAction}
                      onClick={() => void remove(current)}
                    >
                      <Icon name="trash" />
                    </button>
                  </>
                )}
              </div>
              {markdown && (
                <div className="markdown-modes" role="group" aria-label={workspace.markdownModes}>
                  {modes.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={mode === item}
                      onClick={() => layout.setMode(item)}
                    >
                      {actions.markdownModes[item]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {assetType && selectionId && (
            <div className="workspace-return">
              <button className="text-button muted" onClick={() => openSection(assetType)}>
                <Icon name="back" />
                {actions.backToAssets[assetType]}
              </button>
            </div>
          )}
          <div
            className={`workspace-content ${markdown ? 'workspace-editor-content' : 'scroll-region'}`}
            ref={content}
            role={markdown ? undefined : 'region'}
            aria-label={
              markdown
                ? undefined
                : listType
                  ? workspace.assetList[listType]
                  : workspace.contentRegion(sectionTitle)
            }
            tabIndex={markdown ? undefined : 0}
          >
            <div className={markdown ? 'workspace-alerts scroll-region' : undefined}>
              {!editing && <ErrorText text={displayError} />}
              {orphan && (
                <p className="notice">
                  {workspace.documentRemoved}
                  <button
                    className="text-button"
                    onClick={() => void navigator.clipboard.writeText(orphan.text)}
                  >
                    {actions.copyUnsavedText}
                  </button>
                  <button className="text-button" onClick={() => setOrphan(undefined)}>
                    {actions.close}
                  </button>
                </p>
              )}
              {conflict && (
                <p className="notice">
                  {workspace.documentChanged}
                  <button
                    className="text-button"
                    onClick={() => {
                      const details = draft?.info;
                      // Use the same clipboard format across interface languages.
                      void navigator.clipboard.writeText(
                        details
                          ? `小说名：${details.title}\n题材：${details.genre}\n文风：${details.style}\n\n${details.summary}`
                          : draft!.text,
                      );
                    }}
                  >
                    {actions.copyDraft}
                  </button>
                  <button
                    className="text-button"
                    onClick={() => {
                      drafts.delete(draftKey);
                      setError(undefined);
                      redraw((n) => n + 1);
                      refreshLocal();
                    }}
                  >
                    {actions.reloadFile}
                  </button>
                </p>
              )}
            </div>
            {info && (
              <form
                className="book-details"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveInfo();
                }}
              >
                <div className="book-details-row" data-field="title">
                  <label htmlFor="book-details-title">{workspace.novelTitle}</label>
                  <input
                    id="book-details-title"
                    name="title"
                    value={info.title}
                    required
                    disabled={saving}
                    onChange={(e) => editInfo('title', e.target.value)}
                  />
                </div>
                <div className="book-details-row" data-field="summary">
                  <label htmlFor="book-details-summary">{workspace.synopsis}</label>
                  <textarea
                    id="book-details-summary"
                    name="summary"
                    rows={6}
                    value={info.summary}
                    required
                    disabled={saving}
                    onChange={(e) => editInfo('summary', e.target.value)}
                  />
                </div>
                <div className="book-details-row" data-field="meta">
                  <span className="book-details-label" aria-hidden="true" />
                  <div className="book-details-pair">
                    <div>
                      <label htmlFor="book-details-genre">{workspace.genre}</label>
                      <input
                        id="book-details-genre"
                        name="genre"
                        value={info.genre}
                        disabled={saving}
                        onChange={(e) => editInfo('genre', e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="book-details-style">{workspace.writingStyle}</label>
                      <input
                        id="book-details-style"
                        name="style"
                        value={info.style}
                        disabled={saving}
                        onChange={(e) => editInfo('style', e.target.value)}
                      />
                    </div>
                  </div>
                </div>
                <div className="book-details-row book-details-actions" data-field="actions">
                  <button className="primary" disabled={!draft?.info || conflict || saving}>
                    {actions.save}
                  </button>
                </div>
              </form>
            )}
            {assetList &&
              (selection.type === 'subject' ? (
                <div className="asset-groups">
                  {subjectKinds.map((kind) => {
                    const members = subjects.filter((s) => s.fields.kind === kind);
                    return (
                      <section className="asset-group" key={kind}>
                        <h2>{workspace.subjectGroups[kind]}</h2>
                        <div className="asset-grid">
                          {members.map((s) => (
                            <button className="asset-row" key={s.id} onClick={() => select(s)}>
                              <strong>{title(s)}</strong>
                              <Icon name="right" size={15} />
                            </button>
                          ))}
                        </div>
                        {!members.length && (
                          <p className="empty-mini">{workspace.emptySubjectGroup[kind]}</p>
                        )}
                      </section>
                    );
                  })}
                </div>
              ) : (
                <div className="asset-groups">
                  <section className="asset-group">
                    <div className="asset-grid">
                      {clues.map((c) => (
                        <button
                          className="asset-row"
                          data-kind="clue"
                          key={c.id}
                          onClick={() => select(c)}
                        >
                          <strong>{title(c)}</strong>
                          <small>
                            {c.fields.payoffChapterId ? workspace.hasPayoff : workspace.noPayoff}
                          </small>
                          <Icon name="right" size={15} />
                        </button>
                      ))}
                    </div>
                    {!clues.length && <p className="empty-mini">{workspace.noClues}</p>}
                  </section>
                </div>
              ))}
            {manuscript && (
              <div className="writing-area" ref={writingArea}>
                <div className="editor-meta">
                  <span role="status">
                    {
                      workspace.editorStatus[
                        live ? 'generating' : conflict ? 'conflict' : draft ? 'unsaved' : 'saved'
                      ]
                    }
                  </span>
                  <span>{workspace.characterCount(Array.from(manuscriptText).length)}</span>
                </div>
                {narrowSplit && <p className="editor-layout-note">{workspace.narrowSplit}</p>}
                {reviewProblem && (
                  <div className="edit-review-inspection">
                    <span role="status">{reviewProblem}</span>
                    <button type="button" className="text-button" onClick={editReview?.dismissResult}>
                      {actions.close}
                    </button>
                  </div>
                )}
                {reviewDocument &&
                  (hasReviewDraft || !reviewMatches || inspectionMode === 'preview') && (
                    <p className="edit-review-inspection" role="status">
                      {!reviewMatches && reviewMessages.updating}
                      {savedReview && reviewMessages.saved}
                      {((hasReviewDraft && !savedReview) || inspectionMode === 'preview') && (
                        <button className="text-button" onClick={showSavedReview}>
                          {hasReviewDraft ? reviewMessages.viewSaved : reviewMessages.viewChanges}
                        </button>
                      )}
                    </p>
                  )}
                <Suspense fallback={<p>{workspace.editorLoading}</p>}>
                  <MarkdownWorkspace
                    key={`${manuscript.type}/${manuscript.id}`}
                    mode={inspectionMode}
                    value={manuscriptText}
                    onChange={editText}
                    hidden={savedReview}
                    readOnly={!!live || temporarySource}
                    completionDisabled={!!reviewDocument}
                    onApplied={savedReview ? undefined : observeVisible}
                    review={
                      editReview && reviewDocument && !savedReview
                        ? {
                            controller: editReview,
                            document: reviewDocument,
                            showPositions: reviewMatches && !hasReviewDraft,
                            close: closeReview,
                          }
                        : undefined
                    }
                  />
                  {savedReview && editReview && reviewDocument && (
                    <MarkdownWorkspace
                      key={`review/${manuscript.type}/${manuscript.id}`}
                      mode={inspectionMode}
                      value={manuscript.body}
                      onChange={() => {}}
                      readOnly
                      review={{
                        controller: editReview,
                        document: reviewDocument,
                        showPositions: reviewMatches,
                        close: closeReview,
                      }}
                    />
                  )}
                </Suspense>
                {manuscript.type === 'clue' && (
                  <div
                    className="workspace-references scroll-region"
                    role="region"
                    aria-label={workspace.clueRelations}
                    tabIndex={0}
                  >
                    <dl className="references">
                      <dt>{workspace.relatedSubjects}</dt>
                      <dd>
                        {workspace.listNames(
                          (manuscript.fields.subjectIds ?? []).map((id) =>
                            title(subjects.find((s) => s.id === id)),
                          ),
                        ) || workspace.none}
                      </dd>
                      <dt>{workspace.setupChapter}</dt>
                      <dd>
                        {manuscript.fields.setupChapterId
                          ? title(chapters.find((c) => c.id === manuscript.fields.setupChapterId))
                          : workspace.unset}
                      </dd>
                      <dt>{workspace.payoffChapter}</dt>
                      <dd>
                        {manuscript.fields.payoffChapterId
                          ? title(chapters.find((c) => c.id === manuscript.fields.payoffChapterId))
                          : workspace.unset}
                      </dd>
                    </dl>
                  </div>
                )}
                {mode !== 'preview' && (
                  <div className="editor-footer">
                    <small>{workspace.saveShortcut}</small>
                    <button
                      className="primary"
                      disabled={saving || !draft || conflict || !!live || savedReview}
                      onClick={() => void saveBody()}
                    >
                      <Icon name="check" />
                      {actions.save}
                    </button>
                  </div>
                )}
              </div>
            )}
            {!!view?.diagnostics.length && (
              <button
                className="text-button muted workspace-diagnostics"
                onClick={() => setShowDiagnostics(true)}
              >
                {actions.fileDiagnostics} ({workspace.number(view.diagnostics.length)})
              </button>
            )}
          </div>
        </section>
      </div>
      {showDiagnostics && (
        <Dialog
          title={actions.fileDiagnostics}
          kicker={workspace.workspaceTitle}
          close={() => setShowDiagnostics(false)}
        >
          <div className="diagnostics">
            {view?.diagnostics.map((message, index) => {
              const detail = view.diagnosticFeedback?.[index];
              const translated = detail ? feedback(detail.feedback, message) : message;
              return (
                <p key={`${index}-${message}`}>
                  {detail && translated !== message
                    ? workspace.diagnosticLine(detail.scope, translated)
                    : message}
                </p>
              );
            })}
          </div>
        </Dialog>
      )}
      {editing && (
        <Dialog
          title={editingTitle!}
          kicker={book ? title(book) : workspace.workspaceTitle}
          close={() => {
            if (!saving) {
              setEditing(undefined);
              setError(undefined);
            }
          }}
        >
          <form className="form-grid" onSubmit={assetForm} ref={assetFormElement}>
            <label className="wide">
              {editing.type === 'chapter' ? workspace.chapterTitle : workspace.assetName}
              <input
                name="name"
                required
                autoFocus
                defaultValue={editing.item ? title(editing.item) : ''}
              />
            </label>
            {editing.type === 'subject' && (
              <label className="wide">
                {workspace.subjectKind}
                <select name="kind" defaultValue={editing.item?.fields.kind ?? 'character'}>
                  {subjectKinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {workspace.subjectKinds[kind]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {editing.type !== 'chapter' && !editing.item && (
              <label className="wide">
                {workspace.assetDescription}
                <textarea name="body" rows={5} />
              </label>
            )}
            {editing.type === 'clue' && (
              <>
                <fieldset className="wide">
                  <legend>{workspace.relatedSubjects}</legend>
                  {subjects.map((s) => (
                    <label className="check-label" key={s.id}>
                      <input
                        type="checkbox"
                        name="subject"
                        value={s.id}
                        defaultChecked={editing.item?.fields.subjectIds?.includes(s.id)}
                      />
                      {title(s)}
                    </label>
                  ))}
                </fieldset>
                <label>
                  {workspace.setupChapter}
                  <select name="setup" defaultValue={editing.item?.fields.setupChapterId ?? ''}>
                    <option value="">{workspace.unset}</option>
                    {chapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {title(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {workspace.payoffChapter}
                  <select name="payoff" defaultValue={editing.item?.fields.payoffChapterId ?? ''}>
                    <option value="">{workspace.unset}</option>
                    {chapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {title(c)}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="wide">
              <ErrorText text={displayError} />
            </div>
            <footer className="wide dialog-actions">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setEditing(undefined);
                  setError(undefined);
                }}
              >
                {actions.cancel}
              </button>
              <button className="primary" disabled={saving}>
                {editing.item ? actions.save : actions.create}
              </button>
            </footer>
          </form>
        </Dialog>
      )}
    </div>
  );
}
