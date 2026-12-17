import { useLayoutEffect, useState } from 'react';
import type { DocRef } from '../shared/contracts';
import type { ManuscriptSaves } from './manuscript-saves';
import { Dialog } from './ui';
import { useLanguage } from './i18n';

export function SaveIssues({
  saves,
  open,
}: {
  saves: ManuscriptSaves;
  open: (id: string, title: string, doc: DocRef) => void;
}) {
  const { actions, workspace } = useLanguage();
  const [shown, setShown] = useState(false);
  const [, update] = useState(0);
  useLayoutEffect(() => {
    saves.onProblems = () => {
      update((n) => n + 1);
      if (!saves.problems().length) setShown(false);
    };
    return () => {
      saves.onProblems = undefined;
    };
  }, [saves]);
  const problems = saves.problems();
  if (!problems.length) return null;
  const label = workspace.saveIssues + ' (' + workspace.number(problems.length) + ')';
  return (
    <>
      <button className="text-button save-issues" aria-live="polite" onClick={() => setShown(true)}>
        {label}
      </button>
      {shown && (
        <Dialog title={label} kicker={workspace.workspaceTitle} close={() => setShown(false)}>
          <div className="save-problems scroll-region">
            {problems.map(({ key, bookId, title, original: doc, problem }) => {
              const name =
                doc.type === 'book'
                  ? workspace.synopsis
                  : doc.type === 'outline'
                    ? actions.workspaceNavigation.outline
                    : (doc.fields.title ?? doc.fields.name ?? doc.id);
              return (
                <section key={key}>
                  <strong>
                    {title} · {name}
                  </strong>
                  <p>{workspace.editorStatus[problem!]}</p>
                  <button
                    onClick={() => void navigator.clipboard.writeText(saves.drafts.get(key)?.text ?? '')}
                  >
                    {actions.copyDraft}
                  </button>
                  {problem !== 'missing' && (
                    <button
                      onClick={() => {
                        setShown(false);
                        open(bookId, title, { type: doc.type, id: doc.id });
                      }}
                    >
                      {workspace.reviewSave}
                    </button>
                  )}
                </section>
              );
            })}
          </div>
        </Dialog>
      )}
    </>
  );
}
