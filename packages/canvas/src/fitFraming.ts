/**
 * @module
 * The camera that frames blocks inside the visible board (design specification §4.18.8, #1705):
 * the canvas less the chrome along its edges, which the app measures as the room, with a margin of
 * `space-8` inside it, and with every framed block's header counted as part of its content. A
 * header is the same size on screen at every zoom, so the band above a block (`HEADER_BAND`
 * pixels) takes more of the board the further the camera is zoomed out; the camera is solved for
 * the zoom at which the blocks and their bands fit, not for the blocks alone.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCKS["Framed blocks: rectangle, has a header"] --> SOLVE["Zoom: widest that fits<br/>width, and height with the bands"]
 *   ROOM["Room: canvas less the chrome"] --> SOLVE
 *   SOLVE --> CENTER["Center the content, bands included, in the room"]
 *   CENTER --> CAMERA["Camera"]
 * ```
 */
import { type Camera, clampZoom, HOME_CAMERA, type Rect } from "./camera.ts";
import { HEADER_BAND } from "./blockHeaders.ts";

/**
 * The margin kept round the framed content inside the room, in screen pixels: the kit's `space-8`.
 */
export const FIT_MARGIN = 32;

/**
 * How many times the zoom is refined: the bands grow as the zoom falls, and each pass settles it
 * further. A few passes reach a zoom that fits to within a tenth of a pixel.
 */
const PASSES = 6;

/**
 * One block to frame: its rectangle on the board, and whether its header is drawn above it.
 */
export interface FramedBlock {
  readonly rect: Rect;
  readonly header: boolean;
}

/**
 * The top of the content at `zoom`, in board units: the highest block edge, or the highest header
 * band, which reaches `HEADER_BAND` screen pixels, so `HEADER_BAND / zoom` board units, above its
 * block.
 */
function topAt(blocks: readonly FramedBlock[], zoom: number): number {
  let top = Number.POSITIVE_INFINITY;
  for (const { rect, header } of blocks) {
    top = Math.min(top, header ? rect.y - HEADER_BAND / zoom : rect.y);
  }
  return top;
}

/**
 * Whether a block has a rectangle that is a place and a size.
 */
function usable({ rect }: FramedBlock): boolean {
  const placed = [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite);
  return placed && rect.w >= 0 && rect.h >= 0 && Number.isFinite(rect.x + rect.w) &&
    Number.isFinite(rect.y + rect.h);
}

/**
 * The camera that shows `blocks` and their headers inside `room` (the canvas when left out) of a
 * canvas `screen` pixels across, `margin` inside it, never closer than 1: the content, bands
 * included, is centered in the room. The home camera when there is nothing usable to frame or the
 * room has no size.
 */
export function fitCamera(
  blocks: readonly FramedBlock[],
  screen: { readonly width: number; readonly height: number },
  room?: Rect,
  margin = FIT_MARGIN,
): Camera {
  const framed = blocks.filter(usable);
  const area = room ?? { x: 0, y: 0, w: screen.width, h: screen.height };
  if (framed.length === 0 || !(area.w > 0) || !(area.h > 0) || !Number.isFinite(margin)) {
    return HOME_CAMERA;
  }
  const left = Math.min(...framed.map(({ rect }) => rect.x));
  const right = Math.max(...framed.map(({ rect }) => rect.x + rect.w));
  const bottom = Math.max(...framed.map(({ rect }) => rect.y + rect.h));
  const spanX = Math.max(1, right - left);
  const roomX = Math.max(1, area.w - margin * 2);
  const roomY = Math.max(1, area.h - margin * 2);
  let zoom = clampZoom(Math.min(1, roomX / spanX));
  for (let pass = 0; pass < PASSES; pass++) {
    zoom = clampZoom(Math.min(1, roomX / spanX, roomY / Math.max(1, bottom - topAt(framed, zoom))));
  }
  const top = topAt(framed, zoom);
  const spanY = Math.max(1, bottom - top);
  // The content centered in the room at that zoom, bands included.
  const camera = {
    x: left - ((area.x + (area.w - spanX * zoom) / 2) / zoom),
    y: top - ((area.y + (area.h - spanY * zoom) / 2) / zoom),
    zoom,
  };
  return Object.values(camera).every(Number.isFinite) ? camera : HOME_CAMERA;
}
