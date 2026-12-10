import type { ModelReference } from './contracts.js';

export function legacyModelReference(profileId: string): ModelReference {
  return { profileId, modelEntryId: 'legacy:' + profileId };
}

export function isModelReference(value: unknown): value is ModelReference {
  if (!value || typeof value !== 'object') return false;
  const { profileId, modelEntryId } = value as Partial<ModelReference>;
  return (
    typeof profileId === 'string' && !!profileId && typeof modelEntryId === 'string' && !!modelEntryId
  );
}

export function sameModel(a?: ModelReference, b?: ModelReference) {
  return a?.profileId === b?.profileId && a?.modelEntryId === b?.modelEntryId;
}
