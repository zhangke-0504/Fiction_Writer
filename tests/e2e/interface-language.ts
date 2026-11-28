import type { ElectronApplication } from '@playwright/test';

export async function firstWindowInChinese(app: ElectronApplication) {
  const page = await app.firstWindow();
  const settings = page.getByRole('button', { name: /^(Settings|设置)$/ });
  await settings.waitFor();
  if ((await page.locator('html').getAttribute('lang')) === 'zh-CN') return page;

  await settings.click();
  await page.getByRole('button', { name: 'Language', exact: true }).click();
  await page.getByRole('button', { name: '简体中文', exact: true }).click();
  await page.getByRole('button', { name: '书库', exact: true }).click();
  return page;
}
