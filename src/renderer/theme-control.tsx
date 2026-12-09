import React, { useEffect, useRef, useState } from 'react';
import { THEME_DEFINITIONS, isLightTheme, toggledTheme, type Theme } from './themes.js';
import { loadLastDarkTheme, storeLastDarkTheme, storeTheme } from './theme-settings.js';

export function ThemeControl({
  theme,
  onThemeChange
}: {
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  const [open, setOpen] = useState(false);
  const lastDarkRef = useRef<Theme>(loadLastDarkTheme());
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isLightTheme(theme)) {
      lastDarkRef.current = theme;
      storeLastDarkTheme(theme);
    }
  }, [theme]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pickTheme = (next: Theme) => {
    storeTheme(next);
    onThemeChange(next);
    setOpen(false);
  };

  const toggleLightDark = () => {
    const next = toggledTheme(theme, lastDarkRef.current);
    pickTheme(next);
  };

  const current = THEME_DEFINITIONS.find((entry) => entry.id === theme) ?? THEME_DEFINITIONS[0];

  return (
    <div className="theme-control" ref={rootRef}>
      <button
        type="button"
        className="theme-control-button"
        title={`Theme: ${current.label}`}
        aria-label={`Theme: ${current.label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        Theme
      </button>
      <button
        type="button"
        className="theme-toggle-button"
        title={isLightTheme(theme) ? 'Switch to dark theme' : 'Switch to light theme'}
        aria-label={isLightTheme(theme) ? 'Switch to dark theme' : 'Switch to light theme'}
        onClick={toggleLightDark}
      >
        {isLightTheme(theme) ? (
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
            <path d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
          </svg>
        ) : (
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
            <circle cx="12" cy="12" r="4" strokeWidth="2" />
            <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41" strokeLinecap="round" strokeWidth="2" />
          </svg>
        )}
      </button>
      {open && (
        <ul className="theme-menu" role="listbox" aria-label="Colour theme">
          {THEME_DEFINITIONS.map((entry) => (
            <li key={entry.id} role="option" aria-selected={entry.id === theme}>
              <button
                type="button"
                className={entry.id === theme ? 'active' : undefined}
                onClick={() => pickTheme(entry.id)}
              >
                {entry.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}