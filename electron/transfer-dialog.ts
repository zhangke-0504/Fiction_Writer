import type { BrowserWindow, Dialog } from 'electron';
import { extname } from 'node:path';
import { fileStamp } from './transfer-path.js';
import {
  bookFormats,
  importTarget,
  type BookFormat,
  type TransferReply,
  type TransferRequest,
} from '../shared/contracts.js';
import { isId } from '../shared/workspace-id.js';

export function suggestedName(title: string, format: BookFormat = 'txt') {
  let stem =
    Array.from(
      title
        .trim()
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
        .replace(format === 'txt' ? /(?:\.txt)+$/i : /(?:\.zip)+$/i, ''),
    )
      .slice(0, 110)
      .join('')
      .replace(/[ .]+$/g, '') || 'Novel';
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) stem = '_' + stem;
  return stem + '.' + format;
}

export async function selectTransfer(
  win: BrowserWindow | undefined,
  dialog: Dialog,
  input: TransferRequest | undefined,
  request: (method: string, args: unknown) => Promise<unknown>,
  zh: boolean,
): Promise<TransferReply> {
  if (!win || win.isDestroyed()) return null;
  if (!input || !isId(input.requestKey) || !bookFormats.includes(input.format))
    return { problem: 'invalid' };
  const filters = [{ name: input.format.toUpperCase(), extensions: [input.format] }];
  let file: string;
  let selectedStamp: string | null | undefined;
  try {
    if (input.direction === 'import' && importTarget(input.target)) {
      const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
      if (result.canceled) return null;
      if (result.filePaths.length !== 1) return { problem: 'invalid' };
      file = result.filePaths[0];
    } else if (input.direction === 'export' && isId(input.bookId)) {
      const title = await request('internal.exportTitle', { bookId: input.bookId });
      if (typeof title !== 'string') return { problem: 'invalid' };
      const result = await dialog.showSaveDialog(win, {
        defaultPath: suggestedName(title, input.format),
        filters,
      });
      if (result.canceled || !result.filePath) return null;
      file = result.filePath;
      const addedSuffix = !extname(file);
      if (addedSuffix) file += '.' + input.format;
      selectedStamp = (await fileStamp(file)) ?? null;
      if (addedSuffix && selectedStamp) {
        // The native confirmation only covered the original, extensionless path.
        const response = await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: zh ? ['取消', '替换'] : ['Cancel', 'Replace'],
          defaultId: 0,
          cancelId: 0,
          message: zh ? '目标文件已存在，是否替换？' : 'Replace the existing file?',
          detail: file,
        });
        if (response.response !== 1) return null;
      }
    } else return { problem: 'invalid' };
    if (extname(file).toLowerCase() !== '.' + input.format) return { problem: 'invalid' };
    return (await request('internal.transferStart', {
      input,
      file,
      ...(selectedStamp !== undefined && { selectedStamp }),
    })) as TransferReply;
  } catch {
    return { problem: 'io' };
  }
}
