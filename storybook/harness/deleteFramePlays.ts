/// <reference lib="dom" />
/**
 * @module
 * Play steps for deleting frames (#142): Delete on frame "Sprint" takes it, its three stickies
 * and both connectors touching them, says so with Undo, and Undo brings every one back in its
 * frame; Delete on frame "Review" keeps the sticky locked inside it where it was; and
 * Ctrl+Backspace removes "Sprint" alone, leaving the three stickies where they were, selected.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { SPRINT_STICKIES } from "./frameContentsFixtures.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Everything frame "Sprint" holds, the frame itself and the connectors touching its stickies.
 */
const SPRINT = Object.freeze(["frame-sprint", ...SPRINT_STICKIES]);
const SPRINT_LINES = Object.freeze(["line-plan-make", "line-ship-notes"]);

/**
 * What the status line said since the log held `from` entries.
 */
function saidSince(state: HarnessState, from: number): string[] {
  return state.log().slice(from).flatMap((entry) => entry.kind === "say" ? [entry.message] : []);
}

/**
 * Selects `ids` and gives the board the keyboard, so a key goes to it.
 */
async function selectOnBoard(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  state.select(ids);
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element")
    .focus();
  await animationFrames(2);
}

/**
 * Delete on frame "Sprint" removes it with its three stickies and both connectors; the status
 * line says so with Undo, which brings every one back, each sticky in the frame.
 */
export async function deleteFrameWithContents(): Promise<void> {
  const state = await settledHarness();
  const before = state.blocks().length;
  await selectOnBoard(state, ["frame-sprint"]);
  const from = state.log().length;
  await pressKey("Delete");
  await waitUntil(
    () => state.block("frame-sprint") === undefined,
    "the frame removed",
  );
  expectTrue(
    SPRINT.every((id) => state.block(id) === undefined),
    "its stickies removed too",
  );
  const lines = state.connectors().map((line) => line.id);
  expectTrue(
    SPRINT_LINES.every((id) => !lines.includes(id)),
    "their connectors removed too",
  );
  // Only the frame and what it held went, and the board said so.
  expectEqual(
    state.blocks().length,
    before - 4,
    "only the frame and what it held went",
  );
  expectTrue(
    state.block("note-outside") !== undefined,
    "the note outside stays",
  );
  expectSameList(
    saidSince(state, from),
    ["Deleted frame and 3 items. Ctrl+Backspace removes only the frame"],
    "what the board says",
  );
  const undo = expectDefined(
    state.lastAction() ?? undefined,
    "the board offers Undo",
  );
  expectEqual(undo.label, "Undo", "the action's label");
  undo.run();
  // Undo puts back every sticky in the frame and both connectors.
  await waitUntil(
    () => state.block("frame-sprint") !== undefined,
    "the frame back",
  );
  await state.settled();
  expectSameList(
    SPRINT_STICKIES.map((id) => state.block(id)?.parent ?? null),
    ["frame-sprint", "frame-sprint", "frame-sprint"],
    "each sticky back in the frame",
  );
  const back = state.connectors().map((line) => line.id);
  expectTrue(
    SPRINT_LINES.every((id) => back.includes(id)),
    "both connectors back",
  );
  expectEqual(state.blocks().length, before, "every block back");
}

/**
 * Delete on frame "Review" removes it and the free sticky, and keeps the sticky locked inside it
 * where it was, on the board now; the status line says so.
 */
export async function deleteFrameKeepsLocked(): Promise<void> {
  const state = await settledHarness();
  const kept = expectDefined(state.block("sticky-kept"), "the locked sticky");
  await selectOnBoard(state, ["frame-review"]);
  const from = state.log().length;
  await pressKey("Backspace");
  // The frame and its free sticky go; only the locked sticky is left behind.
  await waitUntil(
    () => state.block("frame-review") === undefined,
    "the frame removed",
  );
  expectTrue(
    state.block("sticky-review") === undefined,
    "the free sticky removed with it",
  );
  // The locked sticky keeps its position, now parentless, and the status line names it.
  const after = expectDefined(
    state.block("sticky-kept"),
    "the locked sticky kept",
  );
  expectSameList(
    [after.x, after.y, after.parent, after.locked],
    [kept.x, kept.y, null, true],
    "where the locked sticky stays",
  );
  expectSameList(saidSince(state, from), [
    "Locked items stayed where they were",
  ], "the message");
}

/**
 * Ctrl+Backspace with frame "Sprint" selected removes the frame alone: the three stickies stay
 * where they were, on the board, selected, and their connectors stay.
 */
export async function unwrapFrameKeepsContents(): Promise<void> {
  const state = await settledHarness();
  const places = SPRINT_STICKIES.map((id) => {
    const sticky = expectDefined(state.block(id), id);
    return [sticky.x, sticky.y];
  });
  await selectOnBoard(state, ["frame-sprint"]);
  // Ctrl+Backspace is Clear content, as in the reference whiteboard (ADR-0417); Remove frame, keep
  // contents is the palette's and an agent's command.
  state.run("app.selection.unwrap", {});
  await waitUntil(
    () => state.block("frame-sprint") === undefined,
    "the frame removed",
  );
  expectSameList(
    SPRINT_STICKIES.map((id) => state.block(id)?.parent ?? null),
    [null, null, null],
    "the stickies on the board",
  );
  expectSameList(
    SPRINT_STICKIES.map((id) => {
      const sticky = state.block(id);
      return [sticky?.x, sticky?.y];
    }).flat(),
    places.flat(),
    "the stickies where they were",
  );
  // What the frame held is selected, and its connectors stay.
  await waitUntil(
    () => state.selection().length === 3,
    "the stickies selected",
  );
  expectSameList(
    [...state.selection()].sort(),
    [...SPRINT_STICKIES].sort(),
    "the selection",
  );
  const lines = state.connectors().map((line) => line.id);
  expectTrue(
    SPRINT_LINES.every((id) => lines.includes(id)),
    "their connectors stay",
  );
}
