import { manualSaves } from './workspace-ipc';
import { test, expect, _electron as electron, type Page } from '@playwright/test';
import { access, mkdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readDiagnostics } from './diagnostic-files';
import type {
  BookView,
  LibraryView,
  Manuscript,
  RuntimeView,
  Session,
  WriteReport,
} from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);
async function create(page: Page, title: string, summary = '故事简介', genre = '') {
  await button(page, '新建小说').click();
  await page.getByLabel('小说名').fill(title);
  await page.getByLabel('简介').fill(summary);
  if (genre) await page.getByLabel('题材').fill(genre);
  await button(page, '创建小说').click();
  await expect(button(page, `${title}`)).toBeVisible();
}
async function chapter(page: Page, title: string) {
  await button(page, '新建章节').click();
  await page.getByLabel('章节名').fill(title);
  await button(page, '创建').click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
}

test('offline library search, metadata edits, three subject groups, linked clues and chapters', async ({}, info) => {
  // This hidden-window E2E traverses every editor and a reload; give the scenario its own budget.
  test.setTimeout(150_000);
  const root = info.outputPath('app');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  try {
    const page = await firstWindowInChinese(app);
    await create(page, '灯塔笔记');
    await create(page, '海上清晨');
    await create(page, '另一本', '另一部作品', '灯塔类');
    const books = (await rpc<LibraryView>(page, 'library.list')).books,
      id = books.find((b) => b.title === '灯塔笔记')!.id,
      author = books.find((b) => b.title === '海上清晨')!;
    const doc = await rpc<Manuscript>(page, 'book.doc.read', {
      bookId: author.id,
      doc: { type: 'book', id: author.id },
    });
    expect(
      (
        await rpc<WriteReport>(page, 'book.doc.write', {
          bookId: author.id,
          doc: { ...doc, fields: { ...doc.fields, author: '望灯塔' } },
        })
      ).error,
    ).toBeUndefined();
    await page.getByLabel('搜索书库').fill('灯塔');
    await expect(button(page, '灯塔笔记')).toBeVisible();
    await expect(button(page, '海上清晨')).toBeVisible();
    await expect(button(page, '另一本')).toHaveCount(0);
    await button(page, '灯塔笔记').click();
    await button(page, '编辑基本信息').click();
    const properties = page.getByRole('dialog', { name: '编辑基本信息' });
    await properties.getByLabel('小说名').fill('雾中灯塔');
    await properties.getByLabel('文风').fill('克制');
    await properties.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.locator('.workspace-brand')).toContainText('雾中灯塔');
    await chapter(page, '归航');
    await chapter(page, '点灯');
    await button(page, '上移章节').click();
    await expect(page.locator('.chapter-row').first()).toContainText('点灯');
    await button(page, '重命名章节').click();
    await page.getByLabel('章节名').fill('燃灯');
    await page.getByRole('dialog').getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByRole('heading', { name: '燃灯', exact: true })).toBeVisible();
    await page.getByLabel('查找章节').fill('燃');
    await expect(button(page, '归航')).toHaveCount(0);
    await page.getByLabel('查找章节').fill('');
    await button(page, '主体').click();
    for (const [kind, name] of [
      ['character', '守塔人'],
      ['item', '旧灯'],
      ['scene', '海岬'],
    ]) {
      await button(page, '新建主体').click();
      await page.getByLabel('名称').fill(name);
      await page.getByLabel('主体类型').selectOption(kind);
      await page.getByLabel('说明').fill(`${name}的说明`);
      await button(page, '创建').click();
      await expect(button(page, name)).toBeVisible();
    }
    await button(page, '旧灯').click();
    await button(page, '编辑资料').click();
    const editSubject = page.getByRole('dialog');
    await expect(editSubject.getByLabel('说明')).toHaveCount(0);
    await editSubject.getByLabel('名称').fill('旧灯晚照');
    await editSubject.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByRole('heading', { name: '旧灯晚照' })).toBeVisible();
    const editor = page.getByLabel('Markdown 编辑器');
    await editor.fill('午夜点亮');
    await button(page, '保存').click();
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    await button(page, '伏笔').click();
    await button(page, '新建伏笔').click();
    await page.getByLabel('名称').fill('灯光约定');
    await page.getByLabel('说明').fill('光芒将引导归航');
    await page.getByLabel('旧灯晚照', { exact: true }).check();
    await page.getByLabel('埋设章节').selectOption({ label: '燃灯' });
    await page.getByLabel('回收章节').selectOption({ label: '归航' });
    await button(page, '创建').click();
    await page.getByRole('button', { name: /灯光约定/ }).click();
    await expect(page.locator('.references')).toContainText('旧灯晚照');
    await button(page, '大纲').click();
    await editor.fill('# 第一幕');
    await button(page, '保存').click();
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    await button(page, '归航').click();
    const beforeDelete = await rpc<BookView>(page, 'book.read', { bookId: id });
    await button(page, '删除章节').click();
    const confirmation = page.getByRole('dialog', { name: '删除章节' });
    await expect(confirmation).toContainText('归航');
    await expect(page.locator('.chapter-row').filter({ hasText: '归航' })).toBeVisible();
    // Revisions include the saved body and the clue's linked chapter.
    expect((await rpc<BookView>(page, 'book.read', { bookId: id })).documents).toEqual(
      beforeDelete.documents,
    );
    await confirmation.getByRole('button', { name: '删除章节' }).click();
    await expect(button(page, '归航')).toHaveCount(0);
    await button(page, '伏笔').click();
    await page.getByRole('button', { name: /灯光约定/ }).click();
    await expect(page.locator('.references')).toContainText('未设置');
    await page.reload();
    await button(page, '雾中灯塔').click();
    await button(page, '大纲').click();
    await expect(editor).toHaveText('# 第一幕');
    await button(page, '返回书库').click();
    await button(page, '雾中灯塔 的操作').click();
    await page.getByRole('menuitem', { name: '删除', exact: true }).click();
    await expect(button(page, '雾中灯塔')).toHaveCount(0);
    await expect(access(join(root, 'library', id))).rejects.toThrow();
  } finally {
    await app.close();
  }
});

test('external edits refresh the editor, trash stops a live run, and purge removes its sessions', async ({}, info) => {
  const root = info.outputPath('app'),
    app = await electron.launch({
      args: ['.'],
      env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
    });
  try {
    const page = await firstWindowInChinese(app);
    await create(page, '实验作品');
    await button(page, '实验作品').click();
    await chapter(page, '潮声');
    const bookId = (await rpc<LibraryView>(page, 'library.list')).books[0].id;
    const chapterId = (await rpc<BookView>(page, 'book.read', { bookId })).documents.find(
      (d) => d.type === 'chapter',
    )!.id;
    const file = join(root, 'library', bookId, 'chapters', chapterId + '.md');
    const editor = page.getByLabel('Markdown 编辑器');
    await expect(editor).toBeVisible();
    await writeFile(file, (await readFile(file, 'utf8')) + '外部磁盘文本。', 'utf8');
    await expect(editor).toHaveText('外部磁盘文本。');
    const idle = await rpc<Session>(page, 'session.create', { bookId });
    const run = await rpc<{ sessionId: string; runId: string }>(page, 'test.start', {
      bookId,
      chapterId,
    });
    await expect(page.getByText('生成中 · 未保存')).toBeVisible();
    const preferenceKey = `fiction-writer.session-model.${bookId}`;
    const otherPreferenceKey = 'fiction-writer.session-model.other';
    await page.evaluate(
      ([key, otherKey, id]) => {
        localStorage.setItem(key, JSON.stringify({ sessions: { [id]: 'fixture-profile' } }));
        localStorage.setItem(otherKey, '{}');
      },
      [preferenceKey, otherPreferenceKey, idle.id],
    );

    const history = (id: string) => join(root, 'state', 'sessions', `${id}.jsonl`);
    const blocked = history(idle.id);
    const savedHistory = blocked + '.original';
    await rename(blocked, savedHistory);
    await mkdir(blocked);
    await button(page, '返回书库').click();
    const deleteNovel = async () => {
      await button(page, '实验作品 的操作').click();
      await page.getByRole('menuitem', { name: '删除', exact: true }).click();
    };
    await deleteNovel();
    await expect(button(page, '实验作品')).toHaveCount(0);
    const trashed = join(root, 'library', '.trash', bookId, 'chapters', chapterId + '.md');
    await expect(access(file)).rejects.toMatchObject({ code: 'ENOENT' });
    await access(trashed);
    await access(history(run.sessionId));
    await page.getByRole('tab', { name: /回收站/ }).click();
    const purge = async () => {
      await page.getByRole('button', { name: /^(清理|重试清理)$/u }).click();
      await page
        .getByRole('dialog', { name: '永久删除' })
        .getByRole('button', { name: '永久删除', exact: true })
        .click();
    };
    await expect
      .poll(
        async () =>
          (await readDiagnostics(root, 'backend')).find(
            (event) => event.event === 'run.finished' && event.fields.runId === run.runId,
          )?.fields.outcome,
      )
      .toBe('cancelled');

    await purge();
    await expect(page.getByRole('alert')).toContainText('清理未完成');
    await access(trashed);
    await expect(access(history(run.sessionId))).rejects.toMatchObject({ code: 'ENOENT' });
    await rmdir(blocked);
    await rename(savedHistory, blocked);
    await purge();
    await expect(page.getByRole('tab', { name: /回收站/ })).toHaveText(/回收站\s*0\s*本/);
    await expect(access(trashed)).rejects.toMatchObject({ code: 'ENOENT' });
    const snap = await rpc<RuntimeView>(page, 'runtime.snapshot');
    expect(snap.sessions.filter(({ session }) => session.bookId === bookId)).toEqual([]);
    await expect(access(blocked)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(join(root, 'library', bookId))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(
      await page.evaluate(
        ([key, otherKey]) => [localStorage.getItem(key), localStorage.getItem(otherKey)],
        [preferenceKey, otherPreferenceKey],
      ),
    ).toEqual([null, '{}']);
  } finally {
    await app.close();
  }
});

test('basic information commits properties and Markdown independently without a model', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  try {
    const page = await firstWindowInChinese(app);
    await manualSaves(page);
    await create(page, '灯塔', '磁盘原简介');
    const id = (await rpc<LibraryView>(page, 'library.list')).books[0].id;
    const read = () => rpc<Manuscript>(page, 'book.doc.read', { bookId: id, doc: { type: 'book', id } });
    const original = await read();
    const seeded = await rpc<WriteReport>(page, 'book.doc.write', {
      bookId: id,
      doc: { ...original, fields: { ...original.fields, author: '原作者', genre: '科幻' } },
    });
    expect(seeded.error).toBeUndefined();
    await button(page, '灯塔').click();
    await button(page, '源码').click();
    const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
    const synopsis = '\n## 新简介\n\n**重要线索**  \n第二行\n';
    await editor.fill(synopsis.slice(1));
    await editor.press('Control+Home');
    await editor.press('Enter');
    const edit = button(page, '编辑基本信息');
    const dialog = page.getByRole('dialog', { name: '编辑基本信息' });
    await edit.click();
    await dialog.getByLabel('小说名').fill('准备丢弃的书名');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(edit).toBeFocused();
    expect((await read()).fields.title).toBe('灯塔');
    await expect(editor).toContainText('新简介');

    await button(page, '预览').click();
    const preview = page.getByRole('region', { name: 'Markdown 预览' });
    await expect(preview.getByRole('heading', { name: '新简介' })).toBeVisible();
    await edit.click();
    await expect(dialog.getByLabel('小说名')).toHaveValue('灯塔');
    await dialog.getByLabel('小说名').fill('雾中灯塔');
    await dialog.getByLabel('题材').fill('');
    await dialog.getByLabel('文风').fill('克制');
    await dialog.getByLabel('文风').press('Control+s');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.workspace-brand')).toContainText('雾中灯塔');
    const renamed = await read();
    expect(renamed.body).toBe(original.body);
    expect(renamed.fields).toEqual({ id, title: '雾中灯塔', style: '克制', author: '原作者' });
    await expect(preview.getByRole('heading', { name: '新简介' })).toBeVisible();
    await expect(page.getByText('未保存', { exact: true })).toBeVisible();
    const save = button(page, '保存');
    await expect(save).toHaveCount(0);
    await page.keyboard.press('Control+s');
    expect((await read()).revision).toBe(renamed.revision);

    await button(page, '源码').click();
    // Make the replacement a separate selection transaction even when the
    // property dialog finishes within CodeMirror's typing history group.
    await expect(editor.locator('.cm-line').first()).toHaveText('');
    await editor.press('Control+a');
    await editor.fill('   ');
    await save.click();
    await expect(page.getByRole('alert')).toHaveText('简介不能为空');
    expect((await read()).revision).toBe(renamed.revision);
    await editor.press('Control+z');
    await expect(editor).toContainText('新简介');
    await expect(editor.locator('.cm-line').first()).toHaveText('');
    await editor.press('Control+s');
    await expect.poll(async () => (await read()).body).toBe(synopsis);
    await expect(page.getByText('已保存', { exact: true })).toBeVisible();
    expect((await read()).fields).toEqual(renamed.fields);
    await button(page, '返回书库').click();
    await expect(button(page, '雾中灯塔')).toBeVisible();
  } finally {
    await app.close();
  }
  const reopened = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  try {
    const page = await firstWindowInChinese(reopened);
    await button(page, '雾中灯塔').click();
    await expect(page.getByRole('textbox', { name: 'Markdown 编辑器' })).toContainText('新简介');
    await button(page, '编辑基本信息').click();
    await expect(page.getByLabel('小说名')).toHaveValue('雾中灯塔');
    await expect(page.getByLabel('题材')).toHaveValue('');
    await expect(page.getByLabel('文风')).toHaveValue('克制');
  } finally {
    await reopened.close();
  }
});

test('external changes preserve the synopsis draft and stale property inputs without recreating the file', async ({}, info) => {
  const root = info.outputPath('app');
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root },
  });
  try {
    const page = await firstWindowInChinese(app);
    await manualSaves(page);
    await create(page, '灯塔', '磁盘原简介');
    await button(page, '灯塔').click();
    await button(page, '源码').click();
    const id = (await rpc<LibraryView>(page, 'library.list')).books[0].id;
    const read = () => rpc<Manuscript>(page, 'book.doc.read', { bookId: id, doc: { type: 'book', id } });
    const editor = page.getByRole('textbox', { name: 'Markdown 编辑器' });
    const save = button(page, '保存');
    const draft = '未保存的简介';
    await editor.fill(draft);
    await button(page, '主体').click();
    await button(page, '基本信息').click();
    await expect(editor).toHaveText(draft);
    await button(page, '编辑基本信息').click();
    const dialog = page.getByRole('dialog', { name: '编辑基本信息' });
    await dialog.getByLabel('小说名').fill('未保存的书名');
    const original = await read();
    const background = await rpc<WriteReport>(page, 'book.doc.write', {
      bookId: id,
      doc: { ...original, fields: { ...original.fields, style: '后台修改的文风' } },
    });
    expect(background.error).toBeUndefined();
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('磁盘上的基本信息已变化');
    await expect(dialog.getByLabel('小说名')).toHaveValue('未保存的书名');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.getByText(/磁盘上的文档已变化/)).toBeVisible();
    await expect(editor).toHaveText(draft);
    await expect(save).toBeDisabled();
    expect((await read()).fields).toEqual({ id, title: '灯塔', style: '后台修改的文风' });
    expect((await read()).body).toBe(original.body);
    await expect
      .poll(async () =>
        (await readDiagnostics(root, 'frontend')).some(
          (e) =>
            e.event === 'ui.draft_preserved' &&
            e.fields.reason === 'conflict' &&
            e.fields.revision !== e.fields.expectedRevision,
        ),
      )
      .toBe(true);

    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', {
        value: async (text: string) => {
          document.body.setAttribute('data-test-clipboard', text);
        },
      });
    });
    await button(page, '复制草稿').click();
    await expect(page.locator('body')).toHaveAttribute('data-test-clipboard', draft);
    await button(page, '重载文件').click();
    await expect(editor).toHaveText(original.body);
    await editor.fill('文件删除后的草稿');
    const file = join(root, 'library', id, 'book.md');
    await unlink(file);
    await expect(page.getByText(/无法读取基本信息文件/)).toBeVisible();
    await button(page, '复制未保存文字').click();
    await expect(page.locator('body')).toHaveAttribute('data-test-clipboard', '文件删除后的草稿');
    await expect(save).toHaveCount(0);
    await page.keyboard.press('Control+s');
    await expect(access(file)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await app.close();
  }
});

test('a missed book-change event is recovered from the next runtime sequence gap without focusing the window', async ({}, info) => {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: info.outputPath('app') },
  });
  try {
    const page = await firstWindowInChinese(app);
    await create(page, '缺帧补读');
    await button(page, '缺帧补读').click();
    await chapter(page, '海边');
    const bookId = (await rpc<LibraryView>(page, 'library.list')).books[0].id;
    const chapterId = (await rpc<BookView>(page, 'book.read', { bookId })).documents.find(
      (d) => d.type === 'chapter',
    )!.id;
    await button(page, '主体').click();
    await expect(page.getByText('尚无物品资料')).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      const send = contents.send.bind(contents);
      contents.send = (channel, ...args) => {
        if (channel === 'fw:push' && ['book-change', 'focus'].includes(args[0]?.type)) return;
        send(channel, ...args);
      };
    });
    await rpc(page, 'test.start', { bookId, chapterId });
    await expect
      .poll(
        async () =>
          (await rpc<RuntimeView>(page, 'runtime.snapshot')).sessions[0]?.run?.preview?.chapterId,
      )
      .toBe(chapterId);
    await expect(button(page, '潮汐钥匙')).toBeVisible();
    await button(page, '潮汐钥匙').click();
    const root = info.outputPath('app');
    await expect
      .poll(async () => {
        const back = await readDiagnostics(root, 'backend'),
          front = await readDiagnostics(root, 'frontend');
        const committed = back.find(
          (e) =>
            e.event === 'workspace.document.committed' &&
            e.fields.runId &&
            e.fields.docType === 'subject',
        );
        if (!committed) return 'commit not yet observed';
        const { changeId, documentRef, revision, workerId, workspaceRef } = committed.fields;
        const published = back.find(
          (e) => e.event === 'workspace.notified' && e.fields.changeId === changeId,
        );
        if (!published) return 'publication not yet observed';
        const seq = published.fields.journalSeq;
        if (front.some((e) => e.event === 'ui.book_change_received' && e.fields.changeId === changeId))
          return 'notification was received';
        const gap = front.find(
          (e) =>
            e.event === 'ui.sequence_gap' &&
            e.fields.workerId === workerId &&
            e.fields.expectedSeq <= seq &&
            (e.fields.via === 'snapshot' ? seq <= e.fields.journalSeq : seq < e.fields.journalSeq),
        );
        if (!gap) return 'gap not yet observed';
        const reload = front.find(
          (e) =>
            e.event === 'ui.reload.finished' &&
            e.fields.area === 'workspace' &&
            e.fields.outcome === 'ok' &&
            e.fields.workspaceRef === workspaceRef &&
            e.fields.workerId === workerId &&
            e.fields.journalSeq >= gap.fields.journalSeq,
        );
        if (!reload) return 'workspace reread not yet observed';
        const applied = front.find(
          (e) =>
            e.event === 'ui.revision_applied' &&
            e.fields.documentRef === documentRef &&
            e.fields.revision === revision,
        );
        if (!applied) return 'visible revision not yet observed';
        const reread = front.find(
          (e) =>
            e.event === 'ui.reload.finished' &&
            e.fields.reloadId === applied.fields.reloadId &&
            e.fields.revision === revision &&
            e.fields.outcome === 'ok',
        );
        return reread ? 'commit → publish → gap → reread → apply' : 'document reread not yet observed';
      })
      .toBe('commit → publish → gap → reread → apply');
  } finally {
    await app.close();
  }
});
