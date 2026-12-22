/// <reference lib="dom" />
/**
 * @module
 * Panning and zooming from the audit's Pan and Zoom tables (#21, docs/features/canvas-interactions.md)
 * on the real board, played for the coverage check (#1377): Space held turns a left drag into a
 * pan under the `grab` cursor, `grabbing` while it pans, and letting go gives the tool back; the
 * hand tool pans the same way; the arrow keys with nothing selected move the view 80 pixels, and
 * with Shift most of a view; Shift+1 fits the board and Shift+2 the selection, read by the key's
 * place; and the zoom keys glide to their zoom rather than jump.
 */
import { type Camera, type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  hoverOnCanvas,
  pathBetween,
  pointerStep,
  pressKey,
  waitForSteadyCamera,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { holdKey, pressCode, releaseKey } from "./heldKeys.ts";

/**
 * How long a pan's pointer rests before it lets go, in milliseconds: pan inertia holds for 50 ms,
 * past which a pan is not thrown.
 */
const PAN_REST_MS = 120;

/**
 * The middle of the canvas, in canvas pixels.
 */
function middleOfCanvas(state: HarnessState): Point {
  return { x: state.canvas.clientWidth / 2, y: state.canvas.clientHeight / 2 };
}

/**
 * Drags the main button from `from` by `by`, checking the cursor on each step with `during`, and
 * answers the camera once it has settled.
 */
async function leftDrag(
  state: HarnessState,
  from: Point,
  by: Point,
  during: (cursor: string) => void,
): Promise<Camera> {
  pointerStep(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, { x: from.x + by.x, y: from.y + by.y }, 8)) {
    pointerStep(state.canvas, "pointermove", point);
    await animationFrames(1);
    during(state.canvas.style.cursor);
  }
  // The pointer rests before it lets go, so the pan is not thrown (pan inertia, #1728).
  await new Promise((resolve) => setTimeout(resolve, PAN_REST_MS));
  pointerStep(state.canvas, "pointerup", { x: from.x + by.x, y: from.y + by.y });
  await animationFrames(2);
  return await waitForSteadyCamera(() => state.camera());
}

/**
 * Checks the camera moved by a drag of `by` screen pixels, the board following the hand, and
 * kept its zoom.
 */
function expectPannedBy(before: Camera, after: Camera, by: Point, what: string): void {
  expectNear(after.zoom, before.zoom, 1e-9, `${what}: the zoom`);
  expectNear(after.x, before.x - by.x / before.zoom, 0.5, `${what}: the camera's x`);
  expectNear(after.y, before.y - by.y / before.zoom, 0.5, `${what}: the camera's y`);
}

/**
 * Space held, then a left drag from a block: the cursor is `grab`, the drag pans under `grabbing`
 * and moves no block, and letting Space go gives back the select tool's cursor.
 */
export async function spaceDragPans(): Promise<void> {
  const state = await settledHarness();
  const from = expectDefined(state.blockOnScreen("kind-sticky"), "the sticky on screen");
  const sticky = expectDefined(state.block("kind-sticky"), "the sticky");
  await holdKey(" ", "Space");
  await hoverOnCanvas(state.canvas, from);
  await waitUntil(() => state.canvas.style.cursor === "grab", "the grab cursor with Space held");
  const before = state.camera();
  const by = { x: -140, y: 60 };
  const cursors = new Set<string>();
  const after = await leftDrag(state, from, by, (cursor) => cursors.add(cursor));
  expectTrue(cursors.has("grabbing"), `grabbing while Space pans (${[...cursors].join(", ")})`);
  expectPannedBy(before, after, by, "Space and a drag");
  const still = expectDefined(state.block("kind-sticky"), "the sticky after the pan");
  expectEqual(`${still.x},${still.y}`, `${sticky.x},${sticky.y}`, "the sticky where it was");
  expectEqual(state.tool(), "select", "the select tool kept under Space");
  await releaseKey(" ", "Space");
  await waitUntil(() => state.canvas.style.cursor !== "grab", "the grab cursor gone with Space");
}

/**
 * H picks the hand tool, `grab` over the board; a left drag pans under `grabbing`, even from a
 * block, which stays where it was; V gives the select tool back.
 */
export async function handToolDragPans(): Promise<void> {
  const state = await settledHarness();
  await pressKey("h");
  await waitUntil(() => state.tool() === "hand", "the hand tool picked with H");
  const from = expectDefined(state.blockOnScreen("kind-note"), "the note on screen");
  await hoverOnCanvas(state.canvas, from);
  await animationFrames(1);
  expectEqual(state.canvas.style.cursor, "grab", "the hand tool's cursor");
  const before = state.camera();
  const by = { x: 120, y: -80 };
  const cursors = new Set<string>();
  const after = await leftDrag(state, from, by, (cursor) => cursors.add(cursor));
  expectTrue(cursors.has("grabbing"), "grabbing while the hand pans");
  expectPannedBy(before, after, by, "the hand tool");
  expectEqual(state.selection().length, 0, "nothing selected by the hand");
  await pressKey("v");
  await waitUntil(() => state.tool() === "select", "back to Select with V");
}

/**
 * With nothing selected, Right moves the view 80 screen pixels to the right and Shift and Down
 * 80% of the view's height down, at the same zoom; with a block selected an arrow nudges it
 * instead and leaves the view where it is.
 */
export async function arrowsPanTheView(): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  await animationFrames(2);
  const before = state.camera();
  await pressKey("ArrowRight");
  const right = await waitForSteadyCamera(() => state.camera());
  expectNear(right.x, before.x + 80 / before.zoom, 0.5, "Right moves the view 80 pixels");
  expectNear(right.y, before.y, 1e-6, "Right keeps the view's height");
  await pressKey("ArrowDown", { shiftKey: true });
  const down = await waitForSteadyCamera(() => state.camera());
  const height = state.canvas.clientHeight * 0.8 / right.zoom;
  expectNear(down.y, right.y + height, 1, "Shift and Down move the view most of its height");
  expectNear(down.zoom, before.zoom, 1e-9, "the zoom kept");
  // With a block selected an arrow is the block's, never the view's.
  state.select(["kind-note"]);
  await waitForList(() => state.selection(), ["kind-note"], "the note selected");
  const held = state.camera();
  await pressKey("ArrowLeft");
  await animationFrames(4);
  expectEqual(state.camera().x, held.x, "the view stays while a selection is nudged");
}

/**
 * From 300% on one block, Shift+1 fits every block and Shift+2 fits the selection, each matched
 * by the key's place (`Digit1`, `Digit2`) whatever character the layout types; Alt+1 does what
 * Shift+1 does, for the reference whiteboard's habit.
 */
export async function fitKeysFit(): Promise<void> {
  const state = await settledHarness();
  // Close in on one block first, so a fit has somewhere to go.
  state.setCamera({ ...state.camera(), zoom: 3 });
  await animationFrames(2);
  // US Shift+1 types "!"; the board reads the key's place, so the character does not matter.
  await pressCode("!", "Digit1", { shiftKey: true });
  const fitted = await waitForSteadyCamera(() => state.camera());
  expectTrue(fitted.zoom < 3, `Shift+1 zooms out to fit the board (${fitted.zoom})`);
  for (const id of ["kind-note", "kind-sticky", "kind-frame"]) {
    const box = expectDefined(state.blockBounds(id), `${id} on screen`);
    expectTrue(
      box.x >= 0 && box.y >= 0 && box.x + box.w <= state.canvas.clientWidth &&
        box.y + box.h <= state.canvas.clientHeight,
      `${id} inside the view once fitted`,
    );
  }
  // Shift+2 needs a selection to fit; the sticky alone, put in the middle once fitted.
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen("kind-sticky"), "sticky"));
  await waitForList(() => state.selection(), ["kind-sticky"], "the sticky selected");
  // Zoomed out to half first, so zooming in has somewhere to go at any page width: a fit never
  // zooms past 100%, and on a page wide enough for the whole board that is where Shift+1 stops.
  state.setCamera({ ...state.camera(), zoom: 0.5 });
  await animationFrames(2);
  const before = state.camera().zoom;
  // At a page width where Shift+1 and Shift+2 both end at 100 percent the zoom cannot tell them apart;
  // the sticky's place can: Shift+1 fits the board and leaves the sticky off the middle, Shift+2 puts it there.
  const apart = expectDefined(state.blockOnScreen("kind-sticky"), "the sticky before Shift+2");
  const center = middleOfCanvas(state);
  expectTrue(
    Math.hypot(apart.x - center.x, apart.y - center.y) > 20,
    "the sticky is off the middle before Shift+2, so centering it is that key's work",
  );
  await pressCode("@", "Digit2", { shiftKey: true });
  const selection = await waitForSteadyCamera(() => state.camera());
  expectTrue(
    selection.zoom > before,
    `Shift+2 zooms in to the one sticky (${before} to ${selection.zoom})`,
  );
  const sticky = expectDefined(state.blockOnScreen("kind-sticky"), "the sticky once fitted");
  const middle = middleOfCanvas(state);
  expectNear(sticky.x, middle.x, 2, "the sticky in the middle across");
  expectNear(sticky.y, middle.y, 2, "the sticky in the middle down");
  await pressCode("¡", "Digit1", { altKey: true });
  const again = await waitForSteadyCamera(() => state.camera());
  expectNear(again.zoom, fitted.zoom, 1e-6, "Alt+1 fits the board as Shift+1 does");
}

/**
 * Ctrl+0 from 50% glides to exactly 100%: the camera passes through zooms between the two on its
 * way, as the reference whiteboard eases its zoom keys, and lands on 100% about the screen's
 * middle.
 */
export async function zoomKeysGlide(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ ...state.camera(), zoom: 0.5 });
  await animationFrames(2);
  const middle = middleOfCanvas(state);
  const before = state.camera();
  const anchor = { x: before.x + middle.x / before.zoom, y: before.y + middle.y / before.zoom };
  await pressKey("0", { ctrlKey: true });
  const seen: number[] = [];
  for (let frame = 0; frame < 30; frame++) {
    seen.push(state.camera().zoom);
    await animationFrames(1);
  }
  const between = seen.filter((zoom) => zoom > 0.5 + 1e-6 && zoom < 1 - 1e-6);
  expectTrue(between.length > 0, `the zoom passed between 50% and 100% (${seen.join(", ")})`);
  const after = await waitForSteadyCamera(() => state.camera());
  expectEqual(after.zoom, 1, "Ctrl+0 lands on exactly 100%");
  expectNear(after.x + middle.x / after.zoom, anchor.x, 1, "about the screen's middle across");
  expectNear(after.y + middle.y / after.zoom, anchor.y, 1, "about the screen's middle down");
}
