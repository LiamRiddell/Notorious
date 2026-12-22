/// <reference lib="dom" />
/**
 * @module
 * Resizing from the audit's Resize table (#21, docs/features/canvas-interactions.md) on the real
 * board, played for the coverage check (#1377): Shift keeps a frame's proportions from a corner;
 * Alt resizes it about its middle; a corner of the box around two blocks scales both together; a
 * handle dragged past the far side stops at the kind's smallest size and never flips; a collapsed
 * note offers only its side handles; and a note's outline is the same box close up, where the
 * kit draws it, and far out, where the scene does.
 */
import {
  boardToScreen,
  drawingOf,
  EDGE_ZONE,
  type Handle,
  handlePoints,
  type Point,
  type Rect,
  rulesOf,
} from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas, hoverOnCanvas } from "./gestures.ts";
import { handleOnScreen } from "./handleOnScreen.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Where a handle of `rect` (on the canvas) is, in canvas pixels.
 */
function handleOf(rect: Rect, handle: Handle): Point {
  return expectDefined(
    handlePoints(rect).find((entry) => entry.handle === handle),
    `the ${handle} handle`,
  );
}

/**
 * A rectangle on the board as the canvas shows it, in canvas pixels.
 */
function rectOnScreen(state: HarnessState, rect: Rect): Rect {
  const camera = state.camera();
  const topLeft = boardToScreen(camera, { x: rect.x, y: rect.y });
  return { x: topLeft.x, y: topLeft.y, w: rect.w * camera.zoom, h: rect.h * camera.zoom };
}

/**
 * Puts block `id`'s middle in the middle of the canvas at the zoom now, so a handle dragged out
 * stays clear of the band at the canvas's edge where a drag scrolls the board.
 */
async function centerOn(state: HarnessState, id: string): Promise<void> {
  const block = expectDefined(state.block(id), `the block ${id}`);
  const camera = state.camera();
  state.setCamera({
    zoom: camera.zoom,
    x: block.x + block.w / 2 - state.canvas.clientWidth / 2 / camera.zoom,
    y: block.y + block.h / 2 - state.canvas.clientHeight / 2 / camera.zoom,
  });
  await animationFrames(3);
}

/**
 * Selects `ids` and waits for the overlay to draw them.
 */
async function selected(state: HarnessState, ids: readonly string[]): Promise<void> {
  state.select(ids);
  await waitForList(() => state.selection(), ids, `${ids.join(" and ")} selected`);
  await animationFrames(2);
}

/**
 * A block's stored box, or a failed check.
 */
function boxOf(state: HarnessState, id: string): Rect {
  const block = expectDefined(state.block(id), `the block ${id}`);
  return { x: block.x, y: block.y, w: block.w, h: block.h };
}

/**
 * Shift and the frame's bottom right corner dragged mostly right: the frame grows by the larger of
 * the two factors on both sides, keeping its proportions, its top left corner where it was.
 */
export async function shiftResizeKeepsTheRatio(): Promise<void> {
  const state = await settledHarness();
  await centerOn(state, "kind-frame");
  await selected(state, ["kind-frame"]);
  const before = boxOf(state, "kind-frame");
  const corner = handleOf(expectDefined(state.blockBounds("kind-frame"), "the frame"), "se");
  await dragOnCanvas(state.canvas, corner, { x: corner.x + 84, y: corner.y + 10 }, {
    shiftKey: true,
    ctrlKey: true,
  });
  const after = boxOf(state, "kind-frame");
  expectNear(after.w / after.h, before.w / before.h, 0.01, "the frame's proportions kept");
  expectTrue(after.w > before.w + 60, `the frame wider (${before.w} to ${after.w})`);
  expectEqual(`${after.x},${after.y}`, `${before.x},${before.y}`, "its top left corner kept");
}

/**
 * Alt and the frame's bottom right corner dragged out sideways (a frame offers its corners alone,
 * rule R1): the left side moves out as far, so the frame grows about its middle, its height
 * untouched.
 */
export async function altResizesAboutTheMiddle(): Promise<void> {
  const state = await settledHarness();
  await centerOn(state, "kind-frame");
  await selected(state, ["kind-frame"]);
  const before = boxOf(state, "kind-frame");
  const side = handleOf(expectDefined(state.blockBounds("kind-frame"), "the frame"), "se");
  const pull = 50;
  // Alt alone: Windows sends AltGr as Ctrl and Alt, which the board never reads as Alt.
  await dragOnCanvas(state.canvas, side, { x: side.x + pull, y: side.y }, { altKey: true });
  const after = boxOf(state, "kind-frame");
  const grown = pull / state.camera().zoom;
  expectNear(after.w, before.w + 2 * grown, 2, "wider by twice the pull");
  expectNear(after.x + after.w / 2, before.x + before.w / 2, 1, "its middle kept");
  expectEqual(after.h, before.h, "its height untouched");
}

/**
 * The note and the sticky selected: the box's bottom right corner dragged out scales both about
 * its top left corner, each block's place from that corner growing with its size.
 */
export async function cornerScalesTheSelection(): Promise<void> {
  const state = await settledHarness();
  await selected(state, ["kind-note", "kind-sticky"]);
  const box = expectDefined(state.overlay()?.box ?? undefined, "the box around the two");
  const sticky = boxOf(state, "kind-sticky");
  const note = boxOf(state, "kind-note");
  // The box holds a sticky, an outset kind, so its handles sit outside it (ADR-0418): the corner
  // is pressed where the scene drew it.
  const corner = handleOnScreen(state, "se");
  await dragOnCanvas(state.canvas, corner, { x: corner.x + 120, y: corner.y + 40 }, {
    ctrlKey: true,
  });
  const scaledSticky = boxOf(state, "kind-sticky");
  const scaledNote = boxOf(state, "kind-note");
  expectTrue(scaledSticky.w > sticky.w && scaledNote.w > note.w, "both grew");
  const factor = scaledSticky.w / sticky.w;
  expectNear(
    (scaledSticky.x - box.x) / (sticky.x - box.x),
    factor,
    0.03,
    "the sticky's place from the corner scaled with its size",
  );
  expectNear(scaledNote.w / note.w, factor, 0.03, "the note scaled by the same factor");
}

/**
 * The frame's bottom right corner dragged far past its top left, plain, with Shift and with Alt:
 * each time it stops at the frame's smallest size, never flipping or going negative, and the
 * plain and Shift drags keep its top left corner.
 */
export async function resizeStopsAtTheSmallest(): Promise<void> {
  const state = await settledHarness();
  await centerOn(state, "kind-frame");
  const smallest = rulesOf(blockDefinition("frame"), drawingOf("frame")).minimumSize;
  for (const modifiers of [{}, { shiftKey: true }, { altKey: true }]) {
    await selected(state, ["kind-frame"]);
    const before = boxOf(state, "kind-frame");
    const corner = handleOf(expectDefined(state.blockBounds("kind-frame"), "the frame"), "se");
    // Past the top left corner, and still inside the canvas, clear of the band that scrolls it:
    // 900 pixels left of a corner nearer the left edge than that would scroll the board for as
    // long as the drag lasts, which differs from one machine to the next (#1413).
    const far = { x: Math.max(corner.x - 900, EDGE_ZONE * 2), y: 60 };
    await dragOnCanvas(state.canvas, corner, far, modifiers);
    const after = boxOf(state, "kind-frame");
    const what = JSON.stringify(modifiers);
    expectTrue(after.w >= smallest.w && after.h >= smallest.h, `${what}: held to the smallest`);
    expectTrue(after.w < before.w && after.h < before.h, `${what}: smaller than it was`);
    if (!("altKey" in modifiers)) {
      expectEqual(`${after.x},${after.y}`, `${before.x},${before.y}`, `${what}: no flip`);
    }
    // Back to its size for the next drag, as a change from the board.
    const back = state.remote([
      { command: "board.block.resize", input: { id: "kind-frame", w: before.w, h: before.h } },
      { command: "board.block.move", input: { id: "kind-frame", x: before.x, y: before.y } },
    ]);
    expectTrue(back, "the frame put back");
    await waitUntil(() => boxOf(state, "kind-frame").w === before.w, "the frame as it was");
  }
}

/**
 * The cursor over a handle of the collapsed note says whether it resizes: only its two sides do,
 * and a drag of its right side widens it and leaves its stored height alone.
 */
export async function collapsedNoteResizesItsWidth(): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen("note-folded"), "the note"));
  await waitForList(() => state.selection(), ["note-folded"], "the collapsed note selected");
  const outline = expectDefined(state.overlay()?.outlines[0], "the collapsed note's outline");
  const bounds = rectOnScreen(state, outline);
  // Every place a handle would be says what a press there does: on the header's two sides, and
  // on its corners, which are a side's ends on a card this short, a resize of the width alone.
  const shown = new Set<string>();
  for (const handle of ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const) {
    await hoverOnCanvas(state.canvas, handleOf(bounds, handle));
    const cursor = state.canvas.style.cursor;
    if (cursor.endsWith("-resize")) shown.add(cursor);
  }
  expectEqual([...shown].join(), "ew-resize", "a collapsed note resizes in width only");
  const before = boxOf(state, "note-folded");
  const side = handleOf(bounds, "e");
  await dragOnCanvas(state.canvas, side, { x: side.x + 60, y: side.y }, { ctrlKey: true });
  const after = boxOf(state, "note-folded");
  expectTrue(after.w > before.w, `wider (${before.w} to ${after.w})`);
  expectEqual(after.h, before.h, "its stored height kept");
}

/**
 * The note selected at 100%, where the kit draws it, and at 25%, where the scene does: the
 * outline is the same box on the board at both zooms, so the two levels of detail agree on where
 * the note is and how tall.
 */
export async function noteOutlineAgreesFarOut(): Promise<void> {
  const state = await settledHarness();
  await selected(state, ["kind-note"]);
  const near = expectDefined(state.overlay()?.outlines[0], "the note's outline at 100%");
  await showUnderTheCards(state, { ...state.camera(), zoom: 0.25 });
  await waitUntil(() => !state.kitCardsDrawn(), "the scene drawing the cards at 25%");
  await animationFrames(3);
  const far = expectDefined(state.overlay()?.outlines[0], "the note's outline at 25%");
  expectEqual(
    [far.x, far.y, far.w, far.h].map(Math.round).join(),
    [near.x, near.y, near.w, near.h].map(Math.round).join(),
    "the outline the same at 25% as at 100%",
  );
}
