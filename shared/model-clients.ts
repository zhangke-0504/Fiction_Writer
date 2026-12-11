// Historical client IDs are accepted in stored profiles, not used as settings categories.
const legacyClients = [
  'claude-code',
  'claude-desktop',
  'codex',
  'gemini-cli',
  'grokbuild',
  'opencode',
  'openclaw',
  'hermes',
  'pi',
  'mcode',
  'kimi',
  'dsh',
  'antigravity',
  'omp',
  'copilot',
  'workbuddy',
  'codebuddy',
  'zcode',
  'qoder',
] as const;

export type ClientFamilyId = (typeof legacyClients)[number];

export function isClientFamilyId(value: unknown): value is ClientFamilyId {
  return legacyClients.some((id) => id === value);
}
