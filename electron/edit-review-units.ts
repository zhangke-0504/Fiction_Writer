import type { Manuscript } from '../shared/contracts.js';
import { digest, docKey } from './documents.js';
import { bodyHunks, mapBodyRanges, type BodyEdit } from './edit-review-diff.js';
import type {
  ReviewBaseline,
  ReviewCommit,
  ReviewCommitFile,
  ReviewReferenceField,
} from './workspace.js';

export type ReviewFile = ReviewCommitFile & {
  status: 'prepared' | 'committed';
  lineage: string;
  afterIdentity?: string;
};
export type RecordedReviewCommit = Omit<ReviewCommit, 'files'> & {
  files: ReviewFile[];
  published?: boolean;
  uncertain?: boolean;
};

export interface ReviewPart {
  id: string;
  hunkId?: string;
  before: ReviewBaseline;
  after: Manuscript;
  edit?: BodyEdit;
  fields: ReviewReferenceField[];
}

export interface ReviewUnit {
  id: string;
  parts: ReviewPart[];
  unavailable: boolean;
}

interface Chain {
  id: string;
  lineage: string;
  afterIdentity?: string;
  before: ReviewBaseline;
  after: Manuscript;
  parts: ReviewPart[];
}

function containsRange(a: { from: number; to: number }, b: { from: number; to: number }) {
  if (a.from === a.to || b.from === b.to) return a.from <= b.to && b.from <= a.to;
  return a.from < b.to && b.from < a.to;
}

/** A net hunk keeps stable IDs from its first continuously tracked commit. */
export function reviewUnits(commits: readonly RecordedReviewCommit[]): ReviewUnit[] {
  const chains: Chain[] = [];
  const latest = new Map<string, Chain>();
  const coupled: { chain: Chain; file: ReviewFile; commit: RecordedReviewCommit }[] = [];
  for (const commit of commits) {
    for (const file of commit.files) {
      if (file.status !== 'committed') continue;
      const { before, after } = file;
      const key = docKey(after);
      let chain = latest.get(key);
      if (
        chain?.after.revision === before.revision &&
        chain.lineage === file.lineage &&
        file.beforeIdentity &&
        chain.afterIdentity === file.beforeIdentity
      ) {
        chain.after = after;
        chain.afterIdentity = file.afterIdentity;
      } else {
        chain = {
          id: `${commit.changeId}/${key}`,
          lineage: file.lineage,
          afterIdentity: file.afterIdentity,
          before,
          after,
          parts: [],
        };
        latest.set(key, chain);
        chains.push(chain);
      }
      if (commit.coupled) coupled.push({ chain, file, commit });
    }
  }

  const parts = new Map<string, ReviewPart>();
  const parents = new Map<string, string>();
  const add = (part: ReviewPart) => {
    parts.set(part.id, part);
    parents.set(part.id, part.id);
  };
  function root(id: string): string {
    const parent = parents.get(id)!;
    if (parent === id) return id;
    const resolved = root(parent);
    parents.set(id, resolved);
    return resolved;
  }
  function link(ids: readonly string[]) {
    const lead = ids[0];
    if (!lead) return;
    for (const id of ids.slice(1)) {
      const first = root(lead);
      const second = root(id);
      if (first !== second) parents.set(second, first);
    }
  }

  const removed = new Map<string, ReviewPart[]>();
  const inserted = new Map<string, ReviewPart[]>();
  for (const chain of chains) {
    const { before, after } = chain;
    chain.parts = bodyHunks(before.body, after.body).map((edit, index) => ({
      id: digest(`${chain.id}/${index}`),
      hunkId: digest(`${chain.id}/${edit.from}/${edit.to}`),
      before,
      after,
      edit,
      fields: [],
    }));
    chain.parts.forEach(add);
    for (const part of chain.parts) {
      const { before, after } = part.edit!;
      // A line moved across the manuscript may retain its heading or whitespace on one side.
      for (const [text, table] of [
        [before, removed],
        [after, inserted],
      ] as const) {
        const snippet = text.trim();
        if (snippet.length < 4) continue;
        table.set(snippet, [...(table.get(snippet) ?? []), part]);
      }
    }
  }
  for (const [text, old] of removed) {
    const next = inserted.get(text);
    if (old.length === 1 && next?.length === 1) {
      const source = old[0];
      const target = next[0];
      // An interrupted revision history can contain a replacement and its independent reverse.
      if (
        docKey(source.after) !== docKey(target.after) ||
        source.after.revision === target.after.revision
      )
        link([source.id, target.id]);
    }
  }

  const byCommit = new Map<string, string[]>();
  for (const { chain, file, commit } of coupled) {
    const ids = byCommit.get(commit.changeId) ?? [];
    const changed = bodyHunks(file.before.body, file.after.body);
    const mapped = mapBodyRanges(
      file.after.body,
      chain.after.body,
      changed.map(({ fromAfter, toAfter }) => ({ from: fromAfter, to: toAfter })),
    );
    for (const part of chain.parts) {
      const { fromAfter: from, toAfter: to } = part.edit!;
      if (mapped.some((range) => typeof range === 'string' || containsRange(range, { from, to })))
        ids.push(part.id);
    }
    if (file.fields.length) {
      const sideEffect = {
        id: digest(`${commit.changeId}/${docKey(file.after)}/references`),
        before: file.before,
        after: file.after,
        fields: file.fields,
      };
      add(sideEffect);
      ids.push(sideEffect.id);
    }
    byCommit.set(commit.changeId, ids);
  }
  for (const ids of byCommit.values()) link(ids);
  const unavailable = new Set(
    commits.flatMap((commit) =>
      commit.uncertain ? (byCommit.get(commit.changeId) ?? []).map(root) : [],
    ),
  );

  const groups = new Map<string, ReviewPart[]>();
  for (const part of parts.values()) {
    const key = root(part.id);
    const group = groups.get(key) ?? [];
    group.push(part);
    groups.set(key, group);
  }
  return [...groups].flatMap(([id, parts]) =>
    parts.some((part) => part.edit) ? [{ id, parts, unavailable: unavailable.has(id) }] : [],
  );
}
