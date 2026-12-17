import { memo, useMemo, useRef, useState } from 'react';
import type { DocMetadata, DocRef } from '../shared/contracts';
import { useLanguage } from './i18n';
import { ErrorText, Icon, norm, type DisplayFeedback } from './ui';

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
  const normalizedQuery = norm(query);
  // A metadata refresh can temporarily change toolbar availability without changing a row.
  const rows = useMemo(
    () =>
      chapters.map((chapter, index) => {
        const title = chapter.fields.title ?? chapter.fields.name ?? workspace.untitled;
        if (normalizedQuery && !norm(title).includes(normalizedQuery)) return null;
        return (
          <div className={`chapter-row ${selectedId === chapter.id ? 'selected' : ''}`} key={chapter.id}>
            <button className="nav-item" onClick={() => onSelect(chapter)}>
              <span aria-hidden="true" className="chapter-number">
                {workspace.number(index + 1)}
              </span>
              {title}
            </button>
          </div>
        );
      }),
    [chapters, normalizedQuery, selectedId, onSelect, workspace],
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
