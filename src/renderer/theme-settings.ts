import { DEFAULT_THEME, THEMES, type Theme } from './themes.js';

/** Same key as ZeroGTerm so appearance stays in sync when both apps share a profile. */
export const THEME_STORAGE_KEY = 'zerog-theme';
export const LAST_DARK_THEME_KEY = 'zerog-last-dark-theme';

export function parseTheme(value: unknown): Theme {
  if (typeof value === 'string' && (THEMES as readonly string[]).includes(value)) {
    return value as Theme;
  }
  return DEFAULT_THEME;
}

export function loadStoredTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function storeTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* private mode or full storage */
  }
}

export function loadLastDarkTheme(): Theme {
  try {
    const parsed = parseTheme(localStorage.getItem(LAST_DARK_THEME_KEY));
    return parsed === 'light' ? DEFAULT_THEME : parsed;
  } catch {
    return DEFAULT_THEME;
  }
}

export function storeLastDarkTheme(theme: Theme): void {
  if (theme === 'light') return;
  try {
    localStorage.setItem(LAST_DARK_THEME_KEY, theme);
  } catch {
    /* private mode or full storage */
  }
}

export function applyThemeToDocument(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}