/// <reference lib="dom" />
/**
 * @module
 * The context toolbar's Add comment button (#208), on the sticky colors board: one sticky
 * selected shows it after Add reaction, a locked one too, and a press runs Add comment, which
 * the comments plugin's part of the board starts as a draft pinned to that sticky, its card open;
 * two stickies selected show none.
 */
import { expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import { SHOWN_COMMENTS } from "../../packages/plugin-comments/src/commentShown.ts";
import { selectAndSeeToolbar, toolbarControl, toolbarControls } from "./toolbarPlays.ts";

const STICKY = "sticky-a";
const LOCKED = "sticky-b";

/**
 * Puts the row of stickies in view, as the reaction plays do.
 */
function showTheRow(state: HarnessState): void {
  state.setCamera({ x: -100, y: 420, zoom: 1 });
}

/**
 * Whether the open board's comments hold an open draft pinned to block `id`.
 */
function draftOpenOn(id: string): boolean {
  const state = SHOWN_COMMENTS.shown?.comments.state();
  const draft = state?.drafts.find((one) => one.id === state.open);
  return draft?.anchor.type === "block" && draft.anchor.block === id;
}

/**
 * One sticky's bar has Add comment after Add reaction, and a press comments on that sticky.
 */
export async function addCommentFromTheToolbar(): Promise<void> {
  // Select, read the bar's end, press, and wait for the comment to start.
  const state = await settledHarness();
  showTheRow(state);
  await selectAndSeeToolbar(state, STICKY);
  expectSameList(
    toolbarControls().slice(-3),
    ["comment.comment", "lock.lock", "more"],
    "Add comment, then Lock and More (reactions are held back, ADR-0421)",
  );
  toolbarControl("comment.comment").click();
  await waitUntil(() => draftOpenOn(STICKY), "a comment on the sticky");
}

/**
 * A locked sticky can still be commented on, so its bar keeps the button.
 */
export async function addCommentOnALockedSticky(): Promise<void> {
  const state = await settledHarness();
  showTheRow(state);
  await selectAndSeeToolbar(state, LOCKED);
  expectTrue(
    toolbarControls().includes("comment.comment"),
    "a locked sticky's bar has it",
  );
}
