import type { InterfaceTheme, WindowMaterial } from '../shared/rpc.js';

/**
 * Window materials mirror the renderer tokens `--paper` and `--muted` in `src/tokens.css`.
 * `tests/window-theme.test.ts` reads the tokens and fails when the two drift apart.
 */
export const windowMaterials: Record<InterfaceTheme, WindowMaterial> = {
  light: {
    backgroundColor: '#ffffff',
    overlay: { color: '#ffffff', symbolColor: '#6b6b6b', height: 48 },
  },
  dark: {
    backgroundColor: '#000000',
    overlay: { color: '#000000', symbolColor: '#8e8e8a', height: 48 },
  },
};

/** How long a window may stay hidden before it shows anyway, measured from its creation. */
export const windowShowFallbackMs = 3000;

export function themeOf(value: unknown): InterfaceTheme | undefined {
  return value === 'light' || value === 'dark' ? value : undefined;
}

export type WindowShowState = {
  firstFrame: boolean;
  themeReported: boolean;
  fallbackElapsed: boolean;
};

/**
 * The window shows once its first frame is ready and the interface reported the saved theme, so it never
 * appears in the other theme's color. The fallback shows it anyway, covering a renderer that never
 * reports and one that never loads.
 */
export function windowMayShow(state: WindowShowState): boolean {
  return state.fallbackElapsed || (state.firstFrame && state.themeReported);
}
