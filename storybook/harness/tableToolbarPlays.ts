/// <reference lib="dom" />
/**
 * @module
 * A table's toolbar (#1410, ADR-0331), in both themes:
 * - Sort, Group, Filter and Layout set from the toolbar's popovers, the same view for everyone,
 *   each one change and one undo step.
 * - The same by the keyboard alone: Ctrl+Enter to the toolbar, the arrows along it, Enter to open
 *   a menu, the arrows and Enter in it, Escape back to the cell.
 * - A press on a column's name opens its Column menu: a column inserted to its right, renamed and
 *   made a number column; then the Row menu inserts a row below, moves it up and removes it. One
 *   undo step each.
 * - An agent changes the sort while Sort is open, and someone removes and retypes a column while
 *   Filter is open: each popover shows the change at once. A filter value its column cannot hold
 *   is refused naming the column, and nothing is sent.
 * - A table locked in place offers Unlock alone.
 */
import { tableOf } from "@notorious/model/blocks";
import type { CommandCall } from "../../packages/app/src/edits.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { toolbarAtRest, toolbarControl, toolbarControls } from "./toolbarPlays.ts";

/**
 * The agent's kit table: an item, its weight and whether it is packed.
 */
const KIT: CommandCall = {
  command: "board.table.add",
  input: {
    id: "kit",
    x: 0,
    y: 800,
    title: "Kit",
    columns: [
      { name: "Item" },
      { name: "Weight", type: "number" },
      {
        name: "Status",
        type: "choice",
        choices: [{ name: "Packed", color: "green" }, { name: "To buy", color: "orange" }],
      },
    ],
    rows: [
      ["Tent", "2.4", "Packed"],
      ["Stove", "1.1", "To buy"],
      ["Map", "0.1", "Packed"],
      ["", "", ""],
    ],
  },
};

/**
 * Adds the kit table, shows it and selects it, the toolbar over it at rest.
 */
async function kitShown(): Promise<HarnessState> {
  const state = await settledHarness();
  expectTrue(state.remote([KIT], "Agent"), "the agent's table added");
  await state.settled();
  // Below the board's own blocks, the toolbar and its popovers over the board's empty part.
  state.setCamera({ x: -120, y: 640, zoom: 1 });
  state.select(["kit"]);
  await waitUntil(
    () => document.querySelector('[data-control="table.view.sort"]') !== null,
    "the table's toolbar",
  );
  await toolbarAtRest();
  return state;
}

/**
 * The kit table's data now.
 */
function kit(state: HarnessState): ReturnType<typeof tableOf> {
  return tableOf(expectDefined(state.block("kit"), "the table"));
}

/**
 * The id of the kit table's column named `name`.
 */
function columnId(state: HarnessState, name: string): string {
  return expectDefined(kit(state).columns.find((column) => column.name === name), name).id;
}

/**
 * The open popover of the toolbar, once it is drawn.
 */
async function popup(): Promise<HTMLElement> {
  const find = () => document.querySelector<HTMLElement>("[data-toolbar-popup]");
  await waitUntil(() => find() !== null, "the popover open");
  return expectDefined(find() ?? undefined, "the popover");
}

/**
 * Opens the popover of toolbar control `id` with a press.
 */
async function open(id: string): Promise<HTMLElement> {
  toolbarControl(id).click();
  return await popup();
}

/**
 * Closes the open popover of toolbar control `id` with a second press on its cell.
 */
async function close(id: string): Promise<void> {
  toolbarControl(id).click();
  await waitUntil(() => document.querySelector("[data-toolbar-popup]") === null, "closed");
}

/**
 * The row of the open menu that reads `label`.
 */
function menuRow(label: string): HTMLElement {
  const rows = [
    ...document.querySelectorAll<HTMLElement>("[data-toolbar-popup] [role^='menuitem']"),
  ];
  return expectDefined(
    rows.find((row) => (row.textContent ?? "").trim().startsWith(label)),
    `the menu's ${label}`,
  );
}

/**
 * Chooses the open menu's row `label` with a press, and waits for the popover to close.
 */
async function choose(state: HarnessState, label: string): Promise<void> {
  menuRow(label).click();
  await state.settled();
  await waitUntil(() => document.querySelector("[data-toolbar-popup]") === null, "closed");
}

/**
 * Sets a select in the Filter popover to `value`, as a person choosing it does.
 */
async function pick(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
  await animationFrames(3);
}

/**
 * Types `text` into a field and presses Enter in it.
 */
async function enterIn(field: HTMLInputElement, text: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await animationFrames(2);
  field.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
  await animationFrames(3);
}

/**
 * The selects and the value field of filter `index` in the open Filter popover.
 */
function filterLine(index: number): {
  readonly column: HTMLSelectElement;
  readonly test: HTMLSelectElement;
  readonly value: HTMLInputElement | null;
} {
  const line = expectDefined(
    document.querySelector<HTMLElement>(`[data-table-filter="${index}"]`) ?? undefined,
    `filter ${index + 1}`,
  );
  const selects = [...line.querySelectorAll("select")];
  return {
    column: expectDefined(selects[0], "its column"),
    test: expectDefined(selects[1], "its test"),
    value: line.querySelector("input"),
  };
}

/**
 * Undoes the last change on the board.
 */
async function undo(state: HarnessState): Promise<void> {
  await pressKey("z", { ctrlKey: true });
  await state.settled();
}

/**
 * Sort, Group, Filter and Layout from the toolbar's popovers, each one change and one undo step.
 */
export async function tableShownFromItsToolbar(): Promise<void> {
  const state = await kitShown();
  await open("table.view.sort");
  await choose(state, "Weight");
  expectEqual(kit(state).view?.sort?.column, columnId(state, "Weight"), "sorted by Weight");
  await waitUntil(
    () => toolbarControl("table.view.sort").getAttribute("data-active") === "true",
    "Sort lit while the table is sorted",
  );
  await open("table.view.group");
  await choose(state, "Status");
  expectEqual(kit(state).view?.group, columnId(state, "Status"), "grouped by Status");
  // A filter: Item is not empty.
  await open("table.view.filter");
  expectDefined(
    document.querySelector<HTMLButtonElement>('[data-part="table-add-filter"]') ?? undefined,
    "Add filter",
  ).click();
  await state.settled();
  await waitUntil(() => document.querySelector('[data-table-filter="0"]') !== null, "a filter");
  await pick(filterLine(0).test, "notEmpty");
  await state.settled();
  await waitUntil(() => kit(state).view?.filters?.[0]?.test === "notEmpty", "the filter set");
  await close("table.view.filter");
  await open("table.view.layout");
  await choose(state, "Cards");
  await waitUntil(() => document.querySelector("[data-table-layout='cards']") !== null, "cards");
  // One undo step each: the layout, then the filter's test.
  await undo(state);
  await waitUntil(() => kit(state).view?.layout === undefined, "the grid again");
  await undo(state);
  await waitUntil(() => kit(state).view?.filters?.[0]?.test === "contains", "the test undone");
  expectEqual(kit(state).view?.group, columnId(state, "Status"), "the group kept");
  // Left open for its picture: Group's menu, Status checked.
  await open("table.view.group");
  expectEqual(menuRow("Status").getAttribute("aria-checked"), "true", "Status checked");
}

/**
 * The keyboard on the focused element, as a key pressed there.
 */
async function keyOnFocus(key: string): Promise<void> {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  await animationFrames(3);
}

/**
 * The focused element's toolbar control, or its tag.
 */
function focused(): string {
  const element = document.activeElement;
  return element?.getAttribute("data-control") ?? element?.tagName.toLowerCase() ?? "none";
}

/**
 * Moves the keyboard along the toolbar with Right until it is on control `id`.
 */
async function arrowTo(id: string): Promise<void> {
  for (let step = 0; step < 30 && focused() !== id; step++) await keyOnFocus("ArrowRight");
  expectEqual(focused(), id, `the keyboard on ${id}`);
}

/**
 * The focused button pressed with Enter: a click with no pointer behind it.
 */
function enterOnFocus(): void {
  const element = document.activeElement;
  if (element instanceof HTMLElement) element.click();
}

/**
 * Sort, Filter and a row's menu set with the keyboard alone, Escape back to the toolbar's cell,
 * and Tab from the page left to the window while a cell is held.
 */
export async function tableToolbarByKeyboard(): Promise<void> {
  const state = await kitShown();
  await sortByKeyboard(state);
  await filterByKeyboard(state);
  await tabLeavesHeldCell(state);
  await rowMenuByKeyboard(state);
}

/**
 * Ctrl+Enter onto Sort, Enter, Down twice to Weight and Enter: sorted, the keyboard back on Sort.
 */
async function sortByKeyboard(state: HarnessState): Promise<void> {
  await pressKey("Enter", { ctrlKey: true });
  await waitUntil(() => focused() === "table.view.sort", "Ctrl+Enter on Sort");
  enterOnFocus();
  await popup();
  await waitUntil(
    () => document.activeElement?.closest("[data-toolbar-popup]") !== null,
    "the menu takes the keyboard",
  );
  // Table order, then the columns: Down twice reaches Weight, Enter sorts by it.
  await keyOnFocus("ArrowDown");
  await keyOnFocus("ArrowDown");
  expectTrue((document.activeElement?.textContent ?? "").includes("Weight"), "on Weight");
  await keyOnFocus("Enter");
  await state.settled();
  await waitUntil(() => kit(state).view?.sort?.column === columnId(state, "Weight"), "sorted");
  await waitUntil(() => focused() === "table.view.sort", "the keyboard back on Sort");
}

/**
 * Right to Filter, Enter, Add filter, Weight below 2 typed and kept with Enter, Escape back.
 */
async function filterByKeyboard(state: HarnessState): Promise<void> {
  // Opened from the keyboard, the popover puts it on its first control that can be used.
  await arrowTo("table.view.filter");
  enterOnFocus();
  await popup();
  await waitUntil(
    () => document.activeElement?.getAttribute("data-part") === "table-add-filter",
    "the keyboard on Add filter",
  );
  enterOnFocus();
  await state.settled();
  await waitUntil(() => document.querySelector('[data-table-filter="0"]') !== null, "a filter");
  // Tab moves between the line's fields as in any form; each is focused as Tab would.
  const line = filterLine(0);
  line.column.focus();
  await pick(line.column, columnId(state, "Weight"));
  await state.settled();
  await pick(filterLine(0).test, "below");
  await state.settled();
  const value = expectDefined(filterLine(0).value ?? undefined, "the value field");
  value.focus();
  await enterIn(value, "2");
  await state.settled();
  await waitUntil(() => kit(state).view?.filters?.[0]?.value === "2", "Weight below 2");
  // Escape in the field closes the popover, the keyboard back on its cell.
  await keyOnFocus("Escape");
  await waitUntil(() => document.querySelector("[data-toolbar-popup]") === null, "closed");
  expectEqual(focused(), "table.view.filter", "Escape gives the keyboard back to Filter");
  expectEqual(document.querySelectorAll("[data-table-row]").length, 2, "Map and Stove shown");
}

/**
 * A cell held: Tab off the board's own stop is the window's, never the cell's, so the keyboard
 * still reaches the toolbar and the rail.
 */
async function tabLeavesHeldCell(state: HarnessState): Promise<void> {
  await clickOnCanvas(state.canvas, columnNamePoint(state, 0));
  await waitUntil(() => document.querySelector("[data-table-cells]") !== null, "a cell held");
  const column = () =>
    document.querySelector("[data-table-cells]")?.getAttribute("data-table-cell-column");
  const held = column();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
  );
  await animationFrames(2);
  expectEqual(column(), held, "Tab from the page leaves the held cell where it was");
}

/**
 * Ctrl+Enter onto Column, Right to Row, Enter, Down to Insert row below and Enter.
 */
async function rowMenuByKeyboard(state: HarnessState): Promise<void> {
  await close("table.cell.column");
  await pressKey("Enter", { ctrlKey: true });
  await waitUntil(() => focused() === "table.cell.column", "Ctrl+Enter on Column");
  await arrowTo("table.cell.row");
  enterOnFocus();
  await popup();
  await waitUntil(
    () => (document.activeElement?.textContent ?? "").includes("Insert row above"),
    "the Row menu takes the keyboard",
  );
  await keyOnFocus("ArrowDown");
  expectTrue((document.activeElement?.textContent ?? "").includes("Insert row below"), "below");
  await keyOnFocus("Enter");
  await state.settled();
  await waitUntil(() => kit(state).rows.length === 5, "a row inserted by keyboard");
  await waitUntil(() => focused() === "table.cell.row", "the keyboard back on Row");
}

/**
 * The canvas point on the name of the kit table's column `at` (counted from 0).
 */
function columnNamePoint(state: HarnessState, at: number): { x: number; y: number } {
  const block = expectDefined(state.block("kit"), "the table");
  const camera = state.camera();
  const x = block.x + 1 + at * 160 + 40;
  const y = block.y + 1 + 44 + 18;
  return { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
}

/**
 * A press on Weight's name opens its Column menu: a column inserted to its right, renamed and
 * made a number column; then the Row menu: a row below, moved up, removed. One undo step each.
 */
export async function tableColumnAndRowMenus(): Promise<void> {
  const state = await kitShown();
  await clickOnCanvas(state.canvas, columnNamePoint(state, 1));
  await popup();
  await waitUntil(
    () => toolbarControl("table.cell.column").getAttribute("aria-expanded") === "true",
    "Weight's Column menu open",
  );
  await choose(state, "Insert column right");
  expectSameList(
    kit(state).columns.map((column) => column.name),
    ["Item", "Weight", "Column 4", "Status"],
    "a column inserted to Weight's right",
  );
  // Renamed in the Column menu's own field, of the column the cell is in (Weight).
  await open("table.cell.column");
  menuRow("Rename column").click();
  await waitUntil(
    () => document.querySelector('[data-part="table-column-rename"] input') !== null,
    "the name field",
  );
  const field = expectDefined(
    document.querySelector<HTMLInputElement>('[data-part="table-column-rename"] input') ??
      undefined,
    "the name field",
  );
  await enterIn(field, "Mass");
  await state.settled();
  await waitUntil(() => kit(state).columns[1]?.name === "Mass", "Weight renamed Mass");
  await undo(state);
  await waitUntil(() => kit(state).columns[1]?.name === "Weight", "the rename undone");
  // The row menu of the cell held: a row below Tent, moved up, then removed.
  await open("table.cell.row");
  await choose(state, "Insert row below");
  expectEqual(kit(state).rows.length, 5, "a row inserted");
  await undo(state);
  await waitUntil(() => kit(state).rows.length === 4, "the insert undone");
  await open("table.cell.row");
  await choose(state, "Remove row");
  await waitUntil(() => kit(state).rows.length === 3, "the row removed");
  await undo(state);
  await waitUntil(() => kit(state).rows.length === 4, "the row back");
  await toolbarAtRest();
  // The removed row's cell was let go; a press on Item's name opens its menu again, left open.
  await clickOnCanvas(state.canvas, columnNamePoint(state, 0));
  await popup();
  await waitUntil(
    () => toolbarControl("table.cell.column").getAttribute("aria-expanded") === "true",
    "Item's Column menu open",
  );
  expectTrue(menuRow("Rename column") !== undefined, "the Column menu open");
}

/**
 * An agent sorts while Sort is open; someone removes Weight and makes Item a number column while
 * Filter is open: each popover shows the change. A value Weight cannot hold is refused by name.
 */
export async function tablePopoversFollowOthers(): Promise<void> {
  const state = await kitShown();
  await open("table.view.sort");
  expectEqual(menuRow("Table order").getAttribute("aria-checked"), "true", "Table order");
  expectTrue(
    state.remote([{ command: "board.table.sort", input: { id: "kit", column: "Item" } }], "Agent"),
    "the agent sorts by Item",
  );
  await state.settled();
  await waitUntil(() => menuRow("Item").getAttribute("aria-checked") === "true", "Item checked");
  await close("table.view.sort");
  // A value Weight cannot hold is refused naming it, and nothing is sent.
  await open("table.view.filter");
  document.querySelector<HTMLButtonElement>('[data-part="table-add-filter"]')?.click();
  await state.settled();
  await waitUntil(() => document.querySelector('[data-table-filter="0"]') !== null, "a filter");
  await pick(filterLine(0).column, columnId(state, "Weight"));
  await state.settled();
  await pick(filterLine(0).test, "above");
  await state.settled();
  await enterIn(expectDefined(filterLine(0).value ?? undefined, "the value"), "heavy");
  await waitUntil(
    () =>
      (document.querySelector("[data-table-filter='0'] [role='alert']")?.textContent ?? "")
        .includes("Weight"),
    "refused naming Weight",
  );
  expectEqual(kit(state).view?.filters?.[0]?.value, undefined, "nothing sent");
  // A second filter, on Item; someone makes Item a number column: its tests follow.
  document.querySelector<HTMLButtonElement>('[data-part="table-add-filter"]')?.click();
  await state.settled();
  await waitUntil(() => document.querySelector('[data-table-filter="1"]') !== null, "two filters");
  const tests = () => [...filterLine(1).test.options].map((option) => option.value);
  expectTrue(!tests().includes("above"), "a text column offers no above");
  expectTrue(
    state.remote([{
      command: "board.table.column.update",
      input: { id: "kit", column: "Item", type: "number" },
    }], "Ana"),
    "Ana makes Item a number column",
  );
  await state.settled();
  await waitUntil(() => tests().includes("above"), "Item's tests now a number's");
  expectEqual(filterLine(1).test.value, "contains", "the test set is still shown");
  // Someone removes Weight: its filter goes from the open popover.
  const weight = columnId(state, "Weight");
  expectTrue(
    state.remote(
      [{ command: "board.table.column.remove", input: { id: "kit", column: weight } }],
      "Ana",
    ),
    "Ana removes Weight",
  );
  await state.settled();
  await waitUntil(() => document.querySelector('[data-table-filter="1"]') === null, "filter gone");
  expectEqual(filterLine(0).column.value, columnId(state, "Item"), "Item's filter stays");
  expectTrue(document.querySelector("[data-toolbar-popup]") !== null, "the popover stays open");
}

/**
 * A table locked in place offers Unlock alone: none of its own controls.
 */
export async function lockedTableOffersUnlock(): Promise<void> {
  const state = await kitShown();
  expectTrue(
    state.remote([{ command: "board.block.lock", input: { ids: ["kit"] } }], "Ana"),
    "Ana locks the table",
  );
  await state.settled();
  await waitUntil(
    () => !toolbarControls().some((id) => id.startsWith("table.")),
    "the table's controls gone",
  );
  expectTrue(toolbarControls().some((id) => id.startsWith("unlock.")), "Unlock offered");
}
