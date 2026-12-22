/// <reference lib="dom" />
/**
 * @module
 * Align on the context toolbar (#89), on the sticky colors board: three stickies selected show
 * Align, whose menu lines them up on their left edges in one change and then spaces them evenly
 * down in another, the positions checked; one sticky selected shows no Align, and two show its
 * distribute rows dimmed; the sticky shape menu opened from the keyboard while Align's is open
 * takes the keyboard; and the reference whiteboard's keys (#1307): Alt+A lines three stickies up on
 * the left and Alt+Shift+V spaces them down, each one change that one Ctrl+Z takes back, the menu's
 * rows show the keys, and Alt+A over one sticky says to select two or more and moves nothing.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarElement,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The Align cell.
 */
const ALIGN = "layout.align.align";

/**
 * Selects `ids` and waits for the bar over them.
 */
async function selectAndWait(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  state.select(ids);
  await waitUntil(toolbarShown, "the toolbar over the selection");
  await toolbarAtRest();
}

/**
 * A menu row's accessible name: the tiles of Align's popover are icon only, each named by its
 * `aria-label` (#1737), and a labeled row by its words.
 */
function rowName(row: HTMLElement): string {
  return row.getAttribute("aria-label") ?? (row.textContent ?? "").trim();
}

/**
 * Opens the Align menu with the pointer and answers its row named `label`.
 */
async function alignRow(label: string): Promise<HTMLElement> {
  toolbarControl(ALIGN).dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
  );
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    "the Align menu",
  );
  await animationFrames(2);
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find((each) => rowName(each).startsWith(label));
  expectTrue(row !== undefined, `the ${label} row`);
  return row;
}

/**
 * Three stickies lined up on the left, then spaced evenly down, each one change.
 */
export async function alignThenDistribute(): Promise<void> {
  const state = await settledHarness();
  const ids = ["sticky-gray", "sticky-pink", "sticky-b"];
  await selectAndWait(state, ids);
  expectTrue(toolbarControls().includes(ALIGN), "Align over three stickies");
  const from = state.log().length;
  (await alignRow("Align left")).click();
  await waitUntil(
    () => ids.every((id) => state.block(id)?.x === 0),
    "all on the left edge",
  );
  expectSameList(runsSince(state, from), ["board.block.align"], "one change");
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "the menu closed",
  );
  // Spaced down: 0 to 720, three of 200, gaps of 60, so the middle one at 260.
  (await alignRow("Distribute vertically")).click();
  await waitUntil(
    () => state.block("sticky-pink")?.y === 260,
    "the middle one moved",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.align", "board.block.distribute"],
    "one change each",
  );
  expectSameList(
    ids.map((id) => state.block(id)?.y),
    [0, 260, 520],
    "evenly down",
  );
  await toolbarAtRest();
}

/**
 * One sticky: no Align. Two: Align with its distribute rows dimmed.
 */
export async function alignNeedsTwo(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, ["sticky-b"]);
  expectTrue(!toolbarControls().includes(ALIGN), "no Align over one sticky");
  await selectAndWait(state, ["sticky-b", "sticky-c"]);
  const row = await alignRow("Distribute horizontally");
  expectEqual(
    row.getAttribute("aria-disabled"),
    "true",
    "distribute dimmed below three",
  );
  const menu = toolbarElement().querySelector("[data-toolbar-popup]");
  expectTrue(menu !== null, "the menu in the bar's popup");
  await toolbarAtRest();
}

/**
 * With Match size held back (ADR-0421): two stickies selected still show Align, whose menu offers
 * its aligning rows and no Match width, Match height or Match size. The open case is the Align
 * menu of `alignNeedsTwo`'s board in a development run, where the three tiles are among the rows.
 */
export async function alignMatchSizeHeld(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, ["sticky-b", "sticky-c"]);
  await alignRow("Align left");
  const names = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(rowName);
  expectTrue(names.length > 1, `the menu offers rows: ${names.join(", ")}`);
  expectTrue(
    names.every((name) => !name.toLowerCase().includes("match")),
    `no Match size row among ${names.join(", ")}`,
  );
  await toolbarAtRest();
}

/**
 * The menu the keyboard is in now, or null.
 */
function keyboardMenu(): Element | null {
  return document.activeElement?.closest('[role="menu"]') ?? null;
}

/**
 * The sticky size menu opened from the keyboard while the Align menu is open takes the keyboard
 * on its own rows, as it does with nothing open (#1244): the bar draws the new popup anew. The
 * shape is not a bar cell now (`docs/product/blocks/sticky.md` section 6: it is the menu's Shape
 * row), so the size cell stands for "another menu".
 */
export async function anotherMenuByKeyboard(): Promise<void> {
  const state = await settledHarness();
  await selectAndWait(state, ["sticky-b", "sticky-c"]);
  await alignRow("Align left");
  const size = toolbarControl("sticky.size.size");
  size.focus();
  // A click with no pointer behind it (detail 0) is the one Enter makes.
  size.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
  await waitUntil(
    () => size.getAttribute("aria-expanded") === "true",
    "the sticky size menu open",
  );
  await waitUntil(() => keyboardMenu() !== null, "the keyboard in the sticky size menu");
  const rows = [...(keyboardMenu()?.querySelectorAll('[role^="menuitem"]') ?? [])]
    .map((row) => (row.textContent ?? "").trim());
  expectTrue(rows.includes("M"), "the keyboard is in the size menu, not Align's");
}

/**
 * One key event on the window, as a keyboard sends it, with the modifiers held.
 */
function keyEvent(
  type: "keydown" | "keyup",
  key: string,
  code: string,
  held: { readonly alt: boolean; readonly shift: boolean },
): void {
  const fields = { key, code, altKey: held.alt, shiftKey: held.shift };
  globalThis.dispatchEvent(new KeyboardEvent(type, { ...fields, bubbles: true, cancelable: true }));
}

/**
 * Alt, with Shift when `shift`, held down around the letter `key` on its physical key `code`,
 * then let go, as a person presses Alt+A or Alt+Shift+V (#1307).
 */
async function pressAlt(key: string, code: string, shift = false): Promise<void> {
  keyEvent("keydown", "Alt", "AltLeft", { alt: true, shift: false });
  if (shift) keyEvent("keydown", "Shift", "ShiftLeft", { alt: true, shift: true });
  keyEvent("keydown", key, code, { alt: true, shift });
  keyEvent("keyup", key, code, { alt: true, shift });
  if (shift) keyEvent("keyup", "Shift", "ShiftLeft", { alt: true, shift: false });
  keyEvent("keyup", "Alt", "AltLeft", { alt: false, shift: false });
  await animationFrames(2);
}

/**
 * What the status line said since log entry `from`.
 */
function saidSince(state: HarnessState, from: number): string[] {
  return state.log().slice(from).flatMap((entry) => entry.kind === "say" ? [entry.message] : []);
}

/**
 * The row of the open menu whose words start with `label`.
 */
function openRow(label: string): HTMLElement {
  return expectDefined(
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((each) => rowName(each).startsWith(label)),
    `the ${label} row`,
  );
}

/**
 * The reference whiteboard's keys (#1307): the Align menu's rows show Alt A and Alt Shift V; Alt+A
 * lines three stickies up on the left and Alt+Shift+V spaces them down, each one change, and one
 * Ctrl+Z takes the spacing back; Alt+A over one sticky says to select two or more and moves
 * nothing.
 */
export async function alignByKeys(): Promise<void> {
  const state = await settledHarness();
  const ids = ["sticky-gray", "sticky-pink", "sticky-b"];
  await selectAndWait(state, ids);
  await alignRow("Align left");
  expectEqual(openRow("Align left").getAttribute("aria-keyshortcuts"), "Alt+A", "Alt A shown");
  expectEqual(
    openRow("Distribute vertically").getAttribute("aria-keyshortcuts"),
    "Alt+Shift+V",
    "Alt Shift V shown",
  );
  // Every row's words show whole beside its key.
  for (const text of document.querySelectorAll<HTMLElement>('[role="menu"] .nui-menu__text')) {
    expectTrue(text.scrollWidth <= text.clientWidth, `"${text.textContent}" shown whole`);
  }
  await pressKey("Escape");
  await waitUntil(() => document.querySelector('[role="menu"]') === null, "the menu closed");
  await selectAndWait(state, ids);
  const from = state.log().length;
  await pressAlt("a", "KeyA");
  await waitUntil(() => ids.every((id) => state.block(id)?.x === 0), "all on the left edge");
  expectSameList(runsSince(state, from), ["board.block.align"], "one change");
  const before = state.block("sticky-pink")?.y;
  await pressAlt("V", "KeyV", true);
  await waitUntil(() => state.block("sticky-pink")?.y === 260, "the middle one moved");
  expectSameList(
    runsSince(state, from),
    ["board.block.align", "board.block.distribute"],
    "one change each",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("sticky-pink")?.y === before,
    "one undo takes the spacing back",
  );
  expectTrue(ids.every((id) => state.block(id)?.x === 0), "the alignment kept");
  // One sticky: Alt+A says what it needs and sends nothing.
  await selectAndWait(state, ["sticky-c"]);
  const one = state.log().length;
  await pressAlt("a", "KeyA");
  await waitUntil(
    () => saidSince(state, one).includes("Select two or more blocks"),
    "the status line asking for two or more",
  );
  expectSameList(runsSince(state, one), [], "nothing sent for one sticky");
  await toolbarAtRest();
}
