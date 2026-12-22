/// <reference lib="dom" />
/**
 * @module
 * A table's cells edited where they sit with the keyboard (#1409, ADR-0331), in both themes:
 * - A click on the selected table selects a cell; the arrows move it; a key typed replaces its
 *   text, Tab keeps it and moves on; Enter opens a choice cell, whose list narrows as it is typed
 *   and Enter picks; Escape lets the cell go. Each edit is one undo step, its typing sent as it
 *   happens.
 * - Text a column cannot hold is refused naming the column, the cell kept as it was, and Edit
 *   again opens it with the text kept; Escape in the editor puts the cell back.
 * - The editor stays where the cell is with the board far out, and typing there is saved.
 * - Someone else removes the row being typed in: the editor closes and offers the text back.
 */
import { gridPlaces, TABLE_BORDER_WIDTH, tableOf } from "@notorious/model/blocks";
import type { CommandCall } from "../../packages/app/src/edits.ts";
import { cellValue } from "../../packages/plugin-tables/src/cellReading.ts";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  pressKey,
  waitForSteadyCamera,
} from "./gestures.ts";

/**
 * The agent's packing table: an item, its weight, whether it is packed and when it is due.
 */
const PACKING: CommandCall = {
  command: "board.table.add",
  input: {
    id: "pack",
    x: 0,
    y: 0,
    title: "Packing",
    columns: [
      { name: "Item" },
      { name: "Weight", type: "number" },
      {
        name: "Status",
        type: "choice",
        choices: [{ name: "Packed", color: "green" }, { name: "To buy", color: "orange" }],
      },
      { name: "Due", type: "date" },
    ],
    rows: [["Tent", "2.4", "Packed", ""], ["Stove", "", "", ""], ["", "", "", ""]],
  },
};

/**
 * Adds the packing table, shows it at `zoom` and selects it.
 */
async function packingShown(zoom = 1): Promise<HarnessState> {
  const state = await settledHarness();
  expectTrue(state.remote([PACKING], "Agent"), "the agent's table added");
  await state.settled();
  state.setCamera({ x: -40, y: -40, zoom });
  state.select(["pack"]);
  await animationFrames(3);
  return state;
}

/**
 * The canvas point inside cell `row`, `column` (each counted from 0 in the grid) of the table.
 */
function cellPoint(state: HarnessState, row: number, column: number): { x: number; y: number } {
  const block = expectDefined(state.block("pack"), "the table");
  const places = gridPlaces(tableOf(block));
  const top = expectDefined(places.rows[row], `row ${row}`).top;
  const left = expectDefined(places.columns[column], `column ${column}`).left;
  const camera = state.camera();
  const x = block.x + TABLE_BORDER_WIDTH + left + 12;
  const y = block.y + TABLE_BORDER_WIDTH + top + 18;
  return { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
}

/**
 * The text of cell `row`, `column` (each counted from 0 in the table's own order) on the board.
 */
function cellText(state: HarnessState, row: number, column: number): string {
  const table = tableOf(expectDefined(state.block("pack"), "the table"));
  const rowId = expectDefined(table.rows[row], `row ${row}`).id;
  const columnId = expectDefined(table.columns[column], `column ${column}`).id;
  return cellValue(table, { row: rowId, column: columnId });
}

/**
 * The selected cell's place, as the card draws it: its row and column ids.
 */
function selectedCell(): { row: string | null; column: string | null } {
  const element = document.querySelector("[data-table-cells]");
  return {
    row: element?.getAttribute("data-table-cell-row") ?? null,
    column: element?.getAttribute("data-table-cell-column") ?? null,
  };
}

/**
 * The open cell editor's field, once it is drawn and has the keyboard.
 */
async function cellField(): Promise<HTMLInputElement | HTMLTextAreaElement> {
  const find = () =>
    document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      "[data-table-cell-editor] input, [data-table-cell-editor] textarea",
    );
  await waitUntil(() => find() !== null && document.activeElement === find(), "the cell's editor");
  return expectDefined(find() ?? undefined, "the cell's editor");
}

/**
 * Sets the field's text as typing would, and lets its frame send it.
 */
async function typeInto(
  field: HTMLInputElement | HTMLTextAreaElement,
  text: string,
): Promise<void> {
  field.value = text;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await animationFrames(3);
}

/**
 * A key pressed in the field.
 */
async function keyIn(
  field: HTMLElement,
  key: string,
  held: { readonly shiftKey?: boolean } = {},
): Promise<void> {
  field.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...held }),
  );
  await animationFrames(3);
}

/**
 * What the board said, from the `from`th entry of its log on.
 */
function said(state: HarnessState, from = 0): string[] {
  return state.log().slice(from).flatMap((entry) => entry.kind === "say" ? [entry.message] : []);
}

/**
 * A click selects a cell, the keys move it and type into it, a choice is picked from its list,
 * and each edit is one undo step.
 */
export async function tableCellsTypedWithTheKeyboard(): Promise<void> {
  const state = await packingShown();
  const table = tableOf(expectDefined(state.block("pack"), "the table"));
  await clickOnCanvas(state.canvas, cellPoint(state, 1, 0));
  await waitUntil(() => selectedCell().row === table.rows[1]?.id, "Stove's item selected");
  await pressKey("ArrowRight");
  expectEqual(selectedCell().column, table.columns[1]?.id, "the arrow moves to Weight");
  // A key typed replaces the cell; Tab keeps it and moves on.
  await pressKey("1");
  const weight = await cellField();
  expectEqual(weight.value, "1", "the key typed is the cell's text");
  await typeInto(weight, "1.2");
  await keyIn(weight, "Tab");
  await state.settled();
  await waitUntil(() => cellText(state, 1, 1) === "1.2", "the weight saved");
  expectEqual(selectedCell().column, table.columns[2]?.id, "Tab moves to Status");
  // Enter opens the choice cell; typing narrows its list and Enter picks.
  await pressKey("Enter");
  const status = await cellField();
  await typeInto(status, "pa");
  expectEqual(document.querySelectorAll("[data-table-choice-option]").length, 1, "narrowed");
  await keyIn(status, "Enter");
  await state.settled();
  await waitUntil(() => cellText(state, 1, 2) !== "", "a status picked");
  expectEqual(selectedCell().row, table.rows[2]?.id, "Enter moves down");
  // Each edit is one undo step: the status, then the weight typed in two sends.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => cellText(state, 1, 2) === "", "the status undone");
  expectEqual(cellText(state, 1, 1), "1.2", "the weight kept");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => cellText(state, 1, 1) === "", "the weight undone in one step");
  await pressKey("Escape");
  await waitUntil(() => document.querySelector("[data-table-cells]") === null, "the cell let go");
  expectEqual(state.selection().join(), "pack", "the table stays selected");
}

/**
 * Text Weight cannot hold is refused naming Weight, the cell kept as it was, and Edit again
 * opens it with the text kept; Escape then puts the cell back.
 */
export async function tableCellRefusedAndOfferedBack(): Promise<void> {
  const state = await packingShown();
  await doubleClickOnCanvas(state.canvas, cellPoint(state, 0, 1));
  const field = await cellField();
  expectEqual(field.value, "2.4", "the editor opens with the cell's text");
  await typeInto(field, "heavy");
  const from = state.log().length;
  await keyIn(field, "Enter");
  await state.settled();
  await waitUntil(() => said(state, from).some((message) => message.includes("Weight")), "refused");
  expectEqual(cellText(state, 0, 1), "2.4", "the cell is kept as it was");
  const again = expectDefined(state.lastAction() ?? undefined, "Edit again");
  again.run();
  const reopened = await cellField();
  expectEqual(reopened.value, "heavy", "the text typed is offered back");
  await typeInto(reopened, "3");
  await keyIn(reopened, "Escape");
  await state.settled();
  await waitUntil(() => cellText(state, 0, 1) === "2.4", "Escape puts the cell back");
  expectTrue(document.querySelector("[data-table-cell-outline]") !== null, "the cell selected");
}

/**
 * Checks the cell's editor is drawn, whole on the canvas and clear of the tool rail (#1595).
 */
function expectEditorClearOfRail(state: HarnessState): void {
  const editor = expectDefined(
    document.querySelector<HTMLElement>("[data-table-cell-editor]") ?? undefined,
    "the cell's editor",
  );
  const rail = expectDefined(
    document.querySelector<HTMLElement>("[data-tool-rail]") ?? undefined,
    "the tool rail",
  );
  const box = editor.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  const edge = rail.getBoundingClientRect().right;
  expectTrue(box.width > 0 && box.height > 0, "the editor is drawn");
  expectTrue(box.left >= edge, `the editor starts at ${box.left}, clear of the rail at ${edge}`);
  expectTrue(box.top >= canvas.top && box.bottom <= canvas.bottom, "the editor on the canvas");
  expectTrue(box.right <= canvas.right, "the editor's right edge on the canvas");
}

/**
 * The editor stays where its cell is with the board far out, and what is typed there is saved;
 * opened again far out, with the table under the rail, the zoom to read brings the cell's editor
 * into the board clear of the rail (#1595).
 */
export async function tableCellEditedFarOut(): Promise<void> {
  const state = await packingShown(1);
  await clickOnCanvas(state.canvas, cellPoint(state, 2, 0));
  await waitUntil(() => document.querySelector("[data-table-cells]") !== null, "a cell selected");
  await pressKey("F2");
  const field = await cellField();
  // Out past the zoom the cards are drawn from: the table is held in the card layer.
  state.setCamera({ x: -400, y: -400, zoom: 0.1 });
  await animationFrames(4);
  expectTrue(field.isConnected && document.activeElement === field, "the editor is kept");
  await typeInto(field, "Lantern");
  await keyIn(field, "Enter");
  await state.settled();
  await waitUntil(() => cellText(state, 2, 0) === "Lantern", "typed far out and saved");
  // Opened again from far out, the edit zooms in to read with the table clear of the rail.
  await pressKey("F2");
  await cellField();
  await waitUntil(() => state.camera().zoom >= 0.5, "zoomed in to read the cell");
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(3);
  expectEditorClearOfRail(state);
}

/**
 * Someone else removes the row being typed in: the editor closes and the text is offered back.
 */
export async function tableCellRowRemovedMidEdit(): Promise<void> {
  const state = await packingShown();
  const table = tableOf(expectDefined(state.block("pack"), "the table"));
  const row = expectDefined(table.rows[2], "the empty row").id;
  await clickOnCanvas(state.canvas, cellPoint(state, 2, 0));
  await waitUntil(() => selectedCell().row === row, "the empty row's item selected");
  await pressKey("L");
  const field = await cellField();
  await typeInto(field, "Lamp oil");
  expectTrue(
    state.remote(
      [{ command: "board.table.row.remove", input: { id: "pack", rows: [row] } }],
      "Ana",
    ),
    "Ana removes the row",
  );
  await state.settled();
  await waitUntil(() => document.querySelector("[data-table-cell-editor]") === null, "closed");
  expectEqual(state.lastAction()?.label, "Copy text", "the text is offered back to copy");
  expectEqual(gridPlaces(tableOf(expectDefined(state.block("pack"), "table"))).rows.length, 2);
}
