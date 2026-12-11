import { modelProtocols, thinkingOptionIds } from '../../shared/contracts.js';
import type {
  ModelConnection,
  ModelEntrySettings,
  ModelCapabilities,
  ModelProfile,
} from '../../shared/contracts.js';
import { legacyModelReference } from '../../shared/model-reference.js';
import { isClientFamilyId, type ClientFamilyId } from '../../shared/model-clients.js';
import { isProviderGroupId, isProviderId, requiresProviderKey } from '../../shared/model-providers.js';

export const profileFileName = 'profiles.json';
export type StoredModel = ModelEntrySettings & { id: string; capabilities?: ModelCapabilities };
type StoredFields = {
  cipher?: string;
  clientFamilyId?: ClientFamilyId;
  notes?: string;
  website?: string;
};
export type StoredProfile = ModelConnection & StoredFields & { models: StoredModel[] };
export type StoredCatalog = { version: 2; activeProfileId: string | null; profiles: StoredProfile[] };
type LegacyProfile = ModelProfile & StoredFields;

function validConnection(value: unknown): value is ModelConnection & StoredFields {
  if (!value || typeof value !== 'object') return false;
  const item = value as ModelConnection & StoredFields;
  return (
    typeof item.id === 'string' &&
    !!item.id &&
    typeof item.name === 'string' &&
    typeof item.baseUrl === 'string' &&
    (item.clientFamilyId === undefined || isClientFamilyId(item.clientFamilyId)) &&
    (item.vendorId === undefined || typeof item.vendorId === 'string') &&
    (item.presetRouting === undefined || item.presetRouting === true) &&
    (item.notes === undefined || typeof item.notes === 'string') &&
    (item.website === undefined || typeof item.website === 'string') &&
    (item.providerId === undefined || isProviderId(item.providerId)) &&
    (item.providerGroupId === undefined ||
      (isProviderGroupId(item.providerGroupId) &&
        (item.providerId === undefined || item.providerId === 'custom'))) &&
    (item.cipher === undefined
      ? !requiresProviderKey(item.providerId ?? 'custom')
      : typeof item.cipher === 'string') &&
    modelProtocols.includes(item.protocol)
  );
}

function validModel(value: unknown): value is StoredModel {
  if (!value || typeof value !== 'object') return false;
  const row = value as StoredModel;
  return (
    typeof row.id === 'string' &&
    !!row.id &&
    typeof row.model === 'string' &&
    !!row.model.trim() &&
    (row.thinkingOptions === undefined ||
      (Array.isArray(row.thinkingOptions) &&
        row.thinkingOptions.every((option) => thinkingOptionIds.includes(option)))) &&
    (row.defaultThinkingOption === undefined || thinkingOptionIds.includes(row.defaultThinkingOption)) &&
    (row.manualThinking === undefined || typeof row.manualThinking === 'boolean')
  );
}

function unique<T>(items: T[], key: (item: T) => string) {
  return new Set(items.map(key)).size === items.length;
}

// Both normal reads and explicit imports accept these formats; neither needs to rewrite on read.
export function parseStoredProfiles(text: string): StoredCatalog {
  const invalid = () => new Error('模型配置文件格式无效。');
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw invalid();
  }
  if (Array.isArray(input)) {
    if (
      !input.every(
        (item): item is LegacyProfile =>
          validConnection(item) &&
          typeof (item as LegacyProfile).model === 'string' &&
          !!(item as LegacyProfile).model.trim(),
      ) ||
      !unique(input, (item) => item.id)
    )
      throw invalid();
    return {
      version: 2,
      activeProfileId: input.length === 1 ? input[0].id : null,
      profiles: input.map(({ model, manualLimits, capabilities, ...connection }) => ({
        ...connection,
        models: [
          { id: legacyModelReference(connection.id).modelEntryId, model, manualLimits, capabilities },
        ],
      })),
    };
  }
  if (!input || typeof input !== 'object') throw invalid();
  const catalog = input as StoredCatalog;
  if (
    catalog.version !== 2 ||
    !Array.isArray(catalog.profiles) ||
    !catalog.profiles.every(
      (profile) =>
        validConnection(profile) &&
        Array.isArray(profile.models) &&
        profile.models.every(validModel) &&
        unique(profile.models, (row) => row.id) &&
        unique(profile.models, (row) => row.model.trim()),
    ) ||
    !unique(catalog.profiles, (profile) => profile.id) ||
    (catalog.activeProfileId !== null &&
      !catalog.profiles.some((profile) => profile.id === catalog.activeProfileId))
  )
    throw invalid();
  return catalog;
}
