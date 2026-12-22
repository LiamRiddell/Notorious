/// <reference lib="dom" />
/**
 * @module
 * Filter over a mixed selection (#56), on the small board (fixtures.ts): a marquee round the whole
 * frame takes the frame, three notes, two stickies and the line between two notes; the toolbar's
 * Filter cell, first on the bar, opens a row per kind with its count; Stickies keeps only the two
 * stickies, letting the line go, the box shrinking at once, and runs nothing on the board.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { dragOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The rows of the menu open now, by their words.
 */
function openRows(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[role="menu"] [role^="menuitem"]',
    ),
  ];
}

/**
 * Waits for the marquee to have taken the frame, everything in it and the line between two notes,
 * and for the toolbar to show over the mixed selection with Filter first.
 */
async function expectMarqueeTookEverything(state: HarnessState): Promise<void> {
  const everything = [
    "frame-trip",
    "note-budget",
    "note-days",
    "note-plan",
    "sticky-pack",
    "sticky-ask",
  ];
  await waitUntil(
    () => everything.every((id) => state.selection().includes(id)),
    "the marquee taking the frame and all it holds",
  );
  await waitForList(
    () => state.connectorSelection(),
    ["connector-plan"],
    "the line taken too",
  );
  await waitUntil(toolbarShown, "the toolbar over the mixed selection");
  await toolbarAtRest();
  expectTrue(
    toolbarControls()[0] === "filter.filter",
    "Filter first on the bar",
  );
}

/**
 * Marquees the small board's frame and everything in it, filters the selection down to its
 * stickies from the toolbar, and checks the counts on the way.
 */
export async function filterMixedSelection(): Promise<void> {
  const state = await settledHarness();
  const frame = expectDefined(
    state.blockBounds("frame-trip"),
    "the frame on screen",
  );
  const width = state.canvas.clientWidth;
  const height = state.canvas.clientHeight;
  // From just outside the frame's top left corner to just outside its bottom right one.
  const from = { x: Math.max(2, frame.x - 16), y: Math.max(2, frame.y - 16) };
  const to = {
    x: Math.min(width - 2, frame.x + frame.w + 16),
    y: Math.min(height - 2, frame.y + frame.h + 16),
  };
  await dragOnCanvas(state.canvas, from, to);
  await expectMarqueeTookEverything(state);
  // The cell opens a row per kind, in the protocol's order, lines last.
  const before = state.log().length;
  toolbarControl("filter.filter").click();
  await waitUntil(() => openRows().length > 0, "Filter's rows open");
  expectSameList(
    openRows().map((row) => (row.textContent ?? "").trim()),
    ["Notes 3", "Stickies 2", "Frames 1", "Lines 1"],
    "a row per kind with its count",
  );
  const stickies = expectDefined(
    openRows().find((row) => (row.textContent ?? "").trim() === "Stickies 2"),
    "the Stickies row",
  );
  stickies.click();
  await waitForList(
    () => state.selection(),
    ["sticky-pack", "sticky-ask"],
    "only the stickies",
  );
  await waitForList(() => state.connectorSelection(), [], "the line let go");
  await waitUntil(
    () => state.overlay()?.outlines.length === 2,
    "the box shrunk to the two stickies at once",
  );
  // Filtering changes the selection, not the board: nothing ran, so nothing to undo.
  expectSameList(runsSince(state, before), [], "nothing run on the board");
}
