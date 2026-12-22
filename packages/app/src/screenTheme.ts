/**
 * @module
 * The theme the page shows: the one Settings chose on the root, else the system's light or dark.
 * Kept apart from the views so the board's controller, which draws no React, can ask it too.
 */
import type { ThemeName } from "@notorious/ui";

/**
 * The theme the page shows: the one Settings chose on the root (`data-theme`), else Windows' light
 * or dark. Light where there is no page to ask.
 */
export function pageTheme(): ThemeName {
  if (typeof document === "undefined") return "light";
  const chosen = document.documentElement.getAttribute("data-theme");
  if (chosen === "light" || chosen === "dark") return chosen;
  const dark = typeof matchMedia === "function" &&
    matchMedia("(prefers-color-scheme: dark)").matches;
  return dark ? "dark" : "light";
}
