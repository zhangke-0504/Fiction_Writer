import { DiagnosticFailure } from '../diagnostics/trace.js';
import { FeedbackError } from '../feedback.js';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelProfile, Protocol } from '../../shared/contracts.js';
import {
  isProviderId,
  officialMessagesRoute,
  requiresProviderKey,
} from '../../shared/model-providers.js';
import {
  canDiscover,
  discoverCapabilities,
  fallbackCapabilities,
  isOfficialDeepSeek,
  savedCapabilities,
} from './provider-capabilities.js';

type Settings = Omit<ModelProfile, 'id' | 'capabilities'> & { id?: string; cipher?: string };
type Stored = ModelProfile & { cipher?: string };
export function baseAddress(value: string) {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new FeedbackError('请输入有效的 API 请求地址', { id: 'profileAddressInvalid' });
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new FeedbackError('API 请求地址必须是无凭据、查询或片段的 HTTP(S) 基地址', {
      id: 'profileAddressBase',
    });
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/$/, '');
}
function view({ cipher: _, ...stored }: Stored): ModelProfile {
  const protocol = officialMessagesRoute(stored.baseUrl) ? 'messages' : stored.protocol;
  const providerId =
    stored.providerId ??
    (isOfficialDeepSeek({ baseUrl: stored.baseUrl, protocol }) ? 'deepseek' : 'custom');
  const profile = { ...stored, providerId, protocol };
  return { ...profile, capabilities: savedCapabilities(profile) };
}

function assertCredentialOrigin(savedBase: string, nextBase: string) {
  if (new URL(savedBase).origin !== new URL(nextBase).origin)
    throw new FeedbackError('请求地址已切换到不同来源，请重新填写 API Key', {
      id: 'profileOriginChanged',
    });
}

export class ProfileStore {
  private stored: Stored[] = [];
  private chain = Promise.resolve();
  private path: string;
  constructor(
    private folder: string,
    private decrypt: (cipher: string, requestId?: string) => Promise<string>,
    private discover = discoverCapabilities,
  ) {
    this.path = join(folder, 'profiles.json');
  }
  async init() {
    await mkdir(this.folder, { recursive: true });
    try {
      const items: unknown = JSON.parse(await readFile(this.path, 'utf8'));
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
        throw new Error();
      this.stored = items;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new FeedbackError('模型配置文件无法读取', { id: 'profileFileUnreadable' });
    }
  }
  list() {
    return this.stored.map(view);
  }
  async resolve(id: string, requestId?: string) {
    const record = this.stored.find((profile) => profile.id === id);
    if (!record)
      throw new DiagnosticFailure('profile_missing', '请先选择一个已保存的模型配置', {
        feedback: { id: 'profileSelectSaved' },
      });
    const key = record.cipher === undefined ? undefined : await this.decrypt(record.cipher, requestId);
    return { profile: view(record), key };
  }
  private prepare(input: Settings) {
    const prior = this.stored.find((profile) => profile.id === input.id),
      name = input.name?.trim(),
      model = input.model?.trim();
    if (!name || name.length > 100 || !model || model.length > 200)
      throw new FeedbackError('请填写有效的配置名称和模型 ID', { id: 'profileFieldsInvalid' });
    const protocol = input.protocol;
    if (!(['chat', 'responses', 'messages'] satisfies Protocol[]).includes(protocol))
      throw new FeedbackError('请选择 API 协议', { id: 'profileProtocolRequired' });
    if (input.id && !prior) throw new FeedbackError('模型配置已不存在', { id: 'profileMissing' });
    const providerId = input.providerId ?? (prior && view(prior).providerId) ?? 'custom';
    if (!isProviderId(providerId))
      throw new FeedbackError('请选择有效的供应商', { id: 'profileProviderInvalid' });
    const cipher = input.cipher || prior?.cipher || undefined;
    if (!cipher && requiresProviderKey(providerId))
      throw new FeedbackError('请输入 API Key', { id: 'profileKeyRequired' });
    const baseUrl = baseAddress(input.baseUrl);
    const profile: ModelProfile = {
      id: prior?.id ?? randomUUID(),
      name,
      model,
      baseUrl,
      protocol: officialMessagesRoute(baseUrl) ? 'messages' : protocol,
      providerId,
    };
    return { prior, profile, cipher };
  }
  async resolveDraft(input: Settings, requestId?: string) {
    const { prior, profile, cipher } = this.prepare(input);
    if (cipher && !input.cipher && prior) assertCredentialOrigin(prior.baseUrl, profile.baseUrl);
    const saved = prior && view(prior);
    if (
      saved &&
      saved.baseUrl === profile.baseUrl &&
      saved.protocol === profile.protocol &&
      saved.providerId === profile.providerId &&
      saved.model === profile.model
    )
      profile.capabilities = saved.capabilities;
    const key = cipher === undefined ? undefined : await this.decrypt(cipher, requestId);
    return { profile, key };
  }
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.chain.then(operation);
    this.chain = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  private async persist(records: Stored[]) {
    const temp = this.path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify(records, null, 2), { encoding: 'utf8', flag: 'wx' });
      await rename(temp, this.path);
    } finally {
      await unlink(temp).catch(() => undefined);
    }
    this.stored = records;
  }
  save(input: Settings, requestId?: string): Promise<ModelProfile> {
    return this.enqueue(async () => {
      const { prior, profile, cipher } = this.prepare(input);
      if (cipher && canDiscover(profile)) {
        if (!input.cipher && prior) assertCredentialOrigin(prior.baseUrl, profile.baseUrl);
        const key = await this.decrypt(cipher, requestId);
        profile.capabilities = await this.discover(profile, key);
      } else {
        profile.capabilities = fallbackCapabilities(profile);
      }
      await this.persist([
        ...this.stored.filter((row) => row.id !== profile.id),
        { ...profile, cipher },
      ]);
      return profile;
    });
  }
  remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      const records = this.stored.filter((profile) => profile.id !== id);
      if (records.length === this.stored.length)
        throw new FeedbackError('模型配置已不存在', { id: 'profileMissing' });
      try {
        await this.persist(records);
      } catch (cause) {
        throw new FeedbackError(
          '无法删除模型配置，请检查数据目录后重试。',
          { id: 'profileDeleteFailed' },
          { cause },
        );
      }
    });
  }
}
