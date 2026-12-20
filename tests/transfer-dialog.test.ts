import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BrowserWindow, Dialog } from 'electron';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { selectTransfer, suggestedName } from '../electron/transfer-dialog.js';
import { importTarget } from '../shared/contracts.js';
import { responseDiagnostic } from '../electron/diagnostics/trace.js';

const win = { isDestroyed: () => false } as BrowserWindow;
const args = { direction: 'import', target: 'personal', requestKey: 'request', format: 'txt' } as const;
test('explicit target, native single file and cancellation', async () => {
  for (const tab of ['trash', 'other', undefined]) assert.equal(importTarget(tab), undefined);
  assert.equal(importTarget('personal'), 'personal');
  const calls: unknown[] = [];
  const submit = async (_: string, data: unknown) => {
    calls.push(data);
    return { taskId: 'a' };
  };
  const dialog = {
    showOpenDialog: async (_: unknown, opts: unknown) => {
      assert.deepEqual(opts, {
        properties: ['openFile'],
        filters: [{ name: 'TXT', extensions: ['txt'] }],
      });
      return { filePaths: ['private.TXT'] };
    },
  } as unknown as Dialog;
  assert.equal(await selectTransfer(undefined, dialog, args, submit, true), null);
  assert.deepEqual(
    await selectTransfer(win, dialog, { ...args, target: 'trash' as never }, submit, true),
    { problem: 'invalid' },
  );
  assert.deepEqual(await selectTransfer(win, dialog, args, submit, true), { taskId: 'a' });
  assert.deepEqual(calls, [{ input: args, file: 'private.TXT' }]);
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  assert.equal(await selectTransfer(win, dialog, args, submit, true), null);
  assert.equal(calls.length, 1);
});
test('suggest safe file names and confirm the final destination', async (t) => {
  assert.equal(suggestedName('CON.txt'), '_CON.txt');
  assert.equal(suggestedName('x/y:z.TXT'), 'x_y_z.txt');
  assert.ok(suggestedName('🪶'.repeat(300)).length < 255);
  const dir = await mkdtemp(join(tmpdir(), 'transfer-dialog-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = join(dir, 'private');
  await writeFile(output + '.txt', 'original');
  const dialog = {
    showSaveDialog: async () => ({ filePath: output }),
    showMessageBox: async () => ({ response: 0 }),
  } as unknown as Dialog;
  const input = { ...args, direction: 'export', bookId: 'book' } as const;
  const submit = async (method: string) =>
    method === 'internal.exportTitle' ? 'private' : { taskId: 'b' };
  assert.equal(await selectTransfer(win, dialog, input, submit, true), null);
  dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  assert.deepEqual(await selectTransfer(win, dialog, input, submit, true), { taskId: 'b' });
  dialog.showSaveDialog = async () => {
    throw Error('private error');
  };
  assert.deepEqual(await selectTransfer(win, dialog, input, submit, true), { problem: 'io' });
  assert.deepEqual(
    responseDiagnostic('book.transfer.start', { file: output, title: 'private', content: 'private' }),
    {},
  );
});
test('ZIP filters and final path confirmation follow the selected format', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zip-picker-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'draft');
  await writeFile(file + '.zip', 'existing');
  const calls: unknown[] = [];
  const submit = async (method: string, data: unknown) => {
    if (method === 'internal.exportTitle') return 'con.ZIP.zip';
    calls.push(data);
    return { taskId: 'zip' };
  };
  let paths = ['novel.ZIP'];
  const filters = [{ name: 'ZIP', extensions: ['zip'] }];
  const dialog = {
    showOpenDialog: async (_win: unknown, opts: unknown) => {
      assert.deepEqual(opts, { properties: ['openFile'], filters });
      return { filePaths: paths };
    },
    showSaveDialog: async (_win: unknown, opts: unknown) => {
      assert.deepEqual(opts, { defaultPath: '_con.zip', filters });
      return { filePath: file };
    },
    showMessageBox: async (_win: unknown, opts: { detail: string }) => {
      assert.equal(opts.detail, file + '.zip');
      return { response: 0 };
    },
  } as unknown as Dialog;
  const input = { ...args, format: 'zip' } as const;
  assert.deepEqual(await selectTransfer(win, dialog, input, submit, true), { taskId: 'zip' });
  paths = ['a.zip', 'b.zip'];
  assert.deepEqual(await selectTransfer(win, dialog, input, submit, true), { problem: 'invalid' });
  paths = ['a.txt'];
  assert.deepEqual(await selectTransfer(win, dialog, input, submit, true), { problem: 'invalid' });
  const output = { ...input, direction: 'export', bookId: 'b' } as const;
  assert.equal(await selectTransfer(win, dialog, output, submit, true), null);
  assert.equal(calls.length, 1);
  dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  assert.deepEqual(await selectTransfer(win, dialog, output, submit, true), { taskId: 'zip' });
  assert.equal((calls[1] as { file: string }).file, file + '.zip');
});
