/// <reference lib="dom" />
/**
 * @module
 * Stamps on the board (#1310, ADR-0330), in both themes:
 * - The rail's Stamp slot opens its flyout of every stamp as a tile, in three groups; Heart picks
 *   the stamp tool with it, and three clicks on the board place three hearts, the tool staying in
 *   use after each, each card drawn as a heart named for a screen reader. Escape goes back to
 *   Select.
 * - On a board voted in stamps, a thumbs up's bar starts with its Stamp menu, named for the stamp it
 *   is; Star makes it a star in one `board.block.style` change.
 * - Select similar on a thumbs up selects the three thumbs up and no other stamp.
 */
import { blockDefinition, STAMPS } from "@notorious/model/blocks";
import { STAMP, stampOf } from "@notorious/plugin-stamps/model";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { runFromPalette } from "./palettePlays.ts";
import { openFlyout, pinOnRail, railButton, railReady } from "./railPlays.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The stamp bar's Stamp menu.
 */
const STAMP_MENU = "stamp.kind.stamp";

/**
 * The stamps on the board.
 */
function stamps(state: HarnessState): string[] {
  return state.blocks().filter((block) => blockDefinition(block.kind)?.fields.stamp === true)
    .map((block) => block.id);
}

/**
 * Opens the Stamp flyout from its slot, checks its tiles, and picks `stamp` with it.
 */
async function pickFromTheFlyout(stamp: string): Promise<void> {
  await railReady();
  await pinOnRail(STAMP.kind);
  railButton(STAMP.kind).click();
  await waitUntil(() => openFlyout() !== null, "the Stamp flyout");
  const menu = expectDefined(openFlyout() ?? undefined, "the Stamp flyout");
  const tiles = [...menu.querySelectorAll<HTMLElement>("[data-flyout-item]")];
  expectSameList(
    tiles.map((tile) => tile.dataset["id"] ?? ""),
    [...STAMPS],
    "every stamp, votes then marks then numbers",
  );
  expectDefined(tiles.find((tile) => tile.dataset["id"] === stamp), `the ${stamp} tile`).click();
  await waitUntil(
    () => useBoardStore.getState().railChoices[STAMP.kind] === stamp,
    `${stamp} kept as the stamp tool's choice`,
  );
  await waitUntil(() => useBoardStore.getState().tool === STAMP.kind, "the stamp tool in use");
}

/**
 * Places a stamp at an empty point of the board and answers its id, the tool still in use.
 */
async function stampOnce(state: HarnessState, count: number): Promise<string> {
  const before = new Set(stamps(state));
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, at);
  await waitUntil(() => stamps(state).length === before.size + 1, `stamp ${count} placed`);
  await state.settled();
  expectEqual(useBoardStore.getState().tool, STAMP.kind, `the tool stays after stamp ${count}`);
  return expectDefined(stamps(state).find((id) => !before.has(id)), `stamp ${count}`);
}

/**
 * Heart from the flyout, three clicks, three hearts, the tool kept; Escape back to Select.
 */
export async function heartsPlacedInARow(): Promise<void> {
  const state = await settledHarness();
  await pickFromTheFlyout("heart");
  const placed: string[] = [];
  for (let count = 1; count <= 3; count++) placed.push(await stampOnce(state, count));
  expectSameList(
    placed.map((id) => stampOf(state.block(id) ?? { style: {} })),
    ["heart", "heart", "heart"],
    "three hearts",
  );
  // Close up, each is the DOM's disc with its emoji, named for a screen reader.
  await waitUntil(
    () => document.querySelectorAll("[data-stamp-card='heart']").length === 3,
    "three heart cards drawn",
  );
  const card = expectDefined(
    document.querySelector("[data-stamp-card='heart']") ?? undefined,
    "a heart card",
  );
  expectTrue(
    (card.getAttribute("aria-label") ?? "").startsWith("Heart stamp, placed by"),
    "named for a screen reader",
  );
  await pressKey("Escape");
  await waitUntil(() => useBoardStore.getState().tool === "select", "back to Select");
  // Back on Select, the last stamp placed is selected and its bar shows.
  expectSameList(state.selection(), [placed[2] ?? ""], "the last stamp selected");
  await waitUntil(toolbarShown, "the last stamp's bar");
  await toolbarAtRest();
}

/**
 * On the board voted in stamps, a thumbs up selected: its bar starts with its Stamp menu, named for
 * the stamp it is; Star makes it a star in one change, drawn as one.
 */
export async function stampChangedFromTheBar(): Promise<void> {
  // The thumbs up on the first sticky, selected.
  const state = await settledHarness();
  const id = "stamp-a";
  state.select([id]);
  await waitUntil(toolbarShown, "the toolbar");
  await toolbarAtRest();
  expectEqual(toolbarControls()[0], STAMP_MENU, "the Stamp menu first");
  expectEqual(
    toolbarControl(STAMP_MENU).getAttribute("aria-label"),
    "Stamp: Thumbs up",
    "named for the stamp it is",
  );
  // Star from the menu: one change, then drawn as a star.
  toolbarControl(STAMP_MENU).click();
  await waitUntil(() => document.querySelector('[role="menu"]') !== null, "the Stamp menu");
  const star = expectDefined(
    [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((row) =>
      (row.textContent ?? "").trim() === "Star"
    ),
    "the Star row",
  );
  const from = state.log().length;
  star.click();
  await waitUntil(() => stampOf(state.block(id) ?? { style: {} }) === "star", "a star");
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
  await waitUntil(
    () => document.querySelector(`[data-stamp-card='star']`) !== null,
    "drawn as a star",
  );
  await toolbarAtRest();
}

/**
 * On the board voted in stamps, Select similar on a thumbs up selects every thumbs up and no other
 * stamp: the vote counted on the board. No right-click menu places Select similar (ADR-0417, rule
 * N1: a stamp declares no kind rows; docs/product/alpha-held-back.md), so it is run from the
 * command palette, the one way a person reaches it.
 */
export async function thumbsUpCounted(): Promise<void> {
  const state = await settledHarness();
  await animationFrames(2);
  state.select(["stamp-a"]);
  await waitUntil(() => state.selection().length === 1, "the thumbs up selected");
  await runFromPalette("select similar", "board.selection.similar");
  await waitUntil(() => state.selection().length === 3, "the thumbs up stamps");
  expectSameList(
    [...state.selection()].sort(),
    ["stamp-a", "stamp-b", "stamp-row-0"],
    "the three thumbs up, no heart, +1 or number",
  );
}
