import {
  thinkingOptionIds,
  type ModelProfile,
  type ThinkingCapabilities,
  type ThinkingOptionId,
} from './contracts.js';
import {
  isArkApiBase,
  isOfficialDeepSeek,
  localOllamaMessagesBase,
  moonshotOrigins,
  officialMessagesRoute,
  providerForRoute,
  requestModelId,
  profileProviderGroup,
  qwenOrigins,
  zhipuStandardChatBases,
  zhipuCodingChatBases,
} from './model-providers.js';

export { isOfficialDeepSeek };
type Choice = Exclude<ThinkingOptionId, 'default'>;
type Wire = (option: Choice) => Record<string, unknown>;
type ThinkingPolicy = ThinkingCapabilities & { wire: Wire };
type Mode = ThinkingCapabilities['mode'];

export const legacyThinkingOptions = ['low', 'medium', 'high'] as const;
export const modelDefaultThinking: ThinkingCapabilities = {
  options: ['default'],
  defaultOption: 'default',
  mode: 'default',
  source: 'generic-fallback',
};

export function isThinkingOption(value: unknown): value is ThinkingOptionId {
  return thinkingOptionIds.some((id) => id === value);
}

// The Messages endpoint also documents automatic Claude-name translation.
export function canonicalDeepSeekModel(profile: Pick<ModelProfile, 'model' | 'protocol'>): string {
  if (['deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(profile.model))
    return 'deepseek-flash';
  if (profile.protocol === 'messages' && profile.model.startsWith('claude'))
    return profile.model.startsWith('claude-opus') ? 'deepseek-v4-pro' : 'deepseek-flash';
  return profile.model;
}

function knownDeepSeek(profile: ModelProfile) {
  return ['deepseek-flash', 'deepseek-v4-pro'].includes(canonicalDeepSeekModel(profile));
}

const deepSeekLevels = ['low', 'high', 'max'] as const;
type DeepSeekLevel = (typeof deepSeekLevels)[number];

function canonicalDeepSeekLevel(value: unknown): DeepSeekLevel | undefined {
  switch (value) {
    case 'minimal':
    case 'low':
      return 'low';
    case 'medium':
    case 'xhigh':
    case 'high':
      return 'high';
    case 'ultra':
    case 'max':
      return 'max';
  }
}

// DeepSeek documents these aliases as the same actual effort across its APIs.
// Do not retain free-form values from an endpoint in the profile or on the wire.
export function deepSeekThinkingDeclaration(
  profile: ModelProfile,
  supported: unknown,
  fallback: unknown,
): ThinkingCapabilities | undefined {
  if (profile.providerId !== 'deepseek' || !isOfficialDeepSeek(profile) || !Array.isArray(supported))
    return;
  const levels = deepSeekLevels.filter((option) =>
    supported.some((value) => canonicalDeepSeekLevel(value) === option),
  );
  if (!levels.length) return;
  const declared = canonicalDeepSeekLevel(fallback);
  const defaultOption = declared && levels.includes(declared) ? declared : 'default';
  return {
    options: [
      ...(defaultOption === 'default' ? (['default'] as const) : []),
      ...(knownDeepSeek(profile) ? (['off'] as const) : []),
      ...levels,
    ],
    defaultOption,
    mode: 'effort',
    source: 'provider',
  };
}

export function savedThinkingDeclaration(profile: ModelProfile): ThinkingCapabilities | undefined {
  const value = profile.capabilities?.thinking;
  if (value?.source === 'provider')
    return deepSeekThinkingDeclaration(profile, value.options, value.defaultOption);
}

const policy = (
  choices: readonly Choice[],
  defaultOption: ThinkingOptionId,
  wire: Wire,
  mode: Mode = 'effort',
): ThinkingPolicy => ({
  options: defaultOption === 'default' ? ['default', ...choices] : [...choices],
  defaultOption,
  mode,
  source: 'provider-fallback',
  wire,
});

function allowModelDefault(match: ThinkingPolicy | undefined): ThinkingPolicy | undefined {
  return match && !match.options.includes('default')
    ? { ...match, options: ['default', ...match.options] }
    : match;
}

const level = (choice: Choice) => (choice === 'off' ? 'none' : choice);
const switchThinking = (choice: Choice) => ({
  thinking: { type: choice === 'off' ? 'disabled' : 'enabled' },
});
const chatEffort: Wire = (choice) => ({ reasoning_effort: level(choice) });
const responsesEffort: Wire = (choice) => ({ reasoning: { effort: level(choice) } });
const messagesEffort: Wire = (choice) => ({ output_config: { effort: choice } });
// GenAI adds these fields within generationConfig rather than at the root.
const genaiEffort: Wire = (choice) => ({ thinkingConfig: { thinkingLevel: choice.toUpperCase() } });
const chatWithSwitch: Wire = (choice) => ({
  ...switchThinking(choice),
  ...(choice !== 'off' && choice !== 'on' ? chatEffort(choice) : {}),
});
const messagesWithSwitch: Wire = (choice) => ({
  ...switchThinking(choice),
  ...(choice !== 'off' ? messagesEffort(choice) : {}),
});
function openAiPolicy(model: string, protocol: ModelProfile['protocol']): ThinkingPolicy | undefined {
  const responses = protocol === 'responses';
  const wire = responses ? responsesEffort : chatEffort;
  // Official model pages distinguish reasoning settings by model, not just API enum.
  const id = model.replace(/-\d{4}-\d{2}-\d{2}$/u, '');
  const standard = ['low', 'medium', 'high'] as const;
  const extended = [...standard, 'xhigh'] as const;
  if (responses && /^(?:gpt-6(?:-astra|\.1-sol|\.2-(?:astra|sol)))$/u.test(id))
    return policy([...extended, 'max'], 'medium', wire, 'mandatory');
  if (responses && /^(?:gpt-6-luna|gpt-6\.1-terra)$/u.test(id))
    return policy(['off', ...extended, 'max'], 'medium', wire);
  if (/^gpt-5\.6(?:-(?:sol|terra|luna))?$/u.test(id))
    return policy(responses ? ['off', ...extended, 'max'] : ['off', ...extended], 'medium', wire);
  if (id === 'gpt-5.5') return policy(['off', ...extended], 'medium', wire);
  if (['gpt-5.2', 'gpt-5.4'].includes(id)) return policy(['off', ...extended], 'off', wire);
  if (id === 'gpt-5.4-pro' && responses)
    return policy(['medium', 'high', 'xhigh'], 'medium', wire, 'mandatory');
  if (id === 'gpt-5.1') return policy(['off', ...standard], 'off', wire);
  if (['gpt-5', 'gpt-5-mini', 'gpt-5-nano'].includes(id))
    return policy(['minimal', ...standard], 'default', wire, 'mandatory');
  if (['o1', 'o3', 'o3-mini', 'o4-mini'].includes(id))
    return policy(standard, 'medium', wire, 'mandatory');
}

function claudePolicy(model: string) {
  const id = model.replace(/-\d{8}$/u, '');
  const wire: Wire = (choice) =>
    choice === 'off'
      ? switchThinking(choice)
      : { thinking: { type: 'adaptive' }, ...messagesEffort(choice) };
  if (['claude-opus-4-7', 'claude-opus-4-8'].includes(id))
    return policy(['off', 'low', 'medium', 'high', 'xhigh', 'max'], 'default', wire);
  if (['claude-opus-4-6', 'claude-sonnet-4-6'].includes(id))
    return policy(['off', 'low', 'medium', 'high', 'max'], 'default', wire);
}

function zhipuPolicy(model: string, base: string) {
  const standard = zhipuStandardChatBases.includes(base);
  const coding = zhipuCodingChatBases.includes(base);
  if (!standard && !coding) return;
  // The standard endpoint is not the Writer route for GLM-5.4.
  if ((coding && model === 'glm-5.4') || ['glm-5.3', 'glm-5.3-flash', 'glm-5.3-flashx'].includes(model))
    return policy(['low', 'high', 'max'], 'max', chatWithSwitch, 'mandatory');
  if (model === 'glm-5.2') return policy(['off', 'high', 'max'], 'max', chatWithSwitch);
  if (
    standard &&
    ['glm-5.1', 'glm-5', 'glm-5-turbo', 'glm-5v-turbo', 'glm-4.6', 'glm-4.6v', 'glm-4.5'].includes(model)
  )
    return policy(['off', 'on'], 'on', switchThinking, 'toggle');
}

const arkHigh = new Set([
  'doubao-seed-evolving',
  'doubao-seed-2-1-pro-260915',
  'doubao-seed-2-1-lite-260915',
  'doubao-seed-2-1-pro-260628',
  'doubao-seed-2-1-turbo-260628',
]);
const arkMedium = new Set([
  'doubao-seed-2-0-lite-260428',
  'doubao-seed-2-0-mini-260428',
  'doubao-seed-2-0-pro-260215',
  'doubao-seed-character-260628',
]);

function arkPolicy(model: string, wire: Wire) {
  if (arkHigh.has(model) || arkMedium.has(model))
    return policy(['off', 'low', 'medium', 'high'], arkHigh.has(model) ? 'high' : 'medium', (choice) =>
      wire(choice === 'off' ? 'minimal' : choice),
    );
  if (['glm-5-4-261123', 'glm-5-3-flash-260828', 'kimi-k3-1-pro-261024'].includes(model))
    return policy(deepSeekLevels, 'max', wire, 'mandatory');
  if (model === 'glm-5-2-260617') return policy(['off', 'high', 'max'], 'max', wire);
  if (
    [
      'deepseek-v4-1-flash-261017',
      'deepseek-v4-1-flash-260910',
      'deepseek-v4-1-flash-economy-261017',
    ].includes(model)
  )
    return policy(['off', ...deepSeekLevels], 'high', wire);
}

function geminiPolicy(model: string) {
  if (/^gemini-2\.5-flash(?:-lite)?(?:-preview-\d{2}-\d{2})?$/u.test(model))
    return policy(['off', 'low', 'medium', 'high'], 'default', chatEffort);
  if (model === 'gemini-2.5-pro')
    return policy(['low', 'medium', 'high'], 'default', chatEffort, 'mandatory');
  if (
    ['gemini-3-pro-preview', 'gemini-3.1-pro-preview', 'gemini-3.1-pro-preview-customtools'].includes(
      model,
    )
  )
    return policy(['low', 'high'], 'default', chatEffort, 'mandatory');
  if (
    ['gemini-3-flash-preview', 'gemini-3.1-flash-lite', 'gemini-3.1-flash-lite-preview'].includes(model)
  )
    return policy(['minimal', 'low', 'medium', 'high'], 'default', chatEffort, 'mandatory');
  if (['gemini-4-neon', 'gemini-4-hydrogen'].includes(model))
    return policy(['low', 'medium', 'high', 'xhigh'], 'default', chatEffort, 'mandatory');
}

function thinkingPolicy(profile: ModelProfile): ThinkingPolicy | undefined {
  const { protocol, model } = profile;
  const group = profileProviderGroup(profile);
  if (protocol === 'genai') {
    if (group === 'antigravity' && requestModelId(model, protocol) === 'gemini-4-neon')
      return allowModelDefault(
        policy(['low', 'medium', 'high', 'xhigh'], 'high', genaiEffort, 'mandatory'),
      );
    return;
  }
  const base = profile.baseUrl.replace(/\/+$/u, '');
  switch (group) {
    case 'codex':
      if (protocol === 'responses') return allowModelDefault(openAiPolicy(model, protocol));
      return;
    case 'deepseek': {
      if (!isOfficialDeepSeek(profile)) return;
      const wire =
        protocol === 'messages'
          ? messagesWithSwitch
          : protocol === 'chat'
            ? chatWithSwitch
            : responsesEffort;
      const declared = savedThinkingDeclaration(profile);
      if (declared) return { ...declared, wire };
      if (knownDeepSeek(profile)) return policy(['off', ...deepSeekLevels], 'high', wire);
      return;
    }
    case 'openai':
      if (protocol !== 'messages' && base === 'https://api.openai.com/v1')
        return openAiPolicy(model, protocol);
      return;
    case 'claude':
      if (
        protocol === 'messages' &&
        officialMessagesRoute(base)?.baseUrl === 'https://api.anthropic.com/v1'
      )
        return claudePolicy(model);
      return;
    case 'zhipu':
      if (protocol === 'chat') return zhipuPolicy(model, base);
      return;
    case 'kimi':
      if (!['kimi-k3', 'kimi-k3.1-pro'].includes(model)) return;
      if (protocol === 'messages') {
        if (
          moonshotOrigins.some(
            (origin) => officialMessagesRoute(base)?.baseUrl === `${origin}/anthropic/v1`,
          )
        )
          return policy(deepSeekLevels, 'max', messagesEffort, 'mandatory');
      } else if (moonshotOrigins.some((origin) => base === `${origin}/v1`)) {
        return policy(
          deepSeekLevels,
          'max',
          protocol === 'chat' ? chatEffort : responsesEffort,
          'mandatory',
        );
      }
      return;
    case 'qwen':
      if (protocol === 'chat' && qwenOrigins.some((origin) => base === `${origin}/compatible-mode/v1`)) {
        if (model === 'qwen3.8-2.4t-a95b' || model === 'qwen3.7-max-preview')
          return policy([], 'default', () => ({}), 'mandatory');
        if (
          /^(?:qwen4-(?:max|35b-a3b)|qwen3\.8-(?:max(?:-0902)?|flash|27b)|qwen3\.[56]-(?:plus|flash)(?:-\d{4}-\d{2}-\d{2})?|qwen3\.7-(?:max(?:-2026-0[56]-(?:20|08))?|plus|flash))$/u.test(
            model,
          )
        )
          return policy(
            ['off', 'on'],
            'on',
            (option) => ({ enable_thinking: option === 'on' }),
            'toggle',
          );
      }
      return;
    case 'volcengine':
      if (protocol !== 'messages' && isArkApiBase(base))
        return arkPolicy(model, protocol === 'chat' ? chatEffort : responsesEffort);
      return;
    case 'gemini':
      if (protocol === 'chat' && base === 'https://generativelanguage.googleapis.com/v1beta/openai')
        return geminiPolicy(model);
      return;
    case 'ollama':
      if (
        protocol !== 'messages' &&
        localOllamaMessagesBase(base) === base &&
        /^gpt-oss(?::(?:latest|20b|120b))?$/u.test(model)
      )
        return policy(
          ['low', 'medium', 'high'],
          'medium',
          protocol === 'chat' ? chatEffort : responsesEffort,
          'mandatory',
        );
      return;
  }
}

export function usesLegacyThinking(profile: ModelProfile): boolean {
  return profileProviderGroup(profile) === undefined;
}

export function resolveThinkingCapabilities(profile: ModelProfile): ThinkingCapabilities {
  if (usesLegacyThinking(profile) && profile.protocol !== 'genai')
    return {
      options: [...legacyThinkingOptions],
      defaultOption: 'high',
      mode: 'effort',
      source: 'generic-fallback',
    };
  const match = thinkingPolicy(profile);
  if (!match) return modelDefaultThinking;
  const { options, defaultOption, mode, source } = match;
  return { options, defaultOption, mode, source };
}

export function mapThinking(profile: ModelProfile, choice?: ThinkingOptionId) {
  const match = thinkingPolicy(profile);
  const capability = match ?? modelDefaultThinking;
  const option = choice === undefined ? capability.defaultOption : choice;
  if (!capability.options.includes(option)) return;
  return {
    option,
    fields: option !== 'default' && match ? match.wire(option) : {},
    source: capability.source,
  };
}

export function selectedThinkingCapabilities(
  available: ThinkingCapabilities,
  selected?: readonly ThinkingOptionId[],
): ThinkingCapabilities {
  const options =
    selected === undefined ? available.options : available.options.filter((id) => selected.includes(id));
  if (!options.length) return modelDefaultThinking;
  return {
    ...available,
    options,
    defaultOption: options.includes(available.defaultOption) ? available.defaultOption : options[0],
  };
}

export function effortOnly(option: ThinkingOptionId): option is Exclude<Choice, 'off' | 'on'> {
  return option !== 'off' && option !== 'on' && option !== 'default';
}

export const manualThinkingFields = {
  responses: 'reasoning.effort',
  chat: 'reasoning_effort',
  messages: 'thinking.type=adaptive + output_config.effort',
  genai: 'generationConfig.thinkingConfig.thinkingLevel',
} as const;

function manualPolicy(protocol: ModelProfile['protocol']): ThinkingPolicy {
  const basic = ['low', 'medium', 'high'] as const;
  const adaptive: Wire = (choice) => ({ thinking: { type: 'adaptive' }, ...messagesEffort(choice) });
  const result =
    protocol === 'genai'
      ? policy(['minimal', ...basic, 'xhigh'], 'high', genaiEffort)
      : protocol === 'messages'
        ? policy([...basic, 'xhigh', 'max'], 'medium', adaptive)
        : policy(
            ['minimal', ...basic, 'xhigh', 'max'],
            'medium',
            protocol === 'responses' ? responsesEffort : chatEffort,
          );
  return { ...result, source: 'manual' };
}

function confirmedHarnessPolicy(profile: ModelProfile): ThinkingPolicy | undefined {
  const policy = thinkingPolicy(profile);
  if (policy || profile.providerId !== 'custom') return policy;
  const official = providerForRoute(profile.baseUrl, profile.protocol);
  if (official !== 'custom')
    return thinkingPolicy({ ...profile, providerId: official, providerGroupId: undefined });
}

function harnessPolicy(profile: ModelProfile): ThinkingPolicy | undefined {
  return (
    confirmedHarnessPolicy(profile) ??
    (profile.manualThinking ? manualPolicy(profile.protocol) : undefined)
  );
}

/** The original narrow adapter allowance for ungrouped legacy connections. */
export function legacyEffortCompatible(profile: ModelProfile): boolean {
  const model = profile.model.toLowerCase();
  return (
    (profile.protocol === 'messages' && /^claude-(opus-4-[678]|sonnet-4-6)(?:-|$)/.test(model)) ||
    ((profile.protocol === 'chat' || profile.protocol === 'responses') &&
      /^(gpt-5(?:$|[.\-])|o[134](?:$|-))/.test(model) &&
      !/chat-latest|pro|nano/.test(model))
  );
}

export function canDeclareThinking(profile: ModelProfile): boolean {
  return (
    !confirmedHarnessPolicy(profile) && !(usesLegacyThinking(profile) && legacyEffortCompatible(profile))
  );
}

export function harnessThinkingOptions(profile: ModelProfile): ThinkingCapabilities {
  const match = harnessPolicy(profile);
  if (!match)
    return usesLegacyThinking(profile) && legacyEffortCompatible(profile)
      ? resolveThinkingCapabilities(profile)
      : modelDefaultThinking;
  const options = match.options.filter(effortOnly);
  if (!options.length) return { ...modelDefaultThinking, mode: match.mode, source: match.source };
  return {
    options,
    defaultOption: options.find((id) => id === match.defaultOption) ?? options[0],
    mode: match.mode,
    source: match.source,
  };
}

export function selectedHarnessThinking(
  available: ThinkingCapabilities,
  selected?: readonly ThinkingOptionId[],
  preferred?: ThinkingOptionId,
): ThinkingCapabilities {
  const choices = selectedThinkingCapabilities(available, selected);
  return preferred && effortOnly(preferred) && choices.options.includes(preferred)
    ? { ...choices, defaultOption: preferred }
    : choices;
}

export function mapHarnessThinking(profile: ModelProfile, selection: ThinkingOptionId) {
  if (selection === 'off' || selection === 'on') return;
  const match = harnessPolicy(profile);
  if (!match) {
    return selection === 'default'
      ? { option: selection, fields: {}, source: 'generic-fallback' as const }
      : undefined;
  }
  const option =
    selection === 'default'
      ? (match.options.find((id) => id === match.defaultOption && effortOnly(id)) ??
        match.options.find(effortOnly) ??
        match.options.find((id) => id === 'on') ??
        'default')
      : selection;
  if (option !== 'default' && !match.options.includes(option)) return;
  return { option, fields: option === 'default' ? {} : match.wire(option), source: match.source };
}
