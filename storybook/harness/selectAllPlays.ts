/// <reference lib="dom" />
/**
 * @module
 * Select all inside a frame (#66, ADR-0217), on the board with two frames: a sticky in "Sprint"
 * selected, Ctrl+A takes the frame's three stickies, pressed again the whole board; Ctrl+Shift+A
 * then takes what a selection leaves out among its neighbors.
 */
import { expectDefined, expectSameList } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The stickies the "Sprint" frame holds.
 */
const SPRINT = ["sticky-one", "sticky-three", "sticky-two"];

/**
 * The selection, sorted, for comparing sets.
 */
function selected(state: HarnessState): string[] {
  return [...state.selection()].sort();
}

/**
 * Clicks a block and waits for it to be selected alone.
 */
async function selectOnly(state: HarnessState, id: string): Promise<void> {
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await clickOnCanvas(state.canvas, middle);
  await waitUntil(() => selected(state).join() === id, `${id} selected`);
}

/**
 * Ctrl+A on a sticky in a frame takes the frame's stickies, then the whole board.
 */
export async function selectAllInAFrame(): Promise<void> {
  // One sticky, then Ctrl+A twice, each waiting for the selection to grow.
  const state = await settledHarness();
  await selectOnly(state, "sticky-two");
  await pressKey("a", { ctrlKey: true });
  await waitUntil(() => selected(state).length === 3, "the frame's stickies");
  expectSameList(
    selected(state),
    SPRINT,
    "Ctrl+A takes the frame's own blocks",
  );
  await pressKey("a", { ctrlKey: true });
  await waitUntil(() => selected(state).length === 5, "the whole board");
  expectSameList(
    selected(state),
    [
      "frame-empty",
      "frame-sprint",
      ...SPRINT,
    ].sort(),
    "pressed again, the whole board",
  );
}

/**
 * Ctrl+Shift+A on a sticky in a frame takes its other stickies; on a frame, the other frame.
 */
export async function selectInverse(): Promise<void> {
  // A sticky, then the inverse; then a frame's title, then the inverse.
  const state = await settledHarness();
  await selectOnly(state, "sticky-two");
  await pressKey("A", { ctrlKey: true, shiftKey: true });
  await waitUntil(() => selected(state).length === 2, "the other stickies");
  expectSameList(
    selected(state),
    ["sticky-one", "sticky-three"],
    "the frame's other stickies",
  );
  await pressKey("A", { ctrlKey: true, shiftKey: true });
  await waitUntil(
    () => selected(state).join() === "sticky-two",
    "the inverse of the inverse",
  );
}
