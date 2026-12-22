/**
 * @module
 * The board's colors in a theme other than the one on screen (#236), for a picture painted light
 * or dark whatever the screen shows. The tokens are read from a probe element marked with the
 * theme, as the root is when Settings chooses one, so the picture's colors are the theme's own.
 */
import { readSceneTheme, type SceneTheme } from "@notorious/canvas";
import type { PictureTheme } from "./agentPictures.ts";

/**
 * What reading a theme's tokens needs from the page.
 */
export interface ThemePage {
  /**
   * Answers `read`'s result with a probe marked `data-theme="name"` in the page, removed after.
   */
  probe<Result>(name: PictureTheme, read: (token: (name: string) => string) => Result): Result;
}

/**
 * The page's own: a hidden element under the body, read through getComputedStyle.
 */
const DOCUMENT_PAGE: ThemePage = {
  probe: (name, read) => {
    const probe = document.createElement("div");
    probe.setAttribute("data-theme", name);
    probe.setAttribute("aria-hidden", "true");
    probe.style.display = "none";
    document.body.append(probe);
    try {
      const style = getComputedStyle(probe);
      return read((token) => style.getPropertyValue(token));
    } finally {
      probe.remove();
    }
  },
};

/**
 * The scene's colors in theme `name`, or null where the page has no document to read them from.
 */
export function themeNamed(
  name: PictureTheme,
  page: ThemePage | null = defaultPage(),
): SceneTheme | null {
  if (page === null) return null;
  return page.probe(name, (read) => readSceneTheme(read));
}

/**
 * The document's page, or null outside one (tests).
 */
function defaultPage(): ThemePage | null {
  return typeof document === "undefined" ? null : DOCUMENT_PAGE;
}
