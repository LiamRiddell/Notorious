/// <reference lib="dom" />
/**
 * @module
 * Dragging and selecting from the audit's Drag to move, Multi-select, Marquee selection and
 * Frames tables (#21, docs/features/canvas-interactions.md) on the real board, played for the
 * coverage check (#1377): a drag of one selected block moves the whole selection; Shift and a
 * drag add an unselected block first; Shift and Ctrl clicks toggle; a move by someone else
 * mid-drag loses to the drag; a zoom mid-drag keeps the block under the pointer; Shift and a
 * marquee add; the selection follows a growing marquee and Escape gives the old one back; a
 * marquee too small to be a drag is a click; a card dragged out of its frame leaves it; and a
 * drag of every one of 10,000 blocks is one change.
 */
import type { Point, Rect } from "@notorious/canvas";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { blockNearMiddle, settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  dragOnCanvas,
  pathBetween,
  pressKey,
  sendPointer,
  wheelOnCanvas,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { toolbarControls, toolbarShown } from "./toolbarPlays.ts";

/**
 * A block's middle on the canvas, or a failed check.
 */
function middleOf(state: HarnessState, id: string): Point {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * A block's place on the board, as `x,y`, for comparing two moments.
 */
function placeOf(state: HarnessState, id: string): { x: number; y: number } {
  const block = expectDefined(state.block(id), `the block ${id}`);
  return { x: block.x, y: block.y };
}

/**
 * Checks each of `ids` moved by `distance` screen pixels at `zoom`, from where `before` had it.
 */
function expectMovedBy(
  state: HarnessState,
  before: ReadonlyMap<string, { x: number; y: number }>,
  distance: Point,
  zoom: number,
): void {
  for (const [id, was] of before) {
    const now = placeOf(state, id);
    expectNear(now.x, was.x + distance.x / zoom, 1, `${id}'s x after the drag`);
    expectNear(now.y, was.y + distance.y / zoom, 1, `${id}'s y after the drag`);
  }
}

/**
 * The places of `ids` now.
 */
function placesOf(state: HarnessState, ids: readonly string[]) {
  return new Map(ids.map((id) => [id, placeOf(state, id)]));
}

/**
 * With the note and the sticky selected, a drag of the note alone moves both by the drag.
 */
export async function dragOneOfSelectionMovesAll(): Promise<void> {
  const state = await settledHarness();
  state.select(["kind-note", "kind-sticky"]);
  await waitForList(() => state.selection(), ["kind-note", "kind-sticky"], "both selected");
  const before = placesOf(state, ["kind-note", "kind-sticky"]);
  const from = middleOf(state, "kind-note");
  const distance = { x: 90, y: 70 };
  await dragOnCanvas(state.canvas, from, { x: from.x + distance.x, y: from.y + distance.y }, {
    ctrlKey: true,
  });
  expectMovedBy(state, before, distance, state.camera().zoom);
  expectSameList(state.selection(), ["kind-note", "kind-sticky"], "the selection kept");
}

/**
 * The note selected, Shift and a drag on the unselected sticky add it and move both, along the
 * one axis the drag went most, as Shift keeps a drag to.
 */
export async function shiftDragAddsAndMoves(): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, middleOf(state, "kind-note"));
  await waitForList(() => state.selection(), ["kind-note"], "the note selected");
  const before = placesOf(state, ["kind-note", "kind-sticky"]);
  const from = middleOf(state, "kind-sticky");
  const distance = { x: 0, y: 90 };
  await dragOnCanvas(state.canvas, from, { x: from.x + 6, y: from.y + distance.y }, {
    shiftKey: true,
  });
  expectSameList([...state.selection()].sort(), ["kind-note", "kind-sticky"], "both selected");
  expectMovedBy(state, before, distance, state.camera().zoom);
}

/**
 * A click selects one block alone; Shift and a click adds the next and takes it out again; Ctrl
 * and a click does the same, as on Windows; a click on the empty board clears it all.
 */
export async function clickModifiersToggle(): Promise<void> {
  const state = await settledHarness();
  const note = middleOf(state, "kind-note");
  const sticky = middleOf(state, "kind-sticky");
  await clickOnCanvas(state.canvas, note);
  await waitForList(() => state.selection(), ["kind-note"], "a click selects the note");
  await clickOnCanvas(state.canvas, sticky, { shiftKey: true });
  await waitForList(() => state.selection(), ["kind-note", "kind-sticky"], "Shift adds");
  await clickOnCanvas(state.canvas, note, { shiftKey: true });
  await waitForList(() => state.selection(), ["kind-sticky"], "Shift takes the note out");
  await clickOnCanvas(state.canvas, note, { ctrlKey: true });
  await waitForList(() => state.selection(), ["kind-sticky", "kind-note"], "Ctrl adds");
  await clickOnCanvas(state.canvas, sticky, { ctrlKey: true });
  await waitForList(() => state.selection(), ["kind-note"], "Ctrl takes the sticky out");
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, empty);
  await waitForList(() => state.selection(), [], "the empty board clears it");
}

/**
 * Someone else moves the sticky far away while the person drags it, with no lock between them:
 * the last move wins, so on release the sticky lands where the person's drag put it.
 */
export async function remoteMoveLosesToTheDrag(): Promise<void> {
  const state = await settledHarness();
  const before = placeOf(state, "kind-sticky");
  const from = middleOf(state, "kind-sticky");
  const distance = { x: 110, y: 55 };
  await dragOnCanvas(state.canvas, from, { x: from.x + distance.x, y: from.y + distance.y }, {
    ctrlKey: true,
    onStep: (step) => {
      if (step !== 3) return;
      const moved = state.remote([
        { command: "board.block.move", input: { id: "kind-sticky", x: 3_000, y: 3_000 } },
      ]);
      expectTrue(moved, "the other person's move taken");
    },
  });
  const zoom = state.camera().zoom;
  const now = placeOf(state, "kind-sticky");
  expectNear(now.x, before.x + distance.x / zoom, 1, "the drag's x wins");
  expectNear(now.y, before.y + distance.y / zoom, 1, "the drag's y wins");
}

/**
 * Halfway through a drag, Ctrl and the wheel zoom in about the pointer: the sticky stays under the
 * pointer through the zoom and lands under it on release, its press point kept on the board.
 */
export async function zoomMidDragKeepsTheBlock(): Promise<void> {
  const state = await settledHarness();
  const from = middleOf(state, "kind-sticky");
  const halfway = { x: from.x + 70, y: from.y + 37 };
  sendPointer(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, halfway, 6)) {
    sendPointer(state.canvas, "pointermove", point, { ctrlKey: true });
    await animationFrames(1);
  }
  const zoom = state.camera().zoom;
  await wheelOnCanvas(state.canvas, halfway, -100, { ctrlKey: true });
  await waitUntil(() => state.camera().zoom > zoom * 1.1, "the zoom in mid-drag");
  await animationFrames(20);
  const end = { x: halfway.x + 23, y: halfway.y + 17 };
  sendPointer(state.canvas, "pointermove", end, { ctrlKey: true });
  await animationFrames(1);
  sendPointer(state.canvas, "pointerup", end, { ctrlKey: true });
  await animationFrames(2);
  const landed = middleOf(state, "kind-sticky");
  expectNear(landed.x, end.x, 2, "the sticky's middle under the pointer across");
  expectNear(landed.y, end.y, 2, "the sticky's middle under the pointer down");
}

/**
 * Moves the view so the note, the leftmost block, sits 150 pixels in from the canvas's left edge,
 * leaving empty board left of it for a marquee to start on.
 */
async function roomOnTheLeft(state: HarnessState): Promise<void> {
  const box = expectDefined(state.blockBounds("kind-note"), "the note's box");
  const camera = state.camera();
  state.setCamera({ ...camera, x: camera.x - (150 - box.x) / camera.zoom });
  await animationFrames(3);
}

/**
 * A point on the empty board just below and left of `id`, and one inside its bottom left corner:
 * a marquee between the two touches `id` alone. The press is 20 pixels out, clear of the 32 pixel
 * band at the canvas's edge where a drag scrolls the board.
 */
function marqueeOver(state: HarnessState, id: string): { from: Point; to: Point } {
  const box: Rect = expectDefined(state.blockBounds(id), `${id}'s box`);
  const from = { x: box.x - 20, y: box.y + box.h + 40 };
  expectTrue(from.x > 32, `room left of ${id} for a marquee (${from.x})`);
  return { from, to: { x: box.x + 30, y: box.y + box.h - 30 } };
}

/**
 * With the note selected, a marquee touching the sticky replaces the selection with the sticky;
 * Shift held at the press adds the touched note back to it instead.
 */
export async function marqueeWithShiftAdds(): Promise<void> {
  const state = await settledHarness();
  await roomOnTheLeft(state);
  await clickOnCanvas(state.canvas, middleOf(state, "kind-note"));
  await waitForList(() => state.selection(), ["kind-note"], "the note selected");
  const sticky = marqueeOver(state, "kind-sticky");
  await dragOnCanvas(state.canvas, sticky.from, sticky.to);
  await waitForList(() => state.selection(), ["kind-sticky"], "a marquee replaces it");
  const note = marqueeOver(state, "kind-note");
  await dragOnCanvas(state.canvas, note.from, note.to, { shiftKey: true });
  await animationFrames(2);
  expectEqual([...state.selection()].sort().join(), "kind-note,kind-sticky", "Shift adds the note");
  expectEqual(state.overlay()?.marquee ?? null, null, "no marquee once let go");
}

/**
 * With the frame selected, a marquee from below the note grows over the note and then the sticky:
 * the selection follows it frame by frame; Escape before the release gives back the frame alone,
 * and the release after it selects nothing new.
 */
export async function marqueeSelectionFollowsAndEscapeGivesBack(): Promise<void> {
  const state = await settledHarness();
  await roomOnTheLeft(state);
  state.select(["kind-frame"]);
  await waitForList(() => state.selection(), ["kind-frame"], "the frame selected");
  const note = marqueeOver(state, "kind-note");
  const sticky = expectDefined(state.blockBounds("kind-sticky"), "the sticky's box");
  // The note may be drawn taller than the sticky; the far corner is inside both heights.
  const pastSticky = { x: sticky.x + 30, y: Math.min(note.to.y, sticky.y + sticky.h - 30) };
  sendPointer(state.canvas, "pointerdown", note.from);
  const seen: string[] = [];
  for (
    const point of [...pathBetween(note.from, note.to, 6), ...pathBetween(note.to, pastSticky, 10)]
  ) {
    sendPointer(state.canvas, "pointermove", point);
    await animationFrames(1);
    const now = [...state.selection()].sort().join();
    if (seen.at(-1) !== now) seen.push(now);
  }
  expectTrue(seen.includes("kind-note"), `the note alone on the way (${seen.join(" | ")})`);
  expectEqual(seen.at(-1), "kind-note,kind-sticky", "both once the marquee reaches the sticky");
  await pressKey("Escape");
  await waitForList(() => state.selection(), ["kind-frame"], "Escape gives the frame back");
  sendPointer(state.canvas, "pointerup", pastSticky);
  await animationFrames(2);
  expectSameList(state.selection(), ["kind-frame"], "the release after Escape selects nothing");
}

/**
 * A marquee of a pixel each way on the empty board is under the drag threshold, so it is a click: it
 * clears the selection, as a click there does, and draws no marquee.
 */
export async function tinyMarqueeIsAClick(): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, middleOf(state, "kind-note"));
  await waitForList(() => state.selection(), ["kind-note"], "the note selected");
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  let drawn = false;
  // One pixel each way is 2 of travel, under the 3 the drag threshold counts across and down.
  await dragOnCanvas(state.canvas, empty, { x: empty.x + 1, y: empty.y + 1 }, {
    steps: 2,
    onStep: () => {
      drawn ||= (state.overlay()?.marquee ?? null) !== null;
    },
  });
  expectTrue(!drawn, "no marquee for a press that travels 2 pixels");
  await waitForList(() => state.selection(), [], "the click clears the selection");
}

/**
 * On the small board, the "Ask Sam" sticky dragged past the right edge of the trip's frame leaves
 * it for the board on release, in the same change as the move.
 */
export async function cardDraggedOutLeavesItsFrame(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ x: -600, y: -300, zoom: 0.5 });
  await animationFrames(4);
  expectEqual(state.block("sticky-ask")?.parent, "frame-trip", "the sticky in the frame at first");
  const from = middleOf(state, "sticky-ask");
  const runs = state.log().filter((event) => event.kind === "run").length;
  // Without Ctrl, which keeps every card in its frame (the frame tool's rule, ADR-0102).
  await dragOnCanvas(state.canvas, from, { x: from.x + 300, y: from.y });
  await waitUntil(() => state.block("sticky-ask")?.parent === null, "the sticky on the board");
  const frame = expectDefined(state.block("frame-trip"), "the frame");
  const sticky = expectDefined(state.block("sticky-ask"), "the sticky");
  expectTrue(sticky.x + sticky.w / 2 > frame.x + frame.w, "its middle past the frame's edge");
  expectEqual(
    state.log().filter((event) => event.kind === "run").length,
    runs + 1,
    "the move and the leaving in one change",
  );
}

/**
 * On the 10,000 block board, Ctrl+A and a drag move every block by the drag as one change, and
 * the board says nothing about a change too large to send.
 */
export async function everyBlockDraggedAsOneChange(): Promise<void> {
  const state = await settledHarness();
  await pressKey("a", { ctrlKey: true });
  await waitUntil(() => state.selection().length >= 10_000, "every block selected");
  const before = placesOf(state, state.selection());
  const runs = state.log().filter((event) => event.kind === "run").length;
  const said = state.log().filter((event) => event.kind === "say").length;
  const start = middleOf(state, blockNearMiddle(state));
  const distance = { x: 60, y: 40 };
  await dragOnCanvas(state.canvas, start, { x: start.x + distance.x, y: start.y + distance.y }, {
    ctrlKey: true,
  });
  await waitUntil(
    () => state.log().filter((event) => event.kind === "run").length > runs,
    "the change sent",
  );
  expectEqual(state.log().filter((event) => event.kind === "run").length, runs + 1, "one change");
  expectEqual(state.log().filter((event) => event.kind === "say").length, said, "nothing said");
  expectMovedBy(state, before, distance, state.camera().zoom);
}

/**
 * Two blocks selected by Shift and a click, by Ctrl and a click and by a marquee with Shift each
 * give the same selection, outlines, box handles and context toolbar controls (B18, design
 * specification 4.21): the way a person selects makes no difference to what they are offered.
 */
export async function sameBarEveryWayOfSelecting(): Promise<void> {
  const state = await settledHarness();
  await roomOnTheLeft(state);
  const both = ["kind-note", "kind-sticky"];
  const reads = new Map<string, string>();
  // Waits for both blocks to be selected and the bar to be up, then records what is drawn.
  const read = async (way: string) => {
    await waitForList(() => [...state.selection()].sort(), both, `${way} selects both`);
    await waitUntil(toolbarShown, `${way} shows the toolbar`);
    await animationFrames(3);
    const overlay = state.overlay();
    reads.set(
      way,
      JSON.stringify({
        controls: toolbarControls(),
        outlines: overlay?.outlines.length,
        handles: overlay?.handles.length,
        boxed: overlay?.box !== null,
      }),
    );
  };
  // A fresh start for each way: nothing selected and no bar.
  const clear = async () => {
    state.select([]);
    await waitUntil(() => state.selection().length === 0 && !toolbarShown(), "nothing selected");
  };
  for (
    const [way, modifier] of [["Shift", { shiftKey: true }], ["Ctrl", { ctrlKey: true }]] as const
  ) {
    await clickOnCanvas(state.canvas, middleOf(state, "kind-note"));
    await clickOnCanvas(state.canvas, middleOf(state, "kind-sticky"), modifier);
    await read(`${way} and a click`);
    await clear();
  }
  const sticky = marqueeOver(state, "kind-sticky");
  await dragOnCanvas(state.canvas, sticky.from, sticky.to);
  const note = marqueeOver(state, "kind-note");
  await dragOnCanvas(state.canvas, note.from, note.to, { shiftKey: true });
  await read("a marquee with Shift");
  const [first, ...rest] = [...reads.values()];
  expectTrue(first !== undefined && first.includes('"controls":['), "the bar has controls");
  for (const [way, seen] of reads) {
    expectEqual(seen, first, `${way} offers what the first way does`);
  }
  expectEqual(rest.length, 2, "all three ways were read");
}
