import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  THEME_STORAGE_KEY,
  THEMES,
  isThemeId,
  type ThemeDefinition,
  type ThemeId,
} from './themes';

interface ThemeContextValue {
  themeId: ThemeId;
  theme: ThemeDefinition;
  followSystem: boolean;
  lastDarkTheme: ThemeId;
  lastLightTheme: ThemeId;
  setTheme: (id: ThemeId) => void;
  toggleLightDark: () => ThemeId;
  matchSystem: () => ThemeId;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredThemeId(): ThemeId | null {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredThemeId(id: ThemeId | null): void {
  try {
    if (id === null) {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, id);
    }
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

function getSystemPreferredDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyThemeToDocument(theme: ThemeDefinition, followSystem: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', theme.isDark);
  root.dataset.theme = theme.id;

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute(
      'content',
      followSystem ? 'light dark' : theme.isDark ? 'dark' : 'light',
    );
  }

  for (const [varName, value] of Object.entries(theme.vars)) {
    root.style.setProperty(varName, value);
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const initialStored = useMemo(() => readStoredThemeId(), []);
  const [followSystem, setFollowSystem] = useState<boolean>(false);
  const [themeId, setThemeId] = useState<ThemeId>(
    () => initialStored ?? DEFAULT_DARK_THEME,
  );
  const [lastDarkTheme, setLastDarkTheme] = useState<ThemeId>(() =>
    initialStored && THEMES[initialStored].isDark
      ? initialStored
      : DEFAULT_DARK_THEME,
  );
  const [lastLightTheme, setLastLightTheme] = useState<ThemeId>(() =>
    initialStored && !THEMES[initialStored].isDark
      ? initialStored
      : DEFAULT_LIGHT_THEME,
  );

  const theme = THEMES[themeId] ?? THEMES[DEFAULT_DARK_THEME];

  useEffect(() => {
    applyThemeToDocument(theme, followSystem);
  }, [theme, followSystem]);

  useEffect(() => {
    if (!followSystem || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      const next = event.matches ? DEFAULT_DARK_THEME : DEFAULT_LIGHT_THEME;
      setThemeId(next);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [followSystem]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      if (isThemeId(event.newValue)) {
        const next = THEMES[event.newValue];
        setFollowSystem(false);
        setThemeId(next.id);
        if (next.isDark) setLastDarkTheme(next.id);
        else setLastLightTheme(next.id);
      } else if (event.newValue === null) {
        const prefersDark = getSystemPreferredDark();
        setFollowSystem(true);
        setThemeId(prefersDark ? DEFAULT_DARK_THEME : DEFAULT_LIGHT_THEME);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setTheme = useCallback((id: ThemeId) => {
    const next = THEMES[id] ?? THEMES[DEFAULT_DARK_THEME];
    setFollowSystem(false);
    setThemeId(next.id);
    if (next.isDark) {
      setLastDarkTheme(next.id);
    } else {
      setLastLightTheme(next.id);
    }
    writeStoredThemeId(next.id);
  }, []);

  const toggleLightDark = useCallback((): ThemeId => {
    const nextId = theme.isDark ? lastLightTheme : lastDarkTheme;
    setTheme(nextId);
    return nextId;
  }, [theme.isDark, lastLightTheme, lastDarkTheme, setTheme]);

  const matchSystem = useCallback((): ThemeId => {
    const prefersDark = getSystemPreferredDark();
    const nextId = prefersDark ? DEFAULT_DARK_THEME : DEFAULT_LIGHT_THEME;
    setFollowSystem(true);
    setThemeId(nextId);
    writeStoredThemeId(null);
    return nextId;
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      themeId: theme.id,
      theme,
      followSystem,
      lastDarkTheme,
      lastLightTheme,
      setTheme,
      toggleLightDark,
      matchSystem,
    }),
    [theme, followSystem, lastDarkTheme, lastLightTheme, setTheme, toggleLightDark, matchSystem],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
