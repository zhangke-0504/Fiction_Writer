import type { DocRef } from '../shared/contracts';
import type { EditReviewDraft } from '../shared/edit-review';

export type BookInfo = { title: string; summary: string; genre: string; style: string };
export type Draft = {
  base: string;
  text: string;
  info?: BookInfo;
  baseText?: string;
  generation?: number;
};

function bodyDocument(key: string) {
  const [bookId, type, id] = key.split('/');
  if (type !== 'outline' && type !== 'subject' && type !== 'clue' && type !== 'chapter') return;
  return { bookId, doc: { type, id } } satisfies { bookId: string; doc: DocRef };
}

export class Drafts extends Map<string, Draft> {
  private generation = 0;
  onBodyChange?: (bookId: string, doc: DocRef) => void;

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
