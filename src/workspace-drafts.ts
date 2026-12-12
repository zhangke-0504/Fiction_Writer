import type { DocRef, Manuscript } from '../shared/contracts';
import type { EditReviewDraft } from '../shared/edit-review';

export type Draft = {
  base: string;
  text: string;
  baseText?: string;
  generation?: number;
};

function submittedBody(doc: DocRef, text: string): string {
  // The whole-file decoder removes a leading BOM from a plain Markdown outline.
  return doc.type === 'outline' ? text.replace(/^\uFEFF/u, '') : text;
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
      });
    }
    return drafts;
  }

  private notifyBodyChange(key: string) {
    const document = bodyDocument(key);
    if (document) this.onBodyChange?.(document.bookId, document.doc);
  }
}
