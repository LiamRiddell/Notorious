/// <reference lib="dom" />
/**
 * @module
 * The draw order from the audit's Z-order and layering table (#21,
 * docs/features/canvas-interactions.md) on the real board, played for the coverage check (#1377):
 * a frame is drawn under the cards it holds and a press there takes the card; the scene's order,
 * which hit testing reads, is the order the kit's cards are laid out in, and stays put through a
 * click; and a card being dragged is drawn over every other card until it is let go, then goes
 * back to its place in the order.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pathBetween, pointerStep } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The cards of the small board, which sit in its one frame.
 */
const CARDS = ["note-budget", "note-days", "note-plan", "sticky-pack", "sticky-ask"];

/**
 * The ids of the kit's cards in the order the page lays them out, the last drawn over the rest.
 */
function laidOut(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-block]")]
    .map((card) => card.dataset["block"] ?? "")
    .filter((id) => CARDS.includes(id));
}

/**
 * The scene's order of the small board's cards, the lowest first.
 */
function sceneOrder(state: HarnessState): string[] {
  return state.drawOrder().filter((id) => CARDS.includes(id));
}

/**
 * The frame comes before every card in the scene's order, a press inside it on a card takes the
 * card, and the kit lays its cards out in the scene's order, the same after a click as before.
 */
export async function framesUnderAndOneOrder(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => state.kitCardsDrawn() && laidOut().length === CARDS.length,
    "the cards drawn",
  );
  const order = state.drawOrder();
  const frame = order.indexOf("frame-trip");
  expectTrue(frame !== -1, "the frame in the order");
  for (const id of CARDS) expectTrue(order.indexOf(id) > frame, `${id} drawn over the frame`);
  expectSameList(laidOut(), sceneOrder(state), "the kit's cards in the scene's order");
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen("sticky-ask"), "the sticky"));
  await waitForList(() => state.selection(), ["sticky-ask"], "a press on the card takes the card");
  await animationFrames(2);
  expectSameList(sceneOrder(state), order.filter((id) => CARDS.includes(id)), "the order kept");
  expectSameList(laidOut(), sceneOrder(state), "the kit's order kept");
}

/**
 * The first card in the order dragged halfway: it is laid out last, over every other card, while
 * the drag lasts; once let go it goes back to its place in the order.
 */
export async function draggedCardDrawnOnTop(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => state.kitCardsDrawn() && laidOut().length === CARDS.length,
    "the cards drawn",
  );
  const before = sceneOrder(state);
  const lowest = expectDefined(before[0], "the lowest card");
  const from = expectDefined(state.blockOnScreen(lowest), `${lowest} on screen`);
  pointerStep(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, { x: from.x + 60, y: from.y + 40 }, 6)) {
    pointerStep(state.canvas, "pointermove", point);
    await animationFrames(1);
  }
  await animationFrames(2);
  expectSameList([laidOut().at(-1)], [lowest], `${lowest} laid out over the rest mid-drag`);
  pointerStep(state.canvas, "pointerup", { x: from.x + 60, y: from.y + 40 });
  await animationFrames(3);
  await waitUntil(() => laidOut()[0] === lowest, `${lowest} back in its place once let go`);
  expectSameList(sceneOrder(state), before, "the scene's order as it was");
}
