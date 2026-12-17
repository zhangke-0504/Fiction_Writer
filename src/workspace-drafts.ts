import type { DocRef, Manuscript } from '../shared/contracts';
import type { ManuscriptEdit } from './manuscript-edit';
import type {
  EditReviewDraft,
  ReviewRange,
  ReviewDraftReceipt,
  ReviewMapping,
} from '../shared/edit-review';

export type Draft = {
  base: string;
  text: string;
  baseText?: string;
  generation?: number;
  ranges?: ReviewRange[];
  edit?: ManuscriptEdit;
};

function submittedBody(doc: DocRef, text: string): string {
  // The whole-file decoder removes a leading BOM from a plain Markdown outline.
  return doc.type === 'outline' ? text.replace(/^\uFEFF/u, '') : text;
}

/** The plain outline decoder strips its BOM before calculating editor positions. */
export function reviewForSave(doc: DocRef, draft: Draft): ReviewMapping | undefined {
  const { base, generation, text, ranges } = draft;
  if (!ranges?.length || generation === undefined) return;
  if (submittedBody(doc, text) === text) return { base, generation, ranges };
  return {
    base,
    generation,
    ranges: ranges.map((r) => ({ ...r, from: Math.max(0, r.from - 1), to: Math.max(0, r.to - 1) })),
  };
}

export function draftAfterCommit(
  draft: Draft | undefined,
  original: Manuscript,
  latest: Manuscript,
  committedRevision: string | undefined,
  submittedText?: string,
): Draft | undefined {
  if (
    !draft ||
    latest.type !== original.type ||
    latest.id !== original.id ||
    draft.base !== original.revision ||
    draft.baseText !== original.body ||
    latest.revision !== committedRevision ||
    latest.body !==
      (submittedText === undefined ? original.body : submittedBody(original, submittedText))
  )
    return draft;
  if (submittedText !== undefined && draft.text === submittedText) return undefined;
  if (draft.base === latest.revision) return draft;
  return { ...draft, base: latest.revision, baseText: latest.body };
}

function bodyDocument(key: string) {
  const [bookId, type, id] = key.split('/');
  if (type !== 'outline' && type !== 'subject' && type !== 'clue' && type !== 'chapter') return;
  return { bookId, doc: { type, id } } satisfies { bookId: string; doc: DocRef };
}

export class Drafts extends Map<string, Draft> {
  private generation = 0;
  private readSequence = 0;
  private readonly latestReads = new Map<string, { sequence: number; revision: string | undefined }>();
  onBodyChange?: (bookId: string, doc: DocRef) => void;

  onReviewCommitted?: (key: string, latest: Manuscript) => void;

  async reconcileReview(bookId: string, receipt: ReviewDraftReceipt, read: () => Promise<Manuscript>) {
    const { doc, generation, before, after, body, text, ranges } = receipt;
    const key = [bookId, doc.type, doc.id].join('/');
    const acceptRead = this.trackRead(key, 'readback');
    const latest = await read();
    const draft = this.get(key);
    if (
      latest.id !== doc.id ||
      latest.type !== doc.type ||
      latest.revision !== after ||
      latest.body !== body ||
      !draft ||
      draft.generation !== generation ||
      draft.base !== before ||
      acceptRead(after) === 'superseded'
    )
      return false;
    if (text === body) this.delete(key);
    else this.set(key, { text, base: after, baseText: body, ranges });
    this.onReviewCommitted?.(key, latest);
    return true;
  }

  trackRead(key: string, kind: 'reload' | 'readback' = 'reload') {
    // Drafts and their read history survive leaving and reopening the workspace.
    const sequence = ++this.readSequence;
    const previous = this.latestReads.get(key);
    return (revision?: string, visible = true) => {
      const latest = this.latestReads.get(key);
      if (latest && latest.sequence > sequence)
        return latest.revision === revision ? 'same' : 'superseded';
      // An earlier request can reach disk later and apply while a save readback is pending.
      if (kind === 'readback' && latest && latest !== previous && latest.revision !== revision)
        return 'superseded';
      if (visible) this.latestReads.set(key, { sequence, revision });
      return 'accepted';
    };
  }

  override set(key: string, value: Draft): this {
    if (value.baseText === undefined) return super.set(key, value);
    super.set(key, { ...value, generation: ++this.generation });
    this.notifyBodyChange(key);
    return this;
  }

  override delete(key: string): boolean {
    const draft = this.get(key);
    const removed = super.delete(key);
    if (draft?.baseText !== undefined) this.notifyBodyChange(key);
    return removed;
  }

  snapshot(bookId: string): EditReviewDraft[] {
    const drafts: EditReviewDraft[] = [];
    for (const [key, value] of this) {
      const document = bodyDocument(key);
      if (document?.bookId !== bookId || value.baseText === undefined || value.generation === undefined)
        continue;
      drafts.push({
        doc: document.doc,
        base: value.base,
        baseText: value.baseText,
        text: value.text,
        generation: value.generation,
        ...(value.ranges && { ranges: value.ranges }),
      });
    }
    return drafts;
  }

  private notifyBodyChange(key: string) {
    const document = bodyDocument(key);
    if (document) this.onBodyChange?.(document.bookId, document.doc);
  }
}
