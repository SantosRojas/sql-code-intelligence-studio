import { useCallback, useEffect, useState } from 'react';
import {
  applyTheme, getStoredThemePreference, resolveTheme, type ResolvedTheme, type ThemePreference,
} from '../lib/theme';

export function useStudioTheme() {
  const [themePreference, setThemePreference] = useState<ThemePreference>(getStoredThemePreference);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => resolveTheme(getStoredThemePreference()));

  useEffect(() => {
    setResolvedTheme(applyTheme(themePreference));
    if (themePreference !== 'system' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => setResolvedTheme(applyTheme('system'));
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, [themePreference]);

  const changeTheme = useCallback((next: ThemePreference) => {
    setThemePreference(next);
    setResolvedTheme(applyTheme(next));
  }, []);

  return { themePreference, resolvedTheme, changeTheme };
}
