import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { BookSummary, Change, WriteReport } from '../../shared/contracts';
import { firstWindowInChinese } from './interface-language';

const title = '铺排验收';
const people = ['短名', '一个名字比较长的人物角色', '中等长度名字', '甲', '乙', '丙丁戊己庚'];
const items = ['物品一', '物品二', '物品三'];
const clues: [string, boolean][] = [
  ['线', false],
  ['一条名字很长的伏笔线索', true],
  ['珍珠项链', true],
  ['毒', false],
  ['恐惧地图的研究数据来源', true],
  ['稻草', false],
];

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const rpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);
const launch = (root: string) =>
  electron.launch({ args: ['.'], env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: root } });

async function resize(app: ElectronApplication, page: Page, width: number, height: number) {
  const win = await app.browserWindow(page);
  await win.evaluate((window, size) => window.setSize(...size), [width, height] as const);
  const content = await win.evaluate((window) => window.getContentSize());
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual(content);
}
async function expectRootFixed(page: Page) {
  expect(
    await page.evaluate(() => {
      const root = document.scrollingElement!;
      return [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight];
    }),
  ).toEqual([0, 0]);
}
async function seed(page: Page) {
  const { id: bookId } = await rpc<BookSummary>(page, 'book.create', {
    title,
    summary: '工作区铺排的验收数据。',
  });
  const changes: Change[] = ['第一章', '第二章', '第三章'].map((name, index) => ({
    type: 'chapter',
    id: `chapter-${index}`,
    expect: null,
    fields: { title: name, order: index + 1 },
    body: `${name}的正文。`,
  }));
  for (const [index, name] of people.entries())
    changes.push({
      type: 'subject',
      id: `person-${index}`,
      expect: null,
      fields: { name, kind: 'character' },
      body: '人物说明。',
    });
  for (const [index, name] of items.entries())
    changes.push({
      type: 'subject',
      id: `item-${index}`,
      expect: null,
      fields: { name, kind: 'item' },
      body: '物品说明。',
    });
  // No scene: its group keeps an empty note.
  for (const [index, [name, paid]] of clues.entries())
    changes.push({
      type: 'clue',
      id: `clue-${index}`,
      expect: null,
      fields: { title: name, payoffChapterId: paid ? 'chapter-2' : undefined },
      body: '伏笔说明。',
    });
  const report = await rpc<WriteReport>(page, 'book.changes.write', { bookId, changes });
  expect(report.error).toBeUndefined();
  await button(page, title).click();
}

test('workspace content fills the document area on a grid', async ({}, info) => {
  test.setTimeout(150_000);
  const app = await launch(info.outputPath('app'));
  try {
    const page = await firstWindowInChinese(app);
    await resize(app, page, 1320, 900);
    await seed(page);

    // Basic information: rules run across the document area, labels share the title's left edge.
    await button(page, '基本信息').click();
    await expect(page.getByLabel('小说名')).toBeVisible();
    const form = await page.evaluate(() => {
      const content = document.querySelector('.workspace-content')!;
      const box = content.getBoundingClientRect();
      const style = getComputedStyle(content);
      const innerRight = box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      return {
        innerRight,
        rules: [...document.querySelectorAll('.book-details-row')].map((row) => {
          const line = row.getBoundingClientRect();
          return line.right;
        }),
        heading: rect('.workspace-heading h1').left,
        label: rect('.book-details-row > label').left,
        field: rect('.book-details-row > input').right,
      };
    });
    expect(new Set(form.rules).size).toBe(1);
    expect(form.rules[0]).toBeGreaterThanOrEqual(form.innerRight - 1);
    expect(Math.abs(form.label - form.heading)).toBeLessThanOrEqual(1);
    expect(form.field).toBeGreaterThanOrEqual(form.heading + (form.innerRight - form.heading) / 2);
    await expect(page.getByLabel('题材')).toBeVisible();
    await expect(page.getByLabel('文风')).toBeVisible();

    // Subjects: the first group flows into several columns and reaches the right edge.
    await button(page, '主体').click();
    const subjects = await page.evaluate(() => {
      const content = document.querySelector('.workspace-content')!;
      const style = getComputedStyle(content);
      const innerRight =
        content.getBoundingClientRect().right -
        parseFloat(style.paddingRight) -
        parseFloat(style.borderRightWidth);
      const rows = [...document.querySelectorAll('.asset-group')[0].querySelectorAll('.asset-row')].map(
        (row, index) => {
          const { left, right, top } = row.getBoundingClientRect();
          return { index, left: Math.round(left), right, top: Math.round(top) };
        },
      );
      const visual = [...rows].sort((a, b) => a.top - b.top || a.left - b.left).map((row) => row.index);
      return { innerRight, rows, visual, columns: new Set(rows.map((row) => row.left)).size };
    });
    expect(subjects.columns).toBeGreaterThanOrEqual(2);
    expect(Math.max(...subjects.rows.map((row) => row.right))).toBeGreaterThanOrEqual(
      subjects.innerRight - 1,
    );
    // Keyboard order follows the visual, row-major order.
    expect(subjects.visual).toEqual(subjects.rows.map((row) => row.index));

    // Clues: the payoff status keeps one distance from the row's end whatever the title length.
    await button(page, '伏笔').click();
    const statuses = await page.evaluate(() =>
      [...document.querySelectorAll('.asset-row[data-kind="clue"]')].map((row) => {
        const rect = row.getBoundingClientRect();
        const status = row.querySelector('small')!.getBoundingClientRect();
        return {
          offset: Math.round(status.left - rect.right),
          titleLength: row.querySelector('strong')!.textContent!.length,
        };
      }),
    );
    expect(statuses).toHaveLength(clues.length);
    expect(new Set(statuses.map((status) => status.offset)).size).toBe(1);
    expect(new Set(statuses.map((status) => status.titleLength)).size).toBeGreaterThan(3);
    await expect(page.getByRole('button', { name: /^线\s*未设回收点$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^珍珠项链\s*已有回收点$/ })).toBeVisible();

    // A wide document area keeps the form in one centered column and widens its cells.
    await resize(app, page, 1320, 900);
    await button(page, '基本信息').click();
    await expect(page.getByLabel('简介')).toBeVisible();
    const defaultWidth = await page.evaluate(
      () => document.querySelector('#book-details-title')!.getBoundingClientRect().width,
    );
    await resize(app, page, 1600, 1000);
    await expect(page.getByLabel('简介')).toBeVisible();
    const wide = await page.evaluate(() => {
      const content = document.querySelector('.workspace-content')!;
      const style = getComputedStyle(content);
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      return {
        paddingLeft: parseFloat(style.paddingLeft),
        paddingRight: parseFloat(style.paddingRight),
        heading: box('.workspace-heading h1').left,
        label: box('.book-details-row > label').left,
        title: box('#book-details-title'),
        summary: box('#book-details-summary'),
        save: box('.book-details-actions > button'),
      };
    });
    // The column is centered with equal margins, and the cells take the extra width.
    expect(Math.abs(wide.paddingLeft - wide.paddingRight)).toBeLessThanOrEqual(1);
    expect(wide.paddingLeft).toBeGreaterThan(24);
    expect(wide.title.width).toBeGreaterThan(defaultWidth + 100);
    // The heading, the labels and the save action share the column's edges.
    expect(Math.abs(wide.label - wide.heading)).toBeLessThanOrEqual(1);
    expect(Math.abs(wide.save.right - wide.title.right)).toBeLessThanOrEqual(1);
    // Still one column, so the synopsis stays under the meta row.
    expect(wide.summary.top).toBeGreaterThan(wide.title.bottom);
    await resize(app, page, 1320, 900);

    // With the AI sidebar open at the minimum window, rows fall back to one column.
    await button(page, 'AI').click();
    await resize(app, page, 760, 540);
    await button(page, '主体').click();
    const columns = await page.evaluate(
      () =>
        new Set(
          [...document.querySelectorAll('.asset-row')].map((row) =>
            Math.round(row.getBoundingClientRect().left),
          ),
        ).size,
    );
    expect(columns).toBe(1);
    await expect(page.getByRole('heading', { name: '人物', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: '物品', exact: true })).toBeVisible();
    await expect(page.getByText('尚无场景资料')).toBeVisible();
    await expect(page.getByLabel('查找章节')).toBeInViewport({ ratio: 1 });
    await expectRootFixed(page);
    await button(page, '基本信息').click();
    await expect(page.getByLabel('小说名')).toBeVisible();
    const stacked = await page.evaluate(() => {
      const label = document.querySelector('.book-details-row > label')!.getBoundingClientRect();
      const field = document.querySelector('.book-details-row > input')!.getBoundingClientRect();
      return field.top - label.bottom;
    });
    expect(stacked).toBeGreaterThanOrEqual(0);
    const save = button(page, '保存');
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ ratio: 1 });
    await expectRootFixed(page);

    // Chapter numbers stay above chapter titles; the navigation header returns to the library.
    await button(page, '第一章').click();
    await expect(page.locator('.workspace-heading .eyebrow')).toHaveText('章节 1');
    await button(page, '关闭 AI 侧栏').click();
    await resize(app, page, 1320, 900);
    await button(page, '返回书库').click();
    const search = page.getByPlaceholder('搜索小说名或作者');
    await expect(search).toBeVisible();
    await search.fill('铺排');
    await button(page, title).click();
    await button(page, '返回书库').click();
    await expect(search).toHaveValue('铺排');
    await expect(page.locator('.workspace')).toHaveCount(0);
  } finally {
    await app.close();
  }
});
