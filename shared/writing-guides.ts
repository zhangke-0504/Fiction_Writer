// The settings list includes the planning template. Drafting uses only the prose IDs.
export const proseGuideIds = [
  'chapter-guide',
  'dialogue-writing',
  'content-expansion',
  'hook-techniques',
  'character-building',
] as const;
export const outlineTemplateId = 'outline-template' as const;
export const guideIds = [...proseGuideIds, outlineTemplateId] as const;
export type GuideId = (typeof guideIds)[number];

export function isGuideId(value: unknown): value is GuideId {
  return guideIds.some((id) => value === id);
}

const encoder = new TextEncoder();
/** Same UTF-8 proxy as the Harness. Only the trimmed reference body counts here. */
export function guideTokens(text: string) {
  return Math.ceil(encoder.encode(text.trim()).byteLength / 2);
}
