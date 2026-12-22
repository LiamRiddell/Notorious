/**
 * @module
 * The board in Windows high contrast and with more contrast asked for (#230, ADR-0114). Forced
 * colors repaint the page's elements in the system's colors but never the custom properties the
 * scene reads, so without this the canvas would keep the brand's colors. With
 * `(forced-colors: active)` the scene draws in system colors instead: the canvas, cards, stickies
 * and frames in `Canvas` edged and written in `CanvasText`, the selection, its handles' edge, the
 * guides, the marquee and others' cursors in `Highlight`, padlocks in `Mark`, and every palette
 * color as `Canvas` with `CanvasText` ink, and a note's syntax colors and icon in `CanvasText` with
 * its quiet words in `GrayText` (#1227). With `(prefers-contrast: more)` the selection's
 * outlines are 2 pixels wide. The page's reading follows both queries as they change.
 *
 * ```mermaid
 * flowchart LR
 *   TOKENS["Design tokens"] --> READ["readSceneTheme"]
 *   READ --> FORCED{"forced-colors?"}
 *   FORCED -->|"yes"| SYSTEM["System colors: Canvas, CanvasText, Highlight, Mark"]
 *   FORCED -->|"no"| MORE{"prefers-contrast: more?"}
 *   SYSTEM --> MORE
 *   MORE -->|"yes"| WIDE["2 pixel selection"]
 * ```
 */
import { type ContrastPolicy, contrastPolicy } from "@notorious/ui/motion";
import {
  cssColorToNumber,
  type OverlayTokens,
  readSceneTheme,
  type SceneTheme,
  SYNTAX_CATEGORIES,
} from "./sceneTheme.ts";
import { FALLBACK_OVERLAY, FALLBACK_STICKY_PAPER } from "./sceneThemeFallback.ts";

/**
 * The system colors the board is drawn in under forced colors.
 */
export const SYSTEM_COLORS = Object.freeze(
  ["Canvas", "CanvasText", "Highlight", "HighlightText", "GrayText", "Mark"] as const,
);

/**
 * One system color.
 */
export type SystemColor = (typeof SYSTEM_COLORS)[number];

/**
 * Windows' High Contrast Black, used when a system color cannot be read.
 */
const SYSTEM_FALLBACK: Readonly<Record<SystemColor, number>> = Object.freeze({
  Canvas: 0x000000,
  CanvasText: 0xffffff,
  Highlight: 0x1aebff,
  HighlightText: 0x000000,
  GrayText: 0x3ff23f,
  Mark: 0xffff00,
});

/**
 * `theme` drawn in system colors, as `system` reads them; a color it cannot read takes High
 * Contrast Black's.
 */
export function forcedSceneTheme(
  theme: SceneTheme,
  system: (color: SystemColor) => number | undefined,
): SceneTheme {
  const color = (name: SystemColor) => system(name) ?? SYSTEM_FALLBACK[name];
  const [canvas, text, highlight] = [color("Canvas"), color("CanvasText"), color("Highlight")];
  // Every palette color reads as the page: Canvas behind, CanvasText on it.
  const palette = new Map([...theme.palette.keys()].map((name) => [
    name,
    Object.freeze({ fill: canvas, ink: text }),
  ]));
  // Every sticky is edged in CanvasText, whatever its color's tone.
  const toneBorders = new Map([...theme.toneBorders.keys()].map((tone) => [tone, text]));
  const stickyPaper = forcedStickyPaper(theme.stickyPaper ?? FALLBACK_STICKY_PAPER, canvas, text);
  // A note's expression reads in CanvasText whatever its parts, as the page's forced colors draw it.
  const note = Object.freeze({
    syntax: new Map(SYNTAX_CATEGORIES.map((category) => [category, text])),
    icon: text,
    subtle: color("GrayText"),
    strip: canvas,
  });
  return {
    ...theme,
    // Surfaces in Canvas, their text and edges in CanvasText, what is chosen in Highlight.
    card: canvas,
    cardForeground: text,
    border: text,
    sticky: canvas,
    stickyForeground: text,
    frameBorder: text,
    frameFill: canvas,
    frameLabel: text,
    selection: highlight,
    find: color("Mark"),
    assistant: highlight,
    guide: highlight,
    connector: text,
    muted: color("GrayText"),
    // A skeleton's bars read as quiet text, as the page's forced colors draw them.
    skeleton: color("GrayText"),
    result: text,
    error: text,
    peers: [highlight],
    palette,
    toneBorders,
    note,
    canvas,
    handle: canvas,
    lock: color("Mark"),
    overlay: forcedOverlay(theme.overlay ?? FALLBACK_OVERLAY, color),
    stickyPaper,
  };
}

/**
 * A sticky's paper in system colors: every paper color is Canvas with CanvasText on it, edged in
 * CanvasText, with no lift or wash (ADR-0442); its corner radius is kept.
 */
function forcedStickyPaper(
  paper: NonNullable<SceneTheme["stickyPaper"]>,
  canvas: number,
  text: number,
): NonNullable<SceneTheme["stickyPaper"]> {
  return Object.freeze({
    colors: new Map([...paper.colors.keys()].map((name) => [
      name,
      Object.freeze({ fill: canvas, ink: text }),
    ])),
    lift: [],
    radius: paper.radius,
    wash: Object.freeze({ color: canvas, alpha: 0 }),
    edge: text,
  });
}

/**
 * The overlay's marks in system colors: handles in Canvas edged in Highlight with no drop, fills
 * of Highlight at their own opacity, and HighlightText on a pill; the sizes are kept.
 */
function forcedOverlay(
  overlay: OverlayTokens,
  color: (name: SystemColor) => number,
): OverlayTokens {
  const [canvas, highlight] = [color("Canvas"), color("Highlight")];
  return {
    ...overlay,
    handle: canvas,
    handleStroke: highlight,
    handleShadow: { color: canvas, alpha: 0 },
    selectionFill: { color: highlight, alpha: overlay.selectionFill.alpha },
    selectionFillStrong: { color: highlight, alpha: overlay.selectionFillStrong.alpha },
    assistantSoft: { color: highlight, alpha: overlay.assistantSoft.alpha },
    selectionSoft: canvas,
    selectionForeground: color("HighlightText"),
    warningSoft: canvas,
    warning: color("CanvasText"),
    success: color("CanvasText"),
    danger: color("CanvasText"),
  };
}

/**
 * `theme` for more contrast: the selection's outlines 2 pixels wide.
 */
export function moreContrastTheme(theme: SceneTheme): SceneTheme {
  return { ...theme, selectionWidth: 2 };
}

/**
 * The contrast the system asks for now.
 */
export interface Contrast {
  readonly forced: boolean;
  readonly more: boolean;
}

/**
 * A media query as the contrast reading uses it: whether it matches, and its change event.
 */
export interface ContrastQuery {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

/**
 * The page the contrast is read from: the window, or a test's stand-in.
 */
export interface ContrastPage {
  readonly matchMedia?: (query: string) => ContrastQuery;
}

/**
 * Whether the page is in forced colors, and whether it asks for more contrast, by the system's own
 * request or by the person's More contrast setting (`policy`, #2964); neither where the page
 * cannot say.
 */
export function pageContrast(
  page: ContrastPage = globalThis,
  policy: Pick<ContrastPolicy, "more"> = contrastPolicy,
): Contrast {
  const matches = (query: string) => page.matchMedia?.(query).matches === true;
  return {
    forced: matches("(forced-colors: active)"),
    more: matches("(prefers-contrast: more)") || policy.more(),
  };
}

/**
 * Reads a system color as the page draws it, through a probe element, or undefined when it
 * cannot.
 */
export function readSystemColor(color: SystemColor): number | undefined {
  if (typeof document === "undefined" || document.body === null) return undefined;
  const probe = document.createElement("span");
  probe.style.color = color;
  probe.style.display = "none";
  document.body.append(probe);
  const read = getComputedStyle(probe).color;
  probe.remove();
  return cssColorToNumber(read);
}

/**
 * The scene's theme as the page asks for it: the tokens, in system colors under forced colors,
 * with wider selection lines when more contrast is asked for.
 */
export function pageSceneTheme(
  read: (token: string) => string,
  contrast: Contrast = pageContrast(),
  system: (color: SystemColor) => number | undefined = readSystemColor,
): SceneTheme {
  const theme = readSceneTheme(read);
  const colored = contrast.forced ? forcedSceneTheme(theme, system) : theme;
  return contrast.more ? moreContrastTheme(colored) : colored;
}

/**
 * Calls `changed` whenever forced colors or more contrast turn on or off, the More contrast
 * setting included (#2964); answers the function that stops listening.
 */
export function followContrast(
  changed: () => void,
  page: ContrastPage = globalThis,
  policy: Pick<ContrastPolicy, "subscribe"> = contrastPolicy,
): () => void {
  const queries = ["(forced-colors: active)", "(prefers-contrast: more)"]
    .flatMap((query) => page.matchMedia?.(query) ?? []);
  for (const query of queries) query.addEventListener("change", changed);
  const stopPolicy = policy.subscribe(changed);
  return () => {
    for (const query of queries) query.removeEventListener("change", changed);
    stopPolicy();
  };
}
