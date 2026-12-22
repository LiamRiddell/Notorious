/// <reference lib="dom" />
/**
 * @module
 * The actions each kind's toolbar offers today (#54): a note's and a sticky's Edit opens its text
 * with the caret at its end and runs no command; a frame's Select contents selects what Sprint
 * holds directly, and on the empty frame says so and keeps the frame selected.
 */
import { expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitUntil } from "./editSteps.ts";
import {
  pressOnBarOrInMore,
  runsSince,
  selectAndSeeToolbar,
  toolbarAtRest,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * Edit on a note or a sticky opens its text for editing and sends nothing; Escape leaves.
 */
export async function editOpensText(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const from = state.log().length;
  // A note's bar has the cell; a sticky's has none (`docs/product/blocks/sticky.md` section 6: the
  // menu's Edit row edits it), so the press falls to More's Edit row.
  await pressOnBarOrInMore("edit.edit", "Edit");
  await waitUntil(
    () => state.edit().phase === "editing" && state.edit().block === id,
    "the edit",
  );
  expectSameList(runsSince(state, from), [], "no change from opening the text");
  await pressOn(await editorOf(id, "text"), "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit over");
}

/**
 * Select contents on Sprint selects its three stickies; on the empty frame it says so and keeps
 * the frame selected.
 */
export async function frameSelectsContents(): Promise<void> {
  const state = await settledHarness();
  state.select(["frame-sprint"]);
  await waitUntil(toolbarShown, "the toolbar over Sprint");
  await toolbarAtRest();
  // At the frame's 440 cap Select contents waits in More (`docs/product/blocks/frame.md` section 6).
  await pressOnBarOrInMore("frame.select.select", "Select contents");
  await waitUntil(
    () => state.selection().length === 3,
    "Sprint's stickies selected",
  );
  expectSameList(
    [...state.selection()].sort(),
    ["sticky-one", "sticky-three", "sticky-two"],
    "what Sprint holds",
  );
  // The empty frame has nothing to select: the press only says so.
  state.select(["frame-empty"]);
  await waitUntil(toolbarShown, "the toolbar over the empty frame");
  await toolbarAtRest();
  const from = state.log().length;
  await pressOnBarOrInMore("frame.select.select", "Select contents");
  await waitUntil(
    () => state.log().slice(from).some((event) => event.kind === "say"),
    "a note saying why",
  );
  expectSameList(
    state.selection(),
    ["frame-empty"],
    "the empty frame still selected",
  );
  expectTrue(runsSince(state, from).length === 0, "no change");
  await toolbarAtRest();
}
