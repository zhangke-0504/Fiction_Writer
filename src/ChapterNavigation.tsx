import { memo, useMemo, useRef, useState } from 'react';
import type { DocMetadata, DocRef } from '../shared/contracts';
import { useLanguage } from './i18n';
import { ErrorText, Icon, norm, type DisplayFeedback } from './ui';

const ChapterRow = memo(function ChapterRow({
  chapter,
  number,
  title,
  selected,
  onSelect,
}: {
  chapter: DocMetadata;
  number: string;
  title: string;
  selected: boolean;
  onSelect: (chapter: DocRef) => void;
}) {
  return (
    <div className={`chapter-row ${selected ? 'selected' : ''}`}>
      <button className="nav-item" onClick={() => onSelect(chapter)}>
        <span aria-hidden="true" className="chapter-number">
          {number}
        </span>
        {title}
      </button>
    </div>
  );
});

export const ChapterNavigation = memo(function ChapterNavigation({
  chapters,
  selectedId,
  showCount,
  canCreate,
  status,
  error,
  onSelect,
  onCreate,
}: {
  chapters: readonly DocMetadata[];
  selectedId?: string;
  showCount: boolean;
  canCreate: boolean;
  status?: 'loading' | 'partial' | 'failed' | 'empty';
  error?: DisplayFeedback;
  onSelect: (chapter: DocRef) => void;
  onCreate: () => void;
}) {
  const { actions, workspace } = useLanguage();
  const [query, setQuery] = useState('');
  const chapterList = useRef<HTMLElement>(null);
  const normalizedQuery = useMemo(() => norm(query), [query]);
  const entries = useMemo(
    () =>
      chapters.map((chapter, index) => {
        const title = chapter.fields.title ?? chapter.fields.name ?? workspace.untitled;
        return { chapter, title, number: workspace.number(index + 1) };
      }),
    [chapters, workspace],
  );
  // Unchanged rows survive a directory update. Drop the cache when the localized fallback changes.
  const normalized = useMemo(() => new WeakMap<DocMetadata, string>(), [workspace]);
  const matches = useMemo(
    () =>
      normalizedQuery
        ? entries.filter(({ chapter, title }) => {
            let key = normalized.get(chapter);
            if (key === undefined) {
              key = norm(title);
              normalized.set(chapter, key);
            }
            return key.includes(normalizedQuery);
          })
        : entries,
    [entries, normalized, normalizedQuery],
  );
  const rows = useMemo(
    () =>
      matches.map((entry) => (
        <ChapterRow
          key={entry.chapter.id}
          {...entry}
          selected={selectedId === entry.chapter.id}
          onSelect={onSelect}
        />
      )),
    [matches, selectedId, onSelect],
  );

  return (
    <div className="nav-block chapters-nav">
      <div className="section-label">
        <span>
          {workspace.chapters} {showCount && <small>{workspace.number(chapters.length)}</small>}
        </span>
        <button
          className="icon-button"
          aria-label={actions.newChapter}
          title={actions.newChapter}
          disabled={!canCreate}
          onClick={onCreate}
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
        {rows}
        {status === 'failed' ? (
          <ErrorText text={error ?? workspace.chapterListUnavailable} />
        ) : status === 'loading' ? (
          <p className="empty-mini" role="status">
            {workspace.chapterListLoading}
          </p>
        ) : status === 'partial' ? (
          <p className="empty-mini" role="status">
            {workspace.chapterListPartial}
          </p>
        ) : status === 'empty' ? (
          <p className="empty-mini">{workspace.noChapters}</p>
        ) : null}
      </section>
    </div>
  );
});
