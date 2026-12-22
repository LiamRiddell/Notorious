/// <reference lib="dom" />
/**
 * @module
 * The keyboard shortcuts sheet's plays for design specification 4.20.3 (#1736), on the chrome
 * story (chromeStory.tsx): Escape clears the search, then closes and gives the keyboard back; a
 * row a person rebound reads "Changed" in caption type; the last row links to Settings,
 * Keyboard; and the sheet slides in from its edge, leaves toward it, and under reduced motion
 * fades in and goes at once.
 */
import { useAppStore } from "../../packages/app/src/store/appStore.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { canvasRegion, chromeReady } from "./chromePlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { pressInSheet, rowIds, searchField, sheet } from "./shortcutsPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";
import { expectTypeStyle } from "./typeStyleChecks.ts";

/**
 * The names of the CSS animations running on the open sheet.
 */
function animationNames(): string[] {
  return (sheet()?.getAnimations() ?? []).flatMap((each) =>
    each instanceof CSSAnimation ? [each.animationName] : []
  );
}

/**
 * Opens the sheet the way a key does: through the board store, from the canvas.
 */
async function openFromCanvas(): Promise<void> {
  await chromeReady();
  canvasRegion().focus();
  useBoardStore.getState().setShortcutsOpen(true);
  await waitUntil(() => sheet() !== null, "the sheet opened");
}

/**
 * Clear search, the no match state's one action, empties the field, brings the rows back and gives
 * the keyboard to the field (design specification 4.12 and 4.20.3).
 */
export async function shortcutsClearSearch(): Promise<void> {
  await openFromCanvas();
  typeInto(searchField(), "zzzz");
  await waitUntil(
    () => sheet()?.querySelector("[data-search-no-match='shortcuts']") !== null,
    "the no match state",
  );
  const clear = [
    ...(sheet()?.querySelectorAll<HTMLButtonElement>(
      "[data-search-no-match='shortcuts'] button",
    ) ?? []),
  ]
    .find((button) => (button.textContent ?? "").trim() === "Clear search");
  if (clear === undefined) throw new StoryCheckError("no Clear search action");
  clear.click();
  await waitUntil(() => rowIds().length > 0, "the rows back");
  expectEqual(searchField().value, "", "the search emptied");
  await waitUntil(() => document.activeElement === searchField(), "the field has the keyboard");
}

/**
 * Escape empties a search that holds words and leaves the sheet open; a second Escape closes it
 * and the keyboard goes back to the board it came from.
 */
export async function shortcutsEscapeOrder(): Promise<void> {
  await openFromCanvas();
  await waitUntil(() => document.activeElement === searchField(), "the search focused");
  typeInto(searchField(), "fit");
  await waitUntil(() => rowIds().length === 2, "two rows for fit");
  await pressInSheet("Escape");
  await waitUntil(() => searchField().value === "", "the search emptied");
  expectTrue(sheet() !== null, "the first Escape left the sheet open");
  expectTrue(document.activeElement === searchField(), "the keyboard stayed in the search");
  await pressInSheet("Escape");
  await waitUntil(() => sheet() === null, "the second Escape closed the sheet");
  expectTrue(document.activeElement === canvasRegion(), "the keyboard went back to the board");
}

/**
 * A row the person rebound shows their keys and "Changed" in caption type, and no other row does.
 */
export async function shortcutsChangedRow(): Promise<void> {
  await openFromCanvas();
  typeInto(searchField(), "undo");
  await waitUntil(() => rowIds().includes("board.history.undo:Undo"), "Undo found");
  const undo = sheet()?.querySelector("[data-shortcut-row='board.history.undo:Undo']");
  const mark = undo?.querySelector("[data-shortcut-changed]");
  expectEqual((mark?.textContent ?? "").trim(), "Changed", "the mark's words");
  expectTypeStyle(mark, "caption");
  const caps = [...(undo?.querySelectorAll("kbd.nui-kbd__key") ?? [])].map((cap) =>
    (cap.textContent ?? "").trim()
  );
  expectEqual(caps.join(" "), "Ctrl Shift K", "their keys, not the default's");
  const marks = sheet()?.querySelectorAll("[data-shortcut-changed]").length ?? 0;
  expectEqual(marks, 1, "only the rebound row is marked");
}

/**
 * The last row of the sheet is the link to Settings, Keyboard; pressing it closes the sheet and
 * opens Settings on its Keyboard section.
 */
export async function shortcutsSettingsLink(): Promise<void> {
  await openFromCanvas();
  const surface = sheet()?.firstElementChild;
  const last = surface?.lastElementChild;
  expectTrue(
    last?.hasAttribute("data-shortcuts-settings-row") === true,
    "the settings row is the last",
  );
  const link = last?.querySelector("button");
  expectEqual((link?.textContent ?? "").trim(), "Change in Settings, Keyboard", "the link's words");
  link?.click();
  await waitUntil(() => useAppStore.getState().settings === "keyboard", "Settings on Keyboard");
  expectEqual(useBoardStore.getState().shortcutsOpen, false, "the sheet closed");
  useAppStore.getState().openSettings(null);
}

/**
 * The sheet slides in from the board's bottom edge, and on closing stays drawn, marked closing and
 * taking no press, while it leaves toward the edge, then goes.
 */
export async function shortcutsSlides(): Promise<void> {
  await openFromCanvas();
  await waitUntil(
    () => animationNames().includes("nui-shortcuts-sheet-enter"),
    "the slide in, running or done",
  );
  // Read the moment the sheet is marked closing, not some frames later: a slow machine can run the
  // whole leave out between two frames, and the check would then find the sheet already gone.
  const leaving = { closing: false, leave: false, pointerEvents: "" };
  const observer = new MutationObserver(() => {
    const closing = sheet();
    if (closing === null || !closing.hasAttribute("data-closing") || leaving.closing) return;
    leaving.closing = true;
    leaving.leave = animationNames().includes("nui-shortcuts-sheet-leave");
    leaving.pointerEvents = getComputedStyle(closing).pointerEvents;
  });
  observer.observe(document.body, { attributes: true, childList: true, subtree: true });
  useBoardStore.getState().setShortcutsOpen(false);
  await waitUntil(() => leaving.closing || sheet() === null, "the sheet is marked closing");
  observer.disconnect();
  expectTrue(leaving.closing, "the sheet leaves, marked closing");
  expectTrue(leaving.leave, "the leave runs toward the edge");
  expectEqual(leaving.pointerEvents, "none", "no press");
  await waitUntil(() => sheet() === null, "the sheet gone once it has left");
}

/**
 * With Reduce motion on, the sheet fades in over `duration-fast` instead of sliding and is gone
 * at once on closing.
 */
export async function shortcutsReducedMotion(): Promise<void> {
  await withReducedMotion(async () => {
    await openFromCanvas();
    expectTrue(
      animationNames().every((name) => name !== "nui-shortcuts-sheet-enter"),
      "no slide under reduced motion",
    );
    await waitUntil(
      () => animationNames().includes("nui-flyout-fade") || sheet()?.getAnimations().length === 0,
      "a fade, or nothing, in place of the slide",
    );
    useBoardStore.getState().setShortcutsOpen(false);
    await animationFrames(2);
    if (sheet() !== null) throw new StoryCheckError("the sheet was still drawn after closing");
  });
}

/**
 * Escape does nothing to the sheet while an input method composes: it belongs to the composition.
 */
export async function shortcutsEscapeWhileComposing(): Promise<void> {
  await openFromCanvas();
  typeInto(searchField(), "fit");
  await waitUntil(() => rowIds().length === 2, "two rows for fit");
  searchField().dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    }),
  );
  await animationFrames(2);
  expectEqual(searchField().value, "fit", "composition kept the search");
  expectTrue(sheet() !== null, "composition kept the sheet");
}
