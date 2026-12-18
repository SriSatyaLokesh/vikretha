import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getShopConfigSync, type ThemeId } from '@/lib/config';
import { applyThemeToDom } from '@/lib/firebase';
import { THEME_TOKENS, type ThemeTokenSet } from '@/lib/themes';

interface ThemeContextValue {
  theme: ThemeId;
  dark: boolean;
  tokens: ThemeTokenSet;
  setTheme: (theme: ThemeId) => void;
  setDark: (dark: boolean) => void;
  toggleDark: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyCssVars(tokens: ThemeTokenSet): void {
  const root = document.documentElement;
  root.style.setProperty('--background', tokens.background);
  root.style.setProperty('--foreground', tokens.foreground);
  root.style.setProperty('--card', tokens.card);
  root.style.setProperty('--card-foreground', tokens.cardForeground);
  root.style.setProperty('--muted', tokens.muted);
  root.style.setProperty('--muted-foreground', tokens.mutedForeground);
  root.style.setProperty('--primary', tokens.primary);
  root.style.setProperty('--primary-foreground', tokens.primaryForeground);
  root.style.setProperty('--primary-soft', tokens.primarySoft);
  root.style.setProperty('--primary-soft-fg', tokens.primarySoftFg);
  root.style.setProperty('--secondary', tokens.secondary);
  root.style.setProperty('--secondary-foreground', tokens.secondaryForeground);
  root.style.setProperty('--accent', tokens.accent);
  root.style.setProperty('--accent-foreground', tokens.accentForeground);
  root.style.setProperty('--destructive', tokens.destructive);
  root.style.setProperty('--destructive-foreground', tokens.destructiveForeground);
  root.style.setProperty('--border', tokens.border);
  root.style.setProperty('--input', tokens.inputBorder);
  root.style.setProperty('--ring', tokens.ring);
  root.style.setProperty('--sidebar', tokens.sidebar);
  root.style.setProperty('--sidebar-foreground', tokens.sidebarForeground);
  root.style.setProperty('--sidebar-muted', tokens.sidebarMuted);
  root.style.setProperty('--sidebar-primary', tokens.sidebarPrimary);
  root.style.setProperty('--sidebar-primary-foreground', tokens.sidebarPrimaryForeground);
  root.style.setProperty('--checkout', tokens.checkout);
  root.style.setProperty('--checkout-foreground', tokens.checkoutFg);
  root.style.setProperty('--status-success-bg', tokens.statusSuccessBg);
  root.style.setProperty('--status-success-fg', tokens.statusSuccessFg);
  root.style.setProperty('--status-warning-bg', tokens.statusWarningBg);
  root.style.setProperty('--status-warning-fg', tokens.statusWarningFg);
  root.style.setProperty('--status-danger-bg', tokens.statusDangerBg);
  root.style.setProperty('--status-danger-fg', tokens.statusDangerFg);
  root.style.setProperty('--status-info-bg', tokens.statusInfoBg);
  root.style.setProperty('--status-info-fg', tokens.statusInfoFg);
  root.style.setProperty('--chart-stroke', tokens.chartStroke);
  root.style.setProperty('--chart-fill', tokens.chartFill);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', tokens.primary);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeId>(() => {
    try {
      const saved = localStorage.getItem('vk_theme') as ThemeId | null;
      if (saved && saved in THEME_TOKENS) return saved;
    } catch {
      // Ignore storage error
    }
    return getShopConfigSync().COLOR_THEME || 'orange';
  });

  const [dark, setDarkState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('vk_dark') === 'true';
    } catch {
      return false;
    }
  });

  const tokens = useMemo(() => {
    const palette = THEME_TOKENS[theme] || THEME_TOKENS.orange;
    return dark ? palette.dark : palette.light;
  }, [theme, dark]);

  useEffect(() => {
    applyThemeToDom(theme, dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    applyCssVars(tokens);
  }, [theme, dark, tokens]);

  const setTheme = useCallback((next: ThemeId) => {
    const valid: ThemeId = next in THEME_TOKENS ? next : 'orange';
    setThemeState(valid);
    try {
      localStorage.setItem('vk_theme', valid);
    } catch {
      // Ignore
    }
  }, []);

  const setDark = useCallback((next: boolean) => {
    setDarkState(next);
    try {
      localStorage.setItem('vk_dark', String(next));
    } catch {
      // Ignore
    }
  }, []);

  const toggleDark = useCallback(() => {
    setDark(!dark);
  }, [dark, setDark]);

  const value = useMemo(
    () => ({ theme, dark, tokens, setTheme, setDark, toggleDark }),
    [theme, dark, tokens, setTheme, setDark, toggleDark],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      theme: 'orange',
      dark: false,
      tokens: THEME_TOKENS.orange.light,
      setTheme: () => {},
      setDark: () => {},
      toggleDark: () => {},
    };
  }
  return ctx;
}
