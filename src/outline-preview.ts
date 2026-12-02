import { GFM, parser } from '@lezer/markdown';

const outlineMarkdown = parser.configure(GFM);
const chapterPrefix = /^<!--[ \t]*chapter:[A-Za-z0-9][A-Za-z0-9_-]{0,127}[ \t]*-->[ \t]*(?=\S)/u;

export function outlinePreviewText(value: string) {
  if (!value.includes('chapter:')) return value;

  const parts: string[] = [];
  let copiedTo = 0;
  // Treat standalone CRs as line breaks for Lezer without changing source offsets.
  outlineMarkdown.parse(value.replace(/\r(?!\n)/gu, '\n')).iterate({
    enter({ name, from, to, node }) {
      if (name !== 'CommentBlock') return;
      const item = node.parent;
      const mark = node.prevSibling;
      if (item?.name !== 'ListItem' || item.parent?.name !== 'BulletList' || mark?.name !== 'ListMark')
        return;
      if (!/^[ \t]+$/u.test(value.slice(mark.to, from))) return;

      // CommonMark includes the rest of this line in the HTML block. Remove only the
      // recognized prefix so the regular preview parser sees the synopsis as Markdown.
      const prefix = chapterPrefix.exec(value.slice(from, to));
      if (!prefix) return;
      parts.push(value.slice(copiedTo, from));
      copiedTo = from + prefix[0].length;
    },
  });
  return parts.length ? parts.join('') + value.slice(copiedTo) : value;
}
