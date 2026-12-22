/// <reference lib="dom" />
/**
 * @module
 * Where a selection's handle is drawn, read from the overlay the scene drew, so a kind whose
 * selection sits outside its block (a sticky's, ADR-0418) is pressed where its handle is and not
 * where the block's own corner is.
 */
import { boardToScreen, EDGE_ZONE, type Handle, type Point } from "@notorious/canvas";
import { expectDefined, expectRectInside, expectTrue } from "./assertions.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The center of `handle` of the selection as the scene drew it, in canvas pixels. The selection
 * must be on and a frame drawn.
 */
export function handleOnScreen(state: HarnessState, handle: Handle): Point {
  const overlay = expectDefined(state.overlay() ?? undefined, "the overlay the scene drew");
  const found = expectDefined(
    overlay.handles.find((entry) => entry.handle === handle),
    `the ${handle} handle the scene drew`,
  );
  return boardToScreen(overlay.camera, { x: found.x, y: found.y });
}

/**
 * How far past the edge scroll's zone a handle is kept, in pixels: room for the pointer's path.
 */
const EDGE_MARGIN = 120;

/**
 * Whether `point` lies inside a canvas `width` by `height` and at least `EDGE_ZONE` from every side:
 * where a pointer can rest through a drag without the board's edge scroll moving the view under it.
 */
export function clearOfTheEdge(point: Point, width: number, height: number): boolean {
  return point.x >= EDGE_ZONE && point.x <= width - EDGE_ZONE && point.y >= EDGE_ZONE &&
    point.y <= height - EDGE_ZONE;
}

/**
 * Moves the camera so `handle` of the selection is `EDGE_ZONE` plus `EDGE_MARGIN` pixels from the
 * canvas's right edge (not moved when it already is further in), and fails loudly unless the
 * handle then lies inside the canvas, at least `EDGE_ZONE` from every side. A press on a handle in
 * the zone starts the edge scroll of a resize (#1308), which moves the camera under the drag and
 * so the reading a play makes; a play that reads where a drag ends starts with its handle clear.
 * The selection must be on and its handle drawn.
 */
export async function keepClearOfTheEdge(state: HarnessState, handle: Handle): Promise<void> {
  const camera = state.camera();
  const wanted = state.canvas.clientWidth - EDGE_ZONE - EDGE_MARGIN;
  const shift = Math.max(0, handleOnScreen(state, handle).x - wanted);
  state.setCamera({ ...camera, x: camera.x + shift / camera.zoom });
  await animationFrames(3);
  const at = handleOnScreen(state, handle);
  const width = state.canvas.clientWidth;
  const height = state.canvas.clientHeight;
  expectTrue(
    clearOfTheEdge(at, width, height),
    `the ${handle} handle (${at.x}, ${at.y}) is inside the ${width} by ${height} canvas, ` +
      `${EDGE_ZONE} pixels from every side`,
  );
}

/**
 * The three blocks of the per-kind board, side by side: the row a resize story's guide measures.
 */
export const KIND_ROW: readonly string[] = Object.freeze([
  "kind-note",
  "kind-sticky",
  "kind-frame",
]);

/**
 * Fails unless each block of `ids` is drawn whole inside the canvas, so the picture of a resize
 * story shows the whole row the guide measures and not a card cut off by the board's left edge
 * (#3403). Read after `keepClearOfTheEdge`, which moves the view.
 */
export function expectBlocksInView(state: HarnessState, ids: readonly string[]): void {
  const size = { width: state.canvas.clientWidth, height: state.canvas.clientHeight };
  for (const id of ids) {
    expectRectInside(
      expectDefined(state.blockBounds(id), `${id} on the board`),
      size,
      `${id}, drawn`,
    );
  }
}
