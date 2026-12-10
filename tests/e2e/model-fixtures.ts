import type { Page } from '@playwright/test';
import { thinkingOptionIds } from '../../shared/contracts';
import type { ModelCatalog, ModelCatalogConnection } from '../../shared/contracts';
import { parseStoredProfiles } from '../../electron/agent/profile-records';

export const catalogRpc = <T>(page: Page, method: string, args?: unknown) =>
  page.evaluate(([m, a]) => window.fw.request<T>(m, a), [method, args] as const);

export function modelRef(connection: ModelCatalogConnection, index = 0) {
  return { profileId: connection.id, modelEntryId: connection.models[index].id };
}

function single({ models, ...connection }: ModelCatalogConnection) {
  const { model, manualLimits, capabilities } = models[0];
  return { ...connection, model, ...(manualLimits && { manualLimits }), capabilities };
}

/** Opt-in live suites copy only unambiguous singleton connections into isolated legacy fixtures. */
export function readSingleModelProfiles(text: string) {
  return parseStoredProfiles(text).profiles.flatMap(({ models, ...connection }) => {
    if (models.length !== 1) return [];
    const { model, capabilities, manualLimits } = models[0];
    return [{ ...connection, model, capabilities, manualLimits }];
  });
}

export async function saveModelFixture(
  page: Page,
  {
    model,
    manualLimits,
    manualThinking,
    ...profile
  }: { model: string; manualLimits?: unknown; manualThinking?: boolean; id?: string } & Record<
    string,
    unknown
  >,
  activate = true,
) {
  const saved = await catalogRpc<ModelCatalog>(page, 'profiles.save', {
    ...profile,
    models: [{ model, manualLimits, manualThinking, thinkingOptions: thinkingOptionIds }],
  });
  const connection = profile.id
    ? saved.profiles.find(({ id }) => id === profile.id)!
    : saved.profiles.at(-1)!;
  if (activate) await catalogRpc(page, 'profiles.activate', { id: connection.id });
  return connection;
}

/** Single-model fixtures for tests whose subject is unrelated to editing model catalogs. */
export async function modelFixtureRpc<T>(page: Page, method: string, args?: unknown): Promise<T> {
  if (method === 'profiles.save' && args && 'model' in (args as object)) {
    return single(await saveModelFixture(page, args as Parameters<typeof saveModelFixture>[1])) as T;
  }
  if (method === 'profiles.list' || method === 'profiles.delete') {
    const catalog = await catalogRpc<ModelCatalog>(page, method, args);
    return catalog.profiles.map(single) as T;
  }
  const input = args as { profileId?: string; id?: string; draft?: unknown } | undefined;
  if (
    (method === 'session.start' && input?.profileId) ||
    (method === 'profiles.check' && input?.id && !input.draft)
  ) {
    const catalog = await catalogRpc<ModelCatalog>(page, 'profiles.list');
    const connection = catalog.profiles.find(({ id }) => id === (input.profileId ?? input.id));
    if (connection) {
      if (method === 'session.start' && catalog.activeProfileId !== connection.id)
        await catalogRpc(page, 'profiles.activate', { id: connection.id });
      return catalogRpc<T>(page, method, { ...input, model: modelRef(connection) });
    }
  }
  return catalogRpc<T>(page, method, args);
}
