/// <reference lib="dom" />
/**
 * @module
 * The keyboard route of a drag from the rail (#1739, design specification 4.22, acceptance 1):
 * Enter on a tool that adds a block adds it at the middle of the visible board by the one
 * `app.board.add` a drop runs, selected, in one change, and the new block holds the keyboard, so the
 * first key typed goes into it and arms no tool. Space on the same button, and Enter on a tool that
 * adds no block, arm as they always did.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { keyOnFocus, railButton, railReady } from "./railPlays.ts";
import { RAIL_RUNS } from "./railStory.tsx";
import { runsSince } from "./toolbarPlays.ts";
import { expectAddedInView } from "./placementChecks.ts";

/**
 * Enter on the sticky's slot adds a sticky and leaves the tool as it was; Enter on Select, which
 * adds no block, and Space on the sticky's slot press the slot, as a click does.
 */
export async function enterOnTheRailAdds(): Promise<void> {
  await railReady();
  railButton(STICKY.kind).focus();
  const runs = RAIL_RUNS.length;
  await keyOnFocus("Enter");
  expectEqual(RAIL_RUNS.length, runs + 1, "Enter makes one command");
  expectEqual(
    JSON.stringify(RAIL_RUNS.at(-1)),
    JSON.stringify({ command: "app.board.add", input: { kind: "sticky" } }),
    "a sticky, with no point: the middle of the view",
  );
  expectTrue(
    document.activeElement === document.querySelector("[aria-label='Rail story board']"),
    "the board has the keyboard, for the block just added",
  );
  railButton(STICKY.kind).focus();
  await keyOnFocus(" ");
  expectEqual(RAIL_RUNS.at(-1)?.command, "app.tool.set", "Space arms the sticky tool");
  railButton("select").focus();
  await keyOnFocus("Enter");
  expectEqual(RAIL_RUNS.at(-1)?.command, "app.tool.set", "Enter on Select presses it");
  // Escape gives the keyboard back to the board, so the picture shows no ring on the rail.
  await keyOnFocus("Escape");
}

/**
 * On a board, Enter on the sticky's slot adds one selected sticky whole inside the view and clear of
 * the rail, at its middle, in one undo step, with no tool armed; the first key typed fills it.
 */
export async function enterPlacesAtTheCenter(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const before = new Set(state.blocks().map((block) => block.id));
  const from = state.log().length;
  railButton(STICKY.kind).focus();
  await keyOnFocus("Enter");
  await waitUntil(() => state.blocks().length === before.size + 1, "a sticky added");
  const added = expectDefined(
    state.blocks().find((block) => !before.has(block.id)),
    "the sticky added",
  );
  expectEqual(added.kind, STICKY.kind, "a sticky");
  expectAddedInView(state, added.id, "the sticky added from the keyboard");
  expectSameList(runsSince(state, from), ["board.block.add"], "one change");
  // Its middle is the middle of the canvas, within a block's width, since the rail covers one side.
  const bounds = expectDefined(state.blockBounds(added.id), "the sticky on screen");
  const middle = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  expectTrue(
    Math.abs(middle.x - state.canvas.clientWidth / 2) <= bounds.w &&
      Math.abs(middle.y - state.canvas.clientHeight / 2) <= bounds.h,
    `at the middle of the view (${Math.round(middle.x)}, ${Math.round(middle.y)})`,
  );
  await waitUntil(() => state.selection().includes(added.id), "the new sticky selected");
  expectEqual(state.tool(), "select", "no tool was armed");
  await animationFrames(2);
  await pressKey("h");
  const editor = await editorOf(added.id);
  await pressOn(editor, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the new sticky at rest");
  expectEqual(state.block(added.id)?.text, "h", "the key typed into the new sticky");
  expectEqual(state.tool(), "select", "the Hand tool was not armed by the key");
}
