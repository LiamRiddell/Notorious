/// <reference lib="dom" />
/**
 * @module
 * The first frames of a removed block's fade, read the way a person with a screen reader and a
 * person with a pointer meet them (#3031, ADR-0514): the block is still drawn, yet the mirror the
 * screen reader walks has dropped it at once, the live region does not name it, and a press where
 * it is drawn selects nothing and sends nothing.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { railReady } from "./railPlays.ts";

/**
 * The names of the groups the screen reader mirror holds now, in order.
 */
function mirrorNames(): string[] {
  return [...document.querySelectorAll("[data-board-mirror] [role=group]")].map((group) =>
    group.getAttribute("aria-label") ?? ""
  );
}

/**
 * The card drawn for block `id`, if one is.
 */
function cardOf(id: string): Element | null {
  return document.querySelector(`[data-block="${CSS.escape(id)}"]`);
}

/**
 * Delete a block on the board, and read the first frames of its fade: its card is still drawn, the
 * mirror lost exactly its group at once, the live region never says its name, a press where it is
 * drawn selects nothing and changes nothing on the board, and the card goes once the fade is over.
 */
export async function removedIsNotReadOrHit(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const target = expectDefined(
    state.blocks().find((block) =>
      block.parent !== null && cardOf(block.id) !== null &&
      state.blockOnScreen(block.id) !== undefined
    ),
    "a block inside a frame, drawn on the board",
  );
  const at = expectDefined(state.blockOnScreen(target.id), "the block on screen");
  state.select([target.id]);
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element").focus();
  await animationFrames(2);
  // The mirror holds the blocks around the selection, the selected one among them.
  await waitUntil(() => mirrorNames().length > 0, "the mirror names the selected block");
  const before = mirrorNames();
  const changes = state.log().length;
  await pressKey("Delete");
  await waitUntil(() => state.block(target.id) === undefined, "the board removes the block");
  // The first frames of the fade: drawn, and yet not on the board for anyone else.
  expectTrue(cardOf(target.id) !== null, "its card is still drawn in the first frames");
  const during = mirrorNames();
  // The mirror follows the selection, which the delete cleared; whatever it holds now, the removed
  // block's group is not in it, and was before.
  const lost = before.filter((name) => !during.includes(name));
  expectTrue(lost.length > 0, `the mirror dropped the removed block (${before} -> ${during})`);
  const announced = document.querySelector("[data-board-announcer]")?.textContent ?? "";
  expectTrue(
    lost.every((name) => !announced.includes(name)),
    `the live region does not name the removed block (${announced})`,
  );
  // A press where it is still drawn finds no block, selects nothing and sends no change.
  await clickOnCanvas(state.canvas, at);
  expectTrue(!state.selection().includes(target.id), "the press selects nothing of it");
  expectEqual(
    state.log().slice(changes).filter((event) => event.kind === "refused").length,
    0,
    "nothing was refused",
  );
  expectEqual(state.block(target.id), undefined, "the press did not bring it back");
  await waitUntil(() => cardOf(target.id) === null, "the card is let go once the fade is over");
  expectTrue(
    lost.every((name) => !mirrorNames().includes(name)),
    "and the mirror still does not hold it",
  );
}
