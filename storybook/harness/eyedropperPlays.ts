/// <reference lib="dom" />
/**
 * @module
 * The eyedropper's plays (#220, ADR-0181), on the board of one block of each kind with its sticky
 * pink: I with the note selected starts it; the loupe over the sticky names Pink and Tab writes it
 * in RGB; a click on the sticky sets the note's fill pink in one change, and Ctrl+Z takes it back;
 * Escape stops it with nothing set; and I with nothing selected says to select first.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince, selectAndSeeToolbar } from "./toolbarPlays.ts";

/**
 * The eyedropper's layer while it picks, or null.
 */
function layer(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-eyedropper]");
}

/**
 * The board with its sticky pink, the note and the frame selected and the eyedropper started with I.
 */
async function pickingFromNote(): Promise<HarnessState> {
  const state = await settledHarness();
  state.remote([{
    command: "board.block.style",
    input: { ids: ["kind-sticky"], patch: { fill: "pink" } },
  }]);
  await waitUntil(
    () => state.block("kind-sticky")?.style.fill === "pink",
    "the sticky pink",
  );
  // Two blocks are selected, since one note alone takes a typed "i" into its text (ADR-0417) and
  // never reaches the key that starts the eyedropper.
  state.select(["kind-note", "kind-frame"]);
  await animationFrames(2);
  await pressKey("i");
  await waitUntil(() => layer() !== null, "the eyedropper");
  return state;
}

/**
 * A pointer event of `type` near block `id`'s top left corner, inside its border and clear of
 * its text, sent to the eyedropper's layer.
 */
function pointAt(state: HarnessState, id: string, type: string): void {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const box = state.canvas.getBoundingClientRect();
  const fields = {
    bubbles: true,
    cancelable: true,
    clientX: box.left + bounds.x + 12,
    clientY: box.top + bounds.y + 12,
    pointerId: 1,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
  };
  expectDefined(layer() ?? undefined, "the eyedropper").dispatchEvent(
    new PointerEvent(type, fields),
  );
}

/**
 * The loupe over the pink sticky: Pink, its hex, then its RGB after Tab. Left picking for the
 * picture.
 */
export async function loupeOverSticky(): Promise<void> {
  const state = await pickingFromNote();
  pointAt(state, "kind-sticky", "pointermove");
  await waitUntil(
    () => document.querySelector("[data-loupe]") !== null,
    "the loupe",
  );
  const name = () => document.querySelector("[data-loupe-name]")?.textContent ?? "";
  const value = () => document.querySelector("[data-loupe-value]")?.textContent ?? "";
  expectEqual(name(), "Pink", "the color named");
  expectTrue(value().startsWith("#"), `its hex, not ${value()}`);
  await pressKey("Tab");
  await waitUntil(() => value().includes(","), "RGB after Tab");
  expectEqual(
    document.querySelector("[data-loupe]")?.getAttribute("data-loupe"),
    "fill",
    "fill",
  );
}

/**
 * A click on the pink sticky sets the note's fill pink in one change and stops; Ctrl+Z takes it
 * back.
 */
export async function pickPinkFromSticky(): Promise<void> {
  const state = await pickingFromNote();
  const from = state.log().length;
  pointAt(state, "kind-sticky", "pointermove");
  pointAt(state, "kind-sticky", "pointerdown");
  pointAt(state, "kind-sticky", "pointerup");
  await waitUntil(
    () => state.block("kind-note")?.style.fill === "pink",
    "the note pink",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
  await waitUntil(() => layer() === null, "the eyedropper stopped");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("kind-note")?.style.fill === undefined,
    "undone",
  );
}

/**
 * Escape stops the eyedropper with nothing set; I with nothing selected says to select first.
 */
export async function escapeAndNothingSelected(): Promise<void> {
  const state = await pickingFromNote();
  const from = state.log().length;
  pointAt(state, "kind-sticky", "pointermove");
  await pressKey("Escape");
  await waitUntil(() => layer() === null, "Escape stops it");
  expectSameList(runsSince(state, from), [], "nothing set");
  expectEqual(useBoardStore.getState().picking, null, "no picking left");
  state.select([]);
  await animationFrames(2);
  await pressKey("i");
  await animationFrames(4);
  expectTrue(layer() === null, "not started with nothing selected");
}

/**
 * The fill's custom color picker has a dropper: pressing it closes the popover and starts the
 * eyedropper on the note's fill, and a click on the pink sticky fills the note pink.
 */
export async function dropperFromPopover(): Promise<void> {
  const state = await settledHarness();
  // Make the sticky pink so there is a color to pick up.
  state.remote([{
    command: "board.block.style",
    input: { ids: ["kind-sticky"], patch: { fill: "pink" } },
  }]);
  await waitUntil(
    () => state.block("kind-sticky")?.style.fill === "pink",
    "the sticky pink",
  );
  // Open the note's fill, then its custom color picker.
  await selectAndSeeToolbar(state, "kind-note");
  const fill = expectDefined(
    document.querySelector<HTMLElement>('[data-control^="style.fill."]') ??
      undefined,
    "the fill cell",
  );
  fill.click();
  await waitUntil(
    () => document.querySelector("[data-add-color]") !== null,
    "the fill popover",
  );
  expectDefined(
    document.querySelector<HTMLElement>("[data-add-color]") ?? undefined,
    "+",
  ).click();
  // Press the dropper: the eyedropper starts on the fill and the popover closes.
  await waitUntil(
    () => document.querySelector("[data-dropper]") !== null,
    "the dropper",
  );
  expectDefined(
    document.querySelector<HTMLElement>("[data-dropper]") ?? undefined,
    "dropper",
  )
    .click();
  await waitUntil(
    () => layer()?.getAttribute("data-eyedropper") === "fill",
    "picking the fill",
  );
  await waitUntil(
    () => document.querySelector("[data-toolbar-popup]") === null,
    "popover shut",
  );
  // Click the pink sticky: the note takes its color.
  pointAt(state, "kind-sticky", "pointermove");
  pointAt(state, "kind-sticky", "pointerdown");
  pointAt(state, "kind-sticky", "pointerup");
  await waitUntil(
    () => state.block("kind-note")?.style.fill === "pink",
    "the note pink",
  );
}
