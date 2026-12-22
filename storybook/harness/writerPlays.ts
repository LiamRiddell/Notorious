/// <reference lib="dom" />
/**
 * @module
 * The plays of the batched 10,000 block board (#270), where others' changes reach the scene once
 * a frame, merged: a patch to one card draws that card alone in React and no other, and twenty
 * writers moving a block each in the same frame reach the scene as one apply.
 */
import { expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * How many writers the plays and the probe move blocks with.
 */
export const WRITERS = 20;

/**
 * The ids of the kit cards mounted now, in the order they are on the page.
 */
function mountedCards(): string[] {
  return [...document.querySelectorAll("[data-block]")].flatMap((element) =>
    element instanceof HTMLElement && element.dataset["block"] !== undefined
      ? [element.dataset["block"]]
      : []
  );
}

/**
 * Waits until the mounted cards have kept still for a few frames, two seconds at most.
 */
async function cardsAtRest(): Promise<string[]> {
  let last = "";
  let still = 0;
  for (let wait = 0; wait < 120 && still < 4; wait++) {
    await animationFrames(1);
    const now = mountedCards().join(",");
    still = now === last ? still + 1 : 0;
    last = now;
  }
  return mountedCards();
}

/**
 * Renames block `id` as another writer would, and answers the cards React drew for it.
 */
async function renameDraws(
  state: HarnessState,
  id: string,
  title: string,
): Promise<string[]> {
  state.clearDrawLog();
  state.remote(
    [{ command: "board.block.rename", input: { id, title } }],
    "Probe",
  );
  await animationFrames(3);
  return state.cardDraws().map((draw) => draw.id);
}

/**
 * A patch to one card draws that card alone, then twenty writers in one frame are one apply.
 */
export async function onePatchDrawsOneCard(): Promise<void> {
  const state = await settledHarness();
  expectTrue(
    state.kitCardsDrawn(),
    "the kit's cards to draw the board at 50%",
  );
  const cards = await cardsAtRest();
  expectTrue(
    cards.length >= WRITERS,
    `at least ${WRITERS} cards on screen, not ${cards.length}`,
  );
  const target = cards[Math.floor(cards.length / 2)] ?? "";
  const drawn = await renameDraws(state, target, "Renamed by someone else");
  expectSameList(drawn, [target], "the cards drawn for a patch to one card");
  // Twenty writers each move a block in the same frame: one apply, merging twenty patches.
  state.clearDrawLog();
  for (const [index, id] of cards.slice(0, WRITERS).entries()) {
    const block = state.block(id);
    if (block === undefined) continue;
    const move = { id, x: block.x + 8, y: block.y };
    state.remote(
      [{ command: "board.block.move", input: move }],
      `Writer ${index}`,
    );
  }
  await animationFrames(3);
  const applies = state.frameApplies();
  expectEqual(applies.length, 1, "applies for twenty writers in one frame");
  expectEqual(applies[0]?.patches, WRITERS, "patches merged into it");
}
