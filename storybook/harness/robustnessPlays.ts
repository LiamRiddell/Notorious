/// <reference lib="dom" />
/**
 * @module
 * The paths real people take mid-gesture, from the audit's Robustness table (#21,
 * docs/features/canvas-interactions.md) on the real board, played for the coverage check
 * (#1377): a drag that leaves the window and comes back still lands; a lost pointer, a
 * `pointercancel` and the window losing focus each stop a drag with nothing sent and forget Space;
 * a second pointer is ignored; a block someone else removes mid-drag is left out of the drop; a
 * block someone else holds stays put and refuses a drag of its own; and the board loaded again
 * mid-drag, as after the core restarts, drops the drag.
 */
import type { Point } from "@notorious/canvas";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  hoverOnCanvas,
  pathBetween,
  sendPointer,
  waitForSteadyCamera,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { holdKey } from "./heldKeys.ts";

/**
 * How many changes the board has run so far.
 */
function changes(state: HarnessState): number {
  return state.log().filter((event) => event.kind === "run").length;
}

/**
 * A block's place as `x,y`.
 */
function placeOf(state: HarnessState, id: string): string {
  const block = expectDefined(state.block(id), `the block ${id}`);
  return `${block.x},${block.y}`;
}

/**
 * Presses on `id` and moves by `by` in steps with Ctrl held, so nothing snaps; answers the press
 * point and the point the pointer rests at.
 */
async function pressAndDrag(
  state: HarnessState,
  id: string,
  by: Point = { x: 80, y: 40 },
): Promise<{ from: Point; at: Point }> {
  const from = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  const at = { x: from.x + by.x, y: from.y + by.y };
  sendPointer(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, at, 6)) {
    sendPointer(state.canvas, "pointermove", point, { ctrlKey: true });
    await animationFrames(1);
  }
  return { from, at };
}

/**
 * A drag of the sticky that leaves the canvas past its bottom edge and comes back in keeps going
 * and lands under the pointer where it is let go.
 */
export async function dragLeavesAndComesBack(): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  const start = expectDefined(state.block("kind-sticky"), "the sticky");
  const { from, at } = await pressAndDrag(state, "kind-sticky");
  const outside = { x: at.x, y: state.canvas.clientHeight + 40 };
  sendPointer(state.canvas, "pointermove", outside, { ctrlKey: true });
  state.canvas.dispatchEvent(new PointerEvent("pointerleave", { pointerId: 1, bubbles: false }));
  await animationFrames(2);
  const back = { x: at.x + 30, y: at.y + 20 };
  for (const point of pathBetween(outside, back, 4)) {
    sendPointer(state.canvas, "pointermove", point, { ctrlKey: true });
    await animationFrames(1);
  }
  sendPointer(state.canvas, "pointerup", back, { ctrlKey: true });
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(2);
  const landed = expectDefined(state.blockOnScreen("kind-sticky"), "the sticky on screen");
  expectNear(landed.x, back.x, 3, "the sticky under the pointer across");
  expectNear(landed.y, back.y, 3, "the sticky under the pointer down");
  // Out past the edge the board scrolled for as long as the pointer stayed, which differs from one
  // machine to the next. The camera goes back, and the sticky to where the same drag with no
  // scroll leaves it, so the story ends in the same picture every run (#1413).
  const x = Math.round(start.x + (back.x - from.x) / camera.zoom);
  const y = Math.round(start.y + (back.y - from.y) / camera.zoom);
  const put = state.remote([{ command: "board.block.move", input: { id: "kind-sticky", x, y } }]);
  expectTrue(put, "the sticky put where a drag with no scroll leaves it");
  state.setCamera(camera);
  await waitUntil(() => placeOf(state, "kind-sticky") === `${x},${y}`, "the sticky put back");
  await animationFrames(2);
}

/**
 * Each way the browser takes the pointer back mid-drag, `pointercancel` and a lost capture, puts
 * the sticky back where it was, sends nothing, and a release after it does nothing either.
 */
export async function lostPointerStopsTheDrag(): Promise<void> {
  const state = await settledHarness();
  state.select(["kind-sticky"]);
  await waitForList(() => state.selection(), ["kind-sticky"], "the sticky selected");
  const start = placeOf(state, "kind-sticky");
  for (const type of ["pointercancel", "lostpointercapture"] as const) {
    const before = changes(state);
    const { at } = await pressAndDrag(state, "kind-sticky");
    sendPointer(state.canvas, type, at);
    await animationFrames(2);
    sendPointer(state.canvas, "pointerup", at);
    await animationFrames(2);
    expectEqual(placeOf(state, "kind-sticky"), start, `${type}: the sticky where it was`);
    expectEqual(changes(state), before, `${type}: nothing sent`);
    const outline = expectDefined(state.overlay()?.outlines[0], `${type}: the sticky's outline`);
    expectEqual(`${outline.x},${outline.y}`, start, `${type}: drawn where it was`);
  }
}

/**
 * The window losing focus mid-drag stops the drag with nothing sent, and forgets Space held: back
 * in the window, the pointer over the board shows the arrow, not the hand.
 */
export async function blurStopsTheDragAndForgetsSpace(): Promise<void> {
  const state = await settledHarness();
  const start = placeOf(state, "kind-sticky");
  const before = changes(state);
  const { at } = await pressAndDrag(state, "kind-sticky");
  globalThis.dispatchEvent(new Event("blur"));
  await animationFrames(2);
  sendPointer(state.canvas, "pointerup", at);
  await animationFrames(2);
  expectEqual(placeOf(state, "kind-sticky"), start, "the sticky where it was");
  expectEqual(changes(state), before, "nothing sent");
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  await holdKey(" ", "Space");
  await hoverOnCanvas(state.canvas, empty);
  expectEqual(state.canvas.style.cursor, "grab", "Space held shows the hand");
  globalThis.dispatchEvent(new Event("blur"));
  await animationFrames(1);
  await hoverOnCanvas(state.canvas, { x: empty.x + 2, y: empty.y });
  expectEqual(state.canvas.style.cursor, "default", "Space forgotten once the window lost focus");
}

/**
 * A second pointer pressing, moving and letting go mid-drag changes nothing: the drag goes on
 * with the first pointer and lands where it is let go.
 */
export async function secondPointerIsIgnored(): Promise<void> {
  const state = await settledHarness();
  const start = expectDefined(state.block("kind-sticky"), "the sticky");
  const { from, at } = await pressAndDrag(state, "kind-sticky");
  const elsewhere = expectDefined(state.blockOnScreen("kind-note"), "the note on screen");
  sendPointer(state.canvas, "pointerdown", elsewhere, { pointerId: 2 });
  sendPointer(state.canvas, "pointermove", { x: elsewhere.x + 90, y: elsewhere.y }, {
    pointerId: 2,
  });
  await animationFrames(1);
  sendPointer(state.canvas, "pointerup", { x: elsewhere.x + 90, y: elsewhere.y }, { pointerId: 2 });
  await animationFrames(1);
  const end = { x: at.x + 20, y: at.y };
  sendPointer(state.canvas, "pointermove", end, { ctrlKey: true });
  await animationFrames(1);
  sendPointer(state.canvas, "pointerup", end, { ctrlKey: true });
  await animationFrames(2);
  const zoom = state.camera().zoom;
  const moved = expectDefined(state.block("kind-sticky"), "the sticky after the drag");
  expectNear(moved.x, start.x + (end.x - from.x) / zoom, 1, "the first pointer's drag landed");
  expectSameList(state.selection(), ["kind-sticky"], "the second pointer selected nothing");
}

/**
 * The note and the sticky dragged together; someone else removes the sticky halfway: the drop
 * moves the note, refuses nothing, and does not bring the sticky back.
 */
export async function removedMidDragIsLeftOut(): Promise<void> {
  const state = await settledHarness();
  state.select(["kind-note", "kind-sticky"]);
  await waitForList(() => state.selection(), ["kind-note", "kind-sticky"], "both selected");
  const note = placeOf(state, "kind-note");
  const { at } = await pressAndDrag(state, "kind-note");
  const removed = state.remote([{ command: "board.block.remove", input: { id: "kind-sticky" } }]);
  expectTrue(removed, "the other person's removal taken");
  await animationFrames(2);
  sendPointer(state.canvas, "pointerup", at, { ctrlKey: true });
  await animationFrames(3);
  expectTrue(placeOf(state, "kind-note") !== note, "the note moved");
  expectEqual(state.block("kind-sticky"), undefined, "the sticky stays removed");
  expectEqual(state.log().filter((event) => event.kind === "refused").length, 0, "nothing refused");
}

/**
 * Someone else holds the sticky: dragged with the note, it stays while the note moves; dragged
 * alone, it does not move and the cursor says it cannot be taken.
 */
export async function heldBlockStaysPut(): Promise<void> {
  const state = await settledHarness();
  state.lockBy("kind-sticky", "Ana");
  state.select(["kind-note", "kind-sticky"]);
  await waitForList(() => state.selection(), ["kind-note", "kind-sticky"], "both selected");
  const sticky = placeOf(state, "kind-sticky");
  const note = placeOf(state, "kind-note");
  const first = await pressAndDrag(state, "kind-note");
  sendPointer(state.canvas, "pointerup", first.at, { ctrlKey: true });
  await animationFrames(3);
  expectTrue(placeOf(state, "kind-note") !== note, "the free note moved");
  expectEqual(placeOf(state, "kind-sticky"), sticky, "the held sticky stayed");
  state.select(["kind-sticky"]);
  await waitForList(() => state.selection(), ["kind-sticky"], "the held sticky alone");
  const second = await pressAndDrag(state, "kind-sticky");
  expectEqual(state.canvas.style.cursor, "not-allowed", "not-allowed on a held block");
  sendPointer(state.canvas, "pointerup", second.at, { ctrlKey: true });
  await animationFrames(3);
  expectEqual(placeOf(state, "kind-sticky"), sticky, "the held sticky did not move");
  state.lockBy(null);
}

/**
 * The board loaded again halfway through a drag, as after the core restarts: the drag is dropped,
 * the sticky is drawn where the board has it, and the release sends nothing.
 */
export async function reloadMidDragDropsIt(): Promise<void> {
  const state = await settledHarness();
  state.select(["kind-sticky"]);
  await waitForList(() => state.selection(), ["kind-sticky"], "the sticky selected");
  const start = placeOf(state, "kind-sticky");
  const before = changes(state);
  const { at } = await pressAndDrag(state, "kind-sticky");
  state.reload();
  await animationFrames(2);
  sendPointer(state.canvas, "pointerup", at, { ctrlKey: true });
  await animationFrames(3);
  expectEqual(placeOf(state, "kind-sticky"), start, "the sticky where the board has it");
  expectEqual(changes(state), before, "the release sends nothing");
  await waitUntil(() => state.overlay() !== null, "a frame drawn");
  const outline = state.overlay()?.outlines.find((rect) => `${rect.x},${rect.y}` === start);
  expectTrue(outline !== undefined, "the sticky drawn where the board has it");
}
