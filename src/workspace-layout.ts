export type MarkdownMode = 'source' | 'split' | 'preview';

type WorkspacePreferences = {
  mode: MarkdownMode;
  nav: number;
  ai: number;
};

export type Sidebar = 'nav' | 'ai';

export type WorkspaceLayout = {
  mode: MarkdownMode;
  setMode: (mode: MarkdownMode) => void;
  navWidth: number;
  navMin: number;
  navMax: number;
  resizeNav: (width: number | undefined, commit: boolean) => void;
};

const storageKey = 'fiction-writer.workspace-layout';
const defaults: WorkspacePreferences = { mode: 'split', nav: 215, ai: 380 };
const limits = {
  nav: { min: 115, max: 360 },
  ai: { min: 300, max: 560 },
};
const workspaceMargins = 48;
const workspaceMinimum = 270;

function savedWidth(value: unknown, side: Sidebar) {
  const { min, max } = limits[side];
  return typeof value === 'number' && value >= min && value <= max ? Math.round(value) : defaults[side];
}

export function readWorkspacePreferences(): WorkspacePreferences {
  try {
    const saved = JSON.parse(
      localStorage.getItem(storageKey) ?? 'null',
    ) as Partial<WorkspacePreferences>;
    const mode = saved?.mode;
    return {
      mode: mode === 'source' || mode === 'preview' ? mode : defaults.mode,
      nav: savedWidth(saved?.nav, 'nav'),
      ai: savedWidth(saved?.ai, 'ai'),
    };
  } catch {
    return defaults;
  }
}

export function saveWorkspacePreferences(preferences: WorkspacePreferences) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  } catch {
    // Layout changes still work for the current window when storage is unavailable.
  }
}

export function workspaceSidebarBounds(width: number, aiOpen: boolean) {
  const extra = Math.max(
    0,
    width - workspaceMargins - workspaceMinimum - limits.nav.min - 1 - (aiOpen ? limits.ai.min + 1 : 0),
  );
  // Give each panel its own share of constrained space so a drag moves only that boundary.
  const navExtra = aiOpen ? Math.floor(extra * 0.45) : extra;
  return {
    nav: { min: limits.nav.min, max: Math.min(limits.nav.max, limits.nav.min + navExtra) },
    ai: { min: limits.ai.min, max: Math.min(limits.ai.max, limits.ai.min + extra - navExtra) },
  };
}
