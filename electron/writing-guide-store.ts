import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { GuideApi, GuideDocument, GuideLibrary, GuideSettings } from '../shared/guide-rpc.js';
import { guideIds, isGuideId, proseGuideIds, type GuideId } from '../shared/writing-guides.js';

export type GuideItem =
  | { id: GuideId; source: 'custom' | 'default'; text: string }
  | { id: GuideId; skip: 'global_disabled' | 'disabled' | 'unavailable' };
export type GuideSnapshot = { preface: string; items: GuideItem[] };
export interface GuideReader {
  readGuides(ids: readonly GuideId[]): Promise<GuideSnapshot>;
}

const prose = new Set<GuideId>(proseGuideIds);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const unavailable = () => new Error('无法访问写作指南');

function defaults(enabled = true): GuideSettings {
  const selected = Object.fromEntries(guideIds.map((id) => [id, true])) as Record<GuideId, boolean>;
  return { enabled, selected };
}

async function optionalText(path: string) {
  try {
    return utf8.decode(await fs.readFile(path));
  } catch (error) {
    if (!missing(error)) throw error;
    return undefined;
  }
}

async function replaceText(path: string, text: string) {
  await fs.mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, text, { flag: 'wx' });
    await fs.rename(temporary, path);
  } finally {
    await fs.unlink(temporary).catch(() => undefined);
  }
}

/** One queue gives each request a consistent view of the last completed changes. */
export class WritingGuideStore implements GuideApi, GuideReader {
  private readonly root?: string;
  private queue = Promise.resolve();

  constructor(
    private readonly skillsPath: string,
    stateRoot?: string,
  ) {
    if (stateRoot) this.root = join(stateRoot, 'writing-guides');
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation).catch(() => {
      // A JSON parse error may contain user text. Keep paths and content out of RPC errors.
      throw unavailable();
    });
    this.queue = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  settle() {
    return this.queue;
  }

  private async readSettings() {
    const settings = defaults();
    if (!this.root) return { settings };
    const raw = await optionalText(join(this.root, 'settings.json'));
    if (raw === undefined) return { settings };
    const value = JSON.parse(raw) as Partial<GuideSettings> | null;
    if (
      typeof value?.enabled !== 'boolean' ||
      !value.selected ||
      typeof value.selected !== 'object' ||
      Array.isArray(value.selected)
    )
      throw unavailable();
    settings.enabled = value.enabled;
    for (const id of guideIds) {
      const selected = value.selected[id];
      if (selected === undefined) continue;
      if (typeof selected !== 'boolean') throw unavailable();
      settings.selected[id] = selected;
    }
    // Keep older selections on disk for rollback without exposing them to the current catalog.
    return { settings, stored: value.selected };
  }

  settings() {
    return this.enqueue(async () => (await this.readSettings()).settings);
  }

  toggle(enabled: boolean, id?: GuideId) {
    return this.enqueue(async () => {
      if (!this.root || typeof enabled !== 'boolean' || (id !== undefined && !isGuideId(id)))
        throw unavailable();
      const { settings, stored } = await this.readSettings();
      if (id === undefined) settings.enabled = enabled;
      else settings.selected[id] = enabled;
      const selected = { ...stored, ...settings.selected };
      await replaceText(
        join(this.root, 'settings.json'),
        JSON.stringify({ enabled: settings.enabled, selected }),
      );
      return settings;
    });
  }

  private override(id: GuideId) {
    if (!this.root || !isGuideId(id)) throw unavailable();
    return join(this.root, 'overrides', id + '.md');
  }

  private async builtIn(id: GuideId) {
    const folder = join(this.skillsPath, 'write-chapter', 'references');
    return utf8.decode(await fs.readFile(join(folder, id + '.md')));
  }

  private async document(id: GuideId): Promise<GuideDocument> {
    let custom = !!this.root;
    try {
      const text = this.root ? await optionalText(this.override(id)) : undefined;
      custom = text !== undefined;
      return { id, text: text ?? (await this.builtIn(id)), custom };
    } catch {
      return { id, custom, text: '', error: true };
    }
  }

  list(): Promise<GuideLibrary> {
    return this.enqueue(async () => {
      const settings = (await this.readSettings().catch(() => undefined))?.settings;
      const documents = await Promise.all(guideIds.map((id) => this.document(id)));
      return settings
        ? { settings, documents }
        : { settings: defaults(false), settingsError: true, documents };
    });
  }

  save(id: GuideId, text: string) {
    return this.enqueue(async () => {
      if (typeof text !== 'string') throw unavailable();
      const path = this.override(id);
      // The editor may have loaded a good copy before a disk read began failing.
      await optionalText(path);
      await replaceText(path, text);
      return { id, text, custom: true };
    });
  }

  restore(ids: GuideId[]): Promise<GuideDocument[]> {
    return this.enqueue(async () => {
      if (!this.root || !Array.isArray(ids) || !ids.every(isGuideId)) throw unavailable();
      return Promise.all(
        [...new Set(ids)].map(async (id) => {
          try {
            // Only remove a readable override once its built-in replacement is available.
            const path = this.override(id);
            const previous = await optionalText(path);
            const text = await this.builtIn(id);
            if (previous !== undefined) await fs.unlink(path);
            return { id, text, custom: false };
          } catch {
            return { id, custom: true, text: '', error: true };
          }
        }),
      );
    });
  }

  readGuides(ids: readonly GuideId[]): Promise<GuideSnapshot> {
    return this.enqueue(async () => {
      const selected = guideIds.filter((id) => ids.includes(id));
      const settings = (await this.readSettings().catch(() => undefined))?.settings;
      const items = await Promise.all(
        selected.map(async (id): Promise<GuideItem> => {
          if (!settings) return { id, skip: 'unavailable' };
          if (!settings.enabled) return { id, skip: 'global_disabled' };
          if (!settings.selected[id]) return { id, skip: 'disabled' };
          const document = await this.document(id);
          if (document.error) return { id, skip: 'unavailable' };
          return { id, source: document.custom ? 'custom' : 'default', text: document.text.trim() };
        }),
      );
      if (!items.some((item) => prose.has(item.id) && 'text' in item && item.text))
        return { preface: '', items };
      const path = join(this.skillsPath, 'write-chapter', 'PROSE.md');
      const preface = (await optionalText(path).catch(() => undefined))?.trim();
      if (preface) return { preface, items };
      return {
        preface: '',
        items: items.map((item): GuideItem =>
          prose.has(item.id) && 'text' in item && item.text
            ? { id: item.id, skip: 'unavailable' }
            : item,
        ),
      };
    });
  }
}
