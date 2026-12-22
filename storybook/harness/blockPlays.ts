/// <reference lib="dom" />
/**
 * @module
 * Play steps for the kind stories (`Blocks/Note`, `Blocks/Sticky`, `Blocks/Frame`): each checks
 * one part of a kind's module through real gestures. The card is the one the kind's view draws,
 * and selecting the block mounts the kind's instance, whose rows head the right-click menu. How
 * each kind edits is checked by the editing plays (editingPlays.ts).
 */
import { blockDefinition, hasClearableContent } from "@notorious/model/blocks";
import { expectDefined, expectSameList, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, clickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { revealEmptyBoard } from "./boardPlays.ts";

/**
 * How many frames a play waits for a card or an editor to appear before it fails.
 */
const APPEAR_FRAMES = 120;

/**
 * Waits up to APPEAR_FRAMES frames for an element matching `selector` and answers it.
 */
async function appeared(selector: string, what: string): Promise<HTMLElement> {
  for (let frame = 0; frame < APPEAR_FRAMES; frame++) {
    const element = document.querySelector(selector);
    if (element instanceof HTMLElement) return element;
    await animationFrames(1);
  }
  throw new StoryCheckError(`expected ${what} to appear`);
}

/**
 * The middle of a block on the canvas.
 */
function middleOf(state: HarnessState, id: string) {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * Checks the block's card is the one its kind's view draws (the card layer marks each card with
 * its block and the view's kind) and that it shows `texts`.
 */
export async function cardDrawnByItsView(
  id: string,
  texts: readonly string[],
): Promise<void> {
  const state = await settledHarness();
  const block = expectDefined(state.block(id), `the block ${id}`);
  const card = await appeared(
    `[data-block="${CSS.escape(id)}"]`,
    `the card of ${id}`,
  );
  expectSameList(
    [card.dataset["kind"]],
    [block.kind],
    `the view that drew ${id}`,
  );
  for (const text of texts) {
    expectTrue(
      card.textContent?.includes(text) === true,
      `the ${block.kind} card to show ${text}`,
    );
  }
}

/**
 * Clicks the empty board, which unmounts the kind, then the block again, which mounts it: the story
 * ends with the block selected, so its picture shows the handles (#1115).
 */
async function deselectAndSelectAgain(
  state: HarnessState,
  id: string,
  kind: string,
  where: Where,
): Promise<void> {
  const empty = expectDefined(
    state.emptyPoint() ?? await revealEmptyBoard(state),
    "a point on the empty board",
  );
  await clickOnCanvas(state.canvas, empty);
  await animationFrames(2);
  expectSameList(state.kinds(), [], "the kinds mounted with nothing selected");
  await clickOnCanvas(state.canvas, where(state, id));
  await animationFrames(2);
  expectSameList(state.kinds(), [kind], `the kinds mounted with ${id} selected again`);
}

/**
 * Selects the block and checks its kind's instance mounted, with the menu in the one order every
 * kind shares (ADR-0417 N1): the kind's own rows `kindRows` first, at most four, then Copy, Cut,
 * Paste, Copy link, Copy as image, Duplicate and Delete | Add comment (a card's) | Copy style and
 * Clear content (while the block holds content) | Arrange | Link to, Lock and Create frame | Save
 * as template and Export | Info; then clears the selection and checks the instance unmounted.
 */
export async function selectingMountsItsKind(
  id: string,
  kindRows: readonly string[],
  where: Where = middleOf,
): Promise<void> {
  const state = await settledHarness();
  // A click selects the block alone, and its kind mounts with its rows in the menu.
  const block = expectDefined(state.block(id), `the block ${id}`);
  const kind = block.kind;
  await clickOnCanvas(state.canvas, where(state, id));
  await animationFrames(2);
  expectSameList(
    state.kinds(),
    [kind],
    `the kinds mounted with ${id} selected`,
  );
  expectSameList(
    state.menu(),
    [
      ...kindRows,
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
      // A comment is pinned to a card (#208), so a frame offers none.
      ...(blockDefinition(kind)?.layer === "card" ? ["Add comment"] : []),
      "Copy style",
      // Clear content shows while the block holds text or a heading to clear.
      ...(hasClearableContent(block) ? ["Clear content"] : []),
      // The vault has no preset yet, so only Save shows (rule N2, ADR-0417 addendum).
      "Save style as preset",
      "Arrange",
      "Link to",
      "Lock",
      "Create frame",
      "Save as template",
      "Export",
      "Info",
    ],
    `the menu of a selected ${kind}`,
  );
  await deselectAndSelectAgain(state, id, kind, where);
}

/**
 * Selects a frame by a press on its header's icon: a frame's empty inside takes no press, so the
 * header above it (32 high, 8 above the frame's top) is where a person selects it.
 */
export async function selectingAFrameMountsItsKind(
  id: string,
  kindRows: readonly string[],
): Promise<void> {
  await selectingMountsItsKind(id, kindRows, onItsHeader);
}

/**
 * Where a block is pressed on the canvas: a point of the screen.
 */
type Where = (state: HarnessState, id: string) => { x: number; y: number };

/**
 * A point on a block's header icon, in canvas pixels: the pill's start, half its height above the
 * gap over the block's top edge.
 */
function onItsHeader(state: HarnessState, id: string): { x: number; y: number } {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  return { x: bounds.x + 20, y: bounds.y - 8 - 16 };
}
