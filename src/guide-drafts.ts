import { useEffect, useSyncExternalStore } from 'react';
import type { GuideApi, GuideDocument, GuideSettings } from '../shared/guide-rpc';
import { guideIds, type GuideId } from '../shared/writing-guides';
import { guideApi } from './bridge';
import type { MarkdownMode } from './workspace-layout';

type FileState = {
  saved: GuideDocument;
  text: string;
};
type GuideError = {
  kind: 'toggleError' | 'saveError' | 'restoreError';
  ids: GuideId[];
};
const editorText = (text: string) => text.replace(/\r\n?/g, '\n');
const fromSaved = (saved: GuideDocument): FileState => ({ saved, text: saved.text });

// Lives for the lifetime of this window. Neither a navigation nor a manuscript save publishes a draft.
export class GuideDrafts {
  settings?: GuideSettings;
  settingsError = false;
  files = new Map<GuideId, FileState>();
  current: GuideId = guideIds[0];
  mode: MarkdownMode = 'source';
  private restoring?: Set<GuideId>;
  error?: GuideError;
  saving?: GuideId;
  private pending?: Promise<void>;
  private version = 0;
  private listeners = new Set<() => void>();
  constructor(private readonly api: GuideApi = guideApi) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.version;
  private changed() {
    this.version++;
    for (const listener of this.listeners) listener();
  }
  get busy() {
    return !!this.pending;
  }
  private run(action: () => Promise<void>) {
    this.pending = action().finally(() => {
      this.pending = undefined;
      this.changed();
    });
    this.changed();
    return this.pending;
  }
  async load(withFiles: boolean) {
    while (this.pending) await this.pending;
    if (
      this.settings &&
      !this.settingsError &&
      (!withFiles || guideIds.every((id) => this.files.has(id) && !this.files.get(id)!.saved.error))
    )
      return;
    await this.run(async () => {
      try {
        if (!withFiles) {
          this.settings = await this.api.settings();
          this.settingsError = false;
          return;
        }
        const library = await this.api.list();
        this.settings = library.settings;
        this.settingsError = !!library.settingsError;
        for (const doc of library.documents) {
          if (!this.dirty(doc.id)) this.files.set(doc.id, fromSaved(doc));
        }
      } catch {
        this.settingsError = true;
      }
    });
  }
  toggle(enabled: boolean, id?: GuideId) {
    if (this.busy || this.settingsError) return;
    this.error = undefined;
    return this.run(async () => {
      try {
        this.settings = await this.api.toggle(enabled, id);
      } catch {
        this.error = { kind: 'toggleError', ids: id ? [id] : [] };
      }
    });
  }
  select(id: GuideId) {
    this.current = id;
    this.changed();
  }
  setMode(mode: MarkdownMode) {
    this.mode = mode;
    this.changed();
  }
  dirty(id: GuideId) {
    const file = this.files.get(id);
    return !!file && file.text !== file.saved.text;
  }
  get modified() {
    return guideIds.filter((id) => {
      const saved = this.files.get(id)?.saved;
      return saved && !saved.error && (this.dirty(id) || saved.custom);
    });
  }
  get unsaved() {
    return guideIds.find((id) => this.dirty(id));
  }
  async settle() {
    while (this.pending) await this.pending;
  }
  edit(id: GuideId, text: string) {
    const { saved } = this.files.get(id)!;
    this.files.set(id, { saved, text: text === editorText(saved.text) ? saved.text : text });
    // A restore in flight may still update the saved baseline, but no longer owns this draft.
    this.restoring?.delete(id);
    this.changed();
  }
  save(id: GuideId) {
    if (this.busy || !this.dirty(id)) return;
    const submitted = this.files.get(id)!;
    this.saving = id;
    this.error = undefined;
    return this.run(async () => {
      try {
        const saved = await this.api.save(id, submitted.text);
        const now = this.files.get(id)!;
        this.files.set(id, now === submitted ? fromSaved(saved) : { saved, text: now.text });
      } catch {
        this.error = { kind: 'saveError', ids: [id] };
      } finally {
        this.saving = undefined;
      }
    });
  }
  restore(ids: GuideId[]) {
    if (this.busy || !ids.length) return;
    this.error = undefined;
    const untouched = (this.restoring = new Set(ids));
    return this.run(async () => {
      try {
        const restored = await this.api.restore(ids);
        const failed: GuideId[] = [];
        for (const saved of restored) {
          const { id } = saved;
          if (saved.error) {
            failed.push(id);
            continue;
          }
          const text = untouched.has(id) ? saved.text : this.files.get(id)!.text;
          this.files.set(id, { saved, text });
        }
        if (failed.length) this.error = { kind: 'restoreError', ids: failed };
      } catch {
        this.error = { kind: 'restoreError', ids };
      } finally {
        this.restoring = undefined;
      }
    });
  }
}

export function useGuideDrafts(drafts: GuideDrafts, withFiles: boolean) {
  useSyncExternalStore(drafts.subscribe, drafts.snapshot);
  useEffect(() => {
    void drafts.load(withFiles);
  }, [drafts, withFiles]);
}
