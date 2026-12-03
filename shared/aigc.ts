import type { FeedbackMessage } from './feedback.js';

export type AigcMode = 'api' | 'local';

export type AigcDownloadProgress =
  | { phase: 'connecting' | 'preparing' }
  | { phase: 'retrying'; nextAttempt: number }
  | { phase: 'transferring'; receivedBytes: number; totalBytes: number };

export type AigcSettingsView = {
  mode: AigcMode;
  download?: AigcDownloadProgress;
  error?: { feedback: FeedbackMessage; diagnosticId: string };
};

export const aigcSettingsMethods = { get: 'aigc.settings', choose: 'aigc.mode' } as const;
