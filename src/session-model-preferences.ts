import type { ModelCatalogConnection, ModelReference, ThinkingOptionId } from '../shared/contracts';
import { isModelReference, legacyModelReference, sameModel } from '../shared/model-reference';
import { isThinkingOption } from '../shared/thinking-capabilities';

type BookModelChoice = { model: ModelReference; thinkingOption?: ThinkingOptionId };
type BookModelPreferences = {
  choice?: BookModelChoice;
  // Inline completion and Dreams must not pick a model from a display-only fallback or new draft.
  confirmedModel?: ModelReference;
};

const prefix = 'fiction-writer.session-model.';
const books = new Map<string, BookModelPreferences>();
const listeners = new Set<() => void>();

function legacyReference(value: unknown) {
  if (isModelReference(value)) return value;
  if (typeof value === 'string' && value) return legacyModelReference(value);
}

export function readModelPreferences(bookId: string): BookModelPreferences {
  const cached = books.get(bookId);
  if (cached) return cached;
  let preferences: BookModelPreferences = {};
  try {
    const saved = JSON.parse(localStorage.getItem(prefix + bookId) ?? 'null');
    const oldConfirmed = legacyReference(saved?.lastSession?.model ?? saved?.lastSession?.profileId);
    const confirmedModel = isModelReference(saved?.confirmedModel) ? saved.confirmedModel : oldConfirmed;
    const option = saved?.choice?.thinkingOption;
    const recent = saved?.recent;
    const oldRecent =
      legacyReference(recent) ??
      (recent && typeof recent === 'object'
        ? Object.values(recent).filter(isModelReference).at(-1)
        : undefined);
    const fallback = confirmedModel ?? oldRecent;
    const choice = isModelReference(saved?.choice?.model)
      ? { model: saved.choice.model, thinkingOption: isThinkingOption(option) ? option : undefined }
      : fallback && { model: fallback };
    preferences = { choice, confirmedModel };
  } catch {
    // An unavailable or invalid record uses the current book's defaults.
  }
  books.set(bookId, preferences);
  return preferences;
}

export function resolveBookModelChoice(
  saved: BookModelChoice | undefined,
  connection: ModelCatalogConnection | undefined,
) {
  if (!connection) return;
  const row =
    (saved?.model.profileId === connection.id
      ? connection.models.find(({ id }) => id === saved.model.modelEntryId)
      : undefined) ?? connection.models[0];
  if (!row) return;
  const model = { profileId: connection.id, modelEntryId: row.id };
  const option = saved && sameModel(saved.model, model) ? saved.thinkingOption : undefined;
  return {
    row,
    model,
    thinkingOption:
      option && row.thinking.options.includes(option) ? option : row.thinking.defaultOption,
  };
}

export function subscribeModelPreferences(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function saveModelPreferences(bookId: string, preferences: BookModelPreferences) {
  books.set(bookId, preferences);
  try {
    localStorage.setItem(prefix + bookId, JSON.stringify(preferences));
  } catch {
    // Keep the choice for this window if storage is unavailable.
  }
  for (const listener of listeners) listener();
}

export function rememberBookModelChoice(bookId: string, choice: BookModelChoice) {
  saveModelPreferences(bookId, { ...readModelPreferences(bookId), choice });
}

export function confirmBookModel(bookId: string, model: ModelReference) {
  const prior = readModelPreferences(bookId);
  if (sameModel(prior.confirmedModel, model)) return false;
  saveModelPreferences(bookId, { ...prior, confirmedModel: model });
  return true;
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
