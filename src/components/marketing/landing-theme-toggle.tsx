"use client";

import { useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import type { ThemePreference } from "@/lib/theme/theme-script";

const ORDER: ThemePreference[] = ["system", "light", "dark"];
const emptySubscribe = () => () => {};

export function LandingThemeToggle() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  const nextTheme = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
  const Icon = !mounted
    ? Monitor
    : theme === "system"
      ? Monitor
      : resolvedTheme === "dark"
        ? Moon
        : Sun;

  const label = !mounted
    ? "Switch color theme"
    : theme === "system"
      ? `System theme (${resolvedTheme}). Switch to ${nextTheme} theme`
      : `${theme[0].toUpperCase()}${theme.slice(1)} theme. Switch to ${nextTheme} theme`;

  return (
    <button
      aria-label={label}
      className="landing-theme-toggle"
      onClick={() => setTheme(nextTheme)}
      title={`Theme: ${theme}`}
      type="button"
    >
      <Icon aria-hidden="true" size={16} />
    </button>
  );
}
