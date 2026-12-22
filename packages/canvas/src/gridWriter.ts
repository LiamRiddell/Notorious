/**
 * @module
 * Writes the board's grid into the canvas host's stylesheet rule (#149): each of its three parts
 * only when it changed, so a frame that leaves the camera writes nothing. It lives here so
 * `scene.ts` stays inside its size ceiling.
 */
import type { LiveStyle } from "./liveStyle.ts";

/**
 * The three parts of the grid as last written, empty before the first write.
 */
export interface GridWritten {
  image: string;
  size: string;
  position: string;
}

/**
 * Makes the record of what was written: nothing yet.
 */
export function noGridWritten(): GridWritten {
  return { image: "", size: "", position: "" };
}

/**
 * Writes the parts of `grid` that differ from `written` into `target`, important so no rule of the
 * page's outranks them, then remembers them.
 *
 * @param target The live rule of the canvas host.
 * @param written What was written last, updated in place.
 * @param grid The grid to draw: its background image, size and position.
 */
export function writeGrid(
  target: LiveStyle,
  written: GridWritten,
  grid: GridWritten,
): void {
  const parts = [
    ["background-image", grid.image, written.image],
    ["background-size", grid.size, written.size],
    ["background-position", grid.position, written.position],
  ] as const;
  for (const [property, value, before] of parts) {
    if (value !== before) target.style.setProperty(property, value, "important");
  }
  written.image = grid.image;
  written.size = grid.size;
  written.position = grid.position;
}
