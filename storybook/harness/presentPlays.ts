/// <reference lib="dom" />
/**
 * @module
 * Play steps for presenting the frames as slides (#235, ADR-0258), on the Frames panel's board:
 * with the hidden frame skipped there are two slides; once it is shown there are three. The
 * presentation hides the chrome and covers all but the frame, shows a counter and a progress
 * bar, steps with the arrows, Space and Page Down (held at the last slide), steps back with the
 * left arrow, ignores F, and Escape leaves with the view and selection put back. A frame removed
 * by someone else mid-presentation gives way to the next.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { pressKey, waitForSteadyCamera } from "./gestures.ts";
import { PANEL_FRAMES } from "./framesPanelBoard.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The presentation layer, when it is on screen.
 */
function layer(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>("[data-presentation]") ??
    undefined;
}

/**
 * The counter's words ("2 / 3"), or an empty text when nothing is presented.
 */
function counter(): string {
  return document.querySelector("[data-presentation-counter]")?.textContent ??
    "";
}

/**
 * Waits for the counter to say `text`.
 */
async function expectCounter(text: string): Promise<void> {
  await waitUntil(() => counter() === text, `the counter to say ${text}`);
}

/**
 * Starts presenting with the command and waits for the layer.
 */
async function present(
  state: HarnessState,
  frame?: string,
): Promise<HTMLElement> {
  state.run("app.view.present", frame === undefined ? {} : { frame });
  await waitUntil(() => layer() !== undefined, "the presentation");
  return expectDefined(layer(), "the presentation");
}

/**
 * Checks the cover leaves a hole the shape of the frame, inside the view.
 */
function expectHole(state: HarnessState): void {
  const cover = expectDefined(
    document.querySelector<HTMLElement>("[data-presentation-cover]") ??
      undefined,
    "the cover",
  );
  const hole = cover.getBoundingClientRect();
  const view = state.canvas.getBoundingClientRect();
  expectTrue(hole.width > 0 && hole.height > 0, "the frame is left clear");
  expectTrue(
    hole.left >= view.left - 1 && hole.right <= view.right + 1 &&
      hole.top >= view.top - 1 &&
      hole.bottom <= view.bottom + 1,
    "the hole is inside the view",
  );
}

/**
 * With the hidden frame skipped, two slides; shown, three. Steps with the keys, held at the ends;
 * F picks no tool; Escape leaves and restores the view and the selection.
 */
export async function presentsFrames(): Promise<void> {
  const state = await settledHarness();
  await waitForSteadyCamera(() => state.camera());
  const before = state.camera();
  state.select([PANEL_FRAMES.plan]);
  // "Later" hides its content, so it is no slide.
  const open = await present(state);
  expectEqual(open.dataset["slides"], "2", "the hidden frame is skipped");
  await expectCounter("1 / 2");
  await waitUntil(
    () => state.selection().length === 0,
    "the selection to clear",
  );
  state.run("app.present.leave", {});
  await waitUntil(() => layer() === undefined, "the presentation to end");
  expectEqual(state.selection()[0], PANEL_FRAMES.plan, "the selection is back");
  state.run("board.frame.show", { ids: [PANEL_FRAMES.later] });
  await present(state);
  await expectCounter("1 / 3");
  expectTrue(
    document.querySelector("[data-frames-panel], [data-board-zoom]") === null,
    "the panels and the zoom card are gone",
  );
  expectHole(state);
  const bar = expectDefined(
    document.querySelector<HTMLElement>("[data-presentation-progress]") ??
      undefined,
    "the progress bar",
  );
  expectEqual(
    bar.getAttribute("aria-valuenow"),
    "1",
    "the bar is on the first slide",
  );
  // The track is one grid step high, never an odd 3 (#1196).
  expectEqual(bar.getBoundingClientRect().height, 4, "the progress track is 4 high");
  await pressKey("ArrowRight");
  await expectCounter("2 / 3");
  await pressKey(" ");
  await expectCounter("3 / 3");
  await pressKey("PageDown");
  await expectCounter("3 / 3");
  expectHole(state);
  await pressKey("f");
  expectEqual(state.tool(), "select", "F picks no tool");
  await pressKey("ArrowLeft");
  await expectCounter("2 / 3");
  layer()?.click();
  await expectCounter("3 / 3");
  await pressKey("Escape");
  await waitUntil(() => layer() === undefined, "Escape to leave");
  expectEqual(state.camera().zoom, before.zoom, "the view is put back");
  expectEqual(
    state.selection()[0],
    PANEL_FRAMES.plan,
    "the selection is put back",
  );
}

/**
 * Leaves the presentation open on the second of three slides, as a person sees it.
 */
export async function presentsSecondSlide(): Promise<void> {
  const state = await settledHarness();
  state.run("board.frame.show", { ids: [PANEL_FRAMES.later] });
  await present(state, PANEL_FRAMES.week);
  await expectCounter("2 / 3");
}

/**
 * A frame removed by someone else mid-presentation gives way to the next slide.
 */
export async function presentationSurvivesRemovedFrames(): Promise<void> {
  const state = await settledHarness();
  state.run("board.frame.show", { ids: [PANEL_FRAMES.later] });
  await present(state, PANEL_FRAMES.week);
  await expectCounter("2 / 3");
  state.remote([{
    command: "board.block.remove",
    input: { id: PANEL_FRAMES.week },
  }]);
  await waitUntil(() => counter() === "2 / 2", "the next slide in its place");
  expectEqual(layer()?.dataset["slide"], "2", "still presenting");
  await pressKey("Escape");
  await waitUntil(() => layer() === undefined, "Escape to leave");
}
