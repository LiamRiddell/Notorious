/**
 * @module
 * The boards the performance probe reads with ovals others selected (#4274, ADR-0689): 10,000 blocks
 * in the shapes board's way, on which an agent has 200 ovals selected, panned and zoomed against the
 * shapes board's budget on every run; and the same board with fifteen people who have 500 ovals each,
 * which shows where the cost ends. The second is read when it is asked for
 * (`boardPanRun.ts --story=canvas-board--largest-crowd-selection-board`) and is on no list, since no
 * budget was set for it.
 *
 * A fitted board of 10,000 draws an oval 8 pixels wide, and under 12 a selection is drawn as its box,
 * so a reading at the fit would measure no outline. The probe therefore moves the camera to a zoom at
 * which every selected oval is on screen and large enough to be outlined. The pan circles 200 pixels
 * about a point 200 to the left of where it starts, so the ovals start that far right of the middle
 * and stay on screen all the way round. The zoom gesture then goes in six times closer, where fewer
 * of them fit. This module holds no import, so the probe can list it.
 */

/**
 * The board on which an agent has 200 ovals selected: its report entry, story, budget and the fewest
 * blocks a reading counts at.
 */
export const OUTLINED_SELECTION_BOARD = Object.freeze({
  entry: "outlinedSelection",
  story: "canvas-board--largest-outlined-selection-board",
  budget: "canvas.pan-zoom.shapes.fps",
  minimumBlocks: 10_000,
});

/**
 * The story on which fifteen people have 500 ovals selected each.
 */
export const CROWD_SELECTION_STORY = "canvas-board--largest-crowd-selection-board";

/**
 * The radius of the circle the probe's pan goes round, in screen pixels (`panGesture`).
 */
const PAN_RADIUS = 200;

/**
 * Where a board's selected ovals are and the zoom they are read at.
 */
export interface SelectionView {
  /**
   * The first selected oval, at the top left of them all.
   */
  readonly first: string;
  /**
   * The last one, at the bottom right.
   */
  readonly last: string;
  readonly zoom: number;
}

/**
 * The view each board of selected ovals is read at. The agent's 200 are 38 by 32 pixels each at
 * 14.5%, the closest zoom at which the pan leaves all of them whole on screen. It is just under the
 * zoom from which blocks are drawn in their middle form (15%), so the pan reads the outlines and not
 * the blocks' own detail; the zoom gesture goes on through the middle form into the close one. The
 * crowd's are 16 by 13 at 6%, where the screen holds more of them than the 2,000 outlines a frame
 * draws.
 */
export const SELECTION_VIEWS: ReadonlyMap<string, SelectionView> = new Map([
  [OUTLINED_SELECTION_BOARD.story, { first: "block-04540", last: "block-05459", zoom: 0.145 }],
  [CROWD_SELECTION_STORY, { first: "block-00000", last: "block-07499", zoom: 0.06 }],
]);

/**
 * The script the probe runs after fitting a board: for a board of selected ovals, the camera moved to
 * the board's view, the ovals' middle PAN_RADIUS to the right of the middle of `viewport`, answering
 * whether it did; for any other story, nothing.
 */
export function selectionViewScript(
  story: string,
  viewport: { readonly width: number; readonly height: number },
): string {
  const view = SELECTION_VIEWS.get(story);
  if (view === undefined) return "false";
  const middle = { x: viewport.width / 2 + PAN_RADIUS, y: viewport.height / 2 };
  return `(() => {
  const harness = globalThis.notoriousStoryHarness;
  const first = harness?.block(${JSON.stringify(view.first)});
  const last = harness?.block(${JSON.stringify(view.last)});
  if (first === undefined || last === undefined) return false;
  harness.setCamera({
    x: (first.x + last.x + last.w) / 2 - ${middle.x} / ${view.zoom},
    y: (first.y + last.y + last.h) / 2 - ${middle.y} / ${view.zoom},
    zoom: ${view.zoom},
  });
  return true;
})()`;
}
