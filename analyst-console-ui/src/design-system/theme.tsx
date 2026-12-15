import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = Exclude<ThemePreference, "system">;

const THEME_STORAGE_KEY = "fdp.theme.preference";
const THEME_PREFERENCES: readonly ThemePreference[] = ["light", "dark", "system"];

interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
}

const defaultThemeContext: ThemeContextValue = {
  preference: "system",
  setPreference: () => undefined
};

const ThemeContext = createContext<ThemeContextValue>(defaultThemeContext);

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  return preference === "system" ? (systemPrefersDark ? "dark" : "light") : preference;
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && THEME_PREFERENCES.includes(value as ThemePreference);
}

function readThemePreference(): ThemePreference {
  const bootstrapped = document.documentElement.dataset.themePreference;
  if (isThemePreference(bootstrapped)) return bootstrapped;

  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readThemePreference);

  const setPreference = useCallback((nextPreference: ThemePreference) => {
    if (!isThemePreference(nextPreference)) return;
    setPreferenceState(nextPreference);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextPreference);
    } catch {
      // The in-memory preference still applies when browser storage is unavailable.
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
    const applyResolvedTheme = () => {
      const resolvedTheme = resolveTheme(preference, Boolean(mediaQuery?.matches));
      root.dataset.theme = resolvedTheme;
      root.dataset.themePreference = preference;
      root.style.colorScheme = resolvedTheme;
    };

    applyResolvedTheme();
    if (preference !== "system" || !mediaQuery) return;

    mediaQuery.addEventListener?.("change", applyResolvedTheme);
    return () => mediaQuery.removeEventListener?.("change", applyResolvedTheme);
  }, [preference]);

  const value = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemePreference(): ThemeContextValue {
  return useContext(ThemeContext);
}

export function ThemePreferenceControl() {
  const { preference, setPreference } = useThemePreference();

  function handleChange(event: ChangeEvent<HTMLSelectElement>) {
    const nextPreference = event.target.value;
    if (isThemePreference(nextPreference)) setPreference(nextPreference);
  }

  return (
    <label className="ds-theme-control">
      <span>Appearance</span>
      <select aria-label="Color theme" value={preference} onChange={handleChange}>
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
