export const SIDEBAR_STORAGE_KEY = 'sql-intelligence.sidebar-collapsed';
export const SPLIT_RATIO_STORAGE_KEY = 'sql-intelligence.split-ratio';

export const MIN_SPLIT_RATIO = 28;
export const MAX_SPLIT_RATIO = 72;
export const DEFAULT_SPLIT_RATIO = 50;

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
