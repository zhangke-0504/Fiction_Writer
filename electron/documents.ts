import { createHash } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { parser } from '@lezer/markdown';
import { parse as yaml, stringify } from 'yaml';
import type {
  DocMetadata,
  DocRef,
  DocType,
  Fields,
  InvalidReference,
  Manuscript,
} from '../shared/contracts.js';
import type { FeedbackDocumentField, FeedbackMessage } from '../shared/feedback.js';
import { isId } from '../shared/workspace-id.js';
import { FeedbackError } from './feedback.js';

export { isId };

export const itemFolders = { subject: 'subjects', clue: 'foreshadowing', chapter: 'chapters' } as const;
export const kinds = ['character', 'item', 'scene'];
export const maxDocBytes = 2_000_000;
export const docKey = (doc: DocRef) => `${doc.type}/${doc.id}`;
export const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

/** Chapter order and the current authored/pending distinction affect narrative scope. */
export function chapterPlacementFingerprint(
  documents: readonly (Manuscript | (DocMetadata & { hasBody: boolean }))[],
) {
  return digest(
    JSON.stringify(
      documents
        .filter((doc) => doc.type === 'chapter')
        .map((doc) => [
          doc.id,
          doc.fields.order,
          doc.fields.beatIds ?? [],
          'body' in doc ? !!doc.body.trim() : doc.hasBody,
        ]),
    ),
  );
}

export class WorkspaceError extends FeedbackError {
  constructor(
    message: string,
    public readonly code = 'workspace_error',
    feedback?: FeedbackMessage,
  ) {
    super(message, feedback);
  }
}
const fieldName: Record<FeedbackDocumentField, string> = {
  bookTitle: '小说名',
  author: '作者',
  genre: '题材',
  style: '文风',
  subjectName: '主体名称',
  chapterTitle: '章节名',
  beats: '情节点',
  clueTitle: '伏笔名称',
  relatedSubjects: '关联主体',
};
const invalidFormat = () =>
  new WorkspaceError('文档格式无效', 'validation', { id: 'documentInvalidFormat' });

export function validateFields(type: DocType, fields: Fields, body: string) {
  if (typeof body !== 'string') throw invalidFormat();
  validateDocument(type, fields, body);
}

function validateDocument(type: DocType, fields: Fields, body?: string) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw invalidFormat();
  if (body !== undefined && Buffer.byteLength(body) > maxDocBytes)
    throw new WorkspaceError('文档超过 2 MB', 'validation', { id: 'documentTooLarge' });
  const required = (value: unknown, field: FeedbackDocumentField) => {
    if (typeof value !== 'string' || !value.trim() || value.length > 500)
      throw new WorkspaceError(`${fieldName[field]}必须是有效的非空文本`, 'validation', {
        id: 'documentFieldRequired',
        params: { field },
      });
  };
  const optional = (value: unknown, field: FeedbackDocumentField) => {
    if (value !== undefined && typeof value !== 'string')
      throw new WorkspaceError(`${fieldName[field]}必须是文本`, 'validation', {
        id: 'documentFieldText',
        params: { field },
      });
  };
  const ids = (value: unknown, field: FeedbackDocumentField) => {
    if (value !== undefined && (!Array.isArray(value) || value.length > 5000 || !value.every(isId)))
      throw new WorkspaceError(`${fieldName[field]}必须是有效 ID 列表`, 'validation', {
        id: 'documentFieldIdList',
        params: { field },
      });
  };
  if (type === 'book') {
    required(fields.title, 'bookTitle');
    if (body !== undefined && !body.trim())
      throw new WorkspaceError('简介不能为空', 'validation', { id: 'documentSummaryRequired' });
    optional(fields.author, 'author');
    optional(fields.genre, 'genre');
    optional(fields.style, 'style');
  }
  if (type === 'subject') {
    required(fields.name, 'subjectName');
    if (!kinds.includes(fields.kind ?? ''))
      throw new WorkspaceError('主体类型须为人物、物品或场景', 'validation', {
        id: 'documentSubjectKindInvalid',
      });
  }
  if (type === 'chapter') {
    required(fields.title, 'chapterTitle');
    if (!Number.isSafeInteger(fields.order) || fields.order! < 1)
      throw new WorkspaceError('章节顺序必须是正整数', 'validation', {
        id: 'documentChapterOrderInvalid',
      });
    ids(fields.beatIds, 'beats');
  }
  if (type === 'clue') {
    required(fields.title, 'clueTitle');
    ids(fields.subjectIds, 'relatedSubjects');
    for (const key of ['setupChapterId', 'payoffChapterId', 'setupBeatId', 'payoffBeatId'] as const)
      if (fields[key] !== undefined && !isId(fields[key]))
        throw new WorkspaceError(`无效关联：${key}`, 'validation', {
          id: 'documentInvalidLink',
          params: { name: key },
        });
    if ((fields.setupChapterId && fields.setupBeatId) || (fields.payoffChapterId && fields.payoffBeatId))
      throw new WorkspaceError('埋设或回收点不能同时关联章节和待绑定情节点', 'validation', {
        id: 'documentCluePlacementConflict',
      });
  }
}
const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const utf8Bom = Buffer.from('\ufeff');
const openingDelimiter = Buffer.from('---');
const closingDelimiter = Buffer.from('\n---');
const missingFrontmatter = () =>
  new WorkspaceError('缺少或未闭合的 YAML frontmatter', 'invalid_frontmatter', {
    id: 'documentFrontmatterMissing',
  });

function parseFields(type: DocType, header: string, body?: string): Fields {
  let fields: Fields;
  try {
    fields = yaml(header) as Fields;
  } catch {
    throw new WorkspaceError('无法解析 YAML frontmatter', 'invalid_frontmatter', {
      id: 'documentFrontmatterInvalid',
    });
  }
  validateDocument(type, fields, body);
  return fields;
}

function frontmatterFields(ref: DocRef, header: string, body?: string): Fields {
  const fields = parseFields(ref.type, header, body);
  if (fields.id !== undefined && fields.id !== ref.id)
    throw new WorkspaceError('元数据 ID 与文件身份不同', 'invalid_frontmatter', {
      id: 'documentIdMismatch',
    });
  return { ...fields, id: ref.id };
}

/** An archive supplies the document identity in the header, not in the filename. */
export function readArchiveMarkdown(type: DocType, text: string) {
  if (type === 'outline' || !/^---(?:\r?\n|$)/.test(text)) return { body: text };
  const match = frontmatter.exec(text);
  if (!match) throw missingFrontmatter();
  const body = text.slice(match[0].length);
  const fields = parseFields(type, match[1], body);
  if (fields.id !== undefined && !isId(fields.id)) throw invalidFormat();
  return { fields, body };
}

/** Stop at the closing line without decoding any body bytes from the same block. */
export async function readFrontmatter(
  file: Pick<FileHandle, 'read'>,
  size: number,
  onRead?: (bytes: number) => void,
) {
  if (!size) throw missingFrontmatter();
  const buffer = Buffer.allocUnsafe(Math.min(size, 24_000));
  let length = 0;
  while (length < buffer.length) {
    const { bytesRead } = await file.read(
      buffer,
      length,
      Math.min(buffer.length - length, 1024),
      length,
    );
    onRead?.(bytesRead);
    length += bytesRead;
    const atEnd = bytesRead === 0 || length === size;
    if (length < 8 && !atEnd) continue;
    // ASCII delimiters and the UTF-8 BOM can be recognized byte for byte.
    const prefix = buffer.subarray(0, length);
    const start = prefix.subarray(0, 3).equals(utf8Bom) ? 3 : 0;
    const openingEnd = start + openingDelimiter.length;
    const lf = (offset: number) => (prefix[offset] === 0x0d ? offset + 1 : offset);
    if (!prefix.subarray(start, openingEnd).equals(openingDelimiter) || prefix[lf(openingEnd)] !== 0x0a)
      throw missingFrontmatter();
    for (
      let line = prefix.indexOf(closingDelimiter, lf(openingEnd) + 1);
      line !== -1;
      line = prefix.indexOf(closingDelimiter, line + closingDelimiter.length)
    ) {
      const end = line + closingDelimiter.length;
      const newline = lf(end);
      if (prefix[newline] === 0x0a) return prefix.subarray(0, newline + 1);
      if (atEnd && end === length) return prefix;
    }
    if (atEnd) throw missingFrontmatter();
  }
  // An unusually long header can still be valid under the whole-file limit.
  return undefined;
}

export function parseDocumentMetadata(ref: DocRef, header: Uint8Array): Fields {
  const match = frontmatter.exec(new TextDecoder('utf-8', { fatal: true }).decode(header));
  if (!match) throw missingFrontmatter();
  return frontmatterFields(ref, match[1]);
}

/** Precomputed revisions must belong to the very bytes being parsed. */
export function parseDocument(ref: DocRef, bytes: Uint8Array, revision?: string): Manuscript {
  if (bytes.byteLength > maxDocBytes + 24_000)
    throw new WorkspaceError('文档超过大小限制', undefined, { id: 'markdownTooLarge' });
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  revision ??= digest(bytes);
  if (ref.type === 'outline') return { ...ref, fields: {}, body: text, revision };
  const match = frontmatter.exec(text);
  if (!match) throw missingFrontmatter();
  const body = text.slice(match[0].length);
  return { ...ref, fields: frontmatterFields(ref, match[1], body), body, revision };
}
export function renderDocument(ref: DocRef, fields: Fields, body: string) {
  validateFields(ref.type, fields, body);
  if (ref.type === 'outline') return body;
  if (fields.id !== undefined && fields.id !== ref.id)
    throw new WorkspaceError('不能通过写入改变文档身份', undefined, { id: 'documentIdImmutable' });
  return `---\n${stringify({ ...fields, id: ref.id }).trimEnd()}\n---\n${body}`;
}

function itemType(folder: string): DocType | undefined {
  return Object.entries(itemFolders).find(([, name]) => name === folder)?.[0] as DocType | undefined;
}
export function storyLinks(body: string) {
  const links: { ref: DocRef; from: number; to: number; label: string }[] = [];
  if (!/\b(?:subjects|foreshadowing|chapters)\//u.test(body)) return links;
  parser.parse(body).iterate({
    enter: (node) => {
      if (node.name !== 'Link') return;
      const url = node.node.getChild('URL'),
        marks = node.node.getChildren('LinkMark');
      if (!url || !marks[1]) return;
      const match =
        /^(?:\.\.\/|\.\/)?(subjects|foreshadowing|chapters)\/([A-Za-z0-9_-]+)\.md(?:#[^\s]*)?$/.exec(
          body.slice(url.from, url.to),
        );
      if (!match || !isId(match[2])) return;
      links.push({
        ref: { type: itemType(match[1])!, id: match[2] },
        from: node.from,
        to: node.to,
        label: body.slice(node.from + 1, marks[1].from),
      });
    },
  });
  return links;
}
export function storyBeats(body: string) {
  const ids: string[] = [];
  if (!body.includes('beat:')) return ids;
  parser.parse(body).iterate({
    enter: (node) => {
      if (node.name === 'Blockquote') return false;
      if (node.name !== 'CommentBlock' && node.name !== 'Comment') return;
      const match = /^<!--\s*beat:([A-Za-z0-9_-]+)\s*-->\s*$/.exec(body.slice(node.from, node.to));
      if (match && isId(match[1])) ids.push(match[1]);
    },
  });
  return ids;
}
export type Reference = Omit<InvalidReference, 'document'>;
export const referenceKey = ({ type, id }: Reference['target']) => `${type}/${id}`;
/** Preserve the field and first occurrence of each edge, including currently missing targets. */
export function documentReferences(doc: Pick<Manuscript, 'type' | 'fields' | 'body'>) {
  const references = new Map<string, Reference>();
  const check = (field: Reference['field'], type: Reference['target']['type'], id?: string) => {
    if (!id) return;
    const key = `${field}:${type}/${id}`;
    if (!references.has(key)) references.set(key, { field, target: { type, id } });
  };
  for (const link of storyLinks(doc.body)) check('body', link.ref.type, link.ref.id);
  if (doc.type === 'clue') {
    for (const id of doc.fields.subjectIds ?? []) check('subjectIds', 'subject', id);
    for (const field of ['setupChapterId', 'payoffChapterId'] as const)
      check(field, 'chapter', doc.fields[field]);
    for (const field of ['setupBeatId', 'payoffBeatId'] as const)
      check(field, 'beat', doc.fields[field]);
  }
  if (doc.type === 'chapter') for (const id of doc.fields.beatIds ?? []) check('beatIds', 'beat', id);
  return references;
}
export function referenceIssues(
  doc: Pick<Manuscript, 'type' | 'fields' | 'body'>,
  targetKeys: ReadonlySet<string>,
  beats: ReadonlySet<string>,
) {
  const issues = documentReferences(doc);
  for (const [key, { target }] of issues)
    if (target.type === 'beat' ? beats.has(target.id) : targetKeys.has(referenceKey(target)))
      issues.delete(key);
  return issues;
}
export function referenceErrors(
  doc: Pick<Manuscript, 'type' | 'fields' | 'body'>,
  targetKeys: ReadonlySet<string>,
  beats: ReadonlySet<string>,
) {
  return [
    ...new Set([...referenceIssues(doc, targetKeys, beats).values()].map((r) => referenceKey(r.target))),
  ];
}
export function unlinkRemoved(
  doc: Manuscript,
  removed: ReadonlySet<string>,
  removedBeats: ReadonlySet<string>,
) {
  const fields = { ...doc.fields };
  let body = doc.body;
  if (removed.size) {
    for (const link of storyLinks(body)
      .filter((link) => removed.has(docKey(link.ref)))
      .sort((a, b) => b.from - a.from))
      body = body.slice(0, link.from) + link.label + body.slice(link.to);
    if (doc.type === 'clue') {
      if (fields.subjectIds)
        fields.subjectIds = fields.subjectIds.filter((id) => !removed.has(`subject/${id}`));
      if (fields.setupChapterId && removed.has(`chapter/${fields.setupChapterId}`))
        delete fields.setupChapterId;
      if (fields.payoffChapterId && removed.has(`chapter/${fields.payoffChapterId}`))
        delete fields.payoffChapterId;
    }
  }
  if (removedBeats.size) {
    if (doc.type === 'clue') {
      if (fields.setupBeatId && removedBeats.has(fields.setupBeatId)) delete fields.setupBeatId;
      if (fields.payoffBeatId && removedBeats.has(fields.payoffBeatId)) delete fields.payoffBeatId;
    }
    if (doc.type === 'chapter' && fields.beatIds)
      fields.beatIds = fields.beatIds.filter((id) => !removedBeats.has(id));
  }
  return {
    body,
    fields,
    changed: body !== doc.body || JSON.stringify(fields) !== JSON.stringify(doc.fields),
  };
}
