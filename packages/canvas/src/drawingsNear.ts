/**
 * @module
 * The drawings the eraser's circle touches (#201): tested along its path with each drawing's own
 * hit test, so only a drawing's line is erased, never a drawing a frame hides, and never a block
 * that is not a drawing (ADR-0215). Kept out of `scene.ts` so the scene stays within its size.
 */
import { containsPoint } from "@notorious/common";
import type { BlockDrawing, SceneBlock } from "./blocks/drawing.ts";
import type { Point, Rect } from "./camera.ts";

/**
 * What the eraser asks of the scene: the blocks near an area, a block, whether it is hidden or
 * erasable, its drawing and where it is drawn now.
 */
export interface DrawingsSource {
  query(area: Rect): Iterable<string>;
  block(id: string): SceneBlock | undefined;
  concealed(id: string): boolean;
  erasable(kind: string): boolean;
  drawing(kind: string): BlockDrawing;
  rect(id: string): Rect | undefined;
}

/**
 * The drawings on screen the eraser's circle, `reach` board units each way, touches along the
 * segment from `from` to `to`: tested along it every half reach, at most 256 times, with each
 * drawing's own hit test.
 */
export function drawingsNear(
  source: DrawingsSource,
  from: Point,
  to: Point,
  reach: number,
): string[] {
  const near = Number.isFinite(reach) && reach > 0 ? reach : 0;
  const area = {
    x: Math.min(from.x, to.x) - near,
    y: Math.min(from.y, to.y) - near,
    w: Math.abs(to.x - from.x) + near * 2,
    h: Math.abs(to.y - from.y) + near * 2,
  };
  if (![area.x, area.y, area.w, area.h].every(Number.isFinite)) return [];
  // The drawings near the segment, each tested along it with its own hit test.
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.min(256, Math.max(1, Math.ceil(length / Math.max(near / 2, 1e-6))));
  const found: string[] = [];
  for (const id of source.query(area)) {
    const block = source.block(id);
    if (block === undefined || source.concealed(id) || !source.erasable(block.kind)) continue;
    const drawing = source.drawing(block.kind);
    const rect = source.rect(id) ?? block;
    const shown = { ...block, x: rect.x, y: rect.y, w: rect.w, h: rect.h };
    for (let step = 0; step <= steps; step++) {
      const along = step / steps;
      // A board point, as a press hands a kind's hit test one (#1954).
      const at = { x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along };
      if (drawing.hits?.(shown, at, near) ?? containsPoint(rect, at)) {
        found.push(id);
        break;
      }
    }
  }
  return found;
}
