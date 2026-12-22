/**
 * @module
 * What a play reads of the end strip's refit rule (ADR-0629): the part of the board the person was
 * looking at before the strip took room, and where it lands on the screen after. Pure, so the
 * reading is tested without a browser.
 */

/**
 * A rectangle in board units.
 */
export interface BoardBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Where a camera looks: the board point at the canvas's start and the zoom.
 */
export interface LookingAt {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

/**
 * The stretch along the canvas's width, in board units, that the blocks in view cover: from the
 * start of the first block that meets the view to the end of the last, cut at the view's own
 * edges, since a block cut by the edge was not wholly in view (the refit's own reading). Null with
 * no block in view or a camera that is not usable.
 */
export function seenSpan(
  blocks: readonly BoardBox[],
  camera: LookingAt,
  room: { readonly width: number; readonly height: number },
): { readonly start: number; readonly end: number } | null {
  if (![camera.x, camera.y, camera.zoom].every(Number.isFinite) || !(camera.zoom > 0)) return null;
  const right = camera.x + room.width / camera.zoom;
  const bottom = camera.y + room.height / camera.zoom;
  let start = Infinity;
  let end = -Infinity;
  for (const block of blocks) {
    if (![block.x, block.y, block.w, block.h].every(Number.isFinite)) continue;
    const meets = block.x < right && block.x + block.w > camera.x && block.y < bottom &&
      block.y + block.h > camera.y;
    if (!meets) continue;
    start = Math.min(start, block.x);
    end = Math.max(end, block.x + block.w);
  }
  start = Math.max(start, camera.x);
  end = Math.min(end, right);
  return end > start ? { start, end } : null;
}

/**
 * Where a span of board units lies on the canvas under a camera, in screen pixels from the
 * canvas's start.
 */
export function spanOnScreen(
  span: { readonly start: number; readonly end: number },
  camera: LookingAt,
): { readonly left: number; readonly right: number } {
  return {
    left: (span.start - camera.x) * camera.zoom,
    right: (span.end - camera.x) * camera.zoom,
  };
}
