/**
 * @module
 * The person's view as presence carries it (#152, ADR-0150): the part of the board on their
 * screen, in board units, sent with their pointer so others can show it on their minimap and
 * follow it. It is sent again only when it moved by more than a pixel on the person's screen,
 * so a still camera costs nothing.
 */
import type { Camera } from "@notorious/canvas";
import { MAX_COORDINATE, MAX_VIEW_SIZE, MIN_VIEW_SIZE, type WriterView } from "@notorious/protocol";
import type { Viewport } from "./cameraKeeper.ts";

/**
 * The part of the board `camera` shows in `viewport`, kept inside what presence carries; null
 * for an empty viewport or a camera that is not finite.
 */
export function presenceView(camera: Camera, viewport: Viewport): WriterView | null {
  const { x, y, zoom } = camera;
  if (![x, y, zoom].every(Number.isFinite) || zoom <= 0) return null;
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null;
  const size = (value: number) =>
    Number.isFinite(value)
      ? Math.min(MAX_VIEW_SIZE, Math.max(MIN_VIEW_SIZE, value))
      : MAX_VIEW_SIZE;
  const place = (value: number) => Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, value));
  return {
    x: place(x),
    y: place(y),
    w: size(viewport.width / zoom),
    h: size(viewport.height / zoom),
  };
}

/**
 * Whether `next` differs from the view last sent, `last`, by more than one pixel on a screen at
 * `zoom`: any view differs from none, and none from a view.
 */
export function viewMoved(
  last: WriterView | null,
  next: WriterView | null,
  zoom: number,
): boolean {
  if (last === null || next === null) return last !== next;
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const edges = [next.x - last.x, next.y - last.y, next.w - last.w, next.h - last.h];
  return edges.some((difference) => !(Math.abs(difference) * scale <= 1));
}
