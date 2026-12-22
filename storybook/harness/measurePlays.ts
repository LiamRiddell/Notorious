/// <reference lib="dom" />
/**
 * @module
 * Alt measures distances (#164), on the board with two frames: with a sticky selected, Alt over
 * another sticky draws the gap between them, Alt over the empty inside of their frame the four
 * distances to its edges, and Alt let go takes the lines away.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, hoverOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The lengths Alt measures now, as the overlay draws them.
 */
function measured(state: HarnessState): number[] {
  return (state.overlay()?.measures ?? []).map((line) => line.value);
}

/**
 * Alt over another sticky shows the gap; over the frame's empty inside, the four distances to
 * its edges; Alt let go, nothing.
 */
export async function altMeasuresDistances(): Promise<void> {
  // Select Plan, then Alt over Build (260 units to its right), then over the frame, then let go.
  const state = await settledHarness();
  const plan = expectDefined(
    state.blockOnScreen("sticky-one"),
    "Plan on screen",
  );
  await clickOnCanvas(state.canvas, plan);
  await waitUntil(
    () => state.selection().join() === "sticky-one",
    "Plan selected",
  );
  const build = expectDefined(
    state.blockOnScreen("sticky-two"),
    "Build on screen",
  );
  await hoverOnCanvas(state.canvas, build, { altKey: true });
  await waitUntil(() => measured(state).length > 0, "the gap drawn");
  // Plan ends at 280 and Build starts at 340, side by side.
  expectEqual(measured(state).join(), "60", "60 units between Plan and Build");
  // The frame's empty inside, below Plan: Plan's distances to the frame's four edges.
  const zoom = state.camera().zoom;
  await hoverOnCanvas(state.canvas, { x: plan.x, y: plan.y + 220 * zoom }, {
    altKey: true,
  });
  await waitUntil(
    () => measured(state).length === 4,
    "the four distances to the frame",
  );
  expectEqual(measured(state).join(), "80,620,80,320", "Plan inside Sprint");
  // Alt let go: the lines go.
  await hoverOnCanvas(state.canvas, { x: plan.x, y: plan.y + 221 * zoom });
  await waitUntil(() => measured(state).length === 0, "no lines without Alt");
  expectTrue(
    state.selection().join() === "sticky-one",
    "the selection is unchanged",
  );
}
