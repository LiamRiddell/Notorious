/**
 * @module
 * Each cap's icon (#90, ADR-0100), drawn from the model's own cap geometry (`placeCap`) so the
 * toolbar's cap pickers show the cap a line is drawn with, never a near icon: a short line with the
 * cap at its right end (an end cap) or its left (a start cap), every part filled as the kit's icons
 * fill, an open cap's outline drawn as a line around an empty inside. The drawings are registered
 * with the kit as `ms:cap_end_<cap>` and `ms:cap_start_<cap>`, with each line type's icon
 * (`ms:line_straight`, `ms:line_elbowed`, `ms:line_curved`, #57, #85), each label orientation's
 * (`ms:text_horizontal`, `ms:text_aligned`, #108), once, when this module loads. Reverse direction and
 * the flow picker draw the kit's own `swap-horiz` and `activity` (ADR-0420).
 *
 * ```mermaid
 * flowchart LR
 *   CAP["placeCap at the icon's size"] --> PARTS["Line, solid outlines, open outlines, runs"]
 *   PARTS -->|"iconBands"| PATH["Path data in Material's box"]
 *   PATH -->|"Nui.Icon.register"| ICON["ms:cap_end_stealth, …"]
 * ```
 */
import {
  CONNECTOR_CAPS,
  type ConnectorCap,
  curvePoint,
  LABEL_ORIENTATIONS,
  type LabelOrientation,
  placeCap,
} from "@notorious/model/blocks";
import { ICON_LINE } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import { band, type BandPoint, piece, stroke } from "@notorious/app/plugin";

/**
 * The line's half width in the icon's box: half the set's one line, `ICON_LINE` (1.5 pixels at the icon's 24).
 */
const HALF_LINE = ICON_LINE / 2;

/**
 * The width the cap is worked out at: wider than the icon's line, so a cap reads at 24 pixels as
 * the reference whiteboard's pickers draw it, larger than on a thin line.
 */
const CAP_WIDTH = 104;

/**
 * Where the icon's line runs: across the middle of Material's box, 120 in from either side.
 */
const LINE_Y = -480;
const NEAR = 120;
const FAR = 840;

/**
 * Which end of a line a cap is on.
 */
export type CapEnd = "start" | "end";

/**
 * A cap's icon drawing: its line and the cap at one end, as path data in Material's box.
 */
export function capDrawing(cap: ConnectorCap, end: CapEnd): string {
  const right = end === "end";
  const tip: BandPoint = { x: right ? FAR : NEAR, y: LINE_Y };
  const ux = right ? 1 : -1;
  // In the room a cap has on a line twice the icon's.
  const placed = placeCap(cap, tip, ux, 0, CAP_WIDTH, FAR - NEAR);
  const stop = { x: tip.x - ux * placed.inset, y: LINE_Y };
  const from = { x: right ? NEAR : FAR, y: LINE_Y };
  const parts = [band(from, stop, HALF_LINE)];
  const drawing = placed.drawing;
  if (drawing !== null) {
    for (const outline of drawing.solid) parts.push(piece(outline));
    for (const outline of drawing.hollow) parts.push(...stroke(outline, true, HALF_LINE));
    for (const run of drawing.strokes) parts.push(...stroke(run, false, HALF_LINE));
  }
  return parts.filter((part) => part !== "").join("");
}

/**
 * The icon of a curved line: the S the model's own curve makes between the icon's ends, leaving
 * and arriving level, cut into eight pieces.
 */
function curvedRun(): BandPoint[] {
  const start = { x: NEAR, y: -NEAR - 120 };
  const end = { x: FAR, y: -FAR + 120 };
  const controls = [{ x: 480, y: start.y }, { x: 480, y: end.y }] as const;
  return Array.from({ length: 9 }, (_, step) => curvePoint(start, controls, end, step / 8));
}

/**
 * Each line type's icon drawing as path data in Material's box: a line from the bottom left to the
 * top right, straight, turning at right angles or curving, as the reference whiteboard's line type
 * picker draws them.
 */
const SHAPE_RUNS: Readonly<Record<"straight" | "elbowed" | "curved", readonly BandPoint[]>> = Object
  .freeze({
    straight: [{ x: NEAR + 40, y: -NEAR - 40 }, { x: FAR - 40, y: -FAR + 40 }],
    elbowed: [
      { x: NEAR, y: -NEAR - 120 },
      { x: 480, y: -NEAR - 120 },
      { x: 480, y: -FAR + 120 },
      { x: FAR, y: -FAR + 120 },
    ],
    curved: curvedRun(),
  });

/**
 * Each label orientation's icon drawing (#108): a line from the bottom left to the top right with
 * a bar of text across its middle, level, or along it and turned with it.
 */
function textDrawing(orientation: LabelOrientation): string {
  const line = stroke(SHAPE_RUNS.straight, false, HALF_LINE).join("");
  if (orientation === "horizontal") {
    return line + band({ x: 300, y: -480 }, { x: 660, y: -480 }, 72);
  }
  // Along the line, lifted off it to its upper left as a turned label reads.
  return line + band({ x: 290, y: -450 }, { x: 510, y: -670 }, 72);
}

/**
 * The kit icon name a label orientation is drawn as (#108).
 */
export function textIcon(orientation: LabelOrientation): string {
  return `ms:text_${orientation}`;
}

/**
 * The line types the toolbar offers.
 */
export type ShownShape = keyof typeof SHAPE_RUNS;

/**
 * The kit icon name a line type is drawn as.
 */
export function shapeIcon(shape: ShownShape): string {
  return `ms:line_${shape}`;
}

/**
 * The kit icon name a cap at one end is drawn as.
 */
export function capIcon(cap: ConnectorCap, end: CapEnd): string {
  return `ms:cap_${end}_${cap}`;
}

/**
 * The kit icon name of Reverse direction.
 */
export const REVERSE_ICON = "swap-horiz";

/**
 * The kit icon name of the flow picker (#514).
 */
export const FLOW_ICON = "activity";

/**
 * Registers every cap's icon at both ends, each line type's and each label orientation's, with the kit; the kit
 * keeps the first drawing for a name, so a second call adds nothing.
 */
export function registerCapIcons(): number {
  const drawings: Record<string, string> = {};
  for (const cap of CONNECTOR_CAPS) {
    for (const end of ["start", "end"] as const) {
      drawings[`cap_${end}_${cap}`] = capDrawing(cap, end);
    }
  }
  for (const [shape, run] of Object.entries(SHAPE_RUNS)) {
    drawings[`line_${shape}`] = stroke(run, false, HALF_LINE).join("");
  }
  for (const orientation of LABEL_ORIENTATIONS) {
    drawings[`text_${orientation}`] = textDrawing(orientation);
  }
  return Nui.Icon.register(drawings);
}

registerCapIcons();
