/**
 * @module
 * The board's background as the page draws it (#222, ADR-0254). A board stores the name of one of
 * eleven backgrounds, or none; here the name in the theme on screen becomes the ground color, the
 * grid dots and the ink for what is drawn straight on the ground, and those are handed to the
 * three places that draw a ground: the canvas host's custom properties (`--canvas`,
 * `--canvas-dot`, `--ground-ink`), the scene's theme (`canvas`, `groundInk`) and the image export.
 *
 * ```mermaid
 * flowchart LR
 *   NAME["background: a name, or none"] --> LOOK["groundLook: ground, dot, ink in a theme"]
 *   LOOK --> HOST["The host's custom properties:<br/>ground, grid dots, text blocks, strokes"]
 *   LOOK --> SCENE["sceneWithGround: the scene's canvas and groundInk"]
 *   LOOK --> IMAGE["Image export: the ground it is painted on"]
 *   LOOK --> CHECKS["Contrast warnings: measured against the ground"]
 * ```
 */
import type { SceneTheme } from "@notorious/canvas";
import { customInk } from "@notorious/model/blocks";
import { boardGround, type ThemeName } from "@notorious/ui";

/**
 * A background in one theme, each a `#rrggbb`: the ground, the grid dots on it and the ink for
 * what is drawn straight on it (black or white, whichever reads better).
 */
export interface GroundLook {
  readonly ground: string;
  readonly dot: string;
  readonly ink: string;
}

/**
 * A background's colors in `theme`, or null for none and for any name that is no background (a
 * name a later build added, a prototype word), which draws the theme's own ground.
 */
export function groundLook(name: unknown, theme: ThemeName): GroundLook | null {
  const found = boardGround(name, theme);
  if (found === undefined) return null;
  return { ground: found.ground, dot: found.dot, ink: customInk(found.ground) };
}

/**
 * A `#rrggbb` as the number the scene draws with.
 */
function numberOf(hex: string): number {
  return Number.parseInt(hex.slice(1), 16);
}

/**
 * The scene's theme with the ground's color as its canvas and the ground's ink for what sits
 * straight on it; the theme itself for no ground.
 */
export function sceneWithGround(theme: SceneTheme, look: GroundLook | null): SceneTheme {
  if (look === null) return theme;
  return { ...theme, canvas: numberOf(look.ground), groundInk: numberOf(look.ink) };
}

/**
 * The custom properties the canvas host takes for a ground: the kit's `--canvas` and
 * `--canvas-dot`, which its own rule and the grid read, and `--ground-ink`, which a text block and
 * a pen stroke read.
 */
export const GROUND_PROPERTIES = Object.freeze(
  ["--canvas", "--canvas-dot", "--ground-ink"] as const,
);

/**
 * The value each of `GROUND_PROPERTIES` takes for a ground.
 */
export function groundValues(look: GroundLook): Readonly<Record<string, string>> {
  return { "--canvas": look.ground, "--canvas-dot": look.dot, "--ground-ink": look.ink };
}

/**
 * The rule that hands a ground's ink to a text block's words: while the host carries a ground
 * (`data-ground`), a text block reads its text in `--ground-ink`. A color the block sets itself is
 * written on the block's own style, which outranks this rule.
 */
export const BOARD_GROUND_CSS =
  `.nui-canvas[data-ground] .nui-text-block { --foreground: var(--ground-ink); color: var(--ground-ink); }`;

/**
 * What painting a ground needs of the canvas host: its inline style and its attributes.
 */
export interface GroundHost {
  readonly style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): unknown;
  };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/**
 * Puts a ground on the canvas host, or takes it off with null: its custom properties and the
 * `data-ground` mark the rule above reads.
 */
export function paintGround(
  host: GroundHost,
  look: GroundLook | null,
  name: string | null,
): void {
  if (look === null) {
    for (const property of GROUND_PROPERTIES) host.style.removeProperty(property);
    host.removeAttribute("data-ground");
    return;
  }
  for (const [property, value] of Object.entries(groundValues(look))) {
    host.style.setProperty(property, value);
  }
  host.setAttribute("data-ground", name ?? "");
}
