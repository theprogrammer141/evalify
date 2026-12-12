"use client";

import { useId, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { motion } from "motion/react";
import { useTheme } from "@/components/theme-provider";
import type { ThemePreference } from "@/lib/theme/theme-script";
import { cn } from "@/lib/utils";

const OPTIONS: {
  value: ThemePreference;
  label: string;
  Icon: typeof Monitor;
}[] = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
];

const emptySubscribe = () => () => {};

export function ThemeSwitcher({
  variant = "segmented",
  className,
}: {
  variant?: "segmented" | "compact";
  className?: string;
}) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const pillId = useId();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );

  if (variant === "compact") {
    const order: ThemePreference[] = ["system", "light", "dark"];
    const nextTheme = order[(order.indexOf(theme) + 1) % order.length];
    const ActiveIcon = !mounted
      ? Monitor
      : theme === "system"
        ? Monitor
        : resolvedTheme === "dark"
          ? Moon
          : Sun;
    const currentLabel = !mounted
      ? "Theme"
      : theme === "system"
        ? `System theme (${resolvedTheme})`
        : theme === "dark"
          ? "Dark theme"
          : "Light theme";

    return (
      <button
        aria-label={`${currentLabel}. Switch to ${nextTheme} theme`}
        className={cn(
          "inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          className,
        )}
        onClick={() => setTheme(nextTheme)}
        title={`Theme: ${theme} (click to switch to ${nextTheme})`}
        type="button"
      >
        <ActiveIcon aria-hidden="true" className="size-4" />
      </button>
    );
  }

  return (
    <div
      aria-label="Color theme"
      className={cn(
        "inline-flex items-center rounded-lg border border-border bg-surface-muted/80 p-0.5",
        className,
      )}
      role="group"
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const active = mounted && theme === value;
        return (
          <button
            aria-label={`${label} theme`}
            aria-pressed={active}
            className={cn(
              "relative inline-flex size-8 items-center justify-center rounded-md text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              active
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
            key={value}
            onClick={() => setTheme(value)}
            title={`${label} theme`}
            type="button"
          >
            {active ? (
              <motion.span
                className="absolute inset-0 rounded-md bg-card shadow-xs ring-1 ring-border/70"
                layoutId={`theme-pill-${pillId}`}
                transition={{ type: "spring", stiffness: 460, damping: 34 }}
              />
            ) : null}
            <Icon aria-hidden="true" className="relative z-10 size-3.5" />
          </button>
        );
      })}
    </div>
  );
}
