export const SIDEBAR_STORAGE_KEY = 'sql-intelligence.sidebar-collapsed';
export const SPLIT_RATIO_STORAGE_KEY = 'sql-intelligence.split-ratio';
export const EDITOR_ZOOM_STORAGE_KEY = 'sql-intelligence.editor-zoom-level';

export const MIN_SPLIT_RATIO = 28;
export const MAX_SPLIT_RATIO = 72;
export const DEFAULT_SPLIT_RATIO = 50;

// Mismos límites que EditorZoom de Monaco: -5 => 50 %, 20 => 300 %.
export const MIN_EDITOR_ZOOM_LEVEL = -5;
export const MAX_EDITOR_ZOOM_LEVEL = 20;
export const DEFAULT_EDITOR_ZOOM_LEVEL = 0;

export function clampEditorZoomLevel(level: number): number {
  if (!Number.isFinite(level)) return DEFAULT_EDITOR_ZOOM_LEVEL;
  return Math.min(MAX_EDITOR_ZOOM_LEVEL, Math.max(MIN_EDITOR_ZOOM_LEVEL, Math.round(level)));
}

export function parseStoredEditorZoomLevel(raw: string | null): number {
  if (raw === null || raw.trim() === '') return DEFAULT_EDITOR_ZOOM_LEVEL;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < MIN_EDITOR_ZOOM_LEVEL || value > MAX_EDITOR_ZOOM_LEVEL) {
    return DEFAULT_EDITOR_ZOOM_LEVEL;
  }
  return value;
}

export function parseStoredSplitRatio(raw: string | null): number {
  const value = raw === null || raw.trim() === '' ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= MIN_SPLIT_RATIO && value <= MAX_SPLIT_RATIO
    ? value
    : DEFAULT_SPLIT_RATIO;
}

export function clampSplitRatio(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SPLIT_RATIO;
  const rounded = Math.round(value * 10) / 10;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, rounded));
}

export function splitRatioFromPointer(clientX: number, rectLeft: number, rectWidth: number): number {
  if (rectWidth <= 0) return DEFAULT_SPLIT_RATIO;
  return clampSplitRatio(((clientX - rectLeft) / rectWidth) * 100);
}

export function parseStoredSidebarCollapsed(raw: string | null): boolean {
  return raw === '1';
}

export function readStoredSplitRatio(): number {
  try {
    return parseStoredSplitRatio(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY));
  } catch {
    return DEFAULT_SPLIT_RATIO;
  }
}

export function readStoredSidebarCollapsed(): boolean {
  try {
    return parseStoredSidebarCollapsed(window.localStorage.getItem(SIDEBAR_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function readStoredEditorZoomLevel(): number {
  try {
    return parseStoredEditorZoomLevel(window.localStorage.getItem(EDITOR_ZOOM_STORAGE_KEY));
  } catch {
    return DEFAULT_EDITOR_ZOOM_LEVEL;
  }
}

export function persistSplitRatio(ratio: number): void {
  try {
    window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(ratio));
  } catch {
    // Splitter preference persistence is best-effort.
  }
}

export function persistSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // Sidebar preference persistence is best-effort.
  }
}

export function persistEditorZoomLevel(level: number): void {
  try {
    window.localStorage.setItem(EDITOR_ZOOM_STORAGE_KEY, String(clampEditorZoomLevel(level)));
  } catch {
    // Editor zoom preference persistence is best-effort.
  }
}
