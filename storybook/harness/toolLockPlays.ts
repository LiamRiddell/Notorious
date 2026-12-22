/// <reference lib="dom" />
/**
 * @module
 * Tool lock on the board (#175): a double click on the sticky's rail slot locks the tool, each
 * click on the empty board then adds one sticky and the tool stays, and Escape ends the lock, back
 * on Select.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { railButton, railReady } from "./railPlays.ts";
import { expectAddedInView } from "./placementChecks.ts";

/**
 * Double-clicks the sticky's slot, as a person does, and waits for the tool to be locked.
 */
async function lockTheStickyTool(): Promise<void> {
  const sticky = railButton("sticky");
  // As a person's double click: two presses, each drawn, then the browser's double click.
  sticky.click();
  await animationFrames(1);
  sticky.click();
  await animationFrames(1);
  sticky.dispatchEvent(
    new MouseEvent("dblclick", { bubbles: true, detail: 2 }),
  );
  await waitUntil(
    () => useBoardStore.getState().toolLocked,
    "the sticky tool locked",
  );
}

/**
 * Double-clicks the sticky's slot, places two stickies, and checks the tool is still the sticky's;
 * then Escape twice: the edit ends, then the lock, on Select.
 */
export async function lockedStickyPlacesTwo(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  await lockTheStickyTool();
  const before = state.blocks().length;
  for (let placed = 1; placed <= 2; placed++) {
    const at = expectDefined(state.emptyPoint(), "a point on the empty board");
    await clickOnCanvas(state.canvas, at);
    await waitUntil(
      () => state.blocks().length === before + placed,
      `sticky ${placed} added`,
    );
    await state.settled();
    const made = expectDefined(state.blocks().at(-1), `sticky ${placed}`);
    expectAddedInView(state, made.id, `locked sticky ${placed}`);
    expectEqual(
      useBoardStore.getState().tool,
      STICKY.kind,
      `the tool after sticky ${placed}`,
    );
    expectEqual(
      useBoardStore.getState().toolLocked,
      true,
      `still locked after sticky ${placed}`,
    );
  }
  const added = state.blocks().slice(before);
  expectEqual(
    added.every((block) => block.kind === STICKY.kind),
    true,
    "both are stickies",
  );
  // A new sticky waits selected and opens no editor by itself (design T7), so Escape has the lock
  // to end, back on Select.
  await animationFrames(2);
  await pressKey("Escape");
  await waitUntil(
    () => useBoardStore.getState().tool === "select",
    "back to Select",
  );
  expectEqual(useBoardStore.getState().toolLocked, false, "the lock ended");
}
