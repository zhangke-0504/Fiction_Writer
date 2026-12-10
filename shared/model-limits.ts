import type {
  CapabilityIssue,
  ModelCapabilities,
  ModelDirectoryEntry,
  ModelLimitName,
  ModelProfile,
} from './contracts.js';
import { defaultModelLimits, zhipuChatBase, zhipuCodingChatBase } from './model-providers.js';
import { canonicalDeepSeekModel, isOfficialDeepSeek } from './thinking-capabilities.js';

const documentedZhipuChatModels = new Set([
  'glm-5.2',
  'glm-5.3',
  'glm-5.3-flash',
  'glm-5.3-flashx',
  'glm-5.3-flashx-legal',
]);
const documentedZhipuCodingChatModels = new Set(['glm-5.4', 'glm-5.3-flash']);
export function isOfficialZhipuChat(profile: ModelProfile): boolean {
  return (
    profile.providerId === 'zhipu' && profile.protocol === 'chat' && profile.baseUrl === zhipuChatBase
  );
}

export function documentedZhipuCapabilities(
  profile: ModelProfile,
  issue: CapabilityIssue = 'not_supported',
): ModelCapabilities | undefined {
  if (profile.providerId !== 'zhipu' || profile.protocol !== 'chat') return;
  if (
    (profile.baseUrl === zhipuChatBase && documentedZhipuChatModels.has(profile.model)) ||
    (profile.baseUrl === zhipuCodingChatBase && documentedZhipuCodingChatModels.has(profile.model))
  ) {
    // The published context is 1M. Use the conservative decimal value for planning.
    return { contextWindow: 1_000_000, maxOutputTokens: 131_072, source: 'provider-fallback', issue };
  }
}

export const genericCapabilities = {
  ...defaultModelLimits,
  source: 'generic-fallback',
} as const satisfies ModelCapabilities;

export function fallbackCapabilities(
  profile: ModelProfile,
  issue: CapabilityIssue = 'not_supported',
): ModelCapabilities {
  const documented = documentedZhipuCapabilities(profile, issue);
  if (documented) return documented;
  const known = deepSeekFallback(profile);
  return known ? { ...known, source: 'provider-fallback', issue } : { ...genericCapabilities, issue };
}

export function deepSeekFallback(profile: ModelProfile) {
  if (
    profile.providerId === 'deepseek' &&
    isOfficialDeepSeek(profile) &&
    ['deepseek-flash', 'deepseek-v4-pro'].includes(canonicalDeepSeekModel(profile))
  )
    return { contextWindow: 1_048_576, maxOutputTokens: 393_216 };
}

export function mergeDirectoryLimits(
  base: ModelCapabilities,
  entry?: ModelDirectoryEntry,
): ModelCapabilities {
  if (!entry || base.source === 'provider') return base;
  const fields = ['contextWindow', 'maxOutputTokens', 'maxInputTokens'] as const;
  function claim(name: ModelLimitName) {
    const value = entry?.limits[name];
    const source = entry?.limitSources[name];
    const priorSource = base.limitSources?.[name] ?? base.source;
    if (
      value === undefined ||
      !Number.isSafeInteger(value) ||
      value <= 0 ||
      !source ||
      (source === 'public-catalog' &&
        (priorSource === 'directory' || priorSource === 'provider-fallback'))
    )
      return;
    return { value, source };
  }
  const context = claim('contextWindow');
  const output = claim('maxOutputTokens');
  const input = claim('maxInputTokens');
  const contextWindow = context?.value ?? base.contextWindow;
  const validOutput = output && output.value <= contextWindow ? output : undefined;
  // If the output field falls back, the effective output still cannot exceed the window.
  const maxOutputTokens = Math.min(contextWindow, validOutput?.value ?? base.maxOutputTokens);
  const maxInputTokens =
    input || base.maxInputTokens !== undefined
      ? Math.min(contextWindow, input?.value ?? Infinity, base.maxInputTokens ?? Infinity)
      : undefined;
  if (!context && !validOutput && !input) return base;
  const limitSources = Object.fromEntries(
    fields.map((name) => [
      name,
      (name === 'contextWindow' ? context : name === 'maxOutputTokens' ? validOutput : input)?.source ??
        base.limitSources?.[name] ??
        base.source,
    ]),
  );
  return {
    ...base,
    contextWindow,
    maxOutputTokens,
    ...(maxInputTokens !== undefined && { maxInputTokens }),
    limitSources,
  };
}
