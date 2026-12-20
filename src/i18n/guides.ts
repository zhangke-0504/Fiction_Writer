import { formatMessages } from './format';
import type { GuideId } from '../../shared/writing-guides';

const zh = formatMessages('zh-CN');
const en = formatMessages('en');

export const guidesZh = {
  help: 'AI 创作时按需参考指南。关闭可减少上下文占用，仍可生成整书、素材和正文。',
  edit: '编辑写作指南',
  titles: {
    'chapter-guide': '章节写作指南',
    'dialogue-writing': '对话写作规范',
    'content-expansion': '内容扩充技巧',
    'hook-techniques': '悬念设置技巧',
    'character-building': '人物塑造指南',
    'outline-template': '大纲与设定词典模板',
  } satisfies Record<GuideId, string>,
  files: '指南文件',
  options: '指南操作',
  enabled: (title: string) => `启用「${title}」`,
  include: '启用本篇',
  default: '内置',
  custom: '自定义',
  estimate: (tokens: number) => `预估 ${zh.number(tokens)} Token`,
  restore: '恢复本篇默认',
  all: '全部恢复默认',
  confirm: (count: number) =>
    `将用当前版本的内置指南替换 ${zh.number(count)} 篇指南的自定义内容和未保存修改。小说和启用状态不受影响。`,
  loadError: '无法读取写作指南设置。请检查本地文件并重试。',
  toggleError: '无法保存启用状态，已保留原来的选择。',
  readError: '无法读取指南',
  restoreError: '未能恢复',
  saveError: '未能保存',
  closeWarning: '写作指南还有未保存的修改。退出将丢失这些修改。',
};

export const guidesEn: typeof guidesZh = {
  help: 'AI can use guides when writing. Turn them off to save context and keep generating novels, materials and chapters.',
  edit: 'Edit Writing Guides',
  titles: {
    'chapter-guide': 'Chapter Writing',
    'dialogue-writing': 'Dialogue',
    'content-expansion': 'Scene Development',
    'hook-techniques': 'Suspense',
    'character-building': 'Characterization',
    'outline-template': 'Outline & Setting Glossary Template',
  },
  files: 'Guide files',
  options: 'Guide actions',
  enabled: (title) => `Enable “${title}”`,
  include: 'Enable this guide',
  default: 'Built-in',
  custom: 'Custom',
  estimate: (tokens) =>
    en.plural(tokens, { one: 'Est. 1 token', other: `Est. ${en.number(tokens)} tokens` }),
  restore: 'Restore Default',
  all: 'Restore All Defaults',
  confirm: (count) =>
    `Replace custom text and unsaved edits in ${en.plural(count, { one: '1 guide', other: `${en.number(count)} guides` })} with the built-in defaults for this version? Novels and guide selections will stay unchanged.`,
  loadError: 'Could not read writing guide settings. Check your local files and try again.',
  toggleError: 'Could not save your selection. Your previous choice is still active.',
  readError: 'Could not read',
  restoreError: 'Could not restore',
  saveError: 'Could not save',
  closeWarning: 'Your writing guides have unsaved changes. Quitting will discard these changes.',
};
