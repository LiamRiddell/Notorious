/**
 * @module
 * Small functions the scene uses: whether two rectangles share area, a connector's entry in the
 * stacking order, how far a point is inside a block's edge, and the card rectangles beside an
 * area. They live here so `scene.ts` stays inside its size ceiling.
 */
import { type KeyedItem, nearestOnOutline } from "@notorious/model/blocks";
import type { Point, Rect } from "./camera.ts";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { SceneConnector } from "./sceneConnector.ts";
import type { Stacking } from "./spatialIndex.ts";

/**
 * Whether two rectangles share some area: touching along an edge is not sharing.
 */
export function sharesArea(one: Rect, other: Rect): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h &&
    other.y < one.y + one.h;
}

/**
 * A connector's entry in the stacking order: its id and key.
 */
export function connectorEntry(connector: SceneConnector): KeyedItem {
  return { id: connector.id, item: "connector", z: connector.z ?? "" };
}

/**
 * How far `local` (a point in the block's own frame) is inside the edge of a block drawn at
 * `rect`, in screen pixels at `zoom`: from its outline when the kind draws one, else from its box.
 */
export function distanceInside(
  block: Parameters<typeof nearestOnOutline>[0],
  rect: Rect,
  local: Point,
  zoom: number,
  outlined: boolean,
): number {
  if (outlined) {
    const edge = nearestOnOutline({ ...block, x: rect.x, y: rect.y, w: rect.w, h: rect.h }, local);
    return Math.hypot(edge.x - local.x, edge.y - local.y) * zoom;
  }
  const across = Math.min(local.x - rect.x, rect.x + rect.w - local.x);
  const down = Math.min(local.y - rect.y, rect.y + rect.h - local.y);
  return Math.max(0, Math.min(across, down)) * zoom;
}

/**
 * The boxes of `ids` as the canvas shows them (pixels from the camera's corner at `zoom`), at most
 * `limit` of them: each id `boxOf` answers a rectangle for, in the order given.
 */
export function canvasBoxes(
  ids: Iterable<string>,
  boxOf: (id: string) => Rect | undefined,
  camera: { readonly x: number; readonly y: number; readonly zoom: number },
  limit: number,
): Rect[] {
  const found: Rect[] = [];
  for (const id of ids) {
    if (found.length >= limit) break;
    const rect = boxOf(id);
    if (rect === undefined) continue;
    const { x, y, zoom } = camera;
    found.push({
      x: (rect.x - x) * zoom,
      y: (rect.y - y) * zoom,
      w: rect.w * zoom,
      h: rect.h * zoom,
    });
  }
  return found;
}

/**
 * A block on screen that links somewhere, where it is drawn (#226).
 */
export interface LinkedOnScreen {
  readonly id: string;
  readonly rect: Rect;
}

/**
 * Where a block stacks as the index reads it: its key, the frame holding it, which an inner frame
 * draws above whatever the keys say (#187), and the place of its board layer (ADR-0134).
 */
export function stackingOf(block: SceneBlock, level: number): Stacking {
  return { z: block.z, parent: block.parent, level };
}
