/// <reference lib="dom" />
/**
 * @module
 * Play steps for a failing card (#95): the small board with the Budget note's card made to throw
 * shows the failed card in its place, naming the kind with Reload block; the other cards still
 * select, drag and edit; and once the card's module is mended, Reload block draws the note again.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { dragCardMovesIt, settledHarness } from "./boardPlays.ts";
import { doubleClickTypeEscape } from "./editingPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { healFailingCard } from "./failingViews.tsx";

/**
 * The block whose card the story makes fail.
 */
export const FAILING_BLOCK = "note-budget";

/**
 * The failed card drawn for the failing block, once it is drawn.
 */
async function failedCard(): Promise<HTMLElement> {
  const find = () =>
    document.querySelector<HTMLElement>(
      `[data-failed-card="${FAILING_BLOCK}"]`,
    ) ?? undefined;
  await waitUntil(() => find() !== undefined, "the failed card");
  return expectDefined(find(), "the failed card");
}

/**
 * Drags the card `id` after clearing the selection: a selected note's header band, 40 units above
 * it, is a grip that lies over the sticky beside it, so the press must take the sticky alone.
 */
async function dragWithNothingSelected(state: HarnessState, id: string): Promise<void> {
  state.select([]);
  await animationFrames(2);
  await dragCardMovesIt(id);
}

/**
 * The failed card is drawn and named, the board around it works, and Reload block brings the
 * card back once it no longer throws.
 */
export async function failedCardKeepsTheBoardWorking(): Promise<void> {
  const state = await settledHarness();
  const card = await failedCard();
  expectEqual(
    card.getAttribute("aria-label"),
    "This note could not be shown",
    "its name",
  );
  expectTrue(
    (card.textContent ?? "").includes("Reload block"),
    "a Reload block action",
  );
  // The cards beside it are drawn by their own kinds.
  expectTrue(
    document.querySelector('[data-failed-card="note-days"]') === null,
    "Days off drawn",
  );
  // Another card still selects, drags and edits.
  const days = expectDefined(
    state.blockOnScreen("note-days"),
    "Days off on screen",
  );
  await clickOnCanvas(state.canvas, days);
  await waitUntil(
    () => state.selection().includes("note-days"),
    "Days off selected",
  );
  await dragWithNothingSelected(state, "sticky-pack");
  await doubleClickTypeEscape("note-plan");
  // The failing block still selects on the canvas, which draws it whatever its card does.
  const budget = expectDefined(
    state.blockOnScreen(FAILING_BLOCK),
    "Budget on screen",
  );
  await clickOnCanvas(state.canvas, budget);
  await waitUntil(
    () => state.selection().includes(FAILING_BLOCK),
    "Budget selected",
  );
  // Mended, a reload draws it again.
  healFailingCard();
  const reload = expectDefined(
    [...(await failedCard()).querySelectorAll("button")].find((button) =>
      (button.textContent ?? "").includes("Reload block")
    ),
    "the Reload block button",
  );
  reload.click();
  await waitUntil(
    () => document.querySelector(`[data-failed-card="${FAILING_BLOCK}"]`) === null,
    "the card drawn again",
  );
  const wrapper = document.querySelector(`[data-block="${FAILING_BLOCK}"]`);
  expectTrue(
    (wrapper?.textContent ?? "").includes("Budget"),
    "the Budget note's own card",
  );
}
