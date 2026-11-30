import type { ModelProfile } from '../../shared/contracts.js';
import { isProviderId, requiresProviderKey } from '../../shared/model-providers.js';

export const profileFileName = 'profiles.json';
export type StoredProfile = ModelProfile & { cipher?: string };

// Keep the same format for normal reads and for an explicit, byte-preserving import.
export function parseStoredProfiles(text: string): StoredProfile[] {
  const invalid = () => new Error('模型配置文件格式无效。');
  let items: unknown;
  try {
    items = JSON.parse(text);
  } catch {
    // JSON.parse errors may include portions of the input file.
    throw invalid();
  }
  if (
    !Array.isArray(items) ||
    items.some(
      (item) =>
        !item ||
        typeof item.id !== 'string' ||
        typeof item.name !== 'string' ||
        typeof item.model !== 'string' ||
        typeof item.baseUrl !== 'string' ||
        (item.providerId !== undefined && !isProviderId(item.providerId)) ||
        (item.cipher === undefined
          ? requiresProviderKey(item.providerId ?? 'custom')
          : typeof item.cipher !== 'string') ||
        !['chat', 'responses', 'messages'].includes(item.protocol),
    )
  )
    throw invalid();
  return items;
}
