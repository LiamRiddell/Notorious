/// <reference lib="dom" />
/**
 * @module
 * The selection toolbar kept for the keyboard (#101), on the board with two frames and the device
 * set to show the toolbar only from the keyboard: a click selects a sticky with no toolbar,
 * Ctrl+Enter shows it with the keyboard on its first control, and selecting another sticky sends
 * it away again.
 */
import { delay } from "@notorious/common";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, pressKey } from "./gestures.ts";
import { toolbarElement } from "./toolbarPlays.ts";

/**
 * Whether the toolbar shows now, as its presenter marks it.
 */
function toolbarShown(): boolean {
  const marked = toolbarElement().closest("[data-visible]") ?? toolbarElement();
  return marked.getAttribute("data-visible") === "true";
}

/**
 * A click selects with no toolbar; Ctrl+Enter shows it and focuses it; another selection hides it.
 */
export async function toolbarOnlyFromTheKeyboard(): Promise<void> {
  // Select, check it stays away past the settle time, then ask for it, then select another.
  const state = await settledHarness();
  const two = expectDefined(
    state.blockOnScreen("sticky-two"),
    "Build on screen",
  );
  await clickOnCanvas(state.canvas, two);
  await waitUntil(
    () => state.selection().join() === "sticky-two",
    "Build selected",
  );
  await delay(400);
  expectEqual(toolbarShown(), false, "a click selects without the toolbar");
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element")
    .focus();
  await pressKey("Enter", { ctrlKey: true });
  await waitUntil(toolbarShown, "Ctrl+Enter shows the toolbar");
  expectTrue(
    document.activeElement !== null &&
      toolbarElement().contains(document.activeElement),
    "the keyboard is on the toolbar",
  );
  await pressKey("Escape");
  const one = expectDefined(
    state.blockOnScreen("sticky-one"),
    "Plan on screen",
  );
  await clickOnCanvas(state.canvas, one);
  await waitUntil(
    () => state.selection().join() === "sticky-one",
    "Plan selected",
  );
  await delay(400);
  expectEqual(
    toolbarShown(),
    false,
    "another selection, no toolbar until asked",
  );
}
