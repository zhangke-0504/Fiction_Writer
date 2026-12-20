import {
  _electron as electron,
  expect,
  test,
  type Page,
  type ElectronApplication,
} from '@playwright/test';
import { mkdir, readFile, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { firstWindowInChinese } from './interface-language';
import { holdWorkspaceReply } from './workspace-ipc';
import { guideMethods, type GuideLibrary } from '../../shared/guide-rpc';
import { guideIds, outlineTemplateId } from '../../shared/writing-guides';

const titles = [
  '章节写作指南',
  '对话写作规范',
  '内容扩充技巧',
  '悬念设置技巧',
  '人物塑造指南',
  '大纲与设定词典模板',
];
const templateTitle = titles[5];

const launch = (root: string) =>
  electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root, FW_E2E_SHOW_WINDOW: '0' },
  });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const checkbox = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });
const file = (page: Page) => page.getByLabel('Markdown 编辑器', { exact: true });
const library = (page: Page) =>
  page.evaluate((method) => window.fw.request<GuideLibrary>(method), guideMethods.list);
const guide = (root: string, id: string) =>
  join(root, 'state', 'writing-guides', 'overrides', id + '.md');
async function expectEstimate(page: Page, value: string) {
  await expect(page.locator('.guide-footer')).toHaveText(value);
  await expect(page.locator('.guide-file[data-current="true"] small')).toContainText(value);
  await expect(page.locator('.guide-files option:checked')).toContainText(value);
}
async function expectCompactLayout(page: Page) {
  const files = page.locator('.guide-files');
  await expect(files.locator('.guide-usage')).toHaveCount(0);
  await expect(files).not.toContainText(
    /正文创作|大纲规划|已选|Chapter Prose|Outline Planning|\d+ selected/,
  );
  const estimate = page.locator('.guide-footer > .guide-estimate:only-child');
  await expect(estimate).toBeInViewport({ ratio: 1 });
  // Check the text itself, even if the footer or its child spans the full editor width.
  const box = await estimate.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const editor = document.querySelector('.guide-editor')!.getBoundingClientRect();
    const footer = element.parentElement!.getBoundingClientRect();
    return {
      offset: Math.abs(editor.right - range.getBoundingClientRect().right),
      extraHeight: footer.height - parseFloat(getComputedStyle(element).lineHeight),
    };
  });
  expect(box.offset).toBeLessThanOrEqual(1);
  expect(box.extraHeight).toBeLessThanOrEqual(1);
  // The list on wide screens and the picker on narrow screens fill the file pane to its bottom.
  const gap = await files.evaluate((pane) => {
    const content = pane.querySelector('.guide-files-list')!;
    const last = content.clientHeight ? content : pane.querySelector('.guide-files-heading')!;
    return pane.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
  });
  expect(gap).toBeLessThanOrEqual(1);
}
async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  const win = await app.browserWindow(page);
  await win.evaluate((window, size) => window.setSize(...size), [width, height] as const);
  const content = await win.evaluate((window) => window.getContentSize());
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(content);
}
async function close(app: ElectronApplication) {
  // A failed assertion can leave unsaved text in the isolated app.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.destroy());
  await app.close();
}
test('edit and restore individual writing guides without a model, keep selections after restart', async ({}, info) => {
  test.setTimeout(120000);
  const root = info.outputPath('app');
  let app = await launch(root);
  try {
    let page = await firstWindowInChinese(app);
    await resize(app, page, 1340, 840);
    await button(page, '设置').click();
    await expect(checkbox(page, '写作指南')).toBeChecked();
    await expect(page.getByText(/关闭可减少上下文占用/)).toBeVisible();
    // A directory in place of a file makes the next write fail on Windows even as an administrator.
    const settingsPath = join(root, 'state', 'writing-guides', 'settings.json');
    await mkdir(settingsPath, { recursive: true });
    try {
      await checkbox(page, '写作指南').click();
      await expect(page.getByRole('alert')).toContainText('无法保存启用状态');
      await expect(checkbox(page, '写作指南')).toBeChecked();
    } finally {
      await rmdir(settingsPath);
    }
    await button(page, '编辑写作指南').click();
    await expect(page.getByRole('heading', { name: '章节写作指南' })).toBeVisible();
    const files = page.getByRole('navigation', { name: '指南文件' });
    await expect(files.getByRole('checkbox', { checked: true })).toHaveCount(6);
    await expect(files.locator('button span')).toHaveText(titles);
    await expect(files.getByRole('heading')).toHaveCount(0);
    await expect(files.locator('small')).toHaveText(titles.map(() => /^预估 [\d,]+ Token$/));
    await expectCompactLayout(page);
    await expect(file(page)).toContainText('章节写作指南');
    for (const title of ['内容扩充技巧', '悬念设置技巧', '人物塑造指南']) {
      const enabled = checkbox(page, '启用「' + title + '」');
      await enabled.click();
      await expect(enabled).not.toBeChecked();
    }
    await expect(page.getByRole('heading', { name: '章节写作指南' })).toBeVisible();
    await file(page).fill('你好');
    await expectEstimate(page, '预估 3 Token');
    await button(page, '对话写作规范').click();
    await file(page).fill('abc');
    await expectEstimate(page, '预估 2 Token');
    await expect(button(page, titles[0])).toContainText('未保存 · 预估 3 Token');
    await button(page, '分屏').click();
    await expect(page.locator('.markdown-preview-body')).toHaveText('abc');
    await button(page, '预览').click();
    await expect(file(page)).toBeHidden();
    await expectEstimate(page, '预估 2 Token');
    await page.keyboard.press('Control+s');
    await expect(button(page, '保存')).toBeDisabled();
    await expect.poll(() => readFile(guide(root, 'dialogue-writing'), 'utf8')).toBe('abc');
    await button(page, '源码').click();
    await file(page).fill('恢复时清除此草稿');
    const baseline = await page.locator('.guide-editor').boundingBox();
    await button(page, '恢复本篇默认').click();
    await expect(file(page)).toContainText('对话写作规范');
    await expect(page.locator('.guide-status')).toHaveText('内置');
    await expect(button(page, '保存')).toBeDisabled();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.guide-detail .notice')).toHaveCount(0);
    await expect(button(page, '撤销')).toHaveCount(0);
    expect(await page.locator('.guide-editor').boundingBox()).toEqual(baseline);
    await button(page, '内容扩充技巧').click();
    await file(page).fill('关闭指南也可编辑');
    await button(page, '常规').click();
    await checkbox(page, '写作指南').click();
    await expect(checkbox(page, '写作指南')).not.toBeChecked();
    await button(page, '写作指南').click();
    await expectEstimate(page, '预估 12 Token');
    await expectCompactLayout(page);
    await button(page, '保存').click();
    await expect(page.locator('.guide-status')).toContainText('已保存');
    await button(page, '书库').click();
    const win = await app.browserWindow(page);
    await win.evaluate((w) => w.close());
    await expect(page.getByRole('dialog')).toContainText('写作指南');
    await button(page, '返回处理').click();
    await expect(file(page)).toHaveText('你好');
    await button(page, '保存').click();
    await expect(page.locator('.guide-status')).toContainText('已保存');
    await app.close();

    app = await launch(root);
    page = await firstWindowInChinese(app);
    await resize(app, page, 1340, 840);
    await button(page, '设置').click();
    await expect(checkbox(page, '写作指南')).toBeEnabled();
    await expect(checkbox(page, '写作指南')).not.toBeChecked();
    await button(page, '写作指南').click();
    await expect(file(page)).toHaveText('你好');
    await expectEstimate(page, '预估 3 Token');
    await expect(checkbox(page, '启用「悬念设置技巧」')).not.toBeChecked();
    await button(page, '对话写作规范').click();
    await expect(file(page)).toContainText('对话写作规范');
    await expect(page.locator('.guide-detail .notice')).toHaveCount(0);
    await expect(button(page, '撤销')).toHaveCount(0);
    await button(page, templateTitle).click();
    await file(page).fill('第三篇未保存');
    const all = async (count: number) => {
      await button(page, '指南操作').click();
      await page.getByRole('menuitem', { name: '全部恢复默认' }).click();
      await expect(page.getByRole('dialog')).toContainText(count + ' 篇');
    };
    await all(3);
    await button(page, '取消').click();
    await expect(file(page)).toHaveText('第三篇未保存');
    const unavailable = guide(root, outlineTemplateId);
    await mkdir(unavailable);
    try {
      await all(3);
      await page.getByRole('dialog').getByRole('button', { name: '全部恢复默认' }).click();
      await expect(page.getByRole('alert')).toContainText('未能恢复 · ' + templateTitle);
      await expect(file(page)).toHaveText('第三篇未保存');
      const remaining = (await library(page)).documents.filter((doc) => doc.error || doc.custom);
      expect(remaining.map((doc) => doc.id)).toEqual([outlineTemplateId]);
    } finally {
      await rmdir(unavailable);
    }
    await all(1);
    await page.getByRole('dialog').getByRole('button', { name: '全部恢复默认' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('.guide-status')).toHaveText('内置');
    const snapshot = await library(page);
    expect(snapshot.documents.filter((doc) => doc.custom)).toEqual([]);
    expect(snapshot.settings.enabled).toBe(false);
    expect(snapshot.settings.selected['hook-techniques']).toBe(false);
  } finally {
    await close(app);
  }
});

test('each guide keeps its own live estimate when disabled, a late restore keeps newer input', async ({}, info) => {
  test.setTimeout(90000);
  const root = info.outputPath('app');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    await resize(app, page, 1340, 840);
    await button(page, '设置').click();
    await button(page, '写作指南').click();
    await file(page).fill('你好');
    await expectEstimate(page, '预估 3 Token');
    await button(page, templateTitle).click();
    const original = await page.locator('.guide-estimate').innerText();
    await file(page).fill('abc');
    await expectEstimate(page, '预估 2 Token');
    const enabled = checkbox(page, '启用「' + templateTitle + '」');
    await enabled.click();
    await expect(enabled).not.toBeChecked();
    await expectEstimate(page, '预估 2 Token');
    await button(page, '常规').click();
    await checkbox(page, '写作指南').click();
    await expect(checkbox(page, '写作指南')).not.toBeChecked();
    await button(page, '写作指南').click();
    await expectEstimate(page, '预估 2 Token');
    await file(page).fill('');
    await expectEstimate(page, '预估 0 Token');
    await expect(button(page, titles[0])).toContainText('未保存 · 预估 3 Token');
    // Remount the editor to isolate the next entry from consecutive fill transactions.
    await button(page, titles[0]).click();
    await expectEstimate(page, '预估 3 Token');
    await button(page, templateTitle).click();
    await file(page).fill('模板');
    await expectEstimate(page, '预估 3 Token');
    await file(page).press('Control+z');
    await expectEstimate(page, '预估 0 Token');
    await file(page).press('Control+y');
    await expectEstimate(page, '预估 3 Token');
    await button(page, '保存').click();
    await expect(page.locator('.guide-status')).toContainText('已保存');
    await file(page).fill('未提交');
    const fail = await holdWorkspaceReply(app, {
      method: guideMethods.restore,
      phase: 'before',
      beforeReply: { error: 'test failure' },
    });
    try {
      await button(page, '恢复本篇默认').click();
      await fail.wait();
      await fail.release();
      await expect(page.getByRole('alert')).toContainText('未能恢复 · ' + templateTitle);
      await expect(file(page)).toHaveText('未提交');
      expect(await readFile(guide(root, outlineTemplateId), 'utf8')).toBe('模板');
    } finally {
      await fail.release();
    }
    const restore = await holdWorkspaceReply(app, { method: guideMethods.restore });
    try {
      await button(page, '恢复本篇默认').click();
      await restore.wait();
      await file(page).fill('更新的草稿');
      await restore.release();
      await expect(button(page, '保存')).toBeEnabled();
      await expect(file(page)).toHaveText('更新的草稿');
      await expect(page.locator('.guide-status')).toHaveText('未保存');
      await expectEstimate(page, '预估 8 Token');
      expect((await library(page)).documents.at(-1)).toMatchObject({
        id: outlineTemplateId,
        custom: false,
      });
    } finally {
      await restore.release();
    }
    await button(page, '分屏').click();
    await button(page, '恢复本篇默认').click();
    await expect(page.locator('.markdown-preview-body table').first()).toContainText('核心事件');
    await expect(page.locator('.guide-status')).toHaveText('内置');
    await expectEstimate(page, original);
    await expect(enabled).not.toBeChecked();
    await expectCompactLayout(page);
    await expect(page.locator('.guide-detail .notice')).toHaveCount(0);
    await expect(button(page, '撤销')).toHaveCount(0);
  } finally {
    await close(app);
  }
});

test('guide drafts survive late and failed saves, bilingual narrow layout restores split', async ({}, info) => {
  test.setTimeout(90000);
  const root = info.outputPath('app');
  const app = await launch(root);
  try {
    const page = await firstWindowInChinese(app);
    await resize(app, page, 1340, 840);
    await button(page, '设置').click();
    await button(page, '写作指南').click();
    await button(page, templateTitle).click();
    await button(page, '分屏').click();
    const tables = page.locator('.markdown-preview-body table');
    await expect(tables.first()).toContainText('核心事件');
    await expect(tables.nth(1)).toContainText('完整真相');
    await expect(tables.first().locator('th').first()).toHaveCSS('white-space', 'nowrap');
    expect(
      await tables.first().evaluate((table) => {
        const scroller = table.parentElement!;
        return (
          scroller.scrollWidth > scroller.clientWidth &&
          getComputedStyle(scroller).overflowX === 'auto' &&
          document.documentElement.scrollWidth === window.innerWidth
        );
      }),
    ).toBe(true);
    const gate = await holdWorkspaceReply(app, { method: guideMethods.save });
    try {
      await file(page).fill('已提交');
      await button(page, '保存').click();
      await gate.wait();
      await file(page).fill('新草稿');
      await button(page, '人物塑造指南').click();
      await gate.release();
      await expect(page.locator('.guide-title h1')).toHaveText('人物塑造指南');
      await button(page, templateTitle).click();
      await expect(file(page)).toHaveText('新草稿');
      expect(await readFile(guide(root, outlineTemplateId), 'utf8')).toBe('已提交');
    } finally {
      await gate.release();
    }
    const fail = await holdWorkspaceReply(app, {
      method: guideMethods.save,
      phase: 'before',
      beforeReply: { error: 'test failure' },
    });
    try {
      await button(page, '保存').click();
      await fail.wait();
      await fail.release();
      await expect(page.getByRole('alert')).toContainText(templateTitle);
      await expect(file(page)).toHaveText('新草稿');
    } finally {
      await fail.release();
    }
    await expect(page.locator('.markdown-preview-body')).toHaveText('新草稿');
    await button(page, '主题').click();
    await button(page, '夜间').click();
    await button(page, '语言').click();
    await button(page, 'English').click();
    await button(page, 'Writing Guides').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('alert')).toContainText('Outline & Setting Glossary Template');
    await expectCompactLayout(page);
    await expectEstimate(page, 'Est. 5 tokens');
    await resize(app, page, 760, 540);
    const picker = page.getByRole('combobox', { name: 'Guide files' });
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Source')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Save')).toBeInViewport({ ratio: 1 });
    await expect(button(page, 'Restore Default')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.guide-estimate')).toBeInViewport({ ratio: 1 });
    await expect(picker.locator('optgroup')).toHaveCount(0);
    expect(
      await picker.locator('option').evaluateAll((opts) => opts.map((o) => o.getAttribute('value'))),
    ).toEqual(guideIds);
    await expect(picker.locator('option')).toHaveText(guideIds.map(() => /Est\. [\d,]+ tokens?$/));
    await expectCompactLayout(page);
    await expectEstimate(page, 'Est. 5 tokens');
    const templateSwitch = checkbox(page, 'Enable “Outline & Setting Glossary Template”');
    await templateSwitch.click();
    await expect(templateSwitch).not.toBeChecked();
    await expectEstimate(page, 'Est. 5 tokens');
    await button(page, 'General').click();
    await checkbox(page, 'Writing Guides').click();
    await expect(checkbox(page, 'Writing Guides')).not.toBeChecked();
    await button(page, 'Writing Guides').click();
    await expectCompactLayout(page);
    await expectEstimate(page, 'Est. 5 tokens');
    await picker.selectOption('character-building');
    await picker.selectOption(outlineTemplateId);
    await expect(page.locator('.cm-content')).toHaveText('新草稿');
    await button(page, 'Save').click();
    await expect(page.locator('.guide-status')).toContainText('Saved');
    await picker.selectOption('dialogue-writing');
    await picker.selectOption(outlineTemplateId);
    await expect(page.locator('.cm-content')).toHaveText('新草稿');
    expect(await readFile(guide(root, outlineTemplateId), 'utf8')).toBe('新草稿');
    await resize(app, page, 900, 600);
    await expect.poll(async () => (await picker.boundingBox())?.width ?? 0).toBeGreaterThan(200);
    await expectCompactLayout(page);
    await expectEstimate(page, 'Est. 5 tokens');
    await resize(app, page, 1340, 840);
    await expect(button(page, 'Split')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.markdown-preview-body')).toHaveText('新草稿');
  } finally {
    await close(app);
  }
});
