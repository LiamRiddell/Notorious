/// <reference lib="dom" />
/**
 * @module
 * Play steps for swept borders (#558, ADR-0250): at 100%, where the kit's cards draw, a note with
 * a `gradient` border has a transparent border over a conic sweep and no animation, a `turbo`
 * one the same with the turning animation (unless the viewer asks for less motion), a plain note
 * keeps its flat border, and a shape given a turbo border draws none, since a shape does not
 * take it.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { motionPolicy } from "@notorious/ui/motion";

/**
 * A block's kit card once it is drawn at 100%.
 */
async function cardOf(state: HarnessState, id: string): Promise<Element> {
  const block = expectDefined(state.block(id), id);
  state.setCamera({ x: block.x - 80, y: block.y - 80, zoom: 1 });
  // The kit's card is the element with a slot: a note sits in a wrapper of its header's that has
  // none. A shape is no kit card: its own element draws its outline as a path, so its card is
  // that element, which is where a sweep would show.
  const own = `[data-block="${CSS.escape(id)}"]`;
  const card = () => document.querySelector(`${own} [data-slot], ${own} [data-shape]`) ?? null;
  await waitUntil(
    () =>
      state.kitCardsDrawn() &&
      Math.abs((card()?.getBoundingClientRect().width ?? 0) - block.w) <= 1,
    `${id}'s card drawn at 100%`,
  );
  await animationFrames(2);
  return expectDefined(card() ?? undefined, `${id}'s card`);
}

/**
 * Whether the viewer asks for less motion, when a turning border stays still.
 */
function reducedMotion(): boolean {
  return motionPolicy.reduced();
}

/**
 * The swept notes' cards read back: the sweep behind a transparent border, still or turning, and
 * the notes and shape that have none.
 */
export async function sweptBordersAreDrawn(): Promise<void> {
  const state = await settledHarness();
  const still = getComputedStyle(await cardOf(state, "sweep-gradient"));
  expectTrue(
    still.backgroundImage.includes("conic-gradient"),
    "a conic sweep behind the card",
  );
  expectEqual(still.borderTopWidth, "3px", "the border's width");
  expectEqual(still.borderTopColor, "rgba(0, 0, 0, 0)", "a transparent border");
  expectEqual(still.animationName, "none", "a gradient border is still");
  // The turbo sweep animates unless the viewer asked for less motion.
  const turning = getComputedStyle(await cardOf(state, "sweep-turbo"));
  expectTrue(
    turning.backgroundImage.includes("conic-gradient"),
    "a conic sweep behind the card",
  );
  expectEqual(
    turning.animationName,
    reducedMotion() ? "none" : "notorious-sweep-turn",
    "a turbo border turns unless the viewer asks for less motion",
  );
  const colored = getComputedStyle(await cardOf(state, "sweep-colored"));
  expectEqual(colored.borderTopWidth, "6px", "a thick border");
  // A plain note and a shape draw no sweep at all.
  const plain = getComputedStyle(await cardOf(state, "sweep-plain"));
  expectTrue(
    !plain.backgroundImage.includes("conic-gradient"),
    "a plain note has no sweep",
  );
  const shape = getComputedStyle(await cardOf(state, "sweep-shape"));
  expectTrue(
    !shape.backgroundImage.includes("conic-gradient"),
    "a shape takes no sweep",
  );
}
