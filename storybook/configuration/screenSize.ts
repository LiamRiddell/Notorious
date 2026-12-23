/**
 * @module
 * The screen sizes a story can name (#3146, pitfall P9): a story cannot resize the window, so it
 * names a size in its parameters (`parameters.screenSize`) and the preview draws it in that size on
 * the same page. `small` is a window of 800 by 600; `zoomed` is a window of 1200 by 900 at 200
 * percent zoom, which leaves 600 by 450 CSS pixels. The page's body is given the size and made the
 * containing block of the fixed layers that dialogs and toasts draw in, so they stay inside it. The
 * layout of a window at that zoom is the layout of a window of the smaller size at 100 percent, so
 * the zoom is not applied to the page again: a rectangle read in a play is in CSS pixels, as in the
 * app, where a window zoom changes the device pixel ratio and no rectangle. A story that names
 * none, or a name that is not one of these, is drawn as before.
 */

/**
 * One size: the window's width and height on screen and the zoom factor.
 */
export interface ScreenSize {
  readonly width: number;
  readonly height: number;
  readonly zoom: number;
}

/**
 * The names a story may use and what each draws.
 */
export const SCREEN_SIZES: Readonly<Record<"small" | "zoomed", ScreenSize>> = Object.freeze({
  small: Object.freeze({ width: 800, height: 600, zoom: 1 }),
  zoomed: Object.freeze({ width: 1200, height: 900, zoom: 2 }),
});

/**
 * The size a story's parameters name, or null when it names none or an unknown one. Only the
 * story's own `screenSize` is read, so a prototype name names nothing.
 */
export function screenSizeOf(parameters: unknown): ScreenSize | null {
  if (typeof parameters !== "object" || parameters === null) return null;
  const named = Object.hasOwn(parameters, "screenSize")
    ? Object.getOwnPropertyDescriptor(parameters, "screenSize")?.value
    : undefined;
  if (named === "small") return SCREEN_SIZES.small;
  return named === "zoomed" ? SCREEN_SIZES.zoomed : null;
}

/**
 * The styles of an element the size is applied to: the page's body, or a stand-in in tests.
 */
export interface StyledElement {
  readonly style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): string;
  };
}

/**
 * The properties the size writes to the body.
 */
const BODY_PROPERTIES = ["width", "height", "min-height", "overflow", "transform"] as const;

/**
 * Draws the page in `size`, or back at its own size when `size` is null: the body gets the CSS size
 * (the window's size divided by the zoom, as a zoomed window leaves less room), hides what runs
 * past it, keeps that height against a taller minimum the page may set, and takes a transform so
 * the fixed layers inside it are placed against it. Nothing is zoomed on the page itself, so the
 * root is not touched.
 */
export function applyScreenSize(
  body: StyledElement,
  size: ScreenSize | null,
): void {
  if (size === null) {
    for (const name of BODY_PROPERTIES) body.style.removeProperty(name);
    return;
  }
  body.style.setProperty("width", `${size.width / size.zoom}px`);
  body.style.setProperty("height", `${size.height / size.zoom}px`);
  // Vitest's browser page gives the body `min-height: 100vh`, which wins over a `height` and drew
  // every size as tall as the test window (900 pixels) while the width held (#4008), so a story
  // that needs the window short saw a tall one. A minimum of the size's own height keeps it.
  body.style.setProperty("min-height", `${size.height / size.zoom}px`);
  body.style.setProperty("overflow", "hidden");
  body.style.setProperty("transform", "translateZ(0)");
}
