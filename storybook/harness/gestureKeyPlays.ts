/// <reference lib="dom" />
/**
 * @module
 * Keys during and around a gesture, from the audit's Keyboard table (#21,
 * docs/features/canvas-interactions.md) on the real board, played for the coverage check (#1377):
 * an arrow nudges the selection a unit and with Shift ten, and a held arrow by a unit a repeat,
 * shown while held and sent as one change when the key comes up (#1398); Escape with the arrow
 * still held drops the nudge and sends nothing, and the window losing focus lands it; Escape
 * mid-drag puts the block back and sends nothing; Delete mid-drag waits for the drag; Ctrl+Z
 * mid-drag stops the drag and undoes nothing; and Space with a button focused is the button's,
 * never a pan.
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
  dragOnCanvas,
  pathBetween,
  pointerStep,
  pressKey,
  waitForSteadyCamera,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { holdKey, releaseKey } from "./heldKeys.ts";
import { railButton, railReady } from "./railPlays.ts";

/**
 * How many changes the board has run so far.
 */
function changes(state: HarnessState): number {
  return state.log().filter((event) => event.kind === "run").length;
}

/**
 * Presses on `id` and moves 80 pixels right and 40 down with the button still down, Ctrl held
 * so nothing snaps; answers where the press was.
 */
async function startDragging(state: HarnessState, id: string): Promise<Point> {
  const from = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  pointerStep(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, { x: from.x + 80, y: from.y + 40 }, 6)) {
    pointerStep(state.canvas, "pointermove", point);
    await animationFrames(1);
  }
  return from;
}

/**
 * Selects the note and answers where the board has it.
 */
async function noteSelected(
  state: HarnessState,
): Promise<{ readonly x: number; readonly y: number }> {
  state.select(["kind-note"]);
  await waitForList(() => state.selection(), ["kind-note"], "the note selected");
  return expectDefined(state.block("kind-note"), "the note");
}

/**
 * Where the scene draws the note's outline now, in board units: a held nudge's place included.
 */
function drawnNote(state: HarnessState): { readonly x: number; readonly y: number } {
  return expectDefined(state.overlay()?.outlines[0], "the note's outline");
}

/**
 * Holds `key` down: its press, then `repeats` repeats a frame apart.
 */
async function holdArrow(key: string, repeats: number): Promise<void> {
  await holdKey(key, key);
  for (let repeat = 0; repeat < repeats; repeat++) await holdKey(key, key, { repeat: true });
  await animationFrames(2);
}

/**
 * The note selected: Right nudges it one unit and Shift and Down ten, each one change; Right held
 * with five repeats shows it moving six units with nothing sent, and its release sends the six as
 * one change (#1398).
 */
export async function arrowsNudgeTheSelection(): Promise<void> {
  const state = await settledHarness();
  const start = await noteSelected(state);
  const before = changes(state);
  await pressKey("ArrowRight");
  await waitUntil(() => state.block("kind-note")?.x === start.x + 1, "Right nudges one unit");
  await pressKey("ArrowDown", { shiftKey: true });
  await waitUntil(() => state.block("kind-note")?.y === start.y + 10, "Shift and Down nudge ten");
  expectEqual(changes(state), before + 2, "one change a press");
  const held = changes(state);
  await holdArrow("ArrowRight", 5);
  expectNear(drawnNote(state).x, start.x + 7, 0.5, "drawn six units on while the key is down");
  expectEqual(state.block("kind-note")?.x, start.x + 1, "the board unchanged while it is held");
  expectEqual(changes(state), held, "nothing sent while the key is down");
  await releaseKey("ArrowRight", "ArrowRight");
  await waitUntil(() => state.block("kind-note")?.x === start.x + 7, "six more units, on release");
  await animationFrames(4);
  expectEqual(changes(state), held + 1, "one change for the held key");
  expectNear(drawnNote(state).x, start.x + 7, 0.5, "drawn where it landed");
}

/**
 * Right held with three repeats, then Escape with Right still down: the note is drawn back where
 * it was, its repeats after Escape move nothing, its release sends nothing, and it stays selected.
 */
export async function escapeDropsAHeldNudge(): Promise<void> {
  const state = await settledHarness();
  const start = await noteSelected(state);
  const before = changes(state);
  await holdArrow("ArrowRight", 3);
  expectNear(drawnNote(state).x, start.x + 4, 0.5, "drawn four units on while held");
  await pressKey("Escape");
  expectNear(drawnNote(state).x, start.x, 0.5, "Escape draws it back where it was");
  await holdKey("ArrowRight", "ArrowRight", { repeat: true });
  await releaseKey("ArrowRight", "ArrowRight");
  await animationFrames(4);
  expectEqual(state.block("kind-note")?.x, start.x, "the note where it was");
  expectNear(drawnNote(state).x, start.x, 0.5, "and drawn there");
  expectEqual(changes(state), before, "nothing sent");
  expectSameList(state.selection(), ["kind-note"], "the note still selected");
}

/**
 * Down held with two repeats, then the window loses focus: the note lands three units down as one
 * change, since that is where the person last saw it, and the release the window never heard
 * sends nothing more.
 */
export async function blurLandsAHeldNudge(): Promise<void> {
  const state = await settledHarness();
  const start = await noteSelected(state);
  const before = changes(state);
  await holdArrow("ArrowDown", 2);
  expectEqual(changes(state), before, "nothing sent while held");
  globalThis.dispatchEvent(new Event("blur"));
  await waitUntil(() => state.block("kind-note")?.y === start.y + 3, "landed on the blur");
  await releaseKey("ArrowDown", "ArrowDown");
  await animationFrames(4);
  expectEqual(changes(state), before + 1, "one change, the release sending nothing more");
  expectNear(drawnNote(state).y, start.y + 3, 0.5, "drawn where it landed");
}

/**
 * Escape halfway through a drag puts the sticky back where it was, keeps it selected, and the
 * release after it sends nothing.
 */
export async function escapeCancelsADrag(): Promise<void> {
  const state = await settledHarness();
  const start = expectDefined(state.block("kind-sticky"), "the sticky");
  const before = changes(state);
  const from = await startDragging(state, "kind-sticky");
  await pressKey("Escape");
  pointerStep(state.canvas, "pointerup", { x: from.x + 80, y: from.y + 40 });
  await animationFrames(3);
  const after = expectDefined(state.block("kind-sticky"), "the sticky after Escape");
  expectEqual(`${after.x},${after.y}`, `${start.x},${start.y}`, "the sticky back where it was");
  // The scene's own outline of it, where the scene draws it, is back where it was too.
  const outline = expectDefined(state.overlay()?.outlines[0], "the sticky's outline");
  expectNear(outline.x, start.x, 0.5, "drawn back where it was");
  expectEqual(changes(state), before, "nothing sent");
  expectSameList(state.selection(), ["kind-sticky"], "the sticky still selected");
}

/**
 * Delete pressed halfway through a drag waits for it: the sticky is still there and lands where it
 * was dropped; Delete after the release takes it away.
 */
export async function deleteWaitsForTheDrag(): Promise<void> {
  const state = await settledHarness();
  const start = expectDefined(state.block("kind-sticky"), "the sticky");
  const from = await startDragging(state, "kind-sticky");
  await pressKey("Delete");
  expectTrue(state.block("kind-sticky") !== undefined, "the sticky still there mid-drag");
  pointerStep(state.canvas, "pointerup", { x: from.x + 80, y: from.y + 40 });
  await animationFrames(3);
  const moved = expectDefined(state.block("kind-sticky"), "the sticky after the drag");
  expectTrue(moved.x > start.x, "the drag still landed");
  await pressKey("Delete");
  await waitUntil(
    () => state.block("kind-sticky") === undefined,
    "Delete after the drag removes it",
  );
}

/**
 * The note nudged once, then Ctrl+Z halfway through a drag of the sticky: the drag stops with the
 * sticky back where it was and the nudge is not undone; the next Ctrl+Z, with no drag, undoes it.
 */
export async function undoMidDragStopsTheDrag(): Promise<void> {
  const state = await settledHarness();
  state.select(["kind-note"]);
  await waitForList(() => state.selection(), ["kind-note"], "the note selected");
  const note = expectDefined(state.block("kind-note"), "the note");
  await pressKey("ArrowRight");
  await waitUntil(() => state.block("kind-note")?.x === note.x + 1, "the note nudged");
  const sticky = expectDefined(state.block("kind-sticky"), "the sticky");
  const from = await startDragging(state, "kind-sticky");
  await pressKey("z", { ctrlKey: true });
  pointerStep(state.canvas, "pointerup", { x: from.x + 80, y: from.y + 40 });
  await animationFrames(3);
  const still = expectDefined(state.block("kind-sticky"), "the sticky");
  expectEqual(`${still.x},${still.y}`, `${sticky.x},${sticky.y}`, "the drag stopped, sticky back");
  expectEqual(state.block("kind-note")?.x, note.x + 1, "the nudge not undone mid-drag");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block("kind-note")?.x === note.x, "the next Ctrl+Z undoes the nudge");
}

/**
 * With a rail button focused, Space is the button's: the board takes no temporary hand, so a left
 * drag on the empty board draws a marquee and the view stays where it is.
 */
export async function spaceOnAButtonIsTheButtons(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const button = railButton("select");
  button.focus();
  button.dispatchEvent(
    new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }),
  );
  await animationFrames(2);
  const before = await waitForSteadyCamera(() => state.camera());
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  let marquee = false;
  await dragOnCanvas(state.canvas, empty, { x: empty.x + 60, y: empty.y + 40 }, {
    onStep: () => {
      marquee ||= (state.overlay()?.marquee ?? null) !== null;
    },
  });
  button.dispatchEvent(
    new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true }),
  );
  await animationFrames(2);
  const after = await waitForSteadyCamera(() => state.camera());
  expectTrue(marquee, "a marquee, not a pan, with Space on the button");
  expectEqual(`${after.x},${after.y}`, `${before.x},${before.y}`, "the view where it was");
}
