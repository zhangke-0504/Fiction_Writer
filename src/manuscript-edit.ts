import type { ReviewRange } from '../shared/edit-review';

/** Each author transaction has a distinct marker. The editor only accepts its own current marker. */
export type ManuscriptEdit = {
  characters: number;
};

export type OnManuscriptEdit = (text: string, ranges: ReviewRange[], edit: ManuscriptEdit) => void;
