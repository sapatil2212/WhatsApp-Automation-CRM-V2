"use client";

import React, { createContext, useContext } from "react";

/** The site is light-only. Kept as a provider so existing callers keep working. */
type ThemeMode = "light";

interface MarketingThemeContextType {
  mode: ThemeMode;
  resolvedTheme: "light";
  setMode: (mode: ThemeMode) => void;
}

const VALUE: MarketingThemeContextType = { mode: "light", resolvedTheme: "light", setMode: () => {} };
const MarketingThemeContext = createContext<MarketingThemeContextType>(VALUE);

export function MarketingThemeProvider({ children }: { children: React.ReactNode }) {
  return <MarketingThemeContext.Provider value={VALUE}>{children}</MarketingThemeContext.Provider>;
}

export function useMarketingTheme() {
  return useContext(MarketingThemeContext);
}