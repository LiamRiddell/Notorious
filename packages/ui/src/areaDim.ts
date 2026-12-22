/**
 * @module
 * The dim of Draw an area (#1735, design specification 4.20.2): the board outside the area drawn
 * for an export is dimmed, and the area itself is lifted a little, because a dim on a dark board
 * needs a lift and not only a darker shade. A near-black board gives a black shade nothing to
 * darken, so in dark the outside is a strong black (0.7) and the inside takes a faint light lift
 * (white at 0.06); in light the outside is a warm shade and the inside has no lift.
 *
 * The module declares three tokens of Notorious's own, at full strength, so the overlay fades the
 * dim with `opacity` and never multiplies one alpha by another: `area-dim` (the shade outside),
 * `area-lift` (the fill inside) and `area-dim-spread` (how far the shade reaches past the area,
 * longer than any window). One class, `nui-area-dim`, draws them; where the page forces colors
 * (Windows high contrast) a shadow vanishes, so the class draws the area's edge as an outline in
 * `CanvasText` instead, and the size pill and the island's buttons take system colors that keep
 * their words readable (the dark pill's text had no contrast on the forced black, which axe found).
 */
import { ArgumentError } from "@notorious/validation/errors";
import { type ThemeName, THEMES } from "./theme.ts";

/**
 * The names of the tokens this module declares, without their leading `--`.
 */
export type AreaDimToken = "area-dim" | "area-lift";

/**
 * One theme's colors of the dim.
 */
type AreaDimValues = Readonly<Record<AreaDimToken, string>>;

/**
 * The colors in each theme: a warm shade at 0.32 and no lift in light; black at 0.7 and a white
 * lift at 0.06 in dark.
 */
export const AREA_DIM_COLORS: Readonly<Record<ThemeName, AreaDimValues>> = Object.freeze({
  light: Object.freeze({ "area-dim": "rgba(20, 19, 17, 0.32)", "area-lift": "transparent" }),
  dark: Object.freeze({
    "area-dim": "rgba(0, 0, 0, 0.7)",
    "area-lift": "rgba(255, 255, 255, 0.06)",
  }),
});

/**
 * How far the shade reaches past the area: farther than any window is wide.
 */
export const AREA_DIM_SPREAD = "100vmax";

/**
 * The class that draws the dim on a box the size of the area.
 */
export const AREA_DIM_CLASS = "nui-area-dim";

/**
 * Options for `areaDimCss()`.
 */
export interface AreaDimCssOptions {
  /**
   * Also apply the dark values when the system is dark and the page has not chosen light with
   * `data-theme`, as `tokensCss({ followSystem: true })` does for the kit's colors.
   */
  readonly followSystem?: boolean;
}

/**
 * The declarations of one theme, one per line.
 */
function declarations(theme: ThemeName, indent: string): string {
  return Object.entries(AREA_DIM_COLORS[theme])
    .map(([name, value]) => `${indent}--${name}: ${value};`)
    .join("\n");
}

/**
 * The class: the lift inside, the shade outside as a shadow that spreads past the area. Under
 * forced colors the shadow is not drawn, so the area's edge is an outline in `CanvasText`.
 */
const AREA_DIM_RULE = `.${AREA_DIM_CLASS} {\n  background: var(--area-lift);\n` +
  `  box-shadow: 0 0 0 var(--area-dim-spread) var(--area-dim);\n}\n` +
  `@media (forced-colors: active) {\n  .${AREA_DIM_CLASS} {\n    box-shadow: none;\n` +
  `    outline: var(--stroke-emphasis) solid CanvasText;\n  }\n` +
  `  [data-draw-size], [data-draw-island] .nui-button { forced-color-adjust: none; }\n` +
  `  [data-draw-size] { background: Highlight; color: HighlightText; }\n` +
  `  [data-draw-island] .nui-button { background: ButtonFace; color: ButtonText;\n` +
  `    border: var(--stroke-hairline) solid ButtonText; }\n}\n`;

/**
 * The tokens and the class as CSS, for the page's style after `tokensCss()`: the light values on
 * `:root` and `[data-theme="light"]`, the dark on `[data-theme="dark"]` (and under a dark system
 * with `followSystem`), the spread on `:root`, then the class.
 */
export function areaDimCss(options: AreaDimCssOptions = {}): string {
  if (typeof options !== "object" || options === null) {
    throw new ArgumentError({ message: "areaDimCss takes an options object" });
  }
  const [light, dark] = THEMES;
  const system = options.followSystem === true
    ? `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${
      declarations(dark, "    ")
    }\n  }\n}\n`
    : "";
  return `:root, [data-theme="light"] {\n${declarations(light, "  ")}\n}\n` +
    `[data-theme="dark"] {\n${declarations(dark, "  ")}\n}\n` + system +
    `:root {\n  --area-dim-spread: ${AREA_DIM_SPREAD};\n}\n` + AREA_DIM_RULE;
}
