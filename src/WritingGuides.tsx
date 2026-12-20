import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { guideIds, guideTokens, type GuideId } from '../shared/writing-guides';
import { useGuideDrafts, type GuideDrafts } from './guide-drafts';
import { useLanguage } from './i18n';
import { MarkdownModes, useMarkdownMode } from './MarkdownModes';
import { markdownWorkspace } from './markdown-workspace-loader';
import { characterCount } from './manuscript-character-count';
import { nextScale, type ScaleChange } from './workspace-layout';
import { Dialog, ErrorText } from './ui';
import './writing-guides.css';

const MarkdownWorkspace = lazy(markdownWorkspace.load);

function RestoreAll({ drafts }: { drafts: GuideDrafts }) {
  const { actions, guides } = useLanguage();
  const [confirm, setConfirm] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const ids = drafts.modified;
  return (
    <>
      <button
        type="button"
        className="icon-button book-actions-trigger"
        aria-label={guides.options}
        title={guides.options}
        aria-haspopup="menu"
        popoverTarget={menuId}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      <div
        id={menuId}
        ref={menu}
        popover="auto"
        role="menu"
        className="book-actions-menu"
        aria-label={guides.options}
        onToggle={(e) => {
          if (e.newState === 'open') e.currentTarget.querySelector('button')?.focus();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Tab') e.currentTarget.hidePopover();
        }}
      >
        <button
          type="button"
          role="menuitem"
          disabled={drafts.busy || !ids.length}
          onClick={() => {
            menu.current?.hidePopover();
            setConfirm(true);
          }}
        >
          {guides.all}
        </button>
      </div>
      {confirm && (
        <Dialog title={guides.all} kicker={actions.writingGuides} close={() => setConfirm(false)}>
          <p>{guides.confirm(ids.length)}</p>
          <footer className="dialog-actions">
            <button autoFocus type="button" onClick={() => setConfirm(false)}>
              {actions.cancel}
            </button>
            <button
              type="button"
              className="destructive"
              onClick={() => {
                setConfirm(false);
                void drafts.restore(ids);
              }}
            >
              {guides.all}
            </button>
          </footer>
        </Dialog>
      )}
    </>
  );
}

function GuideFiles({ drafts }: { drafts: GuideDrafts }) {
  const { actions, guides, workspace } = useLanguage();
  const selected = drafts.settings!.selected;
  const checkbox = (id: GuideId) => (
    <input
      type="checkbox"
      aria-label={guides.enabled(guides.titles[id])}
      checked={selected[id]}
      disabled={drafts.busy || drafts.settingsError}
      onChange={(e) => drafts.toggle(e.target.checked, id)}
    />
  );
  const summary = (id: GuideId) => {
    const file = drafts.files.get(id)!;
    if (file.saved.error) return workspace.editorStatus.missing;
    const state = drafts.dirty(id)
      ? workspace.editorStatus.unsaved
      : file.saved.custom
        ? guides.custom
        : undefined;
    return [state, guides.estimate(guideTokens(file.text))].filter(Boolean).join(' · ');
  };
  return (
    <div className="guide-files">
      <div className="guide-files-heading">
        <h2>{actions.writingGuides}</h2>
        <select
          aria-label={guides.files}
          value={drafts.current}
          onChange={(e) => drafts.select(e.target.value as GuideId)}
        >
          {guideIds.map((id) => (
            <option key={id} value={id}>
              {guides.titles[id]} · {summary(id)}
            </option>
          ))}
        </select>
        <label>
          {checkbox(drafts.current)} {guides.include}
        </label>
        <RestoreAll drafts={drafts} />
      </div>
      <nav className="guide-files-list scroll-region" aria-label={guides.files}>
        {guideIds.map((id) => (
          <div key={id} className="guide-file" data-current={id === drafts.current}>
            {checkbox(id)}
            <button
              type="button"
              aria-label={guides.titles[id]}
              aria-current={id === drafts.current}
              onClick={() => drafts.select(id)}
            >
              <span>{guides.titles[id]}</span>
              <small>{summary(id)}</small>
            </button>
          </div>
        ))}
      </nav>
    </div>
  );
}

export function WritingGuides({ drafts }: { drafts: GuideDrafts }) {
  useGuideDrafts(drafts, true);
  const { actions, guides, workspace } = useLanguage();
  const { current: id, settings, error } = drafts;
  const file = drafts.files.get(id);
  const [scale, updateScale] = useState(100);
  const setScale = useCallback(
    (change: ScaleChange) => updateScale((old) => nextScale(old, change)),
    [],
  );
  const { writingArea, mode, narrowSplit } = useMarkdownMode(drafts.mode, !!file);
  const [composing, setComposing] = useState(false);
  const canSave = !drafts.busy && drafts.dirty(id) && !composing;
  useEffect(() => {
    const save = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      if (canSave && !e.isComposing && !document.querySelector('dialog[open]')) void drafts.save(id);
    };
    window.addEventListener('keydown', save);
    return () => window.removeEventListener('keydown', save);
  }, [canSave, drafts, id]);

  const retry = (
    <button type="button" disabled={drafts.busy} onClick={() => drafts.load(true)}>
      {workspace.retrySave}
    </button>
  );
  if (!settings || !file)
    return (
      <div className="guide-loading">
        {drafts.settingsError ? (
          <>
            <ErrorText text={guides.loadError} />
            {retry}
          </>
        ) : (
          workspace.documentLoading
        )}
      </div>
    );
  const errorText =
    error &&
    [guides[error.kind], workspace.listNames(error.ids.map((item) => guides.titles[item]))]
      .filter(Boolean)
      .join(' · ');
  const status = file.saved.error
    ? workspace.editorStatus.missing
    : drafts.saving === id
      ? workspace.editorStatus.saving
      : drafts.dirty(id)
        ? workspace.editorStatus.unsaved
        : file.saved.custom
          ? guides.custom + ' · ' + workspace.editorStatus.saved
          : guides.default;
  return (
    <div className="settings-layout guide-layout">
      <GuideFiles drafts={drafts} />
      <div className="guide-detail">
        <div className="guide-title">
          <h1>{guides.titles[id]}</h1>
          <button
            type="button"
            className="text-button muted"
            disabled={drafts.busy || composing || !drafts.modified.includes(id)}
            onClick={() => drafts.restore([id])}
          >
            {guides.restore}
          </button>
        </div>
        <div className="guide-toolbar">
          <MarkdownModes mode={mode} setMode={(item) => drafts.setMode(item)} />
          <span className="guide-status" role="status">
            {status}
          </span>
          <button
            className="primary"
            type="button"
            disabled={!canSave}
            title={workspace.saveShortcut}
            onClick={() => drafts.save(id)}
          >
            {actions.save}
          </button>
        </div>
        {narrowSplit && <p className="editor-layout-note">{workspace.narrowSplit}</p>}
        <ErrorText text={errorText} />
        {drafts.settingsError && (
          <div className="notice" role="alert">
            {guides.loadError}
            {retry}
          </div>
        )}
        <div className="guide-editor" ref={writingArea}>
          {file.saved.error ? (
            <div>
              <ErrorText text={guides.readError + ' · ' + guides.titles[id]} />
              {retry}
            </div>
          ) : (
            <Suspense fallback={<p>{workspace.editorLoading}</p>}>
              <MarkdownWorkspace
                key={id}
                mode={mode}
                value={file.text}
                characters={characterCount(file.text)}
                scale={scale}
                setScale={setScale}
                onChange={(text) => drafts.edit(id, text)}
                onComposition={setComposing}
                completionDisabled
              />
            </Suspense>
          )}
        </div>
        <footer className="guide-footer">
          <span className="guide-estimate">
            {file.saved.error ? workspace.editorStatus.missing : guides.estimate(guideTokens(file.text))}
          </span>
        </footer>
      </div>
    </div>
  );
}
