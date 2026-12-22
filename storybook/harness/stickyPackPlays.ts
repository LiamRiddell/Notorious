/// <reference lib="dom" />
/**
 * @module
 * Play steps for the sticky tool's pack (#150, ADR-0461), as the reference whiteboard draws it: the
 * Sticky note slot's flyout holds the sixteen sticky colors as swatches in the reference
 * whiteboard's order and Bulk mode last (#655), and no Shape or Size rows, which are the bar's and
 * the menu's; a swatch kept is the slot's choice; a click on the empty board places a sticky of
 * that color, small and square, selected and not editing, as the reference whiteboard's click does.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { STICKY_FLYOUT_ORDER } from "../../packages/plugin-stickies/src/stickyToolChoices.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOpen, waitUntil } from "./editSteps.ts";
import { clickOnCanvas } from "./gestures.ts";
import { expectAddedInView } from "./placementChecks.ts";
import { openFlyout, railButton, railReady } from "./railPlays.ts";

/**
 * Opens the sticky slot's flyout and answers its items, by id.
 */
async function openPack(): Promise<HTMLElement[]> {
  railButton(STICKY.kind).click();
  await waitUntil(() => openFlyout() !== null, "the sticky flyout");
  const menu = expectDefined(openFlyout() ?? undefined, "the sticky flyout");
  return [...menu.querySelectorAll<HTMLElement>("[data-flyout-item]")];
}

/**
 * The pack left open for the picture: the sixteen colors as swatches in the reference whiteboard's
 * order, each at the size and shape now (small, square), then Bulk mode, and no Shape or Size row.
 */
export async function stickyPackOpen(): Promise<void> {
  await settledHarness();
  await railReady();
  const ids = (await openPack()).map((item) => item.dataset["id"] ?? "");
  expectEqual(ids.at(-1), "bulk:open", "Bulk mode last (#655)");
  expectSameList(
    ids.slice(0, -1),
    STICKY_FLYOUT_ORDER.map((color) => `${color}-s`),
    "the sixteen colors in the reference whiteboard's order, small and square",
  );
  expectTrue(
    ids.every((id) => !id.startsWith("size-") && !id.startsWith("shape-")),
    "no Shape or Size row: they are the bar's and the menu's",
  );
  expectTrue(openFlyout() !== null, "the pack still open");
}

/**
 * Pink from the pack: kept as the slot's choice, which keeps its own name; a click on the empty
 * board places a pink sticky, small and square, there, selected and not editing.
 */
export async function pinkSticky(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const pink = expectDefined(
    (await openPack()).find((item) => item.dataset["id"] === "pink-s"),
    "the Pink swatch",
  );
  pink.click();
  await waitUntil(
    () => useBoardStore.getState().railChoices[STICKY.kind] === "pink-s",
    "Pink kept as the sticky's choice",
  );
  await waitUntil(() => openFlyout() === null, "the pack closed by the pick");
  // A click on the empty board places it there.
  const before = new Set(state.blocks().map((block) => block.id));
  await clickOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  await waitUntil(() => state.blocks().length === before.size + 1, "the new sticky");
  const sticky = expectDefined(
    state.blocks().find((block) => !before.has(block.id)),
    "the new sticky",
  );
  expectAddedInView(state, sticky.id, "the pink sticky");
  expectSameList(
    [sticky.kind, sticky.w, sticky.h, sticky.style.fill],
    [STICKY.kind, 200, 200, "pink"],
    "a small square pink sticky",
  );
  // Selected, as the reference whiteboard's click leaves it, and not open for typing.
  expectSameList(state.selection(), [sticky.id], "the new sticky selected");
  expectTrue(!editorOpen(sticky.id), "not editing: typing replaces its text");
}
