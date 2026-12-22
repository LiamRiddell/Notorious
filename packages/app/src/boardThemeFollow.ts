/**
 * @module
 * What a board follows to keep its colors right (#613, #230): the system's light or dark theme,
 * fonts that load, Windows high contrast and more contrast, and Settings' theme on the root's
 * `data-theme`. Each change calls `onTheme`, which redraws the scene in the new colors.
 */
import { followContrast, onFontsChanged } from "@notorious/canvas";

/**
 * What following the theme holds: how to stop and the observer of the root's `data-theme`, which
 * a page without observers (tests) does not have.
 */
export interface ThemeFollowing {
  readonly stop: () => void;
  readonly watch: MutationObserver | null;
}

/**
 * Follows every change of the theme and calls `onTheme` for each.
 */
export function followThemeChanges(onTheme: () => void): ThemeFollowing {
  const colors = matchMedia("(prefers-color-scheme: dark)");
  colors.addEventListener("change", onTheme);
  const stopFonts = onFontsChanged(onTheme);
  // Windows high contrast and more contrast redraw it in their colors (#230).
  const stopContrast = followContrast(onTheme);
  const stop = () => {
    colors.removeEventListener("change", onTheme);
    stopFonts();
    stopContrast();
  };
  // Settings' theme is the root's data-theme; a page without observers (tests) skips it.
  if (typeof MutationObserver === "undefined") return { stop, watch: null };
  const watch = new MutationObserver(onTheme);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return { stop, watch };
}
