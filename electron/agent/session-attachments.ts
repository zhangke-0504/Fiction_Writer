import type { ChatLine } from '../../shared/contracts.js';
import { object, type LocalTool } from './local-tool.js';

export function sessionAttachmentsTool(current: ChatLine): LocalTool {
  return {
    name: 'session_list_attachments',
    description: '列出当前会话作者消息中的附件 ID 和文件名，用于作者明确引用的样文。不读取文件。',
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
