import { expect, type Locator } from '@playwright/test';

export function composerModelTrigger(panel: Locator) {
  return panel.getByRole('button', { name: /^(模型|Model): / });
}

export function composerModelPicker(panel: Locator) {
  return panel.getByRole('dialog', { name: /^(模型与思考等级|Model and reasoning level)$/ });
}

export async function openComposerModelPicker(panel: Locator) {
  const picker = composerModelPicker(panel);
  if (!(await picker.isVisible())) await composerModelTrigger(panel).click();
  await expect(picker).toBeVisible();
  return picker;
}

export async function selectComposerModel(panel: Locator, model: string) {
  const picker = await openComposerModelPicker(panel);
  await picker
    .getByRole('group', { name: /^(模型|Model)$/ })
    .getByRole('radio', { name: model, exact: true })
    .check();
}

export async function composerThinkingGroup(panel: Locator) {
  const picker = await openComposerModelPicker(panel);
  return picker.getByRole('group', { name: /^(思考等级|Reasoning level)$/ });
}

export async function composerThinkingOptions(panel: Locator) {
  return (await composerThinkingGroup(panel)).getByRole('radio');
}

export async function selectComposerThinking(panel: Locator, label: string) {
  await (await composerThinkingGroup(panel)).getByRole('radio', { name: label, exact: true }).check();
}

export async function expectComposerSelection(panel: Locator, model: string, thinking?: string) {
  const trigger = composerModelTrigger(panel);
  await expect(trigger.getByText(model, { exact: true })).toBeVisible();
  if (thinking) await expect(trigger).toHaveAccessibleName(new RegExp(`: ${RegExp.escape(thinking)}$`));
}
