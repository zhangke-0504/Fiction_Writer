import { createContext } from 'react';
import { languageRegistry, type InterfaceLocale } from './i18n';
import type { InterfaceTheme } from '../shared/rpc';

export type { InterfaceTheme } from '../shared/rpc';
export type InterfacePreferences<Language extends string = InterfaceLocale> = {
  theme: InterfaceTheme;
  language: Language;
};
export const ThemeContext = createContext<InterfaceTheme>('light');

const storageKey = 'fiction-writer.interface-preferences';
export function decodeInterfacePreferences<Language extends string>(
  raw: string | null,
  resolveLanguage: (value: unknown) => Language,
): InterfacePreferences<Language> {
  let saved: { theme?: unknown; language?: unknown } | null = null;
  try {
    saved = JSON.parse(raw ?? 'null');
  } catch {
    // Invalid saved preferences use the defaults.
  }
  return {
    theme: saved?.theme === 'dark' ? 'dark' : 'light',
    language: resolveLanguage(saved?.language),
  };
}

export function readInterfacePreferences(): InterfacePreferences {
  let raw = null;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {
    // Preferences still apply for the current window if storage is unavailable.
  }
  return decodeInterfacePreferences(raw, languageRegistry.resolve);
}

export function saveInterfacePreferences(preferences: InterfacePreferences) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch {
    // Preferences still apply for the current window if storage is unavailable.
  }
}
