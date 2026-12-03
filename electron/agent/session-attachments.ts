import { open, type FileHandle } from 'node:fs/promises';
import type { ChatAttachment, ChatLine } from '../../shared/contracts.js';
import { digest } from '../documents.js';
import { object, str, ToolFailure, type LocalTool } from './local-tool.js';

const pageBytes = 4_096;
const searchChunkBytes = 64 * 1024;
const searchWindowBytes = 4 * 1024 * 1024;
const byteOffset = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };

export type AttachmentLookup = (sessionId: string, attachmentId: string) => ChatAttachment | undefined;
export type AttachmentReference = {
  attachmentId: string;
  start: number;
  end: number;
  fingerprint: string;
};
export type AttachmentExcerpt = { name: string; text: string; reference: AttachmentReference };

export const attachmentReferenceSchema = object({
  attachmentId: str('原作者消息的附件 ID', 36),
  start: byteOffset,
  end: byteOffset,
  fingerprint: str('回读工具返回的选段指纹', 64),
});

async function withAttachment<T>(
  attachment: ChatAttachment,
  signal: AbortSignal,
  read: (file: FileHandle, size: number) => Promise<T>,
) {
  signal.throwIfAborted();
  const file = await open(attachment.path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error('Not a regular file');
    signal.throwIfAborted();
    return await read(file, stat.size);
  } finally {
    await file.close();
  }
}

async function readBytes(file: FileHandle, offset: number, length: number, signal: AbortSignal) {
  const data = Buffer.alloc(length);
  let lengthRead = 0;
  while (lengthRead < length) {
    signal.throwIfAborted();
    const { bytesRead } = await file.read(data, lengthRead, length - lengthRead, offset + lengthRead);
    if (!bytesRead) break;
    lengthRead += bytesRead;
  }
  signal.throwIfAborted();
  return data.subarray(0, lengthRead);
}

function excerpt(attachment: ChatAttachment, start: number, bytes: Buffer): AttachmentExcerpt {
  if (bytes.includes(0)) throw new Error('Not a UTF-8 text file');
  return {
    name: attachment.name,
    text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
    reference: {
      attachmentId: attachment.id,
      start,
      end: start + bytes.length,
      fingerprint: digest(bytes),
    },
  };
}

const continuationByte = (byte: number) => (byte & 0xc0) === 0x80;

async function findLiteral(
  file: FileHandle,
  size: number,
  offset: number,
  needle: Buffer,
  signal: AbortSignal,
) {
  const limit = offset + Math.min(size - offset, searchWindowBytes);
  for (let position = offset; position < limit;) {
    const width = Math.min(searchChunkBytes, limit - position);
    // Overlap by the longest possible partial match, including across two search calls.
    const data = await readBytes(
      file,
      position,
      Math.min(size - position, width + needle.length - 1),
      signal,
    );
    const found = data.indexOf(needle);
    if (found >= 0 && found < width) return { match: position + found, nextOffset: null };
    if (data.length < width) return { nextOffset: null };
    position += width;
  }
  return { nextOffset: limit < size ? limit : null };
}

export function readAttachmentTool(lookup: AttachmentLookup): LocalTool {
  return {
    name: 'session_read_attachment',
    description:
      '按当前会话的附件 ID 分段读取 UTF-8 原文。offset 是字节起点；query 可选，按字面词查找附近原文。结果有 nextOffset 时可继续查找或翻页。要让写章模型看到同一选段，把返回的 reference 传给 book_generate_chapter 的可选 attachmentRefs。',
    discovery: {
      purpose: '从作者附件回读原文或查找设定',
      aliases: ['附件原文', '参考文件', '回读附件', '搜索附件', '查设定'],
    },
    schema: object(
      {
        attachmentId: str('当前会话作者消息上的附件 ID', 36),
        offset: { ...byteOffset, description: 'UTF-8 字节起点，默认 0；可沿用上次 nextOffset' },
        query: str('可选的字面词（区分大小写），不使用正则', 256),
      },
      ['attachmentId'],
    ),
    async execute({ attachmentId, offset = 0, query }, ctx) {
      ctx.signal.throwIfAborted();
      const attachment = lookup(ctx.session.id, attachmentId);
      if (!attachment) throw new ToolFailure('attachment_invalid', '找不到本会话的附件引用。');
      try {
        return await withAttachment(attachment, ctx.signal, async (file, size) => {
          const at = Math.min(offset, size);
          let position = at;
          if (query) {
            const found = await findLiteral(file, size, at, Buffer.from(query), ctx.signal);
            if (found.match === undefined)
              return {
                status: found.nextOffset === null ? 'not_found' : 'searching',
                nextOffset: found.nextOffset,
              };
            position = Math.max(at, found.match - pageBytes / 4);
          }
          // Leave room for a partial leading character and a lookahead past the page boundary.
          const data = await readBytes(
            file,
            position,
            Math.min(size - position, pageBytes + 4),
            ctx.signal,
          );
          let start = 0;
          if (position > 0) while (start < data.length && continuationByte(data[start])) start++;
          let end = Math.min(data.length, start + pageBytes);
          if (end < data.length) {
            while (end > start && continuationByte(data[end])) end--;
            if (end > start && data[end - 1] === 13 && data[end] === 10) end--;
          }
          if (start === end) return { status: 'end', nextOffset: null };
          return {
            status: 'page',
            ...excerpt(attachment, position + start, data.subarray(start, end)),
            nextOffset: position + end < size ? position + end : null,
          };
        });
      } catch {
        ctx.signal.throwIfAborted();
        throw new ToolFailure('attachment_invalid', '原附件已不可用，或所读范围不是有效的 UTF-8 文本。');
      }
    },
  };
}

export async function restoreAttachmentExcerpt(
  lookup: AttachmentLookup,
  sessionId: string,
  reference: AttachmentReference,
  signal: AbortSignal,
): Promise<{ status: 'ok'; excerpt: AttachmentExcerpt } | { status: 'unavailable' | 'changed' }> {
  signal.throwIfAborted();
  const { attachmentId, start, end, fingerprint } = reference;
  const length = end - start;
  const attachment = lookup(sessionId, attachmentId);
  if (
    !attachment ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(end) ||
    length < 1 ||
    length > pageBytes
  )
    return { status: 'unavailable' };
  try {
    return await withAttachment(attachment, signal, async (file, size) => {
      if (size < end) return { status: 'changed' };
      const bytes = await readBytes(file, start, length, signal);
      if (bytes.length !== length || digest(bytes) !== fingerprint) return { status: 'changed' };
      return { status: 'ok', excerpt: excerpt(attachment, start, bytes) };
    });
  } catch {
    signal.throwIfAborted();
    return { status: 'unavailable' };
  }
}

export function sessionAttachmentsTool(current: ChatLine): LocalTool {
  return {
    name: 'session_list_attachments',
    description:
      '列出当前会话作者消息上的附件 ID、文件名和作者行。不读取文件。可用 ID 回读作者指的原文或样文。',
    discovery: { purpose: '找回会话附件引用', aliases: ['附件', '参考文件', '历史样文'] },
    schema: object({ offset: { type: 'integer', minimum: 0 } }, []),
    async execute({ offset = 0 }, ctx) {
      const lines = [...(ctx.history?.lines ?? []), current];
      const items = lines.flatMap((line, authorLine) =>
        line.role === 'user' && Array.isArray(line.attachments)
          ? line.attachments.map(({ id, name }) => ({ id, name, authorLine }))
          : [],
      );
      const page = items.slice(offset, offset + 24);
      return {
        attachments: page,
        nextOffset: offset + page.length < items.length ? offset + page.length : null,
      };
    },
  };
}
