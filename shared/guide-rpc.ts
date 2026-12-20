import type { GuideId } from './writing-guides.js';

export interface GuideSettings {
  enabled: boolean;
  selected: Record<GuideId, boolean>;
}

export interface GuideDocument {
  id: GuideId;
  text: string;
  custom: boolean;
  error?: boolean;
}

export interface GuideLibrary {
  settings: GuideSettings;
  documents: GuideDocument[];
  settingsError?: boolean;
}

export const guideMethods = {
  settings: 'guide.settings',
  list: 'guide.list',
  toggle: 'guide.toggle',
  save: 'guide.save',
  restore: 'guide.restore',
} as const;

export interface GuideApi {
  settings(): Promise<GuideSettings>;
  list(): Promise<GuideLibrary>;
  toggle(enabled: boolean, id?: GuideId): Promise<GuideSettings>;
  save(id: GuideId, text: string): Promise<GuideDocument>;
  restore(ids: GuideId[]): Promise<GuideDocument[]>;
}
