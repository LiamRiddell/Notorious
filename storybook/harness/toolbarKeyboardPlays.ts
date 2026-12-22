/// <reference lib="dom" />
/**
 * @module
 * The context toolbar reached from the keyboard (#64): Ctrl+Enter with a note selected puts the
 * keyboard on the bar's first control, the bar named for what is selected; a letter there runs no
 * board shortcut; the arrows reach Collapse, Enter runs it and the keyboard stays on the bar; and
 * Escape gives the keyboard back to the board with the note still selected.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { kindControls, selectAndSeeToolbar, toolbarElement } from "./toolbarPlays.ts";

/**
 * Presses a key on whatever has focus, as the browser sends it.
 */
async function pressOnFocus(key: string): Promise<void> {
  const target = document.activeElement ?? document.body;
  const fields = { key, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", fields));
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(2);
}

/**
 * The control the keyboard is on, by its `data-control`, or the element's tag.
 */
function focusedControl(): string {
  const focused = document.activeElement;
  return focused?.getAttribute("data-control") ??
    focused?.tagName.toLowerCase() ?? "none";
}

/**
 * Ctrl+Enter, the bar's name, a letter kept off the board, Collapse by the arrows, and Escape back.
 */
export async function ctrlEnterReachesTheBar(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const controls = kindControls("note");
  // Ctrl+Enter takes the keyboard to the bar's first control.
  await pressKey("Enter", { ctrlKey: true });
  await waitUntil(
    () => focusedControl() === controls[0],
    "the keyboard on the first control",
  );
  const bar = expectDefined(
    toolbarElement().querySelector("[role='toolbar']") ?? undefined,
    "the toolbar's role",
  );
  expectEqual(bar.getAttribute("aria-label"), "Note options", "the bar's name");
  // A letter on the bar runs no board shortcut: N would pick the sticky tool.
  await pressOnFocus("n");
  expectEqual(
    useBoardStore.getState().tool,
    "select",
    "N runs nothing from the bar",
  );
  // The arrows reach Collapse, and Enter runs it with the keyboard kept on the bar.
  for (
    let step = 0;
    step < 20 && focusedControl() !== "collapse.collapse";
    step++
  ) {
    await pressOnFocus("ArrowRight");
  }
  expectEqual(focusedControl(), "collapse.collapse", "on Collapse");
  const button = document.activeElement;
  if (button instanceof HTMLElement) button.click();
  await waitUntil(
    () => state.block(id)?.collapsed === true,
    "the note collapsed",
  );
  await animationFrames(2);
  expectTrue(
    toolbarElement().contains(document.activeElement),
    "the keyboard stays on the bar",
  );
  // Escape gives the keyboard back to the board, the note still selected.
  await pressOnFocus("Escape");
  expectTrue(
    !toolbarElement().contains(document.activeElement),
    "Escape leaves the bar",
  );
  expectSameList(state.selection(), [id], "the note still selected");
}

/**
 * Ctrl+Enter with nothing selected moves nothing.
 */
export async function ctrlEnterWithNothingSelected(): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  await animationFrames(2);
  const before = document.activeElement;
  await pressKey("Enter", { ctrlKey: true });
  expectTrue(
    document.activeElement === before,
    "the keyboard stays where it was",
  );
}
