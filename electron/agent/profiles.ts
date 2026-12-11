import { DiagnosticFailure } from '../diagnostics/trace.js';
import { FeedbackError } from '../feedback.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  parseStoredProfiles,
  profileFileName,
  type StoredCatalog,
  type StoredModel,
  type StoredProfile,
} from './profile-records.js';
import {
  modelProtocols,
  type ModelCatalog,
  type ModelConnection,
  type ModelConnectionSettings,
  type ModelDirectoryEntry,
  type ModelDirectoryRequest,
  type ModelEntry,
  type ModelProfile,
  type ModelReference,
} from '../../shared/contracts.js';
import {
  isProviderGroupId,
  isProviderId,
  newProfileProviderId,
  parseProfileBase,
  profileProtocol,
  requestModelId,
  providerForRoute,
  requiresProviderKey,
} from '../../shared/model-providers.js';
import { isVendorId } from '../../shared/model-vendors.js';
import { presetModelRoute } from '../../shared/model-routes.js';
import { vendorForProfile } from './profile-vendor.js';
import { isModelReference } from '../../shared/model-reference.js';
import { fetchModelDirectory } from './model-directory.js';
import { mergeDirectoryLimits } from '../../shared/model-limits.js';
import {
  isThinkingOption,
  effortOnly,
  canDeclareThinking,
  harnessThinkingOptions,
  selectedHarnessThinking,
} from '../../shared/thinking-capabilities.js';
import {
  baseCapabilities,
  canDiscover,
  discoverCapabilities,
  discoverCatalogCapabilities,
  fallbackCapabilities,
  isOfficialDeepSeek,
  parseManualLimits,
  savedCapabilities,
} from './provider-capabilities.js';

type ConnectionInput = Omit<ModelConnectionSettings, 'models'> & { cipher?: string };
type ProbeInput = ConnectionInput & { model: string };
type SaveSettings = ConnectionInput & { models: unknown; draftId?: string };
type DirectoryInput = Omit<ModelDirectoryRequest, 'apiKey'> & { cipher?: string };

const manualLimitErrors = {
  format: ['无效请求', 'requestInvalid'],
  contextWindow: ['上下文窗口必须是正整数（token）', 'profileContextWindowInvalid'],
  maxOutputTokens: ['单次最大输出必须是正整数（token）', 'profileMaxOutputInvalid'],
  order: ['单次最大输出不能超过上下文窗口（含默认额度）', 'profileOutputExceedsContext'],
} as const;

export function baseAddress(value: string) {
  const parsed = parseProfileBase(value);
  if ('baseUrl' in parsed) return parsed.baseUrl;
  if (parsed.issue === 'invalid')
    throw new FeedbackError('请输入有效的 API 请求地址', { id: 'profileAddressInvalid' });
  throw new FeedbackError('API 请求地址必须是无凭据、查询或片段的 HTTP(S) 基地址', {
    id: 'profileAddressBase',
  });
}

function connectionView(stored: ModelConnection): ModelConnection {
  const { id, name, baseUrl, providerGroupId, vendorId, presetRouting } = stored;
  const protocol = profileProtocol(baseUrl, stored.protocol);
  const providerId =
    stored.providerId ?? (isOfficialDeepSeek({ baseUrl, protocol }) ? 'deepseek' : 'custom');
  return {
    id,
    name,
    baseUrl,
    protocol,
    providerId,
    vendorId,
    ...(presetRouting && { presetRouting }),
    ...(providerId === 'custom' && providerGroupId && { providerGroupId }),
  };
}

function modelProfile(connection: ModelConnection, row: StoredModel): ModelProfile {
  const profile: ModelProfile = {
    ...connection,
    model: row.model,
    capabilities: row.capabilities,
    manualThinking: row.manualThinking,
  };
  const limits = parseManualLimits(row.manualLimits, baseCapabilities(profile));
  if (limits && typeof limits !== 'string') profile.manualLimits = limits;
  return profile;
}

function modelView(connection: ModelConnection, row: StoredModel): ModelEntry {
  const profile = modelProfile(connection, row);
  const availableThinking = harnessThinkingOptions(profile);
  return {
    id: row.id,
    model: row.model,
    manualLimits: profile.manualLimits,
    thinkingOptions: row.thinkingOptions?.filter((id) => availableThinking.options.includes(id)),
    defaultThinkingOption: row.defaultThinkingOption,
    manualThinking: row.manualThinking,
    capabilities: savedCapabilities(profile),
    baseLimits: baseCapabilities(profile),
    availableThinking,
    thinking: selectedHarnessThinking(availableThinking, row.thinkingOptions, row.defaultThinkingOption),
  };
}

function assertCredentialOrigin(savedBase: string, nextBase: string) {
  if (new URL(savedBase).origin !== new URL(nextBase).origin)
    throw new FeedbackError('请求地址已切换到不同来源，请重新填写 API Key', {
      id: 'profileOriginChanged',
    });
}

function missingTarget(): never {
  throw new DiagnosticFailure('profile_missing', '所选模型不可用，请重新选择', {
    feedback: { id: 'profileModelUnavailable' },
  });
}

function requestModel(value: unknown): string {
  const model = typeof value === 'string' ? value.trim() : '';
  if (!model || model.length > 200)
    throw new FeedbackError('请填写有效的请求模型', { id: 'profileFieldsInvalid' });
  return model;
}

export class ProfileStore {
  private stored: StoredCatalog = { version: 2, activeProfileId: null, profiles: [] };
  private chain = Promise.resolve();
  private path: string;
  private directory = new Map<
    string,
    { scope: string; models: Map<string, ModelDirectoryEntry>; expires: number }
  >();
  constructor(
    private folder: string,
    private decrypt: (cipher: string, requestId?: string) => Promise<string>,
    private discover?: typeof discoverCapabilities,
    private directoryOptions: Parameters<typeof fetchModelDirectory>[2] = {},
  ) {
    this.path = join(folder, profileFileName);
  }
  async init() {
    await mkdir(this.folder, { recursive: true });
    try {
      const catalog = parseStoredProfiles(await readFile(this.path, 'utf8'));
      this.stored = {
        ...catalog,
        profiles: catalog.profiles.map((profile) => ({
          ...profile,
          vendorId: vendorForProfile(profile),
        })),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new FeedbackError('模型配置文件无法读取', { id: 'profileFileUnreadable' });
    }
  }
  snapshot(): ModelCatalog {
    return {
      activeProfileId: this.stored.activeProfileId,
      profiles: this.stored.profiles.map((stored) => {
        const connection = connectionView(stored);
        return { ...connection, models: stored.models.map((row) => modelView(connection, row)) };
      }),
    };
  }
  private recordFor(target: ModelReference, activeOnly: boolean) {
    if (!isModelReference(target) || (activeOnly && this.stored.activeProfileId !== target.profileId))
      missingTarget();
    const record = this.stored.profiles.find((profile) => profile.id === target.profileId);
    const row = record?.models.find((model) => model.id === target.modelEntryId);
    if (!record || !row) missingTarget();
    return { record, row };
  }
  async resolveFirstModel(profileId: string, requestId?: string) {
    const record = this.stored.profiles.find(({ id }) => id === profileId);
    if (!record) throw new FeedbackError('模型配置已不存在', { id: 'profileMissing' });
    const row = record.models[0];
    if (!row) throw new FeedbackError('请先添加模型', { id: 'profileCheckNeedsModel' });
    return this.resolve({ profileId, modelEntryId: row.id }, requestId, false);
  }
  async resolve(target: ModelReference, requestId?: string, activeOnly = true) {
    const { record, row } = this.recordFor(target, activeOnly);
    const profile = modelProfile(connectionView(record), row);
    const key = record.cipher === undefined ? undefined : await this.decrypt(record.cipher, requestId);
    if (activeOnly) this.assertCurrent(target, record);
    const thinking = selectedHarnessThinking(
      harnessThinkingOptions(profile),
      row.thinkingOptions,
      row.defaultThinkingOption,
    );
    return { profile, key, thinking, assertCurrent: () => this.assertCurrent(target, record) };
  }
  private assertCurrent(target: ModelReference, original: StoredProfile) {
    if (this.recordFor(target, true).record !== original) missingTarget();
  }
  private prepare(input: ConnectionInput) {
    const prior = this.stored.profiles.find((profile) => profile.id === input.id);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 100)
      throw new FeedbackError('请填写有效的配置名称', { id: 'profileFieldsInvalid' });
    if (!modelProtocols.includes(input.protocol))
      throw new FeedbackError('请选择 API 协议', { id: 'profileProtocolRequired' });
    if (input.id && !prior) throw new FeedbackError('模型配置已不存在', { id: 'profileMissing' });
    if (
      (input.providerId !== undefined && !isProviderId(input.providerId)) ||
      (input.vendorId !== undefined && !isVendorId(input.vendorId)) ||
      (input.providerGroupId !== undefined &&
        (!isProviderGroupId(input.providerGroupId) ||
          (input.providerId !== undefined && input.providerId !== 'custom')))
    )
      throw new FeedbackError('请选择有效的供应商', { id: 'profileProviderInvalid' });
    const normalized = baseAddress(typeof input.baseUrl === 'string' ? input.baseUrl : '');
    const baseUrl = prior?.baseUrl === input.baseUrl ? prior.baseUrl : normalized;
    const protocol = profileProtocol(baseUrl, input.protocol);
    const previous = prior && connectionView(prior);
    const sameRoute = previous?.baseUrl === baseUrl && previous.protocol === protocol;
    const presetRouting = sameRoute
      ? prior?.presetRouting
      : presetModelRoute(baseUrl, protocol)
        ? true
        : undefined;
    const providerGroupId = prior ? prior.providerGroupId : input.providerGroupId;
    const providerId =
      previous?.providerId ??
      input.providerId ??
      (input.providerGroupId
        ? newProfileProviderId(input.providerGroupId, baseUrl, protocol)
        : providerForRoute(baseUrl, protocol));
    const cipher = input.cipher || prior?.cipher || undefined;
    if (!cipher && requiresProviderKey(providerId))
      throw new FeedbackError('请输入 API Key', { id: 'profileKeyRequired' });
    const connection: ModelConnection = {
      id: prior?.id ?? randomUUID(),
      name,
      baseUrl,
      protocol,
      providerId,
      vendorId: prior?.vendorId ?? input.vendorId,
      presetRouting,
      providerGroupId: providerId === 'custom' ? providerGroupId : undefined,
    };
    return { prior, connection, cipher };
  }
  async resolveDraft(input: ProbeInput, requestId?: string) {
    const { prior, connection, cipher } = this.prepare(input);
    const model = requestModel(input.model);
    if (cipher && !input.cipher && prior) assertCredentialOrigin(prior.baseUrl, connection.baseUrl);
    const saved = prior && connectionView(prior);
    const row = prior?.models.find((row) => row.model === model);
    const profile: ModelProfile = { ...connection, model };
    if (
      row &&
      saved?.baseUrl === connection.baseUrl &&
      saved.protocol === connection.protocol &&
      saved.providerId === connection.providerId
    )
      profile.capabilities = row.capabilities;
    const key = cipher === undefined ? undefined : await this.decrypt(cipher, requestId);
    return { profile, key };
  }
  async discoverDraft(input: DirectoryInput, requestId?: string) {
    const { prior, connection, cipher } = this.prepare({ ...input, name: 'Directory' });
    if (cipher && !input.cipher && prior) assertCredentialOrigin(prior.baseUrl, connection.baseUrl);
    const key = cipher === undefined ? undefined : await this.decrypt(cipher, requestId);
    const result = await fetchModelDirectory(connection, key, this.directoryOptions);
    if (!result.models.length) return result;
    const token = randomUUID();
    this.directory.set(token, {
      scope: this.directoryScope(input, connection, key),
      models: new Map(result.models.map((entry) => [entry.model, entry])),
      expires: Date.now() + 30 * 60_000,
    });
    while (this.directory.size > 12) this.directory.delete(this.directory.keys().next().value!);
    return { ...result, token };
  }
  private directoryScope(
    input: { id?: string; draftId?: string },
    connection: ModelConnection,
    key?: string,
  ) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          input.id,
          input.draftId,
          connection.baseUrl,
          connection.protocol,
          connection.presetRouting,
          key,
        ]),
      )
      .digest('hex');
  }
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.chain.then(operation);
    this.chain = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  private async persist(catalog: StoredCatalog) {
    const temp = this.path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify(catalog, null, 2), { encoding: 'utf8', flag: 'wx' });
      await rename(temp, this.path);
    } finally {
      await unlink(temp).catch(() => undefined);
    }
    this.stored = catalog;
  }
  save(input: SaveSettings, requestId?: string): Promise<ModelCatalog> {
    return this.enqueue(async () => {
      const { prior, connection, cipher } = this.prepare(input);
      if (!Array.isArray(input.models))
        throw new FeedbackError('无效模型列表', { id: 'requestInvalid' });
      const names = new Set<string>();
      const drafts = input.models.map((raw: unknown) => {
        if (!raw || typeof raw !== 'object')
          throw new FeedbackError('无效模型列表', { id: 'requestInvalid' });
        const row = raw as {
          id?: unknown;
          model?: unknown;
          manualLimits?: unknown;
          thinkingOptions?: unknown;
          defaultThinkingOption?: unknown;
          manualThinking?: unknown;
          confirmManualThinking?: unknown;
        };
        const model = requestModel(row.model);
        const id = requestModel(requestModelId(model, connection.protocol));
        if (names.has(id))
          throw new FeedbackError('同一配置中不能重复添加请求模型', { id: 'profileDuplicateModel' });
        names.add(id);
        const existing = prior?.models.find(
          (candidate) =>
            candidate.id === row.id && requestModelId(candidate.model, connection.protocol) === id,
        );
        if (
          (row.thinkingOptions !== undefined &&
            (!Array.isArray(row.thinkingOptions) || !row.thinkingOptions.every(isThinkingOption))) ||
          (row.defaultThinkingOption !== undefined && !isThinkingOption(row.defaultThinkingOption)) ||
          (row.manualThinking !== undefined && typeof row.manualThinking !== 'boolean')
        )
          throw new FeedbackError('无效思考等级', { id: 'runOptionsInvalid' });
        return {
          ...row,
          model,
          existing,
          thinkingOptions: row.thinkingOptions as ModelEntry['thinkingOptions'],
          defaultThinkingOption: row.defaultThinkingOption as ModelEntry['defaultThinkingOption'],
          manualThinking: row.manualThinking as ModelEntry['manualThinking'],
        };
      });
      const targets = drafts.map(({ model }): ModelProfile => ({ ...connection, model }));
      const previous = prior && connectionView(prior);
      const sameRoute =
        previous?.baseUrl === connection.baseUrl && previous.protocol === connection.protocol;
      const ticket =
        typeof input.directoryToken === 'string' ? this.directory.get(input.directoryToken) : undefined;
      if (prior && !input.cipher && cipher) assertCredentialOrigin(prior.baseUrl, connection.baseUrl);
      const needsOfficial =
        targets.some(canDiscover) &&
        (!sameRoute || !!input.cipher || drafts.some((draft) => !draft.existing?.capabilities));
      const key =
        cipher && (needsOfficial || ticket) ? await this.decrypt(cipher, requestId) : undefined;
      const fresh =
        key !== undefined && needsOfficial ? await this.loadCapabilities(targets, key) : undefined;
      const discovered =
        ticket &&
        ticket.expires > Date.now() &&
        ticket.scope === this.directoryScope(input, connection, key)
          ? ticket.models
          : undefined;
      const models = drafts.map((draft, index): StoredModel => {
        const profile = targets[index];
        const kept = sameRoute && !input.cipher ? draft.existing?.capabilities : undefined;
        const capabilities =
          (canDiscover(profile) ? fresh?.[index] : undefined) ?? kept ?? fallbackCapabilities(profile);
        const requestId = requestModelId(profile.model, profile.protocol);
        const target = {
          ...profile,
          capabilities: mergeDirectoryLimits(capabilities, discovered?.get(requestId)),
        };
        const manualThinking =
          !!draft.manualThinking &&
          canDeclareThinking(target) &&
          (sameRoute || !draft.existing?.manualThinking || draft.confirmManualThinking === true);
        const available = harnessThinkingOptions({ ...target, manualThinking });
        const base = baseCapabilities(target);
        const manual = parseManualLimits(draft.manualLimits, base);
        if (typeof manual === 'string') {
          const [message, id] = manualLimitErrors[manual];
          throw new FeedbackError(message, {
            id: 'profileModelLimitInvalid',
            params: { row: index + 1, detail: { text: message, feedback: { id } } },
          });
        }
        const selected = draft.thinkingOptions ?? draft.existing?.thinkingOptions;
        const thinkingOptions =
          selected === undefined
            ? undefined
            : available.options.filter((id) => effortOnly(id) && selected.includes(id));
        const preferred = draft.defaultThinkingOption;
        return {
          id: draft.existing?.id ?? randomUUID(),
          model: draft.model,
          manualLimits: manual,
          capabilities: base,
          thinkingOptions,
          ...(preferred &&
            effortOnly(preferred) &&
            (thinkingOptions ?? available.options).includes(preferred) && {
              defaultThinkingOption: preferred,
            }),
          ...(manualThinking && { manualThinking }),
        };
      });
      const record: StoredProfile = { ...prior, ...connection, cipher, models };
      // An unchanged route keeps the raw legacy fields as well as their effective values.
      if (prior && sameRoute) {
        record.protocol = prior.protocol;
        record.providerId = prior.providerId;
        record.providerGroupId = prior.providerGroupId;
      }
      record.vendorId = vendorForProfile(record);
      const profiles = prior
        ? this.stored.profiles.map((item) => (item === prior ? record : item))
        : [...this.stored.profiles, record];
      await this.persist({ ...this.stored, profiles });
      return this.snapshot();
    });
  }
  private loadCapabilities(targets: ModelProfile[], key: string) {
    const discover = this.discover;
    return discover
      ? Promise.all(targets.map((target) => discover(target, key)))
      : discoverCatalogCapabilities(targets, key);
  }
  activate(id: string): Promise<ModelCatalog> {
    return this.enqueue(async () => {
      if (!this.stored.profiles.some((profile) => profile.id === id))
        throw new FeedbackError('模型配置已不存在', { id: 'profileMissing' });
      if (this.stored.activeProfileId !== id)
        await this.persist({ ...this.stored, activeProfileId: id });
      return this.snapshot();
    });
  }
  remove(id: string): Promise<ModelCatalog> {
    return this.enqueue(async () => {
      const profiles = this.stored.profiles.filter((profile) => profile.id !== id);
      if (profiles.length === this.stored.profiles.length)
        throw new FeedbackError('模型配置已不存在', { id: 'profileMissing' });
      const activeProfileId = this.stored.activeProfileId === id ? null : this.stored.activeProfileId;
      try {
        await this.persist({ version: 2, profiles, activeProfileId });
      } catch (cause) {
        throw new FeedbackError(
          '无法删除模型配置，请检查数据目录后重试。',
          { id: 'profileDeleteFailed' },
          { cause },
        );
      }
      return this.snapshot();
    });
  }
}
