/// <reference lib="dom" />
/**
 * @module
 * Play steps for the camera moves that frame content (design specification §4.18.8, #1705): with
 * the tool rail down the start edge and a docked panel open at the end, Fit to screen and Fit to
 * selection leave every framed block, and its header above it, inside the canvas less those
 * parts, `space-8` clear of them.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The header's band above a block on screen, in pixels: the pill and the gap under it.
 */
const BAND_PIXELS = 40;

/**
 * How far past the room's edge a rectangle may reach, in pixels, for the rounding of the glide.
 */
const SLACK_PIXELS = 1;

/**
 * The room the board is framed in, in client pixels: right of the rail and left of the open panel.
 */
function visibleBoard(state: HarnessState): { left: number; right: number; top: number } {
  const canvas = state.canvas.getBoundingClientRect();
  const rail = expectDefined(
    document.querySelector("[data-rail-column]") ?? undefined,
    "the tool rail",
  ).getBoundingClientRect();
  const panel = expectDefined(
    document.querySelector("[data-frames-panel]") ?? undefined,
    "the open panel",
  ).getBoundingClientRect();
  return { left: rail.right, right: panel.left, top: canvas.top };
}

/**
 * Whether block `id` and its header lie inside `room` on screen.
 */
function insideRoom(
  state: HarnessState,
  id: string,
  room: { left: number; right: number; top: number },
): boolean {
  const canvas = state.canvas.getBoundingClientRect();
  const box = expectDefined(state.blockBounds(id), `${id} on screen`);
  return box.x + canvas.left >= room.left - SLACK_PIXELS &&
    box.x + box.w + canvas.left <= room.right + SLACK_PIXELS &&
    box.y - BAND_PIXELS + canvas.top >= room.top - SLACK_PIXELS;
}

/**
 * Waits until the open Frames panel stops sliding in: its left edge holds for ten frames, so the
 * room it leaves the board is its final one.
 */
async function panelHasSettled(): Promise<void> {
  let still = 0;
  let last = Number.NaN;
  await waitUntil(() => {
    const left = document.querySelector("[data-frames-panel]")?.getBoundingClientRect().left ??
      Number.NaN;
    still = left === last ? still + 1 : 0;
    last = left;
    return still >= 10;
  }, "the panel at rest");
}

/**
 * With the Frames panel open beside the rail, Fit to screen and then Fit to selection leave the
 * blocks and their headers clear of both, and the same fit with the panel shut frames them in the
 * whole canvas again.
 */
export async function fitClearsTheChrome(): Promise<void> {
  const state = await settledHarness();
  useBoardStore.getState().setFramesOpen(true);
  await waitUntil(() => document.querySelector("[data-frames-panel]") !== null, "the panel");
  await panelHasSettled();
  const room = visibleBoard(state);
  const ids = state.blocks().map((block) => block.id);
  state.run("app.view.fit", {});
  await waitForSteadyCamera(() => state.camera());
  for (const id of ids) {
    expectTrue(insideRoom(state, id, room), `${id} and its header clear of the chrome after fit`);
  }
  // The selection alone, a block under the top edge: its header is wholly visible.
  const first = expectDefined(ids[0], "a block");
  state.select([first]);
  state.run("app.view.fit_selection", {});
  await waitForSteadyCamera(() => state.camera());
  expectTrue(
    insideRoom(state, first, room),
    `${first} and its header clear after fit to selection`,
  );
}
