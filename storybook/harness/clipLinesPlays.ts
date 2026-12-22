/// <reference lib="dom" />
/**
 * @module
 * Play steps for lines through clipping frames (#1102, ADR-0287), on the clip lines board: the
 * line from "In" to "Out" is cut at the right edge of frame "Above", so a click on the part cut
 * away takes nothing while one on the part inside takes the line; the line from "Over" to "Out"
 * starts outside the frame and shows nothing; the line from "In" to "In two" shows a stretch in
 * each frame and none between them.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas } from "./gestures.ts";
import { ABOVE_FRAME, BELOW_FRAME } from "./clipLinesFixtures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * A board point on the canvas, as the camera shows it now.
 */
function onScreen(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * Lines cut at a clipping frame's edge draw, hit and select only where they show.
 */
export async function linesAreCutAtTheEdge(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => state.connectorPaths().get("line-in-out")?.clip !== undefined,
    "the line to Out cut",
  );
  const paths = state.connectorPaths();
  const cut = expectDefined(paths.get("line-in-out"), "the line from In to Out");
  const edge = ABOVE_FRAME.x + ABOVE_FRAME.w;
  expectTrue(cut.end.x <= edge + 0.001, "the line stops at the frame's edge");
  expectEqual(cut.caps.length, 0, "its arrowhead is past the edge, so it is left off");
  // Starting outside its only clipping frame, the line from Over shows nothing.
  expectEqual(paths.has("line-over-out"), false, "the line from Over is cut away");
  // Between the frames the line from In to In two is cut; a stretch in each frame shows.
  const down = expectDefined(paths.get("line-in-in-two"), "the line from In to In two");
  expectEqual(down.clip?.rects.length, 2, "a rectangle for each frame");
  const y = (ABOVE_FRAME.y + ABOVE_FRAME.h + BELOW_FRAME.y) / 2;
  const x = cut.start.x;
  const gap = onScreen(state, { x, y });
  const bare = state.drawnColorAt({ x: gap.x + 40, y: gap.y });
  expectSameList(state.drawnColorAt(gap), bare, "nothing drawn between the frames");
  // A click on the part past the edge takes no line; one on the part inside takes it.
  const lineY = cut.start.y;
  await clickOnCanvas(state.canvas, onScreen(state, { x: 600, y: lineY }));
  expectSameList(state.connectorSelection(), [], "the part cut away takes nothing");
  await clickOnCanvas(state.canvas, onScreen(state, { x: (cut.start.x + edge) / 2, y: lineY }));
  await waitUntil(
    () => state.connectorSelection().includes("line-in-out"),
    "the part inside taken",
  );
}
