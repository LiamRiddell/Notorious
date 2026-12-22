/// <reference lib="dom" />
/**
 * @module
 * Edge auto-pan for a block's drag and a marquee, from the audit's Edge auto-pan and Marquee
 * selection tables (#21, docs/features/canvas-interactions.md) on the real board, played for the
 * coverage check (#1377): a sticky dragged to the canvas's right edge and held there scrolls the
 * board while the pointer rests, stays under the pointer and lands under it; a marquee held at the
 * edge scrolls and takes what the board brought under it; and a press near the edge that has not
 * traveled never scrolls.
 */
import { type Point, screenToBoard } from "@notorious/canvas";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pathBetween, sendPointer } from "./gestures.ts";
import { handleOnScreen } from "./handleOnScreen.ts";
import { pressPointOf } from "./pressPoints.ts";
import type { HarnessState } from "./harnessState.ts";
import { endWhereItBegan } from "./steadyEnd.ts";

/**
 * How many frames the pointer rests at the edge.
 */
const HOLD_FRAMES = 15;

/**
 * The point 2 pixels inside the canvas's right edge, at the height `y`.
 */
function rightEdge(state: HarnessState, y: number): Point {
  return { x: state.canvas.clientWidth - 2, y };
}

/**
 * Presses at `from`, moves to `to` one frame a step with Ctrl held so nothing snaps, and rests
 * there HOLD_FRAMES frames with the button down; answers how far the view scrolled meanwhile, in
 * board units.
 */
async function holdAtTheEdge(state: HarnessState, from: Point, to: Point): Promise<number> {
  sendPointer(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, to, 10)) {
    sendPointer(state.canvas, "pointermove", point, { ctrlKey: true });
    await animationFrames(1);
  }
  const before = state.camera().x;
  await animationFrames(HOLD_FRAMES);
  return state.camera().x - before;
}

/**
 * The sticky dragged to the right edge and held: the board scrolls right while the pointer rests,
 * the sticky's middle stays under the pointer, and it lands there, past where the view first
 * ended.
 */
export async function dragHeldAtTheEdgeScrolls(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  const from = expectDefined(state.blockOnScreen("kind-sticky"), "the sticky on screen");
  const edge = rightEdge(state, from.y);
  const ended = screenToBoard(state.camera(), edge).x;
  const scrolled = await holdAtTheEdge(state, from, edge);
  expectTrue(scrolled > 0, `the board scrolled while the pointer rested (${scrolled})`);
  sendPointer(state.canvas, "pointerup", edge, { ctrlKey: true });
  await animationFrames(3);
  const sticky = expectDefined(state.block("kind-sticky"), "the sticky once let go");
  const middle = sticky.x + sticky.w / 2;
  expectNear(middle, screenToBoard(state.camera(), edge).x, 3, "landed under the pointer");
  expectTrue(middle > ended, "past where the view first ended");
  await endWhereItBegan(state, opened, 1);
}

/**
 * The frame's bottom right handle pressed and dragged to the right edge and held: the board
 * scrolls while the pointer rests, as it does for a move (#1308), and the frame grows with it, its
 * right side landing under the pointer. This pins the edge scroll of a resize handle that the
 * guides plays keep clear of.
 */
export async function resizeHeldAtTheEdgeScrolls(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  await clickOnCanvas(state.canvas, pressPointOf(state, "kind-frame"));
  await waitUntil(() => state.selection().join() === "kind-frame", "the frame selected");
  await waitUntil(
    () => (state.overlay()?.handles ?? []).some((entry) => entry.handle === "se"),
    "the frame's bottom right handle drawn",
  );
  // The press on the handle comes well after the click that selected, so it is not read as the
  // second click of a double click.
  await new Promise((resolve) => setTimeout(resolve, 500));
  const before = expectDefined(state.block("kind-frame"), "the frame");
  const from = handleOnScreen(state, "se");
  const edge = rightEdge(state, from.y);
  const scrolled = await holdAtTheEdge(state, from, edge);
  expectTrue(scrolled > 0, `the board scrolled under the resize (${scrolled})`);
  sendPointer(state.canvas, "pointerup", edge, { ctrlKey: true });
  await animationFrames(3);
  const after = expectDefined(state.block("kind-frame"), "the frame once let go");
  expectTrue(after.w > before.w, `the frame grew with the scroll (${before.w} to ${after.w})`);
  expectNear(after.x + after.w, screenToBoard(state.camera(), edge).x, 3, "its side under it");
  await endWhereItBegan(state, opened, 1);
}

/**
 * A marquee from below the note held at the right edge: the board scrolls, the marquee grows with
 * it, and once let go it has taken the frame's neighbors the scroll brought under it.
 */
export async function marqueeHeldAtTheEdgeScrolls(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  const note = expectDefined(state.blockBounds("kind-note"), "the note on screen");
  const from = { x: note.x + note.w / 2, y: note.y + note.h + 40 };
  const edge = rightEdge(state, note.y + note.h / 2);
  const scrolled = await holdAtTheEdge(state, from, edge);
  expectTrue(scrolled > 0, `the board scrolled under the marquee (${scrolled})`);
  const marquee = expectDefined(state.overlay()?.marquee ?? undefined, "the marquee drawn");
  expectNear(marquee.x + marquee.w, screenToBoard(state.camera(), edge).x, 3, "it grew with it");
  sendPointer(state.canvas, "pointerup", edge, { ctrlKey: true });
  await animationFrames(3);
  const taken = [...state.selection()].sort().join();
  expectEqual(taken, "kind-note,kind-sticky", "the note and the sticky the marquee reached");
  await endWhereItBegan(state, opened);
}

/**
 * A press near the right edge held still for as long as a drag would scroll: the view stays where
 * it is, and the release is a click.
 */
export async function pressNearTheEdgeScrollsNothing(): Promise<void> {
  const state = await settledHarness();
  const at = rightEdge(state, state.canvas.clientHeight - 40);
  const before = state.camera();
  sendPointer(state.canvas, "pointerdown", at);
  await animationFrames(HOLD_FRAMES);
  sendPointer(state.canvas, "pointerup", at);
  await animationFrames(2);
  await waitUntil(() => state.selection().length === 0, "the click on the empty board");
  expectEqual(`${state.camera().x},${state.camera().y}`, `${before.x},${before.y}`, "no scroll");
}
