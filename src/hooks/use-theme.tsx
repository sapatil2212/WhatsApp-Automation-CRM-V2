"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import {
  DEFAULT_THEME,
  STORAGE_KEY,
  isThemeId,
  type ThemeId,
} from "@/lib/themes";

// Suppress the false-positive React 19 console warning about the inline theme-boot script
if (typeof window !== "undefined" && process.env.NODE_ENV === "development") {
  const origError = console.error;
  console.error = (...args: any[]) => {
    if (
      typeof args[0] === "string" &&
      args[0].includes("Encountered a script tag while rendering React component")
    ) {
      return;
    }
    origError.apply(console, args);
  };
}

export type ThemeMode = "light" | "dark";

const MODE_STORAGE_KEY = "chatnexgenai.mtheme";

interface ThemeContextValue {
  theme: ThemeId;
  setTheme: (next: ThemeId) => void;
  mode: ThemeMode;
  setMode: (next: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Use static default initial values during server rendering & initial hydration
  // to guarantee 100% server-client HTML consistency and prevent hydration crashes.
  const [theme, setThemeState] = useState<ThemeId>(DEFAULT_THEME);
  const mode: ThemeMode = "light";

  // Read saved client settings and synchronize state safely after hydration completes
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem(STORAGE_KEY);
      if (isThemeId(savedTheme)) {
        setThemeState(savedTheme);
        document.documentElement.dataset.theme = savedTheme;
      } else {
        const fromAttr = document.documentElement.dataset.theme;
        if (isThemeId(fromAttr)) {
          setThemeState(fromAttr);
        }
      }

      // Light-only: clear any saved dark preference.
      localStorage.removeItem(MODE_STORAGE_KEY);
      document.documentElement.setAttribute("data-mtheme", "light");
      document.documentElement.classList.remove("dark");
    } catch {
      // Handle sandboxed/private browsing environments
    }
  }, []);

  const setTheme = useCallback((next: ThemeId) => {
    setThemeState(next);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.theme = next;
    }
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  // Dark mode was removed; kept so existing callers compile.
  const setMode = useCallback((next: ThemeMode) => {
    void next;
  }, []);

  // Sync accent theme from other tabs
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key === STORAGE_KEY) {
        if (isThemeId(e.newValue) && e.newValue !== theme) {
          setThemeState(e.newValue);
          document.documentElement.dataset.theme = e.newValue;
        }
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, mode, setMode }}>
      {children}
    </ThemeContext.Provider>
  );
}


export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      theme: DEFAULT_THEME,
      setTheme: () => {},
      mode: "light",
      setMode: () => {},
    };
  }
  return ctx;
}

