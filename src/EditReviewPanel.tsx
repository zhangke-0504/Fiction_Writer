import type { DocRef } from '../shared/contracts';
import type { EditReviewDocument, EditReviewOutcome } from '../shared/edit-review';
import { useLanguage } from './i18n';
import { editReviewEn, editReviewZh, type EditReviewMessages } from './i18n/edit-review';
import { Icon } from './ui';
import { sameReviewDocument, type EditReviewPanelController } from './use-edit-review';
import './edit-review.css';

export function useEditReviewMessages() {
  return useLanguage().code === 'zh-CN' ? editReviewZh : editReviewEn;
}

function resultText(outcomes: EditReviewOutcome[], messages: EditReviewMessages) {
  const counts = new Map<EditReviewOutcome['status'], number>();
  for (const { status } of outcomes) counts.set(status, (counts.get(status) ?? 0) + 1);
  return [...counts].map(([status, count]) => messages.result(count, status)).join(' · ');
}

export function reviewDocumentLabel(
  document: Pick<EditReviewDocument, 'doc' | 'title'>,
  messages: EditReviewMessages,
) {
  const { doc, title } = document;
  return (
    title ||
    (doc.type === 'outline'
      ? messages.document.outline
      : `${messages.document[doc.type]} ${doc.id.slice(0, 8)}`)
  );
}

export function EditReviewPanel({ review }: { review: EditReviewPanelController }) {
  const messages = useEditReviewMessages();
  const { code, workspace } = useLanguage();
  const { detail, runs, unavailable } = review;
  if (!runs.length && !unavailable) return null;
  const result = detail?.pending ? review.result : undefined;

  const reasons = new Set(result?.outcomes.flatMap(({ reason }) => (reason ? [reason] : [])));
  const partial = result?.outcomes.filter(({ status }) => status === 'partial') ?? [];
  const listed = (refs: DocRef[]) =>
    workspace.listNames([
      ...new Map(
        refs.map((doc) => [
          `${doc.type}/${doc.id}`,
          reviewDocumentLabel(
            result?.documents.find((entry) => sameReviewDocument(entry.doc, doc)) ?? { doc },
            messages,
          ),
        ]),
      ).values(),
    ]);
  const affected = listed(partial.flatMap(({ committed }) => committed ?? []));
  const remaining = listed(partial.flatMap(({ pending }) => pending ?? []));
  return (
    <section className="edit-review-panel" aria-label={messages.pending}>
      <div className="edit-review-panel-heading">
        <strong>{messages.pending}</strong>
        {!!detail?.documents.length && <small>{messages.fileCount(detail.documents.length)}</small>}
        {runs.length > 1 && (
          <select
            aria-label={messages.run}
            value={review.runId}
            onChange={(event) => review.chooseRun(event.currentTarget.value)}
          >
            {runs.map(({ runId, startedAt }, index) => (
              <option key={runId} value={runId}>
                {startedAt
                  ? new Date(startedAt).toLocaleString(code, { dateStyle: 'short', timeStyle: 'short' })
                  : `${runs.length - index} · ${runId.slice(0, 8)}`}
              </option>
            ))}
          </select>
        )}
      </div>
      {review.running && (
        <small className="edit-review-live" role="status">
          {messages.running}
        </small>
      )}
      {!!detail?.documents.length && (
        <ul className="edit-review-files scroll-region">
          {detail.documents.map((document) => {
            const { doc, hunks, revision, lineCounts } = document;
            const name = reviewDocumentLabel(document, messages);
            const first = hunks.find((hunk) => hunk.from !== undefined) ?? hunks[0];
            const conflict = hunks.find((hunk) => hunk.conflict)?.conflict;
            const id = `${doc.type}/${doc.id}`;
            const selected = !!review.document && sameReviewDocument(doc, review.document);
            return (
              <li key={id}>
                <button
                  type="button"
                  className="text-button edit-review-file"
                  data-review-document={id}
                  aria-current={selected || undefined}
                  aria-label={
                    lineCounts && `${name}, ${messages.lineCounts(lineCounts.added, lineCounts.removed)}`
                  }
                  title={name}
                  disabled={!revision || !first}
                  onClick={() => first && review.reveal(doc, first.id)}
                >
                  <Icon name={doc.type === 'outline' ? 'outline' : 'page'} size={15} />
                  <span>{name}</span>
                  {lineCounts && (
                    <small
                      className="edit-review-line-counts"
                      data-review-added={lineCounts.added}
                      data-review-removed={lineCounts.removed}
                      aria-hidden="true"
                    >
                      <span className="edit-review-added-count">
                        +{workspace.number(lineCounts.added)}
                      </span>
                      <span className="edit-review-removed-count">
                        −{workspace.number(lineCounts.removed)}
                      </span>
                    </small>
                  )}
                </button>
                {conflict && <small className="edit-review-conflict">{messages.reason[conflict]}</small>}
              </li>
            );
          })}
        </ul>
      )}
      {!!detail?.pending && (
        <div className="edit-review-buttons">
          <button
            className="primary"
            type="button"
            disabled={review.decisionDisabled}
            onClick={() => void review.decide('keep')}
          >
            {messages.keepAll}
          </button>
          <button
            type="button"
            disabled={review.decisionDisabled}
            onClick={() => void review.decide('undo')}
          >
            {messages.undoAll}
          </button>
        </div>
      )}
      {(unavailable || result) && (
        <div className="edit-review-result" role="status">
          {unavailable && <div>{messages.unavailable}</div>}
          {result?.failed && <div>{messages.reason.write_failed}</div>}
          {result?.stale && <div>{messages.changedSinceReview}</div>}
          {!!result?.outcomes.length && <div>{resultText(result.outcomes, messages)}</div>}
          {affected && <div>{messages.appliedTo(affected)}</div>}
          {remaining && <div>{messages.pendingIn(remaining)}</div>}
          {[...reasons].map((reason) => (
            <div key={reason}>{messages.reason[reason]}</div>
          ))}
        </div>
      )}
    </section>
  );
}
