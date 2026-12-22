/**
 * @module
 * How the canvas draws a stroke (#167, ADR-0106): its points scaled into its box
 * (`strokePointsInBox`) and turned into a filled outline by perfect-freehand behind the canvas's
 * own `freehandOutline`, in its ink: the theme's foreground unless it names a color, opaque for
 * the pen and at 35 percent for the highlighter unless it sets its own opacity. Far out it is the same outline, so a drawing
 * keeps its shape at every zoom, mirrored as it is flipped. The outline is worked out once per
 * stroke, size and flip and kept, so
 * the sprite, a far tile and the image export share it. A press hits it only within half its
 * width and 4 screen pixels of its line, so a press in a drawing's empty middle falls through to
 * what is under it. It has no text, no title and no grip; a click never edits it. Its add tool is
 * the pen: a press draws a line freehand until the release (`ink`). The drawings plugin hands it
 * to the canvas with the stroke's view (`drawingsPage.ts`, ADR-0390); its ink (`strokePaint`)
 * stays the canvas's, which the scene's live line under the pen paints with too.
 */
import { segmentDistance } from "@notorious/common";
import { strokeInk, type StrokePoint, strokePointsInBox } from "@notorious/model/blocks";
import {
  type BlockDrawing,
  freehandOutline,
  type MapLook,
  measuredPressure,
  type OutlineRing,
  type SceneBlock,
  type SceneTheme,
  type ShapePen,
  strokePaint,
  type TextLook,
} from "@notorious/canvas/plugin";
import { STROKE } from "./strokeDefinition.ts";
import { grownLine } from "./strokeRing.ts";

/**
 * No text: a drawing holds none.
 */
const NO_TEXT: TextLook = Object.freeze({ title: null, body: null });

/**
 * A stroke's outline as last worked out, by its points list: kept while its size and width stay.
 */
interface KeptOutline {
  readonly w: number;
  readonly h: number;
  readonly width: number;
  readonly flipX: boolean;
  readonly flipY: boolean;
  readonly outline: number[];
}

/**
 * The outlines worked out, by the stroke's points list, which the scene keeps one of per stroke
 * for as long as it is unchanged; a list let go of takes its outline with it.
 */
const OUTLINES = new WeakMap<readonly number[], KeptOutline>();

/**
 * The stroke's points in its box, as drawn now.
 */
export function strokeDrawnPoints(block: SceneBlock): StrokePoint[] {
  return strokePointsInBox(block);
}

/**
 * The filled outline of a stroke as drawn at its size, kept until its points, size or width change.
 */
export function strokeOutline(block: SceneBlock): number[] {
  const points = block.points;
  if (points === undefined) return [];
  const { width, pen } = strokeInk(block);
  const kept = OUTLINES.get(points);
  const flipX = block.flipX === true;
  const flipY = block.flipY === true;
  if (
    kept !== undefined && kept.w === block.w && kept.h === block.h && kept.width === width &&
    kept.flipX === flipX && kept.flipY === flipY
  ) {
    return kept.outline;
  }
  const drawn = strokeDrawnPoints(block);
  const outline = freehandOutline(drawn, {
    width,
    pressure: measuredPressure(drawn),
    highlighter: pen === "highlighter",
    done: true,
  });
  OUTLINES.set(points, { w: block.w, h: block.h, width, flipX, flipY, outline });
  return outline;
}

/**
 * Whether a board point lies within `reach` of the stroke's line, half its width counted. The
 * points are kept in the stroke's box, so the board point is read in the box first (#1954).
 */
export function strokeHits(
  block: SceneBlock,
  board: { readonly x: number; readonly y: number },
  reach: number,
): boolean {
  const points = strokeDrawnPoints(block);
  const near = strokeInk(block).width / 2 + (Number.isFinite(reach) ? Math.max(0, reach) : 0);
  const at = { x: board.x - block.x, y: board.y - block.y };
  const [first] = points;
  if (first === undefined) return false;
  if (points.length === 1) return Math.hypot(at.x - first.x, at.y - first.y) <= near;
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1];
    const end = points[index];
    if (
      start !== undefined && end !== undefined &&
      segmentDistance(at.x, at.y, start.x, start.y, end.x, end.y) <= near
    ) {
      return true;
    }
  }
  return false;
}

/**
 * A stroke's ring as last made, by its points list: kept while its size and width stay.
 */
interface KeptRing {
  readonly w: number;
  readonly h: number;
  readonly width: number;
  readonly flipX: boolean;
  readonly flipY: boolean;
  readonly ring: OutlineRing | null;
}

/**
 * The rings made, by the stroke's points list, which the scene keeps one of per stroke for as long
 * as it is unchanged.
 */
const RINGS = new WeakMap<readonly number[], KeptRing>();

/**
 * The edge a stroke's hover line, selection line and find ring follow (#1825): its line grown by
 * half its width (`grownLine`), which the lines sit `selection-offset-outset` outside (`thin`), kept
 * until its points, size or width change. Null for a stroke with no line.
 */
function strokeRing(block: SceneBlock): OutlineRing | null {
  const points = block.points;
  if (points === undefined) return null;
  const { width } = strokeInk(block);
  const kept = RINGS.get(points);
  const flipX = block.flipX === true;
  const flipY = block.flipY === true;
  if (
    kept !== undefined && kept.w === block.w && kept.h === block.h && kept.width === width &&
    kept.flipX === flipX && kept.flipY === flipY
  ) {
    return kept.ring;
  }
  const grown = grownLine(strokeDrawnPoints(block), width / 2);
  const ring = grown.length < 6
    ? null
    : Object.freeze({ points: Object.freeze(grown), thin: true });
  RINGS.set(points, { w: block.w, h: block.h, width, flipX, flipY, ring });
  return ring;
}

/**
 * The stroke's drawing.
 */
export const STROKE_DRAWING: BlockDrawing = Object.freeze({
  kind: STROKE.kind,
  // Its selection line sits outside its edge, as the reference whiteboard draws it (ADR-0418).
  selectionOffset: "outset",
  grip: null,
  nameLabel: null,
  clickEdits: false,
  drawShape(card: ShapePen, block: SceneBlock, _height: number, theme: SceneTheme): void {
    const outline = strokeOutline(block);
    if (outline.length < 6) return;
    card.poly(outline, true).fill(strokePaint(block, theme));
  },
  textLook: (): TextLook => NO_TEXT,
  originalSize: () => null,
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook => ({
    color: strokePaint(block, theme).color,
    outline: false,
  }),
  hits: strokeHits,
  outlineRing: strokeRing,
  addTool: Object.freeze({ cursor: "crosshair" }),
});
