/// <reference lib="dom" />
/**
 * @module
 * Holding Shift hides the context toolbar (#101), on the board with two frames: Shift held alone
 * hides the toolbar and its release shows it; Shift and a click on another sticky adds it to the
 * selection and the toolbar never hides.
 */
import { delay } from "@notorious/common";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas } from "./gestures.ts";
import { PEEK_DELAY_MS } from "../../packages/app/src/shiftPeek.ts";
import type { HarnessState } from "./harnessState.ts";
import { selectAndSeeToolbar, toolbarElement } from "./toolbarPlays.ts";

/**
 * Whether the toolbar shows now, as its presenter marks it.
 */
function toolbarShown(): boolean {
  const marked = toolbarElement().closest("[data-visible]") ?? toolbarElement();
  return marked.getAttribute("data-visible") === "true";
}

/**
 * Shift going down or up on the window, as a keyboard sends it.
 */
function shift(type: "keydown" | "keyup"): void {
  globalThis.dispatchEvent(
    new KeyboardEvent(type, {
      key: "Shift",
      shiftKey: type === "keydown",
      bubbles: true,
    }),
  );
}

/**
 * Shift held alone hides the toolbar; its release shows it again.
 */
export async function shiftHidesTheToolbar(): Promise<void> {
  const state: HarnessState = await settledHarness();
  await selectAndSeeToolbar(state, "sticky-two");
  expectTrue(toolbarShown(), "the toolbar shows over the sticky");
  shift("keydown");
  await delay(PEEK_DELAY_MS + 100);
  expectEqual(toolbarShown(), false, "hidden while Shift is held");
  shift("keyup");
  await waitUntil(toolbarShown, "back when Shift comes up");
}

/**
 * Shift and a click adds a sticky to the selection, and the toolbar never hides for it.
 */
export async function shiftClickKeepsTheToolbar(): Promise<void> {
  // Shift down, a click on the other sticky, then a wait past the delay with Shift still down:
  // a peek would have hidden the toolbar by now.
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "sticky-two");
  shift("keydown");
  const other = expectDefined(
    state.blockOnScreen("sticky-one"),
    "the other sticky",
  );
  await clickOnCanvas(state.canvas, other, { shiftKey: true });
  await waitUntil(
    () => state.selection().length === 2,
    "both stickies selected",
  );
  await delay(PEEK_DELAY_MS + 100);
  await waitUntil(toolbarShown, "the toolbar over both, Shift still held");
  shift("keyup");
  expectTrue(toolbarShown(), "still shown after Shift comes up");
}
