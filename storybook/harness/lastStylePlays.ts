/// <reference lib="dom" />
/**
 * @module
 * The last style (#200, ADR-0195), on the colored stickies board: a sticky turned pink from its
 * Color item makes the next sticky added pink too; the Reset default style command (the menu
 * hides its row for the alpha) forgets it, so the one after is the sticky's own light yellow again.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import type { Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, pressInMenu } from "./menuPlays.ts";
import { expectAddedInView } from "./placementChecks.ts";

/**
 * Frames to wait before a right click that follows another action of the play. Straight after the
 * one before it, at the same place and away from the window's corner, the board does not take it
 * (#1114: seen when the new sticky is added by the middle of the screen); 40 frames let it
 * through. The cause was not traced.
 */
const SECOND_CLICK_FRAMES = 40;

/**
 * The sticky Color item on the bar.
 */
const COLOR_ITEM = '[data-control="style.fill.sticky.custom.style"]';

/**
 * Turns sticky `id` pink from its Color item and closes the palette.
 */
async function turnPink(state: HarnessState, id: string): Promise<void> {
  state.select([id]);
  await animationFrames(4);
  const button = document.querySelector(COLOR_ITEM);
  expectTrue(button instanceof HTMLElement, "the Color item on the bar");
  button.click();
  await waitUntil(
    () => document.querySelector('[data-color-popover="sticky"]') !== null,
    "open",
  );
  const pink = document.querySelector(
    '[data-color-popover="sticky"] [data-swatch="pink"]',
  );
  expectTrue(pink instanceof HTMLElement, "the Pink swatch");
  pink.click();
  // Closing the palette sets its session as one change (#1708).
  await pressKey("Escape");
  await waitUntil(() => state.block(id)?.style.fill === "pink", `${id} pink`);
  state.select([]);
  // The keyboard leaves the bar, so the board's single keys reach the board again.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  await animationFrames(2);
}

/**
 * Adds a sticky at `at` with Add > Sticky here in the board's menu, which adds as the sticky tool
 * does, and waits for it selected; answers it.
 */
async function addSticky(state: HarnessState, at: Point): Promise<string> {
  const before = state.blocks().length;
  // Let the last action pass first (see SECOND_CLICK_FRAMES).
  await animationFrames(SECOND_CLICK_FRAMES);
  await rightClickOnCanvas(state.canvas, at);
  await waitUntil(menuOpen, "the board's menu");
  // Past Paste here, Paste in place and Select all to Add, then its second row.
  for (
    const key of [
      "ArrowDown",
      "ArrowDown",
      "ArrowDown",
      "ArrowRight",
      "ArrowDown",
      "Enter",
    ]
  ) {
    await pressInMenu(key);
  }
  await waitUntil(() => state.blocks().length === before + 1, "a sticky added");
  const added = expectDefined(state.blocks().at(-1), "the sticky added");
  expectEqual(added.kind, STICKY.kind, "a sticky");
  expectAddedInView(state, added.id, "the sticky added from the menu");
  // A sticky is created selected and waits there, not editing (its kind creates by selecting, the
  // interaction model's T7).
  await waitUntil(
    () => state.selection().includes(added.id),
    "the new sticky selected",
  );
  expectEqual(
    state.edit().phase,
    "idle",
    "a new sticky waits selected, not editing",
  );
  return added.id;
}

/**
 * Runs Reset default style on block `id`: the right-click menu no longer lists it (the rows beyond
 * the reference whiteboard's core are hidden for the alpha, ADR-0417 N1), so the registered command runs, as the command
 * palette and an agent run it.
 */
function resetDefaultStyle(state: HarnessState, id: string): void {
  state.select([id]);
  expectSameList(state.selection(), [id], `${id} selected for the command`);
  state.run("app.style.reset_default", {});
}

/**
 * A sticky turned pink makes the next sticky pink; Reset default style makes the one after light
 * yellow, the sticky's own.
 */
export async function nextStickyTakesTheLastColor(): Promise<void> {
  const state = await settledHarness();
  await turnPink(state, "sticky-a");
  const first = expectDefined(state.emptyPoint(), "a point on the empty board");
  const pink = await addSticky(state, first);
  expectEqual(
    state.block(pink)?.style.fill,
    "pink",
    "the new sticky pink, as the last one",
  );
  resetDefaultStyle(state, pink);
  const second = expectDefined(
    state.emptyPoint(),
    "another point on the empty board",
  );
  const plain = await addSticky(state, second);
  expectEqual(
    state.block(plain)?.style.fill,
    undefined,
    "the next one the sticky's own color",
  );
}
