import type { DocMetadata, DocRef, SubjectKind } from '../shared/contracts.js';
import { itemFolders } from './documents.js';
import { TransferError } from './transfer-path.js';

const subjects: Record<SubjectKind, string> = {
  character: '主体/人物/',
  item: '主体/物品/',
  scene: '主体/场景/',
};
export const directories = ['主体/', ...Object.values(subjects), '伏笔/', '大纲/', '正文/'];
const book = '大纲/基本信息.md',
  outline = '大纲/全书大纲.md';

export function archiveLocation(path: string) {
  if (path === book) return { type: 'book' as const };
  if (path === outline) return { type: 'outline' as const };
  const slash = path.lastIndexOf('/');
  const folder = path.slice(0, slash + 1);
  const name = path.slice(slash + 1, -3);
  if (!/\.md$/i.test(path) || !name.trim() || /[\\/:*?"<>|\x00-\x1f]/.test(name))
    throw new TransferError('layout');
  if (folder === '正文/') return { type: 'chapter' as const, name };
  if (folder === '伏笔/') return { type: 'clue' as const, name };
  const kind = (Object.keys(subjects) as SubjectKind[]).find((k) => subjects[k] === folder);
  if (!kind) throw new TransferError('layout');
  return { type: 'subject' as const, kind, name };
}

export function manuscriptPath({ type, id }: DocRef) {
  if (type === 'outline' || type === 'book') return type + '.md';
  return itemFolders[type] + '/' + id + '.md';
}
export function manuscriptRef(name: string, bookId: string): DocRef {
  if (name === 'book.md') return { type: 'book', id: bookId };
  if (name === 'outline.md') return { type: 'outline', id: 'outline' };
  const [folder, file] = name.split('/');
  const type = (Object.keys(itemFolders) as (keyof typeof itemFolders)[]).find(
    (k) => itemFolders[k] === folder,
  );
  if (!type) throw new TransferError('changed');
  return { type, id: file.slice(0, -3) };
}

function stem(value: string) {
  const text =
    Array.from(value.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, '_'))
      .slice(0, 100)
      .join('')
      .replace(/[ .]+$/g, '') || '_';
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(text) ? '_' + text : text;
}

// Presentation names are never used as identities on import.
export function archivePaths<T extends DocMetadata>(docs: T[]) {
  const chapters = docs
    .filter((d) => d.type === 'chapter')
    .sort((a, b) => a.fields.order! - b.fields.order! || a.id.localeCompare(b.id));
  const width = Math.max(4, String(chapters.length).length);
  const paths = new Map<T, string>();
  chapters.forEach((doc, i) =>
    paths.set(doc, '正文/' + String(i + 1).padStart(width, '0') + '_' + stem(doc.fields.title!) + '.md'),
  );
  const used = new Set<string>();
  const next = new Map<string, number>();
  for (const doc of docs) {
    if (doc.type === 'chapter') continue;
    if (doc.type === 'book' || doc.type === 'outline') {
      paths.set(doc, doc.type === 'book' ? book : outline);
      continue;
    }
    const base =
      doc.type === 'subject'
        ? subjects[doc.fields.kind!] + stem(doc.fields.name!)
        : '伏笔/' + stem(doc.fields.title!);
    const key = base.normalize('NFC').toLowerCase();
    let n = next.get(key) ?? 1;
    let path: string;
    do {
      path = base + (n === 1 ? '' : ' (' + n + ')') + '.md';
      n++;
    } while (used.has(path.normalize('NFC').toLowerCase()));
    next.set(key, n);
    used.add(path.normalize('NFC').toLowerCase());
    paths.set(doc, path);
  }
  return paths;
}
