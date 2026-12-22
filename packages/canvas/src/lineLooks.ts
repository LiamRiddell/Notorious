/**
 * @module
 * How each connector looks as the canvas draws it (ADR-0100): its style read whole (each field
 * it leaves out at its default), its color in the theme (`auto` the theme's connector color, a
 * palette name the theme's value of it, a hex code as it is), and the key of its group, the
 * connectors drawn alike in one pass. The scene, the canvas over the cards and an image of the
 * selection all group and color lines here, so a line looks the same in each.
 *
 * ```mermaid
 * flowchart LR
 *   STYLE["A connector's style"] --> RESOLVED["Every field read"]
 *   RESOLVED --> KEY["Group key: color, width, opacity"]
 *   RESOLVED --> COLOR["Theme color"]
 *   KEY & COLOR --> GROUPS["LineGroup: paths drawn alike"]
 * ```
 */
import {
  CONNECTOR_STYLE_DEFAULTS,
  type ConnectorPath,
  type ConnectorStyle,
  type ConnectorStylePatch,
  resolveConnectorStyle,
  type ResolvedConnectorStyle,
} from "@notorious/model/blocks";
import type { LineGroup } from "./connectorDrawing.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * A connector's style with a preview's patch over it: each field the patch sets is shown, and
 * each it resets with null shows its default.
 */
export function previewedStyle(
  style: ConnectorStyle | undefined,
  patch: ConnectorStylePatch,
): ResolvedConnectorStyle {
  const now = resolveConnectorStyle(style);
  const defaults = CONNECTOR_STYLE_DEFAULTS;
  return {
    shape: shownField(patch.shape, now.shape, defaults.shape),
    startCap: shownField(patch.startCap, now.startCap, defaults.startCap),
    endCap: shownField(patch.endCap, now.endCap, defaults.endCap),
    stroke: shownField(patch.stroke, now.stroke, defaults.stroke),
    width: shownField(patch.width, now.width, defaults.width),
    color: shownField(patch.color, now.color, defaults.color),
    opacity: shownField(patch.opacity, now.opacity, defaults.opacity),
    flow: shownField(patch.flow, now.flow, defaults.flow),
    jumps: shownField(patch.jumps, now.jumps, defaults.jumps),
    avoid: shownField(patch.avoid, now.avoid, defaults.avoid),
  };
}

/**
 * One field as a preview shows it: the patch's value, the default for null, or the value now.
 */
function shownField<Value>(patched: Value | null | undefined, now: Value, fallback: Value): Value {
  if (patched === null) return fallback;
  return patched === undefined ? now : patched;
}

/**
 * A line's color as a number, as Pixi takes it: the theme's connector color for `auto` and for
 * anything the theme does not hold, a palette color's value in the theme, a hex code as it is.
 */
export function lineColor(theme: SceneTheme, color: string): number {
  if (/^#[0-9a-f]{6}$/.test(color)) return Number.parseInt(color.slice(1), 16);
  return theme.palette.get(color)?.fill ?? theme.connector;
}

/**
 * A color number as CSS takes it.
 */
export function cssLineColor(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, "0")}`;
}

/**
 * The key of the group a connector is drawn in: every connector with the same color, width,
 * opacity and ends is drawn in one pass (a dash is in its path). The default look's key is empty.
 */
export function lineGroupKey(style: ResolvedConnectorStyle): string {
  const plain = style.color === "auto" && style.width === 2 && style.opacity === 1;
  if (plain && style.stroke !== "dotted") return "";
  // A dotted line's round ends split it from the rest; a dashed one draws as a solid one does.
  const ends = style.stroke === "dotted" ? " round" : "";
  return `${style.color} ${style.width} ${style.opacity}${ends}`;
}

/**
 * One path and the style it is drawn in.
 */
export interface StyledPath {
  readonly path: ConnectorPath;
  readonly style: ResolvedConnectorStyle;
  /**
   * The rectangles a picture shows the line in, where clipping frames cut it (#1102); left out
   * for a line that shows whole.
   */
  readonly clip?: readonly { x: number; y: number; w: number; h: number }[];
}

/**
 * Paths grouped by look, each group in its theme color at its paths' width, in the order the
 * groups were first met.
 */
export function lineGroups(paths: Iterable<StyledPath>, theme: SceneTheme): LineGroup[] {
  const groups = new Map<string, { paths: ConnectorPath[]; style: ResolvedConnectorStyle }>();
  for (const { path, style } of paths) {
    const key = `${lineGroupKey(style)} ${path.width}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { paths: [path], style });
    else group.paths.push(path);
  }
  return [...groups.values()].map(({ paths: grouped, style }) => ({
    paths: grouped,
    width: grouped[0]?.width ?? style.width,
    color: cssLineColor(lineColor(theme, style.color)),
    opacity: style.opacity,
    round: style.stroke === "dotted",
  }));
}
