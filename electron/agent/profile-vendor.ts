import { isVendorId, modelVendors, type VendorId } from '../../shared/model-vendors.js';
import {
  parseProfileBase,
  profileProtocol,
  providerForRoute,
  requestModelId,
} from '../../shared/model-providers.js';
import { versionedModelBase } from '../../shared/model-routes.js';
import type { StoredProfile } from './profile-records.js';

// A previously selected vendor wins. Older records carry connection and compatibility identities,
// not vendor names. Only infer from an unambiguous combination, never from a profile name.
export function vendorForProfile(profile: StoredProfile): VendorId {
  if (isVendorId(profile.vendorId)) return profile.vendorId;
  const parsed = parseProfileBase(profile.baseUrl);
  const base = 'baseUrl' in parsed ? parsed.baseUrl : '';
  const protocol = profileProtocol(base, profile.protocol);
  const routeProvider = providerForRoute(base, protocol);
  const candidates = new Set<VendorId>();
  const owners = ['deepseek', 'zhipu', 'kimi', 'volcengine', 'openai', 'gemini'] as const;
  const identify = (value: string | undefined) => owners.find((id) => id === value);
  for (const identity of [profile.providerId, profile.providerGroupId, routeProvider]) {
    const known = identify(identity);
    if (known) candidates.add(known);
  }
  for (const preset of modelVendors) {
    if (!('baseUrl' in preset) || preset.protocol !== protocol) continue;
    if (
      base === preset.baseUrl ||
      (!versionedModelBase.test(preset.baseUrl) && base === preset.baseUrl + '/v1')
    )
      candidates.add(preset.id);
  }
  if (routeProvider === 'qwen') {
    // These are exact routes already recognized by the adapter. The token-plan endpoint is
    // shared by both CC Switch vendors, so it is not evidence for either one on its own.
    switch (new URL(base).hostname) {
      case 'maas.qianwenaiapi.com':
      case 'dashscope.aliyuncs.com':
      case 'coding.dashscope.aliyuncs.com':
        candidates.add('qianwen');
        break;
      case 'ap-southeast-1.maas.qwencloudapi.com':
      case 'dashscope-intl.aliyuncs.com':
      case 'coding-intl.dashscope.aliyuncs.com':
        candidates.add('qwencloud');
        break;
    }
  }
  if (protocol === 'genai' && base === 'https://generativelanguage.googleapis.com/v1beta')
    candidates.add('gemini');
  if (
    protocol === 'responses' &&
    (profile.providerGroupId === 'codex' ||
      (profile.clientFamilyId === 'codex' &&
        profile.models.some(({ model }) => /^(gpt-6\.[12]-sol)$/.test(model.trim()))))
  )
    candidates.add('openai');
  if (
    protocol === 'genai' &&
    (profile.providerGroupId === 'antigravity' ||
      (profile.clientFamilyId === 'antigravity' &&
        profile.models.some(({ model }) => requestModelId(model, protocol) === 'gemini-4-neon')))
  )
    candidates.add('gemini');
  return candidates.size === 1 ? [...candidates][0] : 'custom';
}
