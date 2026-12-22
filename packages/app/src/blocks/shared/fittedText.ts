/**
 * @module
 * The page's typefaces and font version every card that fits its text reads: the sticky's, which
 * the stickies plugin fits with `stickyFittedText.ts`, and the shape's, which the shapes plugin
 * fits with `shapeFitted.ts` (#1544).
 */
import { useSyncExternalStore } from "react";
import {
  FALLBACK_THEME,
  fontsChanged,
  fontsVersion,
  onFontsChanged,
  type ThemeFonts,
} from "@notorious/canvas";

/**
 * The page's typefaces, read once their tokens are on the page.
 */
let fonts: ThemeFonts | null = null;

/**
 * The typefaces the page draws text in, as the canvas reads them (readSceneTheme), so both fit
 * with the same widths; the canvas's fallbacks where there is no page or its tokens are not on
 * it yet.
 */
export function pageFonts(): ThemeFonts {
  if (fonts !== null) return fonts;
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return FALLBACK_THEME;
  }
  const style = getComputedStyle(document.documentElement);
  const read = (token: string, fallback: string) =>
    style.getPropertyValue(token).trim() || fallback;
  const found = {
    fontSans: read("--font-sans", FALLBACK_THEME.fontSans),
    fontSerif: read("--font-serif", FALLBACK_THEME.fontSerif),
    fontMono: read("--font-mono", FALLBACK_THEME.fontMono),
    fontCanvas: read("--font-canvas", FALLBACK_THEME.fontCanvas),
    fontCanvasMono: read("--font-canvas-mono", FALLBACK_THEME.fontCanvasMono),
  };
  // Kept only once the tokens are there; until then the page is looked at again each frame, and
  // once they arrive the text fitted with the fallbacks is fitted again (#613).
  if (style.getPropertyValue("--font-sans").trim() !== "") fonts = found;
  else watchTokens();
  return found;
}

/**
 * How many frames the page is looked at for its font tokens before giving up: a few seconds.
 */
const TOKEN_FRAMES = 300;

/**
 * Whether the page is being looked at for its font tokens.
 */
let watchingTokens = false;

/**
 * Looks at the page once a frame until its font tokens are there, then says the fonts changed,
 * so every card fitted with the fallbacks fits again.
 */
function watchTokens(): void {
  if (watchingTokens || typeof requestAnimationFrame !== "function") return;
  watchingTokens = true;
  let frames = 0;
  const look = () => {
    const sans = getComputedStyle(document.documentElement).getPropertyValue("--font-sans");
    if (sans.trim() !== "") {
      watchingTokens = false;
      fontsChanged();
      return;
    }
    if (++frames < TOKEN_FRAMES) requestAnimationFrame(look);
    else watchingTokens = false;
  };
  requestAnimationFrame(look);
}

/**
 * The version of the fonts text is measured in (#613): a card or an editor that fits text calls
 * this, so it fits again whenever a font loads or the page's font tokens arrive.
 */
export function useFontsVersion(): number {
  return useSyncExternalStore(onFontsChanged, fontsVersion, fontsVersion);
}

/**
 * The fade over the last line of text clipped in its sticky or shape.
 */
export function fade(lineHeight: number): string {
  return `linear-gradient(to bottom, #000 calc(100% - ${Math.round(lineHeight)}px), transparent)`;
}
