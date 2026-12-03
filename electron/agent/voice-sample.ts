import { open } from 'node:fs/promises';
import type { ChatAttachment, ChatLine } from '../../shared/contracts.js';
import { digest } from '../documents.js';
import type { WorkspaceService } from '../workspace.js';
import type { RunContext } from './runs.js';
import { object, str, ToolFailure } from './local-tool.js';

type ByteRange = [number, number];
export type SampleSelection = {
  source: 'message' | 'chapter' | 'attachment';
  authorLine?: number;
  excerpt?: string;
  chapterId?: string;
  attachmentId?: string;
};
export type SampleReference = { fingerprint: string } & (
  | { source: 'message'; authorLine: number; start: number; end: number }
  | { source: 'chapter'; chapterId: string; revision: string; excerpt: string }
  | { source: 'attachment'; attachmentId: string; ranges: ByteRange[] }
);
export type VoiceSample = { reference: SampleReference; text: string };
export type VoiceSource = {
  current: ChatLine;
  attachment: (sessionId: string, id: string) => ChatAttachment | undefined;
};
export const voiceSampleSchema = object(
  {
    source: { type: 'string', enum: ['message', 'chapter', 'attachment'] },
    authorLine: { type: 'integer', minimum: 0, description: '粘贴样文所在作者行，不传则用本条作者消息' },
    excerpt: str('粘贴样文在作者消息中连续出现的原文，不包括任务指令', 6_000),
    chapterId: str('样文所在章节稳定 ID', 128),
    attachmentId: str('本会话所附文件 ID', 36),
  },
  ['source'],
);

const sampleCharacters = 2_400;
const sampleParagraphs = 6;
const prose = (line: string) =>
  line.length >= 18 &&
  line.length <= sampleCharacters &&
  !/^(?:#+\s|第\s*[零一二三四五六七八九十百千万\d]+\s*[章回卷节]|作者[：:]|目录\s*$|书名[：:]|https?:\/\/|[-=*]{3,})/u.test(
    line,
  ) &&
  /[。！？…，；,.!?]/u.test(line);
const utf8 = () => new TextDecoder('utf-8', { fatal: true });
const error = () =>
  new ToolFailure('attachment_invalid', '原样文附件不可读取，或已与本任务取定的样文不一致。');

/** Offsets count source bytes. Buffers retain at most a full candidate paragraph. */
export async function sampleTextFile(path: string, signal: AbortSignal) {
  const handle = await open(path, 'r');
  const ranges: ByteRange[] = [];
  const paragraphs: string[] = [];
  let length = 0;
  let position = 0;
  let start = 0;
  let pending = Buffer.alloc(0);
  let oversized = false;
  const buffer = Buffer.alloc(64 * 1024);
  const collect = (fragment: Buffer, end: number) => {
    if (!oversized && pending.length + fragment.length <= sampleCharacters * 4) {
      const text = utf8()
        .decode(Buffer.concat([pending, fragment]))
        .trim();
      if (prose(text) && length + text.length <= sampleCharacters) {
        ranges.push([start, end]);
        paragraphs.push(text);
        length += text.length;
      }
    }
    pending = Buffer.alloc(0);
    oversized = false;
    start = end + 1;
  };
  try {
    while (paragraphs.length < sampleParagraphs && length < sampleCharacters - 80) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read({ buffer, position });
      if (!bytesRead) {
        if (pending.length) collect(Buffer.alloc(0), position);
        break;
      }
      const data = buffer.subarray(0, bytesRead);
      let from = 0;
      for (let lf = data.indexOf(10, from); lf !== -1; lf = data.indexOf(10, from)) {
        collect(data.subarray(from, lf), position + lf);
        from = lf + 1;
        if (paragraphs.length >= sampleParagraphs || length >= sampleCharacters - 80) break;
      }
      if (!oversized && pending.length + bytesRead - from <= sampleCharacters * 4)
        pending = Buffer.concat([pending, data.subarray(from)]);
      else {
        oversized = true;
        pending = Buffer.alloc(0);
      }
      position += bytesRead;
    }
  } finally {
    await handle.close();
  }
  if (!ranges.length) throw new ToolFailure('attachment_invalid', '附件中没有找到可用的完整样文段落。');
  return { ranges, text: paragraphs.join('\n\n') };
}

async function readSampleRanges(path: string, ranges: ByteRange[], signal: AbortSignal) {
  const handle = await open(path, 'r');
  try {
    const paragraphs = [];
    for (const [start, end] of ranges) {
      signal.throwIfAborted();
      const buffer = Buffer.alloc(end - start);
      const { bytesRead } = await handle.read({ buffer, position: start });
      if (bytesRead !== buffer.length) throw error();
      paragraphs.push(utf8().decode(buffer).trim());
    }
    return paragraphs.join('\n\n');
  } finally {
    await handle.close();
  }
}

function authorMessage(index: number, source: VoiceSource, ctx: RunContext) {
  return index === ctx.authorLine ? source.current : ctx.history?.lines[index];
}

export async function selectVoice(
  selection: SampleSelection,
  source: VoiceSource,
  workspace: WorkspaceService,
  bookId: string,
  ctx: RunContext,
): Promise<VoiceSample> {
  if (selection.source === 'message') {
    const authorLine = selection.authorLine ?? ctx.authorLine;
    const message = authorLine === undefined ? source.current : authorMessage(authorLine, source, ctx);
    const excerpt = selection.excerpt?.trim();
    const start = excerpt && message?.role === 'user' ? message.text.indexOf(excerpt) : -1;
    if (authorLine === undefined || !excerpt || start < 0)
      throw new ToolFailure('invalid_arguments', '请引用该会话作者消息中实际粘贴的样文原文。');
    return {
      text: excerpt,
      reference: {
        source: 'message',
        authorLine,
        start,
        end: start + excerpt.length,
        fingerprint: digest(excerpt),
      },
    };
  }
  if (selection.source === 'chapter' && selection.chapterId) {
    const doc = await workspace.readDocument(
      bookId,
      { type: 'chapter', id: selection.chapterId },
      ctx.signal,
    );
    const lines = doc.body.split(/\r?\n/u).map((line) => line.trim());
    const paragraphs: string[] = [];
    let length = 0;
    for (const line of lines) {
      if (prose(line) && length + line.length <= sampleCharacters) {
        paragraphs.push(line);
        length += line.length;
        if (paragraphs.length >= sampleParagraphs) break;
      }
    }
    const text =
      paragraphs.join('\n\n') || (doc.body.trim().length <= sampleCharacters ? doc.body.trim() : '');
    if (!text) throw new ToolFailure('missing', '指定样文章没有可用的完整正文段落。');
    return {
      text,
      reference: {
        source: 'chapter',
        chapterId: doc.id,
        revision: doc.revision,
        excerpt: text,
        fingerprint: digest(text),
      },
    };
  }
  if (selection.source !== 'attachment' || !selection.attachmentId)
    throw new ToolFailure('invalid_arguments', '请指定样文所在的章节 ID 或附件 ID。');
  const attachment = source.attachment(ctx.session.id, selection.attachmentId);
  if (!attachment) throw error();
  try {
    const { text, ranges } = await sampleTextFile(attachment.path, ctx.signal);
    return {
      text,
      reference: {
        source: 'attachment',
        attachmentId: attachment.id,
        ranges,
        fingerprint: digest(text),
      },
    };
  } catch (cause) {
    ctx.signal.throwIfAborted();
    if (cause instanceof ToolFailure) throw cause;
    throw error();
  }
}

export async function restoreVoice(reference: SampleReference, source: VoiceSource, ctx: RunContext) {
  let text: string | undefined;
  if (reference.source === 'chapter') text = reference.excerpt;
  else if (reference.source === 'message') {
    const line = authorMessage(reference.authorLine, source, ctx);
    if (line?.role === 'user') text = line.text.slice(reference.start, reference.end);
  } else {
    const attachment = source.attachment(ctx.session.id, reference.attachmentId);
    if (!attachment) throw error();
    try {
      text = await readSampleRanges(attachment.path, reference.ranges, ctx.signal);
    } catch {
      ctx.signal.throwIfAborted();
      throw error();
    }
  }
  if (!text || digest(text) !== reference.fingerprint) throw error();
  return { text, reference };
}
