import type { ModelConnection, Protocol } from './contracts.js';
import { localOllamaMessagesBase, officialMessagesRoute, parseProfileBase } from './model-providers.js';
import { modelVendors } from './model-vendors.js';

type AuthHeader = 'authorization' | 'x-api-key' | 'x-goog-api-key';
type Route = Pick<ModelConnection, 'baseUrl' | 'protocol' | 'presetRouting'>;

export const versionedModelBase = /\/v\d+(?:[a-z]+\d*)?$/;

// Only the extra rules that existing Writer connections did not already use. The marker is
// selected when creating or explicitly changing a route, not when classifying a saved connection.
export function presetModelRoute(baseUrl: string, protocol: Protocol) {
  const parsed = parseProfileBase(baseUrl);
  if (!('baseUrl' in parsed)) return;
  if (protocol === 'messages' && officialMessagesRoute(parsed.baseUrl)) return;
  const preset = modelVendors.find((entry) => {
    if (!('baseUrl' in entry) || entry.protocol !== protocol) return false;
    if (entry.protocol !== 'messages' && entry.id !== 'mistral') return false;
    return (
      entry.baseUrl === parsed.baseUrl ||
      (!versionedModelBase.test(entry.baseUrl) && entry.baseUrl + '/v1' === parsed.baseUrl)
    );
  });
  if (!preset || !('baseUrl' in preset)) return;
  return {
    baseUrl: versionedModelBase.test(parsed.baseUrl) ? parsed.baseUrl : parsed.baseUrl + '/v1',
    auth: 'authorization' as const,
    exactMessages: protocol === 'messages',
    ...(preset.id === 'tencent' && { modelsUrl: new URL('/plan/v3/models', parsed.baseUrl).href }),
  };
}

export function resolveModelRoute({ baseUrl, protocol, presetRouting }: Route): {
  baseUrl: string;
  auth: AuthHeader;
  exactMessages: boolean;
  modelsUrl?: string;
} {
  const preset = presetRouting && presetModelRoute(baseUrl, protocol);
  if (preset) return preset;
  if (protocol === 'messages') {
    const official = officialMessagesRoute(baseUrl);
    const local = localOllamaMessagesBase(baseUrl);
    return {
      baseUrl: official?.baseUrl ?? local ?? baseUrl,
      auth: official?.bearer || local ? 'authorization' : 'x-api-key',
      exactMessages: !!official || !!local,
    };
  }
  return {
    baseUrl,
    auth: protocol === 'genai' ? 'x-goog-api-key' : 'authorization',
    exactMessages: false,
  };
}
