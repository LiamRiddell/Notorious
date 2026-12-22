/**
 * @module
 * The sticky lift's reading for the performance probe (ADR-0442): the board of 10,000 stickies,
 * each casting its lift, panned and zoomed at a zoom where stickies are drawn in their middle form
 * (the GPU's paper, wash and lift sprite) and zoomed on into the close form (the kit's cards with
 * their CSS lift), against `canvas.pan-zoom.stickies.fps`. A fitted board of 10,000 is all far
 * tiles, which cast no lift, so the probe moves the camera to STICKY_LIFT_ZOOM about the middle of
 * the screen before it measures.
 */

/**
 * The zoom the sticky board is measured at: inside the middle form (from 15% to 35%), so every
 * sticky on screen casts its lift from the shared texture, and the zoom gesture carries it into the
 * close form.
 */
export const STICKY_LIFT_ZOOM = 0.25;

/**
 * The budget the lifted stickies are held to.
 */
export const STICKY_LIFT_BUDGET = "canvas.pan-zoom.stickies.fps";

/**
 * The story of 10,000 stickies through the sixteen colors.
 */
export const STICKY_LIFT_STORY = "canvas-board--largest-sticky-board";

/**
 * The script that moves the camera to `zoom` about the middle of a `width` by `height` screen,
 * from wherever it is: the board point at the middle stays at the middle. A zoom that is not a
 * number above zero, or none, leaves the camera as it is.
 */
export function zoomAboutMiddle(zoom: number | undefined, width: number, height: number): string {
  if (zoom === undefined || !(zoom > 0) || !Number.isFinite(zoom)) return "false";
  const [middleX, middleY] = [width / 2, height / 2];
  return `(() => {
  const harness = globalThis.notoriousStoryHarness;
  const camera = harness?.camera();
  if (harness === undefined || camera === undefined) return false;
  harness.setCamera({
    x: camera.x + ${middleX} / camera.zoom - ${middleX} / ${zoom},
    y: camera.y + ${middleY} / camera.zoom - ${middleY} / ${zoom},
    zoom: ${zoom},
  });
  return true;
})()`;
}

/**
 * The sticky board as the probe measures it beside the largest board: its report entry, story,
 * budget and the fewest blocks a reading counts at; liftZoomScript moves it to its zoom.
 */
export const STICKY_LIFT_BOARD = Object.freeze({
  entry: "stickies",
  story: STICKY_LIFT_STORY,
  budget: STICKY_LIFT_BUDGET,
  minimumBlocks: 10_000,
});

/**
 * The script the probe runs after fitting a board it measures beside the largest one: for the
 * sticky board, the camera moved to STICKY_LIFT_ZOOM about the middle of `viewport`; for any other
 * story, nothing.
 */
export function liftZoomScript(
  story: string,
  viewport: { readonly width: number; readonly height: number },
): string {
  if (story !== STICKY_LIFT_STORY) return "false";
  return zoomAboutMiddle(STICKY_LIFT_ZOOM, viewport.width, viewport.height);
}
