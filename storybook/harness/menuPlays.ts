/// <reference lib="dom" />
/**
 * @module
 * The right-click menu's plays (#77), on the real board with the app's menu: a right-click, the
 * toolbar's More and Shift F10 open the same rows for a block, in the reference whiteboard's order;
 * the empty board opens its own menu, whose Add submenu is walked with the arrow keys, its one tab
 * stop following the keys (#1433); Delete runs one command; and a right drag pans and opens
 * nothing.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { expectFocusKept } from "./focusKept.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  pointerStep,
  pressKey,
  rightClickOnCanvas,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince, toolbarAtRest, toolbarControl, toolbarShown } from "./toolbarPlays.ts";

/**
 * The open menu's panels: the menu itself first, then any submenu open from it.
 */
export function menuPanels(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-menu-panel]")];
}

/**
 * Whether a menu is open.
 */
export function menuOpen(): boolean {
  return document.querySelector('[role="menu"]') !== null;
}

/**
 * A menu panel's own rows, in order: not the rows of a submenu open inside it.
 */
function ownRows(panel: HTMLElement | undefined): HTMLElement[] {
  if (panel === undefined) return [];
  const owner = panel.querySelector("[data-owner]")?.getAttribute("data-owner") ?? "";
  return [...panel.querySelectorAll<HTMLElement>(`[data-owner="${CSS.escape(owner)}"]`)];
}

/**
 * The label a menu row shows.
 */
function labelOf(row: Element): string {
  return row.querySelector(".nui-menu__text")?.textContent?.trim() ?? "";
}

/**
 * The labels of a menu panel's rows, in order.
 */
export function rowLabels(panel: HTMLElement | undefined): string[] {
  return ownRows(panel).map(labelOf);
}

/**
 * Waits until a submenu panel has one row in the tab order, the row labeled `label` (#1433): the
 * kit gives a submenu none, so a submenu that scrolls gave the keyboard no reach to its scroll as
 * assistive technology and the accessibility check read it.
 */
export async function expectOneTabStop(
  panel: HTMLElement | undefined,
  label: string,
  what: string,
): Promise<void> {
  const stops = () =>
    ownRows(panel).filter((row) => row.getAttribute("tabindex") === "0").map(labelOf);
  await waitUntil(
    () => stops().length === 1 && stops()[0] === label,
    `${what}: one row in the tab order, ${label} (it has ${stops().join(", ") || "none"})`,
  );
}

/**
 * The labels of the open menu's own rows.
 */
export function openMenuLabels(): string[] {
  return rowLabels(menuPanels()[0]);
}

/**
 * The labels of the open menu's own rows that can be pressed: a row that cannot apply is dimmed with
 * a reason and says `aria-disabled`, never hidden.
 */
export function openMenuLiveLabels(): string[] {
  return ownRows(menuPanels()[0]).filter((row) => row.getAttribute("aria-disabled") !== "true")
    .map(labelOf);
}

/**
 * The label of the row that has the keyboard.
 */
export function focusedLabel(): string {
  const row = document.activeElement?.closest("[data-owner]");
  return row?.querySelector(".nui-menu__text")?.textContent?.trim() ?? "";
}

/**
 * Presses a key on the row that has the keyboard, as the menu hears it.
 */
export async function pressInMenu(key: string): Promise<void> {
  const target = document.activeElement ?? document.body;
  const fields = { key, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", fields));
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(2);
}

/**
 * Closes the open menu with Escape and checks it went.
 */
async function closeMenu(): Promise<void> {
  await pressInMenu("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
}

/**
 * The middle of a block on the canvas.
 */
function middleOf(state: HarnessState, id: string): Point {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * A point on the left border of block `id` on the screen, midway down it: a frame is taken by its
 * name or its border, and a right click in its empty body is a click on the board (design S6).
 */
export function onLeftBorder(state: HarnessState, id: string): Point {
  const block = expectDefined(state.block(id), id);
  return boardToScreen(state.camera(), { x: block.x, y: block.y + block.h / 2 });
}

/**
 * A right-click on a block opens its menu with `expected` rows, the same rows the toolbar's More
 * and Shift F10 open, with the keyboard on the first row from the keyboard.
 */
export async function everyWayOpensTheSameMenu(
  id: string,
  expected: readonly string[],
  where: (state: HarnessState, id: string) => Point = middleOf,
): Promise<void> {
  const state = await settledHarness();
  await rightClickOnCanvas(state.canvas, where(state, id));
  await waitUntil(menuOpen, `the menu of ${id}`);
  expectSameList(state.selection(), [id], "the right-clicked block selected");
  expectSameList(openMenuLabels(), expected, `the right-click menu of ${id}`);
  await closeMenu();
  // The toolbar's More opens the same rows; the right-click left the block selected.
  await waitUntil(toolbarShown, "the toolbar over the block");
  const more = toolbarControl("more");
  // A press in the browser gives the button the keyboard, as `click()` alone does not.
  more.focus();
  more.click();
  await waitUntil(menuOpen, "the menu from More");
  // More holds the controls the bar folded away (a narrow bar), then the selection's menu.
  expectSameList(
    openMenuLabels().slice(-expected.length),
    expected,
    `More's menu of ${id}, after any folded controls`,
  );
  await closeMenu();
  expectFocusKept(more, "the menu from More", document.querySelector("[data-region]"));
  // Shift F10 opens them too, with the keyboard on the first row.
  await pressKey("F10", { shiftKey: true });
  await waitUntil(menuOpen, "the menu from Shift F10");
  expectSameList(openMenuLabels(), expected, `Shift F10's menu of ${id}`);
  await waitUntil(
    () => focusedLabel() === expected[0],
    "the keyboard on the first row",
  );
  await closeMenu();
}

/**
 * A right-click on a block opens its menu with `expected` rows and leaves it open over the
 * selected block, with the toolbar still shown under it, so the story ends showing the menu as a
 * person sees it (its screenshot is the menu's picture).
 */
export async function menuLeftOpen(
  id: string,
  expected: readonly string[],
): Promise<void> {
  const state = await settledHarness();
  await rightClickOnCanvas(state.canvas, middleOf(state, id));
  await waitUntil(menuOpen, `the menu of ${id}`);
  expectSameList(state.selection(), [id], "the right-clicked block selected");
  expectSameList(openMenuLabels(), expected, `the right-click menu of ${id}`);
  await waitUntil(toolbarShown, "the toolbar still shown under the menu");
  await toolbarAtRest();
  expectTrue(menuOpen(), "the menu still open");
}

/**
 * A block's menu with one row dimmed (#682): the row shows its whole label, nothing of it cut off
 * with an ellipsis, and its reason on a line of its own under it. A row that is lit runs once first
 * and so is dimmed when the menu opens again; one dimmed already is read as it is. `selection`
 * selects several blocks first.
 */
export async function dimmedRowShowsItsWholeLabel(
  id: string,
  label: string,
  reason: string,
  selection: readonly string[] = [],
): Promise<void> {
  const state = await settledHarness();
  // A selection of several blocks is made first, and a right click inside it keeps it.
  if (selection.length > 0) {
    state.select(selection);
    await animationFrames(2);
  }
  // Run once first, so the row has nothing left to do and is dimmed when the menu opens again.
  const first = await openRow(state, id, label);
  if (first.getAttribute("aria-disabled") !== "true") {
    first.click();
    await waitUntil(() => !menuOpen(), "the menu closed after the row ran");
  } else await closeMenu();
  const row = await openRow(state, id, label);
  expectTrue(row.getAttribute("aria-disabled") === "true", `${label} dimmed`);
  const text = expectDefined(
    row.querySelector<HTMLElement>(".nui-menu__text") ?? undefined,
    `${label}'s label`,
  );
  expectTrue(
    text.scrollWidth <= text.clientWidth + 1,
    `${label} whole, not cut off`,
  );
  const said = [...row.querySelectorAll<HTMLElement>("*")].find((part) =>
    part.children.length === 0 && part.textContent?.trim() === reason
  );
  const under = expectDefined(said, `the reason ${reason} on its own line`);
  expectTrue(
    under.getBoundingClientRect().top >=
      text.getBoundingClientRect().bottom - 1,
    "the reason under the label",
  );
  await closeMenu();
}

/**
 * The row labeled `label` of the menu a right-click on `id` opens, left open.
 */
export async function openRow(
  state: HarnessState,
  id: string,
  label: string,
): Promise<HTMLElement> {
  await rightClickOnCanvas(state.canvas, middleOf(state, id));
  await waitUntil(menuOpen, `the menu of ${id}`);
  const panel = expectDefined(menuPanels()[0], "the menu");
  return expectDefined(
    [...panel.querySelectorAll<HTMLElement>("[data-owner]")].find((each) =>
      each.querySelector(".nui-menu__text")?.textContent?.trim() === label
    ),
    `the ${label} row`,
  );
}

/**
 * A mixed selection's menu holds only what every selected block can do.
 */
export async function mixedSelectionMenu(
  ids: readonly string[],
  expected: readonly string[],
): Promise<void> {
  const state = await settledHarness();
  state.select(ids);
  await animationFrames(2);
  await rightClickOnCanvas(state.canvas, middleOf(state, ids[0] ?? ""));
  await waitUntil(menuOpen, "the menu of the selection");
  expectSameList(
    state.selection(),
    ids,
    "a right-click inside the selection keeps it",
  );
  expectSameList(openMenuLabels(), expected, "the mixed selection's menu");
  await closeMenu();
}

/**
 * The empty board's menu: Paste here first, then Paste in place and Select all, the Add submenu
 * opened with the right arrow and its rows walked with the down arrow, the left arrow back to Add,
 * and Escape out.
 */
export async function emptyBoardMenuWalkedByKeys(): Promise<void> {
  const state = await settledHarness();
  await openEmptyBoardMenu(state);
  // Then the keyboard walks it: down to Add, into its submenu and back out.
  await waitUntil(
    () => focusedLabel() === "Paste here",
    "the keyboard on Paste here",
  );
  await walkTheBoardMenu();
}

/**
 * A right-click on the empty board opens the board's own menu, in its order, with nothing selected.
 */
async function openEmptyBoardMenu(state: HarnessState): Promise<void> {
  // Pick a point with no block, so the menu is the board's and not a block's.
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  await rightClickOnCanvas(state.canvas, empty);
  await waitUntil(menuOpen, "the board's menu");
  expectSameList(
    state.selection(),
    [],
    "a right-click on the empty board clears the selection",
  );
  expectSameList(
    openMenuLabels(),
    [
      "Paste here",
      "Paste in place",
      "Select all",
      "Add",
      "Add comment",
      "Zoom to fit",
      "Zoom to 100%",
      "Set start view",
      "Import",
      "Templates",
      "Export board",
      "Keyboard shortcuts",
    ],
    "the board's menu",
  );
}

/**
 * Walks the open board menu by the keyboard: down to Add, into its submenu, down one row, back
 * out to Add, and Escape.
 */
async function walkTheBoardMenu(): Promise<void> {
  // Down through the first three rows to Add, checking where the keyboard is at each step.
  await pressInMenu("ArrowDown");
  expectSameList(
    [focusedLabel()],
    ["Paste in place"],
    "the row after Paste here",
  );
  await pressInMenu("ArrowDown");
  expectSameList(
    [focusedLabel()],
    ["Select all"],
    "the row after Paste in place",
  );
  await pressInMenu("ArrowDown");
  expectSameList([focusedLabel()], ["Add"], "the row after Select all");
  await pressInMenu("ArrowRight");
  await waitUntil(() => menuPanels().length === 2, "the Add submenu open");
  expectSameList(
    rowLabels(menuPanels()[1]),
    [
      "Note here",
      "Sticky here",
      "Frame here",
      "Shape here",
      "Text block here",
      "Stamp here",
      "Table here",
      "Mermaid diagram here",
      "New sub board",
      "Link a board",
      "Image",
    ],
    "Add",
  );
  await waitUntil(
    () => focusedLabel() === "Note here",
    "the keyboard in the submenu",
  );
  await expectOneTabStop(menuPanels()[1], "Note here", "the Add submenu");
  await pressInMenu("ArrowDown");
  expectSameList([focusedLabel()], ["Sticky here"], "the second row of Add");
  await expectOneTabStop(menuPanels()[1], "Sticky here", "the Add submenu walked down");
  await pressInMenu("ArrowLeft");
  await waitUntil(() => menuPanels().length === 1, "the submenu closed");
  expectSameList([focusedLabel()], ["Add"], "the keyboard back on Add");
  await closeMenu();
}

/**
 * Add > Sticky here from the empty board's menu adds one sticky where the menu was opened.
 */
export async function addStickyHere(): Promise<void> {
  const state = await settledHarness();
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  const before = state.blocks().length;
  await rightClickOnCanvas(state.canvas, empty);
  await waitUntil(menuOpen, "the board's menu");
  // Past Paste here, Paste in place and Select all to Add.
  await pressInMenu("ArrowDown");
  await pressInMenu("ArrowDown");
  await pressInMenu("ArrowDown");
  await pressInMenu("ArrowRight");
  await waitUntil(() => focusedLabel() === "Note here", "the Add submenu");
  await pressInMenu("ArrowDown");
  await pressInMenu("Enter");
  await waitUntil(() => state.blocks().length === before + 1, "a block added");
  const added = expectDefined(state.blocks().at(-1), "the block added");
  expectSameList([added.kind], ["sticky"], "the kind added");
  // A new sticky waits selected, its handles showing, for typing to open its text (design T7,
  // the reference whiteboard): no editor opens by itself.
  await waitUntil(
    () => state.selection().includes(added.id),
    "the new sticky selected",
  );
  expectEqual(state.edit().phase, "idle", "no editor opened by itself");
}

/**
 * Delete in a block's menu runs one change of one command and takes the block away.
 */
export async function deleteFromTheMenu(id: string): Promise<void> {
  const state = await settledHarness();
  await rightClickOnCanvas(state.canvas, middleOf(state, id));
  await waitUntil(menuOpen, `the menu of ${id}`);
  const from = state.log().length;
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find((element) => element.querySelector(".nui-menu__text")?.textContent?.trim() === "Delete");
  expectDefined(row, "the Delete row").click();
  await waitUntil(() => state.block(id) === undefined, `${id} removed`);
  expectSameList(
    runsSince(state, from),
    ["board.block.remove"],
    "the change Delete ran",
  );
  await waitUntil(() => !menuOpen(), "the menu closed after Delete");
}

/**
 * A right press that travels 10 pixels pans the board and opens no menu.
 */
export async function rightDragOpensNothing(): Promise<void> {
  const state = await settledHarness();
  const from = expectDefined(state.emptyPoint(), "a point on the empty board");
  const camera = state.camera();
  pointerStep(state.canvas, "pointerdown", from, 2);
  pointerStep(state.canvas, "pointermove", { x: from.x + 10, y: from.y }, 2);
  pointerStep(state.canvas, "pointerup", { x: from.x + 10, y: from.y }, 2);
  state.canvas.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  await animationFrames(3);
  expectTrue(!menuOpen(), "no menu after a right drag");
  expectTrue(state.camera().x !== camera.x, "the board panned");
  // A plain left click still works afterwards.
  await clickOnCanvas(state.canvas, from);
}
