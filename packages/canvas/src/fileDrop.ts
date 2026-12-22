/**
 * @module
 * Files dragged over the board (#195): where they will land, whether two drops show the same, and
 * the size of the outline they are drawn as.
 */
import { sameRect } from "@notorious/common";
import type { Point, Rect } from "./camera.ts";

/**
 * Where files dragged over the board will land (#195): the board point under the pointer, and the
 * frame they will go in, or null for the board; and the part of a block they go into, outlined in
 * place of the box under the pointer (a table's row they are attached to, #1411). A quiet drop
 * tints the frame alone and draws no outline: a block dragged from the rail already shows where it
 * will land (#1739).
 */
export interface FileDrop {
  readonly point: Point;
  readonly frame: string | null;
  readonly into?: Rect;
  readonly quiet?: true;
}

/**
 * Whether two drops of files show the same: the same point, frame and part outlined.
 */
export function sameFileDrop(one: FileDrop | null, other: FileDrop | null): boolean {
  if (one === other) return true;
  if (one === null || other === null) return false;
  const into = sameRect(one.into ?? null, other.into ?? null);
  return one.frame === other.frame && one.point.x === other.point.x &&
    one.point.y === other.point.y && into && one.quiet === other.quiet;
}

/**
 * The size of the outline files dragged over the board are drawn as, in screen pixels.
 */
export const FILE_DROP_SIZE = Object.freeze({ w: 120, h: 90 });

/**
 * The outline files dragged over the board are drawn as: FILE_DROP_SIZE on screen, centered on the
 * point, or the part of a block they go into; none for a quiet drop (a block dragged from the rail,
 * which shows itself) or while no drop is shown. A zoom that is not a finite number above zero reads as 1.
 */
export function fileDropOutline(drop: FileDrop | null, zoom: number): Rect | null {
  if (drop === null) return null;
  if (drop.into !== undefined || drop.quiet === true) return drop.into ?? null;
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const w = FILE_DROP_SIZE.w / scale;
  const h = FILE_DROP_SIZE.h / scale;
  return { x: drop.point.x - w / 2, y: drop.point.y - h / 2, w, h };
}
