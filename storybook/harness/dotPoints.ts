/// <reference lib="dom" />
/**
 * @module
 * Where a block's connection dot is on the canvas, for the plays that press or hover it (#1726,
 * design specification 4.14). A dot stands `connection-dot-offset` past the block's selection line,
 * so on a sticky, a shape or a picture it is further out than on a card (ADR-0418); the plays read
 * it from the overlay's dots, as the scene drew them, rather than adding an offset of their own.
 */
import { boardToScreen, type Point, type Rect } from "@notorious/canvas";
import { StoryCheckError } from "./assertions.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The side of a block a dot is on.
 */
export type DotSide = "top" | "right" | "bottom" | "left";

/**
 * How near, in canvas pixels, a dot's other axis is to the middle of its block's side.
 */
const ALIGNED = 1;

/**
 * The canvas point of the dot on `side` of the block drawn at `rect` (canvas pixels), among the
 * dots the overlay draws now: the one level with the block's middle that lies outside that side
 * and nearest it, so another block's dots on the same row (a copy just made beside it) are not
 * taken. The dots must be showing (wait for them first); a block with no such dot is a failed
 * check.
 */
export function dotOnScreen(state: HarnessState, rect: Rect, side: DotSide): Point {
  const camera = state.camera();
  const middle = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const horizontal = side === "left" || side === "right";
  // How far a dot lies past the block's `side` edge: positive outside it.
  const past = (dot: Point) =>
    side === "right"
      ? dot.x - (rect.x + rect.w)
      : side === "left"
      ? rect.x - dot.x
      : side === "bottom"
      ? dot.y - (rect.y + rect.h)
      : rect.y - dot.y;
  const nearest = (state.overlay()?.dots ?? []).map((dot) => boardToScreen(camera, dot))
    .filter((dot) => Math.abs(horizontal ? dot.y - middle.y : dot.x - middle.x) < ALIGNED)
    .filter((dot) => past(dot) > 0)
    .reduce<Point | undefined>(
      (best, dot) => best === undefined || past(dot) < past(best) ? dot : best,
      undefined,
    );
  if (nearest === undefined) throw new StoryCheckError(`expected a ${side} dot on the block`);
  return nearest;
}

/**
 * What the overlay draws about the dots now, for a failed check to say: the dots, the one grown,
 * whether a ghost shows, the selection and the camera, with the canvas point a play aimed at.
 */
export function describeDots(state: HarnessState, aimed: Point): string {
  const overlay = state.overlay();
  const camera = state.camera();
  return JSON.stringify({
    aimed: { x: Math.round(aimed.x), y: Math.round(aimed.y) },
    dots: (overlay?.dots ?? []).map((dot) => boardToScreen(camera, dot)).map((dot) => ({
      x: Math.round(dot.x),
      y: Math.round(dot.y),
    })),
    grown: overlay?.grownDot ?? null,
    ghost: (overlay?.ghost ?? null) !== null,
    selection: state.selection(),
    zoom: camera.zoom,
  });
}
