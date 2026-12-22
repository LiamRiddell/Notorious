/// <reference lib="dom" />
/**
 * @module
 * Play steps for Switch type (#173, ADR-0225), on the board of a sticky, a text block, a note and a
 * frame (fixtures.ts, `convertibleBoard`): the bar's Switch type menu names the kind selected and
 * lists the three; choosing Text turns the sticky into a text block in one `board.block.convert`,
 * its text, middle and connector kept; three blocks turned into notes are one change and one undo
 * step; a frame has no Switch type, nor does a frame selected with a sticky.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import type { SceneBlock } from "@notorious/canvas";
import { NOTE, TEXT } from "@notorious/model/blocks";
import { expectEqual, expectNear, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";
import { expectInView } from "./placementChecks.ts";

/**
 * The bar's Switch type cell.
 */
const SWITCH = "switch-type.switch-type";

/**
 * Selects `ids` and waits for the bar over them.
 */
async function selectBlocks(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  state.select(ids);
  await waitUntil(toolbarShown, `the toolbar over ${ids.join(", ")}`);
  await toolbarAtRest();
}

/**
 * The open menu's radio row named `label`.
 */
function menuRow(label: string): HTMLElement {
  const row = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((each) => (each.textContent ?? "").trim() === label);
  expectTrue(row !== undefined, `the ${label} row`);
  return row;
}

/**
 * The middle of a block's box across the board, or 0 for none.
 */
function middleX(block: SceneBlock | undefined): number {
  return (block?.x ?? 0) + (block?.w ?? 0) / 2;
}

/**
 * The middle of a block's box down the board, or 0 for none.
 */
function middleY(block: SceneBlock | undefined): number {
  return (block?.y ?? 0) + (block?.h ?? 0) / 2;
}

/**
 * Opens the Switch type menu and waits for it.
 */
async function openMenu(): Promise<void> {
  toolbarControl(SWITCH).click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    "the Switch type menu",
  );
}

/**
 * The sticky selected: its bar offers Switch type naming Sticky; the menu lists Sticky, Text and
 * Note with Sticky checked; Text turns it into a text block in one change, its text and the middle
 * of its box kept, its connector still on it, and the bar then names Text.
 */
export async function stickyBecomesText(): Promise<void> {
  const state = await settledHarness();
  expectInView(state, "convert-sticky", "the sticky the story is about");
  // The sticky selected: the bar names it, and the menu lists the three kinds.
  await selectBlocks(state, ["convert-sticky"]);
  expectTrue(
    toolbarControls().includes(SWITCH),
    "Switch type on the sticky's bar",
  );
  expectEqual(
    toolbarControl(SWITCH).getAttribute("aria-label"),
    "Switch type: Sticky",
    "named",
  );
  await openMenu();
  expectEqual(
    document.querySelectorAll('[role="menuitemradio"]').length,
    3,
    "three kinds",
  );
  expectEqual(
    menuRow("Sticky").getAttribute("aria-checked"),
    "true",
    "Sticky checked",
  );
  // Text: one change, and the block keeps its text, the middle of its box and its connector.
  const before = state.block("convert-sticky");
  const from = state.log().length;
  menuRow("Text").click();
  await waitUntil(
    () => state.block("convert-sticky")?.kind === TEXT.kind,
    "a text block",
  );
  expectSameList(runsSince(state, from), ["board.block.convert"], "one change");
  const after = state.block("convert-sticky");
  expectEqual(after?.text, "Hello", "its text kept");
  expectNear(middleX(after), middleX(before), 0.01, "the middle across");
  expectNear(middleY(after), middleY(before), 0.01, "the middle down");
  expectTrue(
    state.connectors().some((line) => line.from === "convert-sticky"),
    "its connector still on it",
  );
  await animationFrames(3);
  await waitUntil(
    () => toolbarControl(SWITCH).getAttribute("aria-label") === "Switch type: Text",
    "the bar names Text",
  );
  await toolbarAtRest();
}

/**
 * The menu left open over the note for the picture: three kinds drawn with their icons, Note
 * checked.
 */
export async function switchTypeMenuOpen(): Promise<void> {
  const state = await settledHarness();
  expectInView(state, "convert-sticky", "the sticky the story is about");
  await selectBlocks(state, ["convert-note"]);
  await openMenu();
  expectEqual(
    menuRow("Note").getAttribute("aria-checked"),
    "true",
    "Note checked",
  );
  const drawn = [...document.querySelectorAll('[role="menuitemradio"]')].filter(
    (row) => row.querySelector("svg") !== null,
  );
  expectEqual(drawn.length, 3, "every kind drawn");
}

/**
 * A sticky, a text block and a note: the bar names Mixed; Note turns the other two into notes as
 * one change, and one Ctrl+Z takes all of it back.
 */
export async function threeBlocksOneChange(): Promise<void> {
  const state = await settledHarness();
  const ids = ["convert-sticky", "convert-text", "convert-note"];
  await selectBlocks(state, ids);
  expectEqual(
    toolbarControl(SWITCH).getAttribute("aria-label"),
    "Switch type: Mixed",
    "Mixed",
  );
  await openMenu();
  // Choosing Note converts all three blocks in a single command.
  const from = state.log().length;
  menuRow("Note").click();
  await waitUntil(
    () => ids.every((id) => state.block(id)?.kind === NOTE.kind),
    "three notes",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.convert"],
    "one change for three blocks",
  );
  await animationFrames(2);
  // Focus leaves the menu so Ctrl+Z reaches the board, and one step undoes all three.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () =>
      state.block("convert-sticky")?.kind === STICKY.kind &&
      state.block("convert-text")?.kind === TEXT.kind,
    "one undo step takes all three back",
  );
  expectEqual(
    state.block("convert-sticky")?.style.fill,
    "orange",
    "the sticky's color back",
  );
}

/**
 * A frame has no Switch type, and neither has a selection that holds one with a sticky.
 */
export async function frameHasNoSwitchType(): Promise<void> {
  const state = await settledHarness();
  await selectBlocks(state, ["convert-frame"]);
  expectTrue(!toolbarControls().includes(SWITCH), "no Switch type on a frame");
  await selectBlocks(state, ["convert-frame", "convert-sticky"]);
  expectTrue(
    !toolbarControls().includes(SWITCH),
    "none over a frame and a sticky",
  );
}
