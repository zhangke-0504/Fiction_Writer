import type { ModelConnection, Protocol } from './contracts.js';
import { isOfficialDeepSeek, profileProtocol, type ProviderGroupId } from './model-providers.js';

// CC Switch appSpecs.ts default order; these are navigation categories, not protocol adapters.
export const modelClients = [
  { id: 'claude-code', label: 'Claude Code', logo: 'claude', badge: 'terminal', protocol: 'messages' },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    logo: 'claude',
    badge: 'desktop',
    protocol: 'messages',
  },
  { id: 'codex', label: 'Codex', logo: 'openai', protocol: 'responses' },
  { id: 'gemini-cli', label: 'Gemini CLI', logo: 'gemini', protocol: 'genai' },
  { id: 'grokbuild', label: 'Grok Build', logo: 'grok', protocol: 'responses' },
  { id: 'opencode', label: 'OpenCode', logo: 'opencode', protocol: 'chat' },
  { id: 'openclaw', label: 'OpenClaw', logo: 'openclaw', protocol: 'chat' },
  { id: 'hermes', label: 'Hermes', logo: 'hermes', protocol: 'chat' },
  { id: 'pi', label: 'Pi', logo: 'pi', protocol: 'chat' },
  { id: 'mcode', label: 'MiniMax Code', logo: 'minimax', protocol: 'messages' },
  { id: 'kimi', label: 'Kimi Code', logo: 'kimi', protocol: 'chat' },
  { id: 'dsh', label: 'DeepSeek Harness', logo: 'deepseek', protocol: 'chat' },
  { id: 'antigravity', label: 'Antigravity', logo: 'antigravity', protocol: 'genai' },
  { id: 'omp', label: 'Oh My Pi', logo: 'omp', protocol: 'chat' },
  { id: 'copilot', label: 'Copilot CLI', logo: 'githubcopilot', protocol: 'chat' },
  { id: 'workbuddy', label: 'WorkBuddy', logo: 'workbuddy', protocol: 'chat' },
  { id: 'codebuddy', label: 'CodeBuddy', logo: 'codebuddy', protocol: 'chat' },
  { id: 'zcode', label: 'ZCode', logo: 'zcode', protocol: 'chat' },
  { id: 'qoder', label: 'Qoder CLI', logo: 'qoder', protocol: 'chat' },
] as const satisfies readonly {
  id: string;
  label: string;
  logo: string;
  badge?: 'desktop' | 'terminal';
  protocol: Protocol;
}[];

export type ClientFamilyId = (typeof modelClients)[number]['id'];

export function isClientFamilyId(value: unknown): value is ClientFamilyId {
  return modelClients.some(({ id }) => id === value);
}

export function clientFamily(connection: ModelConnection): ClientFamilyId | undefined {
  if (connection.clientFamilyId) return connection.clientFamilyId;
  const { providerId, providerGroupId, baseUrl } = connection;
  const protocol = profileProtocol(baseUrl, connection.protocol);
  if (providerGroupId === 'codex' || providerGroupId === 'antigravity') return providerGroupId;
  if (
    providerId === 'claude' ||
    providerGroupId === 'claude' ||
    (protocol === 'messages' &&
      (providerId === 'deepseek' ||
        providerGroupId === 'deepseek' ||
        isOfficialDeepSeek({ baseUrl, protocol })))
  )
    return 'claude-code';
}

/** Preserve the initial explicit compatibility selection independently of later reclassification. */
export function clientCompatibility(
  client: ClientFamilyId | undefined,
  protocol: Protocol,
): ProviderGroupId | undefined {
  if (client === 'codex' && protocol === 'responses') return 'codex';
  if (client === 'antigravity' && protocol === 'genai') return 'antigravity';
}
