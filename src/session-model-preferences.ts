type ModelPreferences = {
  recent?: string;
  sessions: Record<string, string>;
};

const prefix = 'fiction-writer.session-model.';
const books = new Map<string, ModelPreferences>();
const listeners = new Set<() => void>();

export function readModelPreferences(bookId: string): ModelPreferences {
  const cached = books.get(bookId);
  if (cached) return cached;

  let preferences: ModelPreferences = { sessions: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(prefix + bookId) ?? 'null') as {
      recent?: unknown;
      sessions?: Record<string, unknown>;
    } | null;
    preferences = {
      recent: typeof saved?.recent === 'string' ? saved.recent : undefined,
      sessions: Object.fromEntries(
        Object.entries(saved?.sessions ?? {}).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ),
    };
  } catch {
    // An unavailable or invalid record uses the current book's defaults.
  }
  books.set(bookId, preferences);
  return preferences;
}

export function subscribeModelPreferences(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function saveModelPreferences(bookId: string, preferences: ModelPreferences) {
  books.set(bookId, preferences);
  try {
    localStorage.setItem(prefix + bookId, JSON.stringify(preferences));
  } catch {
    // Keep the choice for this window if storage is unavailable.
  }
  for (const listener of listeners) listener();
}

export function rememberModelProfile(
  bookId: string,
  profileId: string,
  { sessionId, explicit }: { sessionId?: string; explicit?: true },
) {
  const prior = readModelPreferences(bookId);
  saveModelPreferences(bookId, {
    recent: explicit ? profileId : prior.recent,
    sessions: sessionId ? { ...prior.sessions, [sessionId]: profileId } : prior.sessions,
  });
}

export function forgetSessionModelProfile(bookId: string, sessionId: string) {
  const prior = readModelPreferences(bookId);
  if (!Object.hasOwn(prior.sessions, sessionId)) return;
  const { [sessionId]: _, ...sessions } = prior.sessions;
  saveModelPreferences(bookId, { ...prior, sessions });
}

export function forgetBookModelPreferences(bookId: string) {
  books.delete(bookId);
  try {
    localStorage.removeItem(prefix + bookId);
  } catch {
    // The in-memory record is already cleared.
  }
  for (const listener of listeners) listener();
}
