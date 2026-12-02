import type { FeedbackDetail } from './feedback.js';

export type AigcMode = 'api' | 'local';

export type AigcDownloadProgress = {
  receivedBytes: number;
  totalBytes?: number;
};

export type AigcSettingsView = {
  mode: AigcMode;
  download?: AigcDownloadProgress;
  error?: FeedbackDetail;
};

export const aigcSettingsMethods = { get: 'aigc.settings', choose: 'aigc.mode' } as const;
