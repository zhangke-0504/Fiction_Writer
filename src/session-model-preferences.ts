import type { ModelReference } from '../shared/contracts';
import { isModelReference, legacyModelReference, sameModel } from '../shared/model-reference';

type SessionModel = { sessionId: string; model: ModelReference };
type SessionPick = { model: ModelReference; confirmed: boolean };
type ModelPreferences = {
  recent: Record<string, ModelReference>;
  sessions: Record<string, Record<string, SessionPick>>;
  lastSession?: SessionModel;
};

const prefix = 'fiction-writer.session-model.';
const books = new Map<string, ModelPreferences>();
const listeners = new Set<() => void>();

function readModel(value: unknown) {
  if (isModelReference(value)) return value;
  if (typeof value === 'string' && value) return legacyModelReference(value);
}
function pairs(value: unknown) {
  return value && typeof value === 'object' ? Object.entries(value) : [];
}

export function readModelPreferences(bookId: string): ModelPreferences {
  const cached = books.get(bookId);
  if (cached) return cached;
  let preferences: ModelPreferences = { recent: {}, sessions: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(prefix + bookId) ?? 'null');
    const recent = readModel(saved?.recent);
    const lastSession = saved?.lastSession;
    const lastModel = readModel(lastSession?.model ?? lastSession?.profileId);
    preferences = {
      recent: recent
        ? { [recent.profileId]: recent }
        : Object.fromEntries(
            pairs(saved?.recent).flatMap(([id, reference]) =>
              isModelReference(reference) && reference.profileId === id ? [[id, reference]] : [],
            ),
          ),
      sessions: Object.fromEntries(
        pairs(saved?.sessions).map(([id, value]) => {
          const model = readModel(value);
          return [
            id,
            model
              ? { [model.profileId]: { model, confirmed: true } }
              : Object.fromEntries(
                  pairs(value).flatMap(([id, pick]) =>
                    isModelReference(pick?.model) && pick.model.profileId === id
                      ? [[id, { model: pick.model, confirmed: pick.confirmed === true }]]
                      : [],
                  ),
                ),
          ];
        }),
      ),
      lastSession:
        typeof lastSession?.sessionId === 'string' && lastModel
          ? { sessionId: lastSession.sessionId, model: lastModel }
          : undefined,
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

export function rememberSessionModel(
  bookId: string,
  model: ModelReference,
  { sessionId, explicit, confirmed }: { sessionId?: string; explicit?: boolean; confirmed?: boolean },
) {
  const prior = readModelPreferences(bookId);
  const picks = sessionId
    ? Object.hasOwn(prior.sessions, sessionId)
      ? prior.sessions[sessionId]
      : undefined
    : undefined;
  const priorPick = picks && Object.hasOwn(picks, model.profileId) ? picks[model.profileId] : undefined;
  saveModelPreferences(bookId, {
    ...prior,
    recent: explicit ? { ...prior.recent, [model.profileId]: model } : prior.recent,
    sessions: sessionId
      ? {
          ...prior.sessions,
          [sessionId]: {
            ...picks,
            [model.profileId]: {
              model,
              confirmed: !!(
                explicit ||
                confirmed ||
                (priorPick?.confirmed && sameModel(priorPick.model, model))
              ),
            },
          },
        }
      : prior.sessions,
  });
}

export function rememberLastSessionModel(bookId: string, lastSession: SessionModel) {
  const prior = readModelPreferences(bookId);
  if (
    prior.lastSession?.sessionId !== lastSession.sessionId ||
    !sameModel(prior.lastSession.model, lastSession.model)
  )
    saveModelPreferences(bookId, { ...prior, lastSession });
}

export function confirmedBookModels(bookId: string): ModelReference[] {
  const { recent, lastSession, sessions } = readModelPreferences(bookId);
  const unique = new Map<string, ModelReference>();
  const candidates = [
    ...Object.values(recent).reverse(),
    lastSession?.model,
    ...Object.values(sessions)
      .reverse()
      .flatMap((picks) =>
        Object.values(picks).flatMap(({ model, confirmed }) => (confirmed ? [model] : [])),
      ),
  ];
  for (const model of candidates) {
    if (model) unique.set(JSON.stringify([model.profileId, model.modelEntryId]), model);
  }
  return [...unique.values()];
}

export function forgetSessionModelProfile(bookId: string, sessionId: string) {
  const prior = readModelPreferences(bookId);
  const wasLast = prior.lastSession?.sessionId === sessionId;
  if (!wasLast && !Object.hasOwn(prior.sessions, sessionId)) return;
  const { [sessionId]: _, ...sessions } = prior.sessions;
  saveModelPreferences(bookId, {
    ...prior,
    sessions,
    lastSession: wasLast ? undefined : prior.lastSession,
  });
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
