import { createContext, useContext } from 'react';
import type { FeedbackMessage, FeedbackResource } from '../shared/feedback';
import { actionsEn, actionsZh } from './i18n/actions';
import { feedbackEn, feedbackZh } from './i18n/feedback';
import { guidesEn, guidesZh } from './i18n/guides';
import { harnessEn, harnessZh } from './i18n/harness';
import { transfersZh, transfersEn } from './i18n/transfers';
import { shellEn, shellZh } from './i18n/shell';
import { workspaceEn, workspaceZh } from './i18n/workspace';

type LanguageResource = {
  name: string;
  dir: 'ltr' | 'rtl';
  actions: typeof actionsZh;
  guides: typeof guidesZh;
  shell: typeof shellZh;
  transfers: typeof transfersZh;
  workspace: typeof workspaceZh;
  harness: typeof harnessZh;
  feedback: typeof feedbackZh;
};

export const languageResources = {
  'zh-CN': {
    name: '简体中文',
    dir: 'ltr',
    actions: actionsZh,
    guides: guidesZh,
    shell: shellZh,
    transfers: transfersZh,
    workspace: workspaceZh,
    harness: harnessZh,
    feedback: feedbackZh,
  },
  en: {
    name: 'English',
    dir: 'ltr',
    actions: actionsEn,
    guides: guidesEn,
    shell: shellEn,
    transfers: transfersEn,
    workspace: workspaceEn,
    harness: harnessEn,
    feedback: feedbackEn,
  },
} satisfies Record<string, LanguageResource>;

export function createLanguageRegistry<Code extends string>(
  entries: Record<Code, LanguageResource>,
  defaultCode: NoInfer<Code>,
) {
  const codes = Object.keys(entries) as Code[];
  const choices = codes.map((code) => ({ code, name: entries[code].name }));
  const resolve = (value: unknown): Code =>
    typeof value === 'string' && Object.hasOwn(entries, value) ? (value as Code) : defaultCode;
  return {
    defaultCode,
    choices,
    resolve,
    get(code: Code) {
      const resource = entries[code];
      return {
        code,
        ...resource,
        feedback: (message?: FeedbackMessage, fallback = '') =>
          formatFeedback(resource.feedback, message, fallback),
      };
    },
  };
}

function formatFeedback(
  catalog: FeedbackResource,
  message: FeedbackMessage | undefined,
  fallback: string,
) {
  if (!message || !Object.hasOwn(catalog, message.id)) return fallback;
  const template = catalog[message.id];
  if (typeof template === 'string') return template;
  // The id and params are paired by FeedbackMessage. Persisted legacy records may be malformed.
  try {
    return (template as (params: FeedbackMessage['params']) => string)(message.params);
  } catch {
    return fallback;
  }
}

export const languageRegistry = createLanguageRegistry(languageResources, 'en');
export type InterfaceLocale = keyof typeof languageResources;
export const InterfaceLanguageContext = createContext<InterfaceLocale>(languageRegistry.defaultCode);

export function useLanguage() {
  return languageRegistry.get(useContext(InterfaceLanguageContext));
}
