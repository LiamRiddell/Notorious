/// <reference lib="dom" />
/**
 * @module
 * The read-only stories' play steps (#237, ADR-0109), on the small board (fixtures.ts) made
 * read-only for one reason: the reason's banner names it, the rail offers Select and Hand
 * alone, a drag on a sticky moves nothing and says the reason, and a click still selects.
 */
import { readOnlyWords } from "../../packages/app/src/boardAccess.ts";
import type { ReadOnlyReason } from "../../packages/app/src/boardAccess.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas } from "./gestures.ts";

/**
 * The sticky the plays press.
 */
const STICKY = "sticky-pack";

/**
 * The play for a board read-only for `reason`: the banner, then a refused drag and a click.
 */
export function readOnlyRefusesADrag(
  reason: ReadOnlyReason,
): () => Promise<void> {
  return async () => {
    const state = await settledHarness();
    const words = readOnlyWords(reason, "Trip");
    // A lost connection says its words in the connection banner, which starts with the work safe.
    const named = reason === "core_disconnected" ? "Your work is safe" : words.title;
    await waitUntil(
      () => document.body.textContent?.includes(named) === true,
      "the banner names why",
    );
    const rail = document.querySelectorAll("[data-rail-column] button");
    expectTrue(rail.length > 0, "the rail is drawn");
    expectTrue(
      document.querySelector("[data-rail-column]")?.textContent?.includes(
        "Sticky",
      ) !== true,
      "no add tools on the rail",
    );
    const before = expectDefined(state.block(STICKY), STICKY);
    const at = expectDefined(
      state.blockOnScreen(STICKY),
      `${STICKY} on screen`,
    );
    await dragOnCanvas(state.canvas, at, { x: at.x + 80, y: at.y + 40 });
    const after = expectDefined(state.block(STICKY), STICKY);
    expectEqual(after.x, before.x, "the sticky across where it was");
    expectEqual(after.y, before.y, "the sticky down where it was");
    const said = state.log().flatMap((entry) => entry.kind === "say" ? [entry.message] : []);
    expectSameList(said.slice(-1), [words.refusal], "the drag says the reason");
    // A click still selects.
    await clickOnCanvas(state.canvas, at);
    await animationFrames(2);
    expectSameList(
      state.selection(),
      [STICKY],
      "the sticky selected by a click",
    );
  };
}
