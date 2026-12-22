/// <reference lib="dom" />
/**
 * @module
 * The cursor from the audit's Cursor feedback table (#21, docs/features/canvas-interactions.md) on
 * the real board, played for the coverage check (#1377): the cursor says what a press would do,
 * set from the tool, what is under the pointer and the gesture under way: the arrow over the
 * empty board and a card, a resize cursor over a handle kept through the whole resize, the
 * crosshair over a connection dot and with the line tool, an add tool's own cursor, the arrow
 * through a drag, and `grab` with Space held.
 */
import { drawingOf, handlePoints, type Point, rulesOf } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas, pathBetween, pointerStep, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { holdKey, releaseKey } from "./heldKeys.ts";

/**
 * Hovers `at` and answers the cursor the canvas shows there.
 */
async function cursorAt(state: HarnessState, at: Point): Promise<string> {
  await hoverOnCanvas(state.canvas, at);
  await animationFrames(1);
  return state.canvas.style.cursor;
}

/**
 * Drags from `from` to `to`, collecting the cursor at each step, and answers them in order.
 */
async function cursorsThrough(state: HarnessState, from: Point, to: Point): Promise<string[]> {
  const seen: string[] = [];
  pointerStep(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, to, 8)) {
    pointerStep(state.canvas, "pointermove", point);
    await animationFrames(1);
    seen.push(state.canvas.style.cursor);
  }
  pointerStep(state.canvas, "pointerup", to);
  await animationFrames(2);
  return seen;
}

/**
 * The select tool's cursors: the arrow over the empty board and over a card and through a drag
 * of the card, the frame's corner `nwse-resize` over its handle and through the resize even where
 * the pointer leaves the handle, and the crosshair over a connection dot.
 */
export async function selectToolCursors(): Promise<void> {
  const state = await settledHarness();
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  expectEqual(await cursorAt(state, empty), "default", "the arrow over the empty board");
  const sticky = expectDefined(state.blockOnScreen("kind-sticky"), "the sticky on screen");
  expectEqual(await cursorAt(state, sticky), "default", "the arrow over a card");
  // A sticky draws no hover outline (ADR-0442); a note, a card with one, is outlined under the pointer.
  expectEqual(state.overlay()?.hover ?? null, null, "no outline round a sticky under the pointer");
  const under = expectDefined(state.blockOnScreen("kind-note"), "the note on screen");
  expectEqual(await cursorAt(state, under), "default", "the arrow over a note");
  const card = expectDefined(state.block("kind-note"), "the note");
  expectEqual(
    state.overlay()?.hover?.rect.x ?? null,
    card.x,
    "the note under the pointer outlined",
  );
  // The reference whiteboard keeps the arrow while a card is dragged; only a frame's name and
  // border show `move`.
  const moving = await cursorsThrough(state, sticky, { x: sticky.x + 40, y: sticky.y + 30 });
  expectTrue(
    moving.every((cursor) => cursor === "default"),
    `the arrow through a drag (${moving})`,
  );
  state.select(["kind-frame"]);
  await waitForList(() => state.selection(), ["kind-frame"], "the frame selected");
  await animationFrames(2);
  const bounds = expectDefined(state.blockBounds("kind-frame"), "the frame on screen");
  // A frame offers its corner handles alone (rule R1), so its bottom right corner is the handle.
  const side = expectDefined(
    handlePoints(bounds).find((entry) => entry.handle === "se"),
    "the frame's bottom right handle",
  );
  expectEqual(await cursorAt(state, side), "nwse-resize", "nwse-resize over the corner");
  const resizing = await cursorsThrough(state, side, { x: side.x - 60, y: side.y + 90 });
  expectTrue(
    resizing.every((cursor) => cursor === "nwse-resize"),
    `kept through the resize (${resizing})`,
  );
  state.select([]);
  await animationFrames(2);
  const note = expectDefined(state.blockBounds("kind-note"), "the note on screen");
  await cursorAt(state, { x: note.x + note.w / 2, y: note.y + note.h / 2 });
  const dot = { x: note.x + note.w + 16, y: note.y + note.h / 2 };
  expectEqual(await cursorAt(state, dot), "crosshair", "the crosshair over a connection dot");
}

/**
 * The tools' cursors: the line tool's crosshair, the sticky tool's own add cursor, the hand's
 * `grab`, and Space held turning the select tool's arrow into `grab` until it is let go.
 */
export async function toolCursors(): Promise<void> {
  const state = await settledHarness();
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  await pressKey("l");
  await waitUntil(() => state.tool() !== "select", "the line tool picked with L");
  expectEqual(await cursorAt(state, empty), "crosshair", "the line tool's crosshair");
  await pressKey("Escape");
  await pressKey("Escape");
  await pressKey("n");
  await waitUntil(() => state.tool() !== "select", "the sticky tool picked with N");
  const sticky = rulesOf(blockDefinition("sticky"), drawingOf("sticky")).addCursor;
  expectEqual(await cursorAt(state, empty), sticky, "the sticky tool's own cursor");
  await pressKey("h");
  await waitUntil(() => state.tool() === "hand", "the hand tool picked with H");
  expectEqual(await cursorAt(state, empty), "grab", "the hand's grab");
  await pressKey("v");
  await waitUntil(() => state.tool() === "select", "back to Select with V");
  expectEqual(await cursorAt(state, empty), "default", "the select tool's arrow");
  await holdKey(" ", "Space");
  expectEqual(await cursorAt(state, empty), "grab", "grab with Space held");
  await releaseKey(" ", "Space");
  expectEqual(await cursorAt(state, empty), "default", "the arrow once Space is let go");
}
