/**
 * @module
 * The line tool's presets (#73), as the reference whiteboard's Shapes and lines menu lists them:
 * Line (straight, no caps, L), Arrow (straight, an arrow at its end), Elbow arrow (elbowed, an
 * arrow at its end), Curved arrow (curved, an arrow at its end, parity_15) and Divider (straight,
 * no caps, 2 units, Shift holding it level or upright). Each is a choice in the
 * Line slot's flyout, the last one picked kept as a slot's choice is; a line drawn with the tool
 * takes the preset's style, and the line being drawn is shown in it. With no preset chosen the
 * tool draws as before: an elbowed line with an arrow at its end. Each preset's icon is drawn
 * here and registered with the kit as `ms:line_<preset>`, once, when this module loads.
 */
import type { ConnectorStyle } from "@notorious/protocol";
import { ICON_LINE } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import type { ToolVariant } from "./blocks/shared/contract.ts";
import { piece, stroke } from "./blocks/shared/iconBands.ts";
import { translate } from "./language.ts";

/**
 * One preset: its flyout choice, the style a line drawn with it takes, and the angle Shift holds
 * it to, in degrees.
 */
export interface LinePreset extends ToolVariant {
  readonly style: ConnectorStyle;
  readonly snap: 45 | 90;
}

/**
 * The presets, in the flyout's order. Each label is read when the flyout draws, in the language
 * shown then, and not when this file loads.
 */
export const LINE_PRESETS: readonly LinePreset[] = Object.freeze([
  Object.freeze({
    id: "line",
    get label() {
      return translate("lp.line");
    },
    icon: "ms:line_line",
    key: "L",
    style: Object.freeze({ shape: "straight", startCap: "none", endCap: "none" } as const),
    snap: 45,
  }),
  Object.freeze({
    id: "arrow",
    get label() {
      return translate("lp.arrow");
    },
    icon: "ms:line_arrow",
    style: Object.freeze({ shape: "straight", startCap: "none", endCap: "stealth" } as const),
    snap: 45,
  }),
  Object.freeze({
    id: "elbow",
    get label() {
      return translate("lp.elbow");
    },
    icon: "ms:line_elbow",
    style: Object.freeze({ shape: "elbowed", startCap: "none", endCap: "stealth" } as const),
    snap: 45,
  }),
  Object.freeze({
    id: "curved",
    get label() {
      return translate("lp.curved");
    },
    icon: "ms:line_curved",
    style: Object.freeze({ shape: "curved", startCap: "none", endCap: "stealth" } as const),
    snap: 45,
  }),
  Object.freeze({
    id: "divider",
    get label() {
      return translate("lp.divider");
    },
    icon: "ms:line_divider",
    style: Object.freeze(
      {
        shape: "straight",
        startCap: "none",
        endCap: "none",
        width: 2,
      } as const,
    ),
    snap: 90,
  }),
]);

/**
 * The style a line drawn with the tool's `choice` takes, or undefined for no preset (an elbowed
 * line with an arrow, as `board.connector.add` makes it). A choice that is no preset is none.
 */
export function linePresetStyle(choice: string | undefined): ConnectorStyle | undefined {
  return LINE_PRESETS.find((preset) => preset.id === choice)?.style;
}

/**
 * The angle Shift holds a line drawn with `choice` to: 90 degrees for a divider, 45 for the rest
 * and for none.
 */
export function lineSnapStep(choice: string | undefined): 45 | 90 {
  return LINE_PRESETS.find((preset) => preset.id === choice)?.snap ?? 45;
}

/**
 * The icon's box, and the line's half width in it: half the set's one line, `ICON_LINE` (1.5 pixels at 24).
 */
const BOX = 960;
const HALF = ICON_LINE / 2;

/**
 * An arrowhead at `tip`, pointing along `from` to `tip`, as a filled triangle.
 */
function arrowhead(from: readonly [number, number], tip: readonly [number, number]): string {
  const [fx, fy] = from;
  const [tx, ty] = tip;
  const length = Math.hypot(tx - fx, ty - fy) || 1;
  const ux = (tx - fx) / length;
  const uy = (ty - fy) / length;
  const back = 200;
  const wide = 120;
  return piece([
    { x: tx, y: ty },
    { x: tx - ux * back - uy * wide, y: ty - uy * back + ux * wide },
    { x: tx - ux * back + uy * wide, y: ty - uy * back - ux * wide },
  ]);
}

/**
 * Each preset's drawing in Material's box (y from -960 to 0): a diagonal for Line and Arrow, a
 * right-angled run for Elbow arrow, a level rule for Divider.
 */
export function linePresetDrawings(): Record<string, { d: string; filled: string }> {
  // Line and Arrow run corner to corner; Arrow's shaft stops short of its head.
  const low: [number, number] = [200, -200];
  const high: [number, number] = [760, -760];
  const diagonal = stroke([{ x: low[0], y: low[1] }, { x: high[0], y: high[1] }], false, HALF);
  const arrowStop: [number, number] = [640, -640];
  const shaft = stroke(
    [{ x: low[0], y: low[1] }, { x: arrowStop[0], y: arrowStop[1] }],
    false,
    HALF,
  );
  // Elbow arrow runs along, up, then along again to its head; Divider is a level rule.
  const elbow = stroke(
    [{ x: 160, y: -240 }, { x: 480, y: -240 }, { x: 480, y: -640 }, {
      x: 680,
      y: -640,
    }],
    false,
    HALF,
  );
  const level = stroke([{ x: 120, y: -BOX / 2 }, { x: 840, y: -BOX / 2 }], false, HALF);
  // Curved arrow bows from the bottom left up to its head at the top right.
  const curve = stroke(
    [{ x: 200, y: -200 }, { x: 260, y: -460 }, { x: 420, y: -620 }, { x: 640, y: -680 }],
    false,
    HALF,
  );
  const drawing = (parts: readonly string[]) => ({ d: parts.join(""), filled: parts.join("") });
  return {
    line_line: drawing(diagonal),
    line_arrow: drawing([...shaft, arrowhead(low, high)]),
    line_elbow: drawing([...elbow, arrowhead([480, -640], [840, -640])]),
    line_curved: drawing([...curve, arrowhead([420, -660], [800, -700])]),
    line_divider: drawing(level),
  };
}

/**
 * Registers the presets' icons with the kit; answers how many it took.
 */
export function registerLinePresetIcons(): number {
  return Nui.Icon.register(linePresetDrawings());
}

registerLinePresetIcons();
