export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'sql-intelligence.theme';

const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#101c31',
  dark: '#0b1220',
};

export function getStoredThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  } catch {
    // Storage can be unavailable in hardened browser contexts; fall back to the OS preference.
  }
  return 'system';
}

function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return preference;
}

export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[resolved]);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Persisting the preference is best-effort; the in-memory selection still works.
  }
  return resolved;
}

export interface SurfacePalette {
  bg: string;
  border: string;
  text: string;
}

export interface GraphPaletteEntry {
  background: string;
  border: string;
  color: string;
}

export interface EdgeLook {
  color: string;
  dash?: string;
}

export interface CanvasTokens {
  dot: string;
  labelBg: string;
  labelText: string;
  focusRing: string;
  minimapMask: string;
  graphEdge: string;
}

const flowLight: Record<string, SurfacePalette> = {
  decision: { bg: '#fff7e6', border: '#e9a23b', text: '#8a4b08' },
  loop: { bg: '#f4edff', border: '#9b78d0', text: '#55348d' },
  exception: { bg: '#fff0f0', border: '#dc7777', text: '#922f37' },
  query: { bg: '#edf5ff', border: '#70a5e8', text: '#244e83' },
  write: { bg: '#eaf8f1', border: '#67b48c', text: '#1d6847' },
  call: { bg: '#edf8fa', border: '#5da7b5', text: '#155b69' },
  transaction: { bg: '#fff5e9', border: '#d69b50', text: '#7a4a16' },
  terminal: { bg: '#f1f2f4', border: '#9ca3af', text: '#394150' },
  declaration: { bg: '#f3f4f6', border: '#aab1bd', text: '#465064' },
  assignment: { bg: '#f2f5ff', border: '#8497d2', text: '#354a85' },
  block: { bg: '#f7f8fa', border: '#a8b2c1', text: '#455166' },
  module: { bg: '#eaf0fb', border: '#6688c2', text: '#274574' },
  merge: { bg: '#edf8f2', border: '#65a985', text: '#276346' },
  statement: { bg: '#f5f7fa', border: '#a2adbb', text: '#48566a' },
  unresolved: { bg: '#fff4df', border: '#d49a3b', text: '#83520c' },
};

const flowDark: Record<string, SurfacePalette> = {
  decision: { bg: '#2e2412', border: '#c58a2e', text: '#f3cd86' },
  loop: { bg: '#251c3b', border: '#8f72cf', text: '#d3c0fb' },
  exception: { bg: '#321a1d', border: '#d47a7e', text: '#f4b3b6' },
  query: { bg: '#152640', border: '#5f93da', text: '#b8d4fb' },
  write: { bg: '#122a21', border: '#4f9f7c', text: '#a8e3c5' },
  call: { bg: '#122a2f', border: '#4f97a6', text: '#a6dbe5' },
  transaction: { bg: '#301f10', border: '#c18a45', text: '#f0c796' },
  terminal: { bg: '#1b212d', border: '#7f8a9b', text: '#c8d0dc' },
  declaration: { bg: '#1b212d', border: '#7f8a9b', text: '#c8d0dc' },
  assignment: { bg: '#1a2238', border: '#7386c9', text: '#bcc9f5' },
  block: { bg: '#18202f', border: '#7d8aa0', text: '#cbd4e2' },
  module: { bg: '#152238', border: '#5e80bd', text: '#abc6f2' },
  merge: { bg: '#122a22', border: '#54977a', text: '#a7ddc4' },
  statement: { bg: '#161e2d', border: '#76849b', text: '#c9d2df' },
  unresolved: { bg: '#2e2310', border: '#c08b33', text: '#f0c987' },
};

export const flowPalettes: Record<ResolvedTheme, Record<string, SurfacePalette>> = {
  light: flowLight,
  dark: flowDark,
};

export function flowPalette(theme: ResolvedTheme, kind: string | undefined): SurfacePalette {
  const palettes = flowPalettes[theme];
  return palettes[kind ?? ''] ?? palettes.statement ?? flowLight.statement;
}

export const edgeLooks: Record<ResolvedTheme, Record<string, EdgeLook>> = {
  light: {
    branch: { color: '#c18a36' },
    loop: { color: '#8b6ab8', dash: '5 4' },
    exception: { color: '#ce6c70', dash: '5 4' },
    terminal: { color: '#9aa4b2', dash: '3 3' },
    default: { color: '#93a0b1' },
  },
  dark: {
    branch: { color: '#d6a04a' },
    loop: { color: '#a78bdc', dash: '5 4' },
    exception: { color: '#e0898d', dash: '5 4' },
    terminal: { color: '#7f8ba0', dash: '3 3' },
    default: { color: '#7f90a8' },
  },
};

export function edgeLook(theme: ResolvedTheme, kind: string | undefined): EdgeLook {
  const looks = edgeLooks[theme];
  return looks[kind ?? 'default'] ?? looks.default;
}

export const canvasTokens: Record<ResolvedTheme, CanvasTokens> = {
  light: {
    dot: '#dbe1e9',
    labelBg: '#ffffff',
    labelText: '#596579',
    focusRing: '#3978db',
    minimapMask: 'rgba(244, 246, 249, .72)',
    graphEdge: '#7d8da3',
  },
  dark: {
    dot: '#233149',
    labelBg: '#111a2c',
    labelText: '#c4cede',
    focusRing: '#6ea8ff',
    minimapMask: 'rgba(11, 18, 32, .74)',
    graphEdge: '#7e8ea5',
  },
};

const graphLight: Record<string, GraphPaletteEntry> = {
  root: { background: '#e8f0ff', border: '#4c7fd0', color: '#214b8a' },
  procedure: { background: '#f1ebff', border: '#9270c8', color: '#5b3c8e' },
  view: { background: '#eaf6ff', border: '#69a7d4', color: '#245a80' },
  function: { background: '#eaf8f1', border: '#68b48d', color: '#286a4b' },
  table: { background: '#eef7f2', border: '#77a88b', color: '#315f42' },
  source: { background: '#edf5ff', border: '#76a2d4', color: '#315b89' },
  target: { background: '#e8f8f0', border: '#5ba77c', color: '#205c3e' },
  unresolved: { background: '#fff5e5', border: '#d39a3d', color: '#805314' },
  external: { background: '#fff0ef', border: '#d47a75', color: '#8c3c38' },
  encrypted: { background: '#fff1e4', border: '#cf8a3a', color: '#7a3f0b' },
  resolved: { background: '#f3f6fb', border: '#93a6bf', color: '#33465f' },
  leaf: { background: '#eef7f2', border: '#77a88b', color: '#315f42' },
};

const graphDark: Record<string, GraphPaletteEntry> = {
  root: { background: '#172b4d', border: '#6093e0', color: '#c3d9ff' },
  procedure: { background: '#261c45', border: '#9a7be0', color: '#d8c7ff' },
  view: { background: '#122b3f', border: '#5da0d6', color: '#b8dcf7' },
  function: { background: '#122b21', border: '#56a882', color: '#a9e4c7' },
  table: { background: '#14261f', border: '#6a9d80', color: '#b9d9c5' },
  source: { background: '#15273e', border: '#6a97cc', color: '#b9d3f2' },
  target: { background: '#12291f', border: '#539c77', color: '#a6dfc0' },
  unresolved: { background: '#2e2411', border: '#c3903c', color: '#efc98b' },
  external: { background: '#32191a', border: '#ce7470', color: '#f1b0ac' },
  encrypted: { background: '#32230f', border: '#c9873a', color: '#f3c98f' },
  resolved: { background: '#182238', border: '#7f91ab', color: '#cad7ea' },
  leaf: { background: '#14261f', border: '#6a9d80', color: '#b9d9c5' },
};

export const graphPalettes: Record<ResolvedTheme, Record<string, GraphPaletteEntry>> = {
  light: graphLight,
  dark: graphDark,
};

export function graphPalette(theme: ResolvedTheme, key: string | undefined): GraphPaletteEntry {
  const palettes = graphPalettes[theme];
  return palettes[key ?? ''] ?? palettes.source ?? graphLight.source;
}
