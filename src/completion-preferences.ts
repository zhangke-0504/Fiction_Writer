import { createContext } from 'react';
import type { ModelReference } from '../shared/contracts';

export type CompletionPreferences = { enabled: boolean };
export const CompletionProfileContext = createContext<ModelReference | undefined>(undefined);

const storageKey = 'fiction-writer.inline-completion';

export function readCompletionPreferences(): CompletionPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as { enabled?: unknown } | null;
    return { enabled: saved?.enabled !== false };
  } catch {
    return { enabled: true };
  }
}

export function saveCompletionPreferences(preferences: CompletionPreferences) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch {
    // Preferences still apply for the current window if storage is unavailable.
  }
}
