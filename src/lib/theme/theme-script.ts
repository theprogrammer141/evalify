export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "evalify-theme";

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

/**
 * Executed before hydration via Next.js `<Script strategy="beforeInteractive">`
 * to prevent any flash of unstyled or mismatched theme colors.
 */
export const THEME_INIT_SCRIPT = `(function () {
  try {
    var key = "${THEME_STORAGE_KEY}";
    var stored = window.localStorage.getItem(key);
    var pref = stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
    var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var resolved = pref === "system" ? (prefersDark ? "dark" : "light") : pref;
    var root = document.documentElement;
    root.classList.toggle("dark", resolved === "dark");
    root.dataset.theme = resolved;
    root.dataset.themePreference = pref;
    root.style.colorScheme = resolved;
  } catch (_) {}
})();`;
