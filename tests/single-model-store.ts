import type { ModelCatalogConnection, ModelProfile } from '../shared/contracts.js';
import { ProfileStore } from '../electron/agent/profiles.js';

function single({ models, ...connection }: ModelCatalogConnection): ModelProfile {
  const { model, capabilities, manualLimits } = models[0];
  return { ...connection, model, capabilities, ...(manualLimits && { manualLimits }) };
}

/** Use a one-row catalog in the preexisting tests of routing and single-model limits. */
export class SingleModelStore {
  readonly store: ProfileStore;
  constructor(...args: ConstructorParameters<typeof ProfileStore>) {
    this.store = new ProfileStore(...args);
  }
  init() {
    return this.store.init();
  }
  list() {
    return this.store.snapshot().profiles.map(single);
  }
  remove(id: string) {
    return this.store.remove(id);
  }
  async resolve(id: string) {
    const row = this.store.snapshot().profiles.find((profile) => profile.id === id)?.models[0];
    const { key } = await this.store.resolve(
      { profileId: id, modelEntryId: row?.id ?? '' },
      undefined,
      false,
    );
    return { key, profile: this.list().find((profile) => profile.id === id)! };
  }
  resolveDraft(...args: Parameters<ProfileStore['resolveDraft']>) {
    return this.store.resolveDraft(...args);
  }
  async save({
    model,
    manualLimits,
    ...input
  }: Omit<ModelProfile, 'id' | 'manualLimits'> & {
    id?: string;
    cipher?: string;
    manualLimits?: unknown;
  }) {
    const existing = this.store.snapshot().profiles.find(({ id }) => input.id === id)?.models[0];
    const result = await this.store.save({
      ...input,
      models: [{ id: existing?.id, model, manualLimits }],
    });
    return single(
      input.id ? result.profiles.find(({ id }) => id === input.id)! : result.profiles.at(-1)!,
    );
  }
}
