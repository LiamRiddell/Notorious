/// <reference lib="dom" />
/**
 * @module
 * The context toolbar's popovers (#70), on one block of each kind: a sticky's palette opened with
 * the pointer hangs 8 below the bar at its cell and leaves the keyboard where it was, a swatch is
 * shown and leaves it open, and a press on the board closes it, sets the session's choices as one
 * `board.block.style` (#1708) and still selects what it hits; opened from the keyboard the
 * keyboard goes in and Escape brings it back; a note's size menu runs one change per choice; its
 * border's Thickness slider previews while it moves, keeps the value when let go and sets one
 * change when the popover closes, and Escape mid-move takes the preview back to the value kept;
 * and over a block at the canvas's top, where the bar sits below it, the popover opens above the
 * bar.
 */
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  runsSince,
  selectAndSeeToolbar,
  showAt,
  toolbarAtRest,
  toolbarControl,
  toolbarElement,
} from "./toolbarPlays.ts";

/**
 * The sticky's color cell and the note's border and size cells.
 */
const STICKY_COLOR = "style.fill.sticky.custom.style";
const NOTE_BORDER = "style.border.board.none.custom.borderOpacity.borderStyle.borderWidth.style";
const NOTE_SIZE = "style.size.fontSize.style";

/**
 * The open popup, or undefined.
 */
export function openPopup(): HTMLElement | undefined {
  return toolbarElement().querySelector<HTMLElement>("[data-toolbar-popup]") ??
    undefined;
}

/**
 * Closes the open style popover as Escape on it does, which sets its session's choices as one
 * change (#1708), and waits until it is gone.
 */
export async function closeStylePopover(): Promise<void> {
  const popup = openPopup();
  if (popup === undefined) return;
  const root = popup.querySelector<HTMLElement>('[data-slot="style-popover"]') ?? popup;
  root.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitUntil(() => openPopup() === undefined, "the style popover closed");
}

/**
 * The open popup once its enter (a fade and a travel from its cell) is over, so a measure of where
 * it hangs is of where it came to rest, not of where it was on its way.
 */
async function popupAtRest(): Promise<HTMLElement> {
  await animationFrames(2);
  const popup = expectDefined(openPopup(), "the popup");
  await waitUntil(
    () => popup.getAnimations({ subtree: true }).every((each) => each.playState !== "running"),
    "the popup's enter over",
  );
  return popup;
}

/**
 * Presses a cell with the pointer and waits for its popup to be placed.
 */
export async function openWithPointer(control: string): Promise<HTMLElement> {
  // A click a pointer made counts its presses (detail 1); Enter's has none.
  toolbarControl(control).dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
  );
  await waitUntil(
    () => openPopup()?.dataset["popupSide"] !== undefined,
    `${control}'s popup`,
  );
  return await popupAtRest();
}

/**
 * Presses a cell as Enter does, a click with no pointer behind it, and waits for its popup.
 */
async function openWithKeyboard(control: string): Promise<HTMLElement> {
  const cell = toolbarControl(control);
  cell.focus();
  cell.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }),
  );
  await waitUntil(
    () => openPopup()?.dataset["popupSide"] !== undefined,
    `${control}'s popup`,
  );
  return await popupAtRest();
}

/**
 * Checks the popup hangs on `side` of the bar, 8 pixels from it, and starts at its cell.
 */
function expectHung(
  popup: HTMLElement,
  control: string,
  side: "above" | "below",
): void {
  expectEqual(popup.dataset["popupSide"], side, "the popup's side");
  const bar = toolbarElement().getBoundingClientRect();
  const box = popup.getBoundingClientRect();
  const cell = toolbarControl(control).getBoundingClientRect();
  if (side === "below") {
    expectNear(box.top, bar.bottom + 8, 1, "8 below the bar");
  } else expectNear(box.bottom, bar.top - 8, 1, "8 above the bar");
  expectNear(box.left, cell.left, 1, "at its cell");
}

/**
 * A sticky's palette with the pointer: hung below the bar at its cell, the keyboard left where it
 * was, a swatch shown with the popover left open and nothing set, then a press on another block
 * closes it, sets the swatch as one change and selects that block.
 */
export async function paletteWithPointer(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-sticky");
  const popup = await openWithPointer(STICKY_COLOR);
  expectHung(popup, STICKY_COLOR, "below");
  expectEqual(popup.dataset["openedBy"], "pointer", "opened with the pointer");
  await animationFrames(2);
  expectTrue(
    !popup.contains(document.activeElement),
    "the keyboard left where it was",
  );
  const swatch = popup.querySelector<HTMLElement>(
    '[data-swatch]:not([aria-checked="true"])',
  );
  expectTrue(swatch !== null, "a color the sticky has not");
  const color = expectDefined(swatch.dataset["swatch"], "the swatch's color");
  const from = state.log().length;
  swatch.click();
  await animationFrames(2);
  // The session is set when the popover closes, one change for all it tried (#1708).
  expectSameList(runsSince(state, from), [], "nothing set while it is open");
  expectTrue(openPopup() !== undefined, "left open to try another");
  // A press on the note closes it, and the note is selected: the press still reaches the board.
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen("kind-note"), "the note"),
  );
  await waitUntil(
    () => openPopup() === undefined,
    "closed by a press on the board",
  );
  await waitUntil(
    () => state.block("kind-sticky")?.style.fill === color,
    `the sticky ${color}`,
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change as it closed");
  expectSameList(
    state.selection(),
    ["kind-note"],
    "the note selected by that press",
  );
  await toolbarAtRest();
}

/**
 * A sticky's palette from the keyboard: the keyboard goes in, and Escape closes it with the
 * keyboard back on its cell.
 */
export async function paletteWithKeyboard(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-sticky");
  // Opening it from the keyboard moves the keyboard into it.
  const popup = await openWithKeyboard(STICKY_COLOR);
  expectEqual(
    popup.dataset["openedBy"],
    "keyboard",
    "opened from the keyboard",
  );
  await waitUntil(
    () => popup.contains(document.activeElement),
    "the keyboard inside",
  );
  // Escape on the focused swatch closes the palette and returns the keyboard to its cell.
  const focused = expectDefined(
    document.activeElement ?? undefined,
    "the focused swatch",
  );
  focused.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  await waitUntil(() => openPopup() === undefined, "closed by Escape");
  await waitUntil(
    () => document.activeElement === toolbarControl(STICKY_COLOR),
    "the keyboard back on the cell",
  );
  expectSameList(
    state.selection(),
    ["kind-sticky"],
    "the sticky still selected",
  );
  await toolbarAtRest();
}

/**
 * A note's size menu: 24 runs one change and closes it.
 */
export async function sizeMenuChoice(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-note");
  const popup = await openWithPointer(NOTE_SIZE);
  expectHung(popup, NOTE_SIZE, "below");
  const row = [...popup.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
    .find((each) => (each.textContent ?? "").trim() === "24");
  expectTrue(row !== undefined, "the 24 row");
  const from = state.log().length;
  row.click();
  await waitUntil(
    () => state.block("kind-note")?.style.fontSize === 24,
    "the note at 24",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
  await waitUntil(() => openPopup() === undefined, "the menu closed");
  await toolbarAtRest();
}

/**
 * Moves a range input to `value` as a drag does: React hears the input event.
 */
export function slideTo(input: HTMLInputElement, value: number): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, String(value));
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * A note's border Thickness slider: moving it sends nothing, letting go keeps the value; moved
 * again then Escape takes the preview back to it and leaves the popover open; closing the popover
 * sends one change (#1708).
 */
export async function sliderCommitsOnRelease(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-note");
  const popup = await openWithPointer(NOTE_BORDER);
  const part = expectDefined(
    popup.querySelector<HTMLElement>('[data-part="thickness"]') ?? undefined,
    "the Thickness row",
  );
  const slider = expectDefined(
    part.querySelector("input") ?? undefined,
    "the slider",
  );
  const from = state.log().length;
  // Through the slider's stops (#216): the fourth is 4, the fifth 6.
  slideTo(slider, 3);
  slideTo(slider, 4);
  await animationFrames(2);
  expectSameList(runsSince(state, from), [], "nothing sent while it moves");
  part.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  await animationFrames(2);
  expectSameList(runsSince(state, from), [], "kept, not yet sent, when let go");
  // Moved again, then Escape before letting go.
  slideTo(slider, 7);
  slider.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  part.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  await animationFrames(3);
  expectSameList(runsSince(state, from), [], "nothing sent");
  expectTrue(openPopup() !== undefined, "the popover still open");
  // Closing it sends the value let go, 6, as one change.
  await closeStylePopover();
  await waitUntil(
    () => state.block("kind-note")?.style.borderWidth === 6,
    "the border 6 thick",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change as it closed");
  await toolbarAtRest();
}

/**
 * A sticky at the canvas's top: the bar sits below it, and its palette opens above the bar.
 */
export async function popoverAboveWhenBarBelow(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "kind-sticky");
  // At 200% the sticky is tall enough for its palette above the bar, over the sticky.
  await showAt(state, "kind-sticky", {
    x: state.canvas.clientWidth / 2 - 200,
    y: 4,
  }, 2);
  expectEqual(
    toolbarElement().dataset["side"],
    "below",
    "the bar below the sticky",
  );
  // The bar glided to the camera's new place; its popup is measured against it at rest.
  await toolbarAtRest();
  const popup = await openWithPointer(STICKY_COLOR);
  expectHung(popup, STICKY_COLOR, "above");
  await closeWithPress(state);
}

/**
 * Closes an open popup with a press on an empty part of the board.
 */
async function closeWithPress(state: HarnessState): Promise<void> {
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.emptyPoint(), "an empty point"),
  );
  await waitUntil(() => openPopup() === undefined, "closed by a press");
}
